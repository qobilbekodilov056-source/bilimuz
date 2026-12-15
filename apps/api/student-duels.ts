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
const topicSchema=z.object({subject:z.string().trim().max(100),topic:z.string().trim().max(120)}).strict();
const modeSchema=z.enum(["ranked","friendly"]);
const difficultySchema=z.enum(["any","easy","medium","hard","expert"]);
const invitation=topicSchema.extend({opponent_id:ID,mode:modeSchema.default("ranked"),question_count:z.union([z.literal(5),z.literal(10),z.literal(15),z.literal(20),z.literal(25),z.literal(30)]).default(10),difficulty:difficultySchema.default("any")}).strict();
const answerSchema=z.object({answers:z.array(z.array(z.string().max(32)).max(8)).min(5).max(30)}).strict();
const EMPTY=z.object({}).strict();
const WAIT_MS=10*60_000;
const START_DELAY=4_000;
const live="('invited','ready','running')";
const bank="SELECT id,content_json,attribution,topic FROM ("+approvedQuestionBank+") WHERE COALESCE(json_extract(content_json,'$.image_url'),'')=''";
const localBank=`SELECT q.id,q.content_json,'Workspace' attribution,q.topic FROM questions q JOIN duel_question_permissions p ON p.tenant_id=q.tenant_id AND p.question_id=q.id AND p.version=q.content_version WHERE q.tenant_id=? AND q.archived=0 AND json_valid(q.content_json) AND COALESCE(json_extract(q.content_json,'$.image_url'),'')='' AND NOT EXISTS(SELECT 1 FROM card_questions cq JOIN question_versions v ON v.tenant_id=cq.tenant_id AND v.id=cq.question_version_id WHERE v.tenant_id=q.tenant_id AND v.question_id=q.id)`;
const friendlyBank=bank+" UNION ALL "+localBank;
const duration=(n:number)=>(({5:180000,10:300000,15:420000,20:600000,25:720000,30:900000} as Record<number,number>)[n]??DUEL_DURATION_MS);
const criteria="(?='' OR json_extract(content_json,'$.category')=?) AND (?='' OR COALESCE(topic,'')=?) AND (?='any' OR COALESCE(json_extract(content_json,'$.level'),'medium')=?)";
type Student={id:string;tenant_id:string;group_id:string};
type Snapshot={source_id:string;attribution:string;q:Question};
type Duel=Row & {id:string;left_id:string;right_id:string;challenger_id:string;stage_key:string;xp:number;subject:string;topic:string;status:string;created_ms:number;expires_ms:number;started_ms:number|null;left_ready:number;right_ready:number;questions_json:string|null;left_correct:number|null;right_correct:number|null;left_submitted_ms:number|null;right_submitted_ms:number|null;outcome:string|null;completed_ms:number|null;left_name:string;right_name:string};

