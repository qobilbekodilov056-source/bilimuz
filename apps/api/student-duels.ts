import { Hono } from "hono";
import { z } from "zod";
import { questionSchema, type Question } from "../../packages/shared/schema";
import { body, fail, first, id, json, rate, rows, stmt } from "./core";
import type { AppEnv, Ctx, Row } from "./types";
import { cabinetSession } from "./student-cabinet";
import { groupLadder } from "./student-ladder";
import { approvedQuestionBank } from "./approved-question-bank";
import { DUEL_DURATION_MS, DUEL_QUESTION_COUNT } from "./student-duel-rules";

export const studentDuelRoutes=new Hono<AppEnv>();
const ID=z.string().min(1).max(120);
const topicSchema=z.object({subject:z.string().trim().min(1).max(100),topic:z.string().trim().max(120)}).strict();
const invitation=topicSchema.extend({opponent_id:ID}).strict();
const answerSchema=z.object({answers:z.array(z.array(z.string().max(32)).max(8)).length(DUEL_QUESTION_COUNT)}).strict();
const EMPTY=z.object({}).strict();
const WAIT_MS=10*60_000;
const START_DELAY=4_000;
const live="('invited','ready','running')";
const bank="SELECT * FROM ("+approvedQuestionBank+") WHERE COALESCE(json_extract(content_json,'$.image_url'),'')=''";
type Student={id:string;tenant_id:string;group_id:string};
type Snapshot={source_id:string;attribution:string;q:Question};
type Duel=Row & {id:string;left_id:string;right_id:string;challenger_id:string;stage_key:string;xp:number;subject:string;topic:string;status:string;created_ms:number;expires_ms:number;started_ms:number|null;left_ready:number;right_ready:number;questions_json:string|null;left_correct:number|null;right_correct:number|null;left_submitted_ms:number|null;right_submitted_ms:number|null;outcome:string|null;completed_ms:number|null;left_name:string;right_name:string};

async function actor(c:Ctx):Promise<Student>{
  const s=await cabinetSession(c);
  if(!s)fail("O‘quvchi sessiyasi tugagan",401);
  if(!s.student.group_id)fail("Duel uchun guruhga a’zo bo‘lish kerak",403);
  const st={id:String(s.student.id),tenant_id:String(s.student.tenant_id),group_id:String(s.student.group_id)};
  await rate(c,"student-duel",150,60,st.id);
  return st;
}
async function expire(c:Ctx,st:Student){
  await stmt(c.env.DB,`UPDATE student_duels SET status='cancelled' WHERE tenant_id=? AND (left_id=? OR right_id=?) AND status IN ${live} AND expires_ms<=?`,st.tenant_id,st.id,st.id,Date.now()).run();
}
const selectDuel=`SELECT d.*,l.name left_name,r.name right_name FROM student_duels d JOIN students l ON l.tenant_id=d.tenant_id AND l.id=d.left_id JOIN students r ON r.tenant_id=d.tenant_id AND r.id=d.right_id`;
async function findDuel(c:Ctx,st:Student,rid:string){
  const d=await first<Duel>(c.env.DB,selectDuel+" WHERE d.id=? AND d.tenant_id=? AND d.group_id=? AND (d.left_id=? OR d.right_id=?)",rid,st.tenant_id,st.group_id,st.id,st.id);
  if(!d)fail("Duel topilmadi",404);
  return d;
}
async function stageCheck(c:Ctx,st:Student,opponentId:string,expected?:string){
  const ladder=await groupLadder(c,st);
  const me=ladder.find(p=>p.id===st.id),other=ladder.find(p=>p.id===opponentId);
  if(!me || !other || me.id===other.id || me.xp!==other.xp || !me.stage_key || me.stage_key!==other.stage_key || me.played_ids.includes(opponentId) || (expected && me.stage_key!==expected))
    fail("Teng XP bosqichi o‘zgargan yoki bu duel yakunlangan",409);
  return {me,other};
}
async function current(c:Ctx,st:Student,d:Duel){
  if(!["invited","ready","running"].includes(d.status))fail("Duel faol emas",409);
  if(d.expires_ms<=Date.now())fail("Duel vaqti tugagan",409);
  await stageCheck(c,st,st.id===d.left_id?d.right_id:d.left_id,d.stage_key);
}
function snapshot(d:Duel):Snapshot[]{
  const qs=JSON.parse(d.questions_json||"[]") as Snapshot[];
  if(qs.length!==DUEL_QUESTION_COUNT)fail("Duel savollari tayyor emas",409);
  return qs;
}
function view(d:Duel,st:Student,detail=false){
  const ts=Date.now(),left=st.id===d.left_id;
  const mine=left?d.left_submitted_ms:d.right_submitted_ms;
  const theirs=left?d.right_submitted_ms:d.left_submitted_ms;
  const ended=d.status==="completed";
  const questions=detail && d.status==="running" && d.started_ms!==null && ts>=d.started_ms && ts<d.expires_ms && mine===null
    ? snapshot(d).map((s,position)=>({position,title:s.q.title,kind:s.q.kind,code:s.q.code,options:s.q.options,attribution:s.attribution,source_id:s.source_id,license:"CC-BY-4.0"}))
    : [];
  return {id:d.id,opponent_id:left?d.right_id:d.left_id,opponent_name:left?d.right_name:d.left_name,
    incoming:d.challenger_id!==st.id,subject:d.subject,topic:d.topic,xp:d.xp,status:d.status,
    created_ms:d.created_ms,expires_ms:d.expires_ms,started_ms:d.started_ms,server_ms:ts,
    my_ready:Boolean(left?d.left_ready:d.right_ready),opponent_ready:Boolean(left?d.right_ready:d.left_ready),
    my_submitted:mine!==null,opponent_submitted:theirs!==null,
    result:ended?{my_correct:left?d.left_correct:d.right_correct,opponent_correct:left?d.right_correct:d.left_correct,
      my_elapsed_ms:mine!-d.started_ms!,opponent_elapsed_ms:theirs!-d.started_ms!,
      outcome:d.outcome==="draw"?"draw":(d.outcome==="left")===left?"win":"loss"}:null,questions};
}
// Revalidate group membership in the write itself. Session and ladder checks precede it.
const membership=`EXISTS(SELECT 1 FROM students l JOIN students r ON r.tenant_id=l.tenant_id JOIN tenants t ON t.id=l.tenant_id
 WHERE l.id=student_duels.left_id AND r.id=student_duels.right_id AND l.tenant_id=student_duels.tenant_id
 AND l.group_id=student_duels.group_id AND r.group_id=student_duels.group_id AND l.status='active' AND r.status='active' AND t.status='active')`;