// Friendly keys use a disjoint namespace and a fresh ID per match; official keys are SHA-256 digests.
const friendly=(d:Pick<Duel,"stage_key">)=>d.stage_key.startsWith("friendly:");
function config(d:Pick<Duel,"stage_key">){const parts=d.stage_key.split(":");return {mode:friendly(d)?"friendly":"ranked",question_count:friendly(d)&&[5,10,15,20,25,30].includes(Number(parts[1]))?Number(parts[1]):DUEL_QUESTION_COUNT,difficulty:friendly(d)?parts[2]:"any"};}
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
const selectDuel=`SELECT d.*,l.name left_name,r.name right_name,COALESCE(lr.xp,0) left_reward_xp,COALESCE(rr.xp,0) right_reward_xp,COALESCE(lr.coins,0) left_reward_coins,COALESCE(rr.coins,0) right_reward_coins FROM student_duels d JOIN students l ON l.tenant_id=d.tenant_id AND l.id=d.left_id JOIN students r ON r.tenant_id=d.tenant_id AND r.id=d.right_id LEFT JOIN duel_reward_ledger lr ON lr.tenant_id=d.tenant_id AND lr.match_id=d.id AND lr.student_id=d.left_id LEFT JOIN duel_reward_ledger rr ON rr.tenant_id=d.tenant_id AND rr.match_id=d.id AND rr.student_id=d.right_id`;
async function findDuel(c:Ctx,st:Student,rid:string){
  const d=await first<Duel>(c.env.DB,selectDuel+" WHERE d.id=? AND d.tenant_id=? AND (d.group_id=? OR d.stage_key LIKE 'friendly:%') AND (d.left_id=? OR d.right_id=?)",rid,st.tenant_id,st.group_id,st.id,st.id);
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
  if(friendly(d)){
    const valid=await first(c.env.DB,"SELECT COUNT(*) n FROM students WHERE tenant_id=? AND id IN (?,?) AND status='active' AND group_id IS NOT NULL",st.tenant_id,d.left_id,d.right_id);
    if(Number(valid?.n)!==2)fail("Raqib duel uchun mavjud emas",409);
  }else await stageCheck(c,st,st.id===d.left_id?d.right_id:d.left_id,d.stage_key);
}
function snapshot(d:Duel):Snapshot[]{
  const qs=JSON.parse(d.questions_json||"[]") as Snapshot[];
  if(qs.length!==config(d).question_count)fail("Duel savollari tayyor emas",409);
  return qs;
}
function view(d:Duel,st:Student,detail=false){
  const ts=Date.now(),left=st.id===d.left_id;
  const mine=left?d.left_submitted_ms:d.right_submitted_ms;
  const theirs=left?d.right_submitted_ms:d.left_submitted_ms;
  const ended=d.status==="completed";
  const questions=detail && d.status==="running" && d.started_ms!==null && ts>=d.started_ms && ts<d.expires_ms && mine===null
    ? snapshot(d).map((s,position)=>({position,title:s.q.title,kind:s.q.kind,code:s.q.code,options:s.q.options,attribution:s.attribution,source_id:s.source_id,license:s.attribution==="Workspace"?"Workspace":"CC-BY-4.0"}))
    : [];
  return {id:d.id,opponent_id:left?d.right_id:d.left_id,opponent_name:left?d.right_name:d.left_name,
    incoming:d.challenger_id!==st.id,subject:d.subject,topic:d.topic,xp:d.xp,status:d.status,...config(d),
    created_ms:d.created_ms,expires_ms:d.expires_ms,started_ms:d.started_ms,server_ms:ts,
    my_ready:Boolean(left?d.left_ready:d.right_ready),opponent_ready:Boolean(left?d.right_ready:d.left_ready),
    my_submitted:mine!==null,opponent_submitted:theirs!==null,
    result:ended?{my_correct:left?d.left_correct:d.right_correct,opponent_correct:left?d.right_correct:d.left_correct,
      my_elapsed_ms:mine!-d.started_ms!,opponent_elapsed_ms:theirs!-d.started_ms!,
      reward_xp:Number(left?d.left_reward_xp:d.right_reward_xp),reward_coins:Number(left?d.left_reward_coins:d.right_reward_coins),outcome:d.outcome==="draw"?"draw":(d.outcome==="left")===left?"win":"loss"}:null,questions};
}
// Revalidate group membership in the write itself. Session and ladder checks precede it.
const membership=`EXISTS(SELECT 1 FROM students l JOIN students r ON r.tenant_id=l.tenant_id JOIN tenants t ON t.id=l.tenant_id
 WHERE l.id=student_duels.left_id AND r.id=student_duels.right_id AND l.tenant_id=student_duels.tenant_id
 AND ((student_duels.stage_key LIKE 'friendly:%' AND l.group_id IS NOT NULL AND r.group_id IS NOT NULL) OR (l.group_id=student_duels.group_id AND r.group_id=student_duels.group_id)) AND l.status='active' AND r.status='active' AND t.status='active')`;
studentDuelRoutes.get("/topics",async c=>{
  const st=await actor(c);
  if(c.req.query("mode")==="friendly"){
    const items=await rows(c.env.DB,`SELECT json_extract(content_json,'$.category') subject,COALESCE(topic,'') topic,COALESCE(json_extract(content_json,'$.level'),'medium') difficulty,COUNT(DISTINCT content_json) count FROM (${friendlyBank}) GROUP BY 1,2,3 HAVING COUNT(DISTINCT content_json)>=5 ORDER BY 1,2,3`,st.tenant_id);
    const combined=await rows(c.env.DB,`SELECT json_extract(content_json,'$.category') subject,COALESCE(topic,'') topic,'any' difficulty,COUNT(DISTINCT content_json) count FROM (${friendlyBank}) GROUP BY 1,2 HAVING COUNT(DISTINCT content_json)>=5 ORDER BY 1,2`,st.tenant_id);
    const all=await rows(c.env.DB,`SELECT '' subject,'' topic,'any' difficulty,COUNT(DISTINCT content_json) count FROM (${friendlyBank}) HAVING COUNT(DISTINCT content_json)>=5`,st.tenant_id);
    const levels=await rows(c.env.DB,`SELECT '' subject,'' topic,COALESCE(json_extract(content_json,'$.level'),'medium') difficulty,COUNT(DISTINCT content_json) count FROM (${friendlyBank}) GROUP BY 3 HAVING COUNT(DISTINCT content_json)>=5`,st.tenant_id);
    return c.json({items:[...all,...levels,...combined,...items]});
  }
  const items=await rows(c.env.DB,`SELECT json_extract(content_json,'$.category') subject,COALESCE(topic,'') topic,COUNT(DISTINCT content_json) count FROM (${bank}) GROUP BY 1,2 HAVING COUNT(DISTINCT content_json)>=10 ORDER BY 1,2`);
  return c.json({items});
});
studentDuelRoutes.get("/",async c=>{
  const st=await actor(c);await expire(c,st);
  const items=await rows<Duel>(c.env.DB,selectDuel+" WHERE d.tenant_id=? AND (d.group_id=? OR d.stage_key LIKE 'friendly:%') AND (d.left_id=? OR d.right_id=?) ORDER BY CASE WHEN d.status IN ('invited','ready','running') THEN 0 ELSE 1 END,d.created_ms DESC LIMIT 40",st.tenant_id,st.group_id,st.id,st.id);
  const stats=await first(c.env.DB,`SELECT COUNT(*) played,COALESCE(SUM(CASE WHEN outcome='draw' THEN 1 ELSE 0 END),0) draws,COALESCE(SUM(CASE WHEN (left_id=? AND outcome='left') OR (right_id=? AND outcome='right') THEN 1 ELSE 0 END),0) wins FROM student_duels WHERE tenant_id=? AND (left_id=? OR right_id=?) AND status='completed' AND stage_key LIKE 'friendly:%'`,st.id,st.id,st.tenant_id,st.id,st.id);
  return c.json({items:items.map(d=>view(d,st)),stats:{played:Number(stats?.played||0),wins:Number(stats?.wins||0),draws:Number(stats?.draws||0),losses:Number(stats?.played||0)-Number(stats?.wins||0)-Number(stats?.draws||0)}});
});
studentDuelRoutes.get("/peers",async c=>{
  const st=await actor(c);
  if(c.req.query("mode")==="friendly"){
    const items=await rows(c.env.DB,`SELECT s.id,s.name,s.group_id,g.name group_name,EXISTS(SELECT 1 FROM student_duels d WHERE d.tenant_id=s.tenant_id AND (d.left_id=s.id OR d.right_id=s.id) AND d.status IN ${live} AND d.expires_ms>?) busy FROM students s JOIN groups g ON g.tenant_id=s.tenant_id AND g.id=s.group_id WHERE s.tenant_id=? AND s.status='active' AND s.id!=? ORDER BY g.name,s.name,s.id LIMIT 2500`,Date.now(),st.tenant_id,st.id);
    return c.json({items});
  }
  const ladder=await groupLadder(c,st);const me=ladder.find(p=>p.id===st.id);
  return c.json({items:me?.stage_key?ladder.filter(p=>p.id!==st.id&&p.stage_key===me.stage_key&&!me.played_ids.includes(p.id)).map(p=>({id:p.id,name:p.name,xp:p.xp,rank:p.rank,rankEnd:p.rankEnd})):[]});
});
studentDuelRoutes.post("/invite",async c=>{
  const st=await actor(c);await rate(c,"duel-invite",5,600,st.id);await expire(c,st);
  const d=await body(c,invitation);
  const ts=Date.now(),rid=id();
  let stageKey:string,xp:number;
  if(d.mode==="friendly"){
    const other=await first(c.env.DB,"SELECT id FROM students WHERE tenant_id=? AND id=? AND id!=? AND status='active' AND group_id IS NOT NULL",st.tenant_id,d.opponent_id,st.id);
    if(!other)fail("Raqib duel uchun mavjud emas",409);
    if(!d.subject&&d.topic)fail("Mavzu uchun fan tanlang",422);
    stageKey="friendly:"+d.question_count+":"+d.difficulty+":v2:"+rid;xp=0;
    // Prevent repeated invitations to the same pupil after rejection/expiry.
    const recent=await first(c.env.DB,"SELECT id FROM student_duels WHERE tenant_id=? AND challenger_id=? AND (left_id=? OR right_id=?) AND stage_key LIKE 'friendly:%' AND status='cancelled' AND created_ms>? LIMIT 1",st.tenant_id,st.id,d.opponent_id,d.opponent_id,ts-60000);
    if(recent)fail("Yangi taklifdan oldin bir daqiqa kuting",429);
  }else{
    if(!d.subject||d.question_count!==DUEL_QUESTION_COUNT||d.difficulty!=="any")fail("Ranked Duel qoidalari o‘zgarmaydi",422);
    const {me}=await stageCheck(c,st,d.opponent_id);stageKey=me.stage_key!;xp=me.xp;
  }
  const count=d.mode==="friendly"?await first(c.env.DB,`SELECT COUNT(DISTINCT content_json) n FROM (${friendlyBank}) WHERE ${criteria}`,st.tenant_id,d.subject,d.subject,d.topic,d.topic,d.difficulty,d.difficulty):await first(c.env.DB,`SELECT COUNT(DISTINCT content_json) n FROM (${bank}) WHERE json_extract(content_json,'$.category')=? AND COALESCE(topic,'')=?`,d.subject,d.topic);
  if(Number(count?.n||0)<d.question_count)fail("Tanlangan mavzuda yetarli tasdiqlangan savol yo‘q",422);
  const [left,right]=[st.id,d.opponent_id].sort();
  // Single conditional insert: no overlapping active matches for either student.
  const written=await stmt(c.env.DB,`INSERT INTO student_duels(id,tenant_id,group_id,left_id,right_id,challenger_id,stage_key,xp,subject,topic,status,created_ms,expires_ms)
    SELECT ?,?,?,?,?,?,?,?,?,?,'invited',?,? WHERE NOT EXISTS(
      SELECT 1 FROM student_duels WHERE tenant_id=? AND status IN ${live} AND expires_ms>? AND (left_id IN (?,?) OR right_id IN (?,?)))
    AND NOT EXISTS(SELECT 1 FROM team_battle_members m JOIN team_battles b ON b.tenant_id=m.tenant_id AND b.id=m.battle_id WHERE m.tenant_id=? AND m.student_id IN (?,?) AND b.status IN ('lobby','running') AND b.expires_ms>?)
    AND NOT EXISTS(SELECT 1 FROM student_duels WHERE tenant_id=? AND group_id=? AND stage_key=? AND left_id=? AND right_id=? AND status!='cancelled' AND (status='completed' OR expires_ms>?))
    AND EXISTS(SELECT 1 FROM students l JOIN students r ON r.tenant_id=l.tenant_id JOIN tenants t ON t.id=l.tenant_id WHERE l.id=? AND r.id=? AND l.tenant_id=? AND ((?='friendly' AND l.group_id IS NOT NULL AND r.group_id IS NOT NULL) OR (l.group_id=? AND r.group_id=?)) AND l.status='active' AND r.status='active' AND t.status='active')
    ON CONFLICT DO NOTHING`,
    rid,st.tenant_id,st.group_id,left,right,st.id,stageKey,xp,d.subject,d.topic,ts,ts+WAIT_MS,
    st.tenant_id,ts,left,right,left,right,st.tenant_id,left,right,ts,st.tenant_id,st.group_id,stageKey,left,right,ts,
    left,right,st.tenant_id,d.mode,st.group_id,st.group_id).run();
  if(written.meta.changes!==1)fail("Faol taklif yoki duel mavjud",409);
  return c.json(view(await findDuel(c,st,rid),st),201);
});
studentDuelRoutes.get("/:id",async c=>{
  const st=await actor(c);await expire(c,st);let d=await findDuel(c,st,ID.parse(c.req.param("id")));
  // If a roster or progress snapshot changed, an active duel cannot award a rank.
  if(["invited","ready","running"].includes(d.status)){
    let invalid=false;
    if(friendly(d)){
      const valid=await first(c.env.DB,"SELECT COUNT(*) n FROM students WHERE tenant_id=? AND id IN (?,?) AND status='active' AND group_id IS NOT NULL",st.tenant_id,d.left_id,d.right_id);
      invalid=Number(valid?.n)!==2;
    }else{
      const ladder=await groupLadder(c,st);
      const a=ladder.find(p=>p.id===d.left_id),b=ladder.find(p=>p.id===d.right_id);
      invalid=!a||!b||a.stage_key!==d.stage_key||b.stage_key!==d.stage_key||a.played_ids.includes(d.right_id);
    }
    if(invalid){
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
  const cfg=config(d);
  const source=friendly(d)?friendlyBank:bank;
  const filter=friendly(d)?criteria:"json_extract(content_json,'$.category')=? AND COALESCE(topic,'')=?";
  const args=friendly(d)?[st.tenant_id,d.subject,d.subject,d.topic,d.topic,cfg.difficulty,cfg.difficulty]:[d.subject,d.topic];
  const candidates=await rows(c.env.DB,`SELECT MIN(id) id,content_json,MIN(attribution) attribution FROM (${source}) WHERE ${filter} GROUP BY content_json ORDER BY RANDOM() LIMIT 60`,...args);
  const qs:Snapshot[]=[],seen=new Set<string>();
  for(const row of candidates){
    if(seen.has(row.content_json))continue;
    seen.add(row.content_json);
    const parsed=questionSchema.safeParse(JSON.parse(row.content_json));
    if(parsed.success)qs.push({source_id:String(row.id),attribution:String(row.attribution||"Bilim UZ"),q:parsed.data});
    if(qs.length===config(d).question_count)break;
  }
  if(qs.length!==config(d).question_count)fail("Tanlangan mavzuda yetarli savol qolmagan",422);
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
    WHERE id=? AND status='ready' AND expires_ms>? AND ${membership}`,start,start+(friendly(d)?duration(config(d).question_count):DUEL_DURATION_MS),d.id,ts).run();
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
  if(payload.answers.length!==qs.length)fail("Javoblar soni noto‘g‘ri",422);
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