studentDuelRoutes.get("/topics",async c=>{
  await actor(c);
  const items=await rows(c.env.DB,`SELECT json_extract(content_json,'$.category') subject,COALESCE(topic,'') topic,COUNT(DISTINCT content_json) count FROM (${bank}) GROUP BY 1,2 HAVING COUNT(DISTINCT content_json)>=10 ORDER BY 1,2`);
  return c.json({items});
});
studentDuelRoutes.get("/",async c=>{
  const st=await actor(c);await expire(c,st);
  const items=await rows<Duel>(c.env.DB,selectDuel+" WHERE d.tenant_id=? AND d.group_id=? AND (d.left_id=? OR d.right_id=?) ORDER BY CASE WHEN d.status IN ('invited','ready','running') THEN 0 ELSE 1 END,d.created_ms DESC LIMIT 40",st.tenant_id,st.group_id,st.id,st.id);
  return c.json({items:items.map(d=>view(d,st))});
});
studentDuelRoutes.get("/peers",async c=>{
  const st=await actor(c);const ladder=await groupLadder(c,st);const me=ladder.find(p=>p.id===st.id);
  return c.json({items:me?.stage_key?ladder.filter(p=>p.id!==st.id&&p.stage_key===me.stage_key&&!me.played_ids.includes(p.id)).map(p=>({id:p.id,name:p.name,xp:p.xp,rank:p.rank,rankEnd:p.rankEnd})):[]});
});
studentDuelRoutes.post("/invite",async c=>{
  const st=await actor(c);await rate(c,"duel-invite",5,600,st.id);await expire(c,st);
  const d=await body(c,invitation);
  const {me,other}=await stageCheck(c,st,d.opponent_id);
  const count=await first(c.env.DB,`SELECT COUNT(DISTINCT content_json) n FROM (${bank}) WHERE json_extract(content_json,'$.category')=? AND COALESCE(topic,'')=?`,d.subject,d.topic);
  if(Number(count?.n||0)<DUEL_QUESTION_COUNT)fail("Bu mavzuda kamida 10 ta tasdiqlangan savol kerak",422);
  const [left,right]=[st.id,String(other.id)].sort();
  const ts=Date.now(),rid=id();
  // Single conditional insert: no overlapping active matches for either student.
  const written=await stmt(c.env.DB,`INSERT INTO student_duels(id,tenant_id,group_id,left_id,right_id,challenger_id,stage_key,xp,subject,topic,status,created_ms,expires_ms)
    SELECT ?,?,?,?,?,?,?,?,?,?,'invited',?,? WHERE NOT EXISTS(
      SELECT 1 FROM student_duels WHERE tenant_id=? AND status IN ${live} AND expires_ms>? AND (left_id IN (?,?) OR right_id IN (?,?)))
    AND NOT EXISTS(SELECT 1 FROM student_duels WHERE tenant_id=? AND group_id=? AND stage_key=? AND left_id=? AND right_id=? AND status!='cancelled' AND (status='completed' OR expires_ms>?))
    AND EXISTS(SELECT 1 FROM students l JOIN students r ON r.tenant_id=l.tenant_id JOIN tenants t ON t.id=l.tenant_id WHERE l.id=? AND r.id=? AND l.tenant_id=? AND l.group_id=? AND r.group_id=? AND l.status='active' AND r.status='active' AND t.status='active')
    ON CONFLICT DO NOTHING`,
    rid,st.tenant_id,st.group_id,left,right,st.id,me.stage_key,me.xp,d.subject,d.topic,ts,ts+WAIT_MS,
    st.tenant_id,ts,left,right,left,right,st.tenant_id,st.group_id,me.stage_key,left,right,ts,
    left,right,st.tenant_id,st.group_id,st.group_id).run();
  if(written.meta.changes!==1)fail("Faol taklif yoki duel mavjud",409);
  return c.json(view(await findDuel(c,st,rid),st),201);
});
studentDuelRoutes.get("/:id",async c=>{
  const st=await actor(c);await expire(c,st);let d=await findDuel(c,st,ID.parse(c.req.param("id")));
  // If a roster or progress snapshot changed, an active duel cannot award a rank.
  if(["invited","ready","running"].includes(d.status)){
    const ladder=await groupLadder(c,st);
    const a=ladder.find(p=>p.id===d.left_id),b=ladder.find(p=>p.id===d.right_id);
    if(!a||!b||a.stage_key!==d.stage_key||b.stage_key!==d.stage_key||a.played_ids.includes(d.right_id)){
      await stmt(c.env.DB,`UPDATE student_duels SET status='cancelled' WHERE id=? AND status IN ${live}`,d.id).run();
      d=await findDuel(c,st,d.id);
    }
  }
  return c.json(view(d,st,true));
});
studentDuelRoutes.post("/:id/accept",async c=>{
  const st=await actor(c);await body(c,EMPTY);await expire(c,st);
  const d=await findDuel(c,st,ID.parse(c.req.param("id")));
  if(d.challenger_id===st.id||d.status!=="invited")fail("Faqat taklif olgan o‘quvchi qabul qiladi",409);
  await current(c,st,d);
  const candidates=await rows(c.env.DB,`SELECT * FROM (${bank}) WHERE json_extract(content_json,'$.category')=? AND COALESCE(topic,'')=? ORDER BY RANDOM() LIMIT 100`,d.subject,d.topic);
  const qs:Snapshot[]=[],seen=new Set<string>();
  for(const row of candidates){
    if(seen.has(row.content_json))continue;
    seen.add(row.content_json);
    const parsed=questionSchema.safeParse(JSON.parse(row.content_json));
    if(parsed.success)qs.push({source_id:String(row.id),attribution:String(row.attribution||"Bilim UZ"),q:parsed.data});
    if(qs.length===DUEL_QUESTION_COUNT)break;
  }
  if(qs.length!==DUEL_QUESTION_COUNT)fail("Tanlangan mavzuda yetarli savol qolmagan",422);
  const ts=Date.now();
  const r=await stmt(c.env.DB,`UPDATE student_duels SET status='ready',questions_json=?,expires_ms=? WHERE id=? AND status='invited' AND expires_ms>? AND ${membership}`,json(qs),ts+WAIT_MS,d.id,ts).run();
  if(r.meta.changes!==1)fail("Taklif eskirgan",409);
  return c.json(view(await findDuel(c,st,d.id),st));
});
studentDuelRoutes.post("/:id/ready",async c=>{
  const st=await actor(c);await body(c,EMPTY);await expire(c,st);
  const d=await findDuel(c,st,ID.parse(c.req.param("id")));
  if(d.status==="running")return c.json(view(d,st));
  if(d.status!=="ready")fail("Taklif hali qabul qilinmagan",409);
  await current(c,st,d);
  const own=st.id===d.left_id?"left_ready":"right_ready";
  const other=st.id===d.left_id?"right_ready":"left_ready";
  const ts=Date.now(),start=ts+START_DELAY;
  const r=await stmt(c.env.DB,`UPDATE student_duels SET ${own}=1,
    status=CASE WHEN ${other}=1 THEN 'running' ELSE status END,
    started_ms=CASE WHEN ${other}=1 THEN ? ELSE started_ms END,
    expires_ms=CASE WHEN ${other}=1 THEN ? ELSE expires_ms END
    WHERE id=? AND status='ready' AND expires_ms>? AND ${membership}`,start,start+DUEL_DURATION_MS,d.id,ts).run();
  if(r.meta.changes!==1){
    const latest=await findDuel(c,st,d.id);if(latest.status==="running")return c.json(view(latest,st));
    fail("Duel tayyorligi o‘zgargan",409);
  }
  return c.json(view(await findDuel(c,st,d.id),st));
});
studentDuelRoutes.post("/:id/decline",async c=>{
  const st=await actor(c);await body(c,EMPTY);const d=await findDuel(c,st,ID.parse(c.req.param("id")));
  const r=await stmt(c.env.DB,"UPDATE student_duels SET status='cancelled' WHERE id=? AND status IN ('invited','ready')",d.id).run();
  if(r.meta.changes!==1)fail("Duel boshlangan yoki yakunlangan",409);
  return c.json({ok:true});
});
studentDuelRoutes.post("/:id/submit",async c=>{
  const received=Date.now();
  const st=await actor(c);const payload=await body(c,answerSchema);
  const d=await findDuel(c,st,ID.parse(c.req.param("id")));
  const left=st.id===d.left_id,own=left?"left":"right",other=left?"right":"left";
  if(d.status==="completed" || d[own+"_submitted_ms"]!==null)return c.json(view(d,st));
  if(d.status!=="running"||d.started_ms===null||received<d.started_ms||received>=d.expires_ms)fail("Duel vaqti tugagan yoki boshlanmagan",409);
  await current(c,st,d);
  const qs=snapshot(d);
  let correct=0;
  for(let i=0;i<qs.length;i++){
    const q=qs[i].q,selected=payload.answers[i];
    if(new Set(selected).size!==selected.length||selected.some(x=>!q.options.some(o=>o.id===x))||(q.kind!=="multiple"&&selected.length>1))fail("Javob varianti noto‘g‘ri",422);
    if(selected.length===q.correct.length&&selected.every(x=>q.correct.includes(x)))correct++;
  }
  // Both finalization and duplicate protection are in the same atomic update.
  // Correctness is compared before the server-received timestamp; same time/zero correct is a draw.
  const r=await stmt(c.env.DB,`UPDATE student_duels SET ${own}_correct=?,${own}_submitted_ms=?,
    status=CASE WHEN ${other}_submitted_ms IS NOT NULL THEN 'completed' ELSE status END,
    completed_ms=CASE WHEN ${other}_submitted_ms IS NOT NULL THEN ? ELSE completed_ms END,
    outcome=CASE WHEN ${other}_submitted_ms IS NULL THEN NULL
      WHEN ?>${other}_correct THEN '${own}' WHEN ?<${other}_correct THEN '${other}'
      WHEN ?=0 OR ?=${other}_submitted_ms THEN 'draw'
      WHEN ?<${other}_submitted_ms THEN '${own}' ELSE '${other}' END
    WHERE id=? AND status='running' AND ${own}_submitted_ms IS NULL AND started_ms<=? AND expires_ms>? AND ${membership}`,
    correct,received,Date.now(),correct,correct,correct,received,received,d.id,received,received).run();
  const latest=await findDuel(c,st,d.id);
  if(r.meta.changes!==1&&latest[own+"_submitted_ms"]===null)fail("Duel natijasi qabul qilinmadi",409);
  return c.json(view(latest,st));
});
