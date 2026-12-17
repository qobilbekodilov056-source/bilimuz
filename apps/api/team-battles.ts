import { Hono } from "hono";
import { z } from "zod";
import { questionSchema, type Question } from "../../packages/shared/schema";
import { body, fail, first, id, json, rate, rows, stmt } from "./core";
import type { AppEnv, Ctx, Row, Bindings } from "./types";
import { cabinetSession } from "./student-cabinet";
import { approvedQuestionBank } from "./approved-question-bank";

export const teamBattleStudent = new Hono<AppEnv>();
export const teamBattleTeacher = new Hono<AppEnv>();
const ID=z.string().min(1).max(120);
const empty=z.object({}).strict();
const team=z.enum(["red","blue"]);
const createSchema=z.object({
 title:z.string().trim().min(1).max(100), group_id:ID.nullable().default(null),
 team_size:z.union([z.literal(2),z.literal(3),z.literal(4),z.literal(5),z.literal(6),z.literal(8),z.literal(10),z.literal(15),z.literal(20)]),
 question_count:z.union([z.literal(5),z.literal(10),z.literal(15),z.literal(20),z.literal(25),z.literal(30)]),
 subject:z.string().trim().max(100).default(""),topic:z.string().trim().max(120).default(""),
 difficulty:z.enum(["any","easy","medium","hard","expert"]).default("any"),
 xp_pool:z.number().int().min(0).max(100000).default(0),coin_pool:z.number().int().min(0).max(100000).default(0),
 loser_xp:z.number().int().min(0).max(50).default(0),loser_coins:z.number().int().min(0).max(50).default(0)
}).strict();
type Actor={id:string;tenant_id:string;group_id:string|null;kind:"teacher"|"student"};
type Battle=Row & {id:string;tenant_id:string;group_id:string|null;host_id:string;host_kind:"student"|"teacher";status:string;team_size:number;question_count:number;subject:string;topic:string;difficulty:string;expires_ms:number;started_ms:number|null;questions_json:string|null};
type Member=Row & {student_id:string;team:"red"|"blue";ready:number;submitted_ms:number|null;correct:number|null;answered:number|null;reward_xp:number;reward_coins:number};
const fields="id,group_id,host_id,host_kind,title,team_size,question_count,subject,topic,difficulty,xp_pool,coin_pool,loser_xp,loser_coins,status,created_ms,expires_ms,started_ms,completed_ms,winner";
const bank="SELECT id,content_json FROM ("+approvedQuestionBank+") WHERE COALESCE(json_extract(content_json,'$.image_url'),'')=''";
const localBank="SELECT q.id,q.content_json FROM questions q JOIN duel_question_permissions p ON p.tenant_id=q.tenant_id AND p.question_id=q.id AND p.version=q.content_version WHERE q.tenant_id=? AND q.archived=0 AND json_valid(q.content_json) AND COALESCE(json_extract(q.content_json,'$.image_url'),'')='' AND NOT EXISTS(SELECT 1 FROM card_questions cq JOIN question_versions v ON v.tenant_id=cq.tenant_id AND v.id=cq.question_version_id WHERE v.tenant_id=q.tenant_id AND v.question_id=q.id)";
const combined=bank+" UNION ALL "+localBank;
const filter="(?='' OR json_extract(content_json,'$.category')=?) AND (?='' OR COALESCE(json_extract(content_json,'$.topic'),'')=?) AND (?='any' OR COALESCE(json_extract(content_json,'$.level'),'medium')=?)";
const duration=(n:number)=>(({5:180000,10:300000,15:420000,20:600000,25:720000,30:900000} as Record<number,number>)[n]??300000);
async function actor(c:Ctx,teacher:boolean):Promise<Actor>{
 if(teacher){const p=c.get("principal");return {id:p.userId,tenant_id:p.tenantId!,group_id:null,kind:"teacher"};}
 const s=await cabinetSession(c);
 if(!s)fail("O‘quvchi sessiyasi tugagan",401);
 if(!s.student.group_id)fail("Jamoaviy jang uchun guruhga a’zo bo‘ling",403);
 await rate(c,"team-battle",120,60,s.student.id);
 return {id:String(s.student.id),tenant_id:String(s.student.tenant_id),group_id:String(s.student.group_id),kind:"student"};
}
async function find(c:Ctx,a:Actor,rid:string){
 const b=await first<Battle>(c.env.DB,"SELECT * FROM team_battles WHERE tenant_id=? AND id=? AND (?='teacher' OR group_id IS NULL OR group_id=?)",a.tenant_id,rid,a.kind,a.group_id);
 if(!b)fail("Jang topilmadi",404);
 return b;
}
async function studentCreationEnabled(db:D1Database,tenant:string){
 const s=await first(db,"SELECT student_creation_enabled FROM team_battle_settings WHERE tenant_id=?",tenant);
 return Number(s?.student_creation_enabled??1)===1;
}
const host=(a:Actor,b:Battle)=>a.id===b.host_id&&a.kind===b.host_kind;
function requireHost(a:Actor,b:Battle){if(!host(a,b))fail("Faqat host boshqaradi",403);}
async function members(c:Ctx,b:Battle){
 return rows<Member>(c.env.DB,"SELECT m.*,s.name FROM team_battle_members m JOIN students s ON s.tenant_id=m.tenant_id AND s.id=m.student_id WHERE m.tenant_id=? AND m.battle_id=? ORDER BY m.team,m.joined_ms,m.student_id",b.tenant_id,b.id);
}
async function settle(db:D1Database,b:Battle){
 const t=Date.now();
 if(b.status==="lobby"&&b.expires_ms<=t){await stmt(db,"UPDATE team_battles SET status='cancelled' WHERE tenant_id=? AND id=? AND status='lobby' AND expires_ms<=?",b.tenant_id,b.id,t).run();return;}
 if(b.status!=="running")return;
 // One conditional write checks readiness of settlement and computes the winner
 // using only persisted, server-scored answers and server timestamps.
 await stmt(db,`UPDATE team_battles AS b SET status='completed',completed_ms=?,
 winner=CASE
 WHEN (SELECT COUNT(*) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id AND m.team='red')<>b.team_size OR
      (SELECT COUNT(*) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id AND m.team='blue')<>b.team_size THEN 'draw'
 WHEN (SELECT COALESCE(SUM(CASE WHEN team='red' THEN correct ELSE -correct END),0) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id)>0 THEN 'red'
 WHEN (SELECT COALESCE(SUM(CASE WHEN team='red' THEN correct ELSE -correct END),0) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id)<0 THEN 'blue'
 WHEN (SELECT COALESCE(SUM(correct),0) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id)=0 THEN 'draw'
 WHEN (SELECT SUM(CASE WHEN team='red' THEN 1 ELSE -1 END*(COALESCE(submitted_ms,b.expires_ms)-b.started_ms)) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id)<0 THEN 'red'
 WHEN (SELECT SUM(CASE WHEN team='red' THEN 1 ELSE -1 END*(COALESCE(submitted_ms,b.expires_ms)-b.started_ms)) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id)>0 THEN 'blue' ELSE 'draw' END
 WHERE tenant_id=? AND id=? AND status='running' AND (expires_ms<=? OR NOT EXISTS(SELECT 1 FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id AND m.submitted_ms IS NULL))`,t,b.tenant_id,b.id,t).run();
}
export async function finalizeExpiredTeamBattles(env:Bindings){
 const expired=await rows<Battle>(env.DB,"SELECT * FROM team_battles WHERE status IN ('lobby','running') AND expires_ms<=? ORDER BY expires_ms LIMIT 100",Date.now());
 for(const b of expired)await settle(env.DB,b);
}
async function detail(c:Ctx,a:Actor,b:Battle,fresh=false){
 // Mutations may have changed the row; GET already has the scoped snapshot.
 if(!fresh)b=await find(c,a,b.id);
 let ms=await members(c,b);
 const t=Date.now();
 // Never run the expensive settlement UPDATE while answers are still pending.
 // The conditional SQL remains the final concurrency guard.
 if((b.status==="lobby"&&b.expires_ms<=t)||(b.status==="running"&&(b.expires_ms<=t||ms.every(m=>m.submitted_ms!==null)))){
   await settle(c.env.DB,b);b=await find(c,a,b.id);ms=await members(c,b);
 }
 const me=a.kind==="student"?ms.find(m=>m.student_id===a.id):undefined;
 const show=b.status==="running"&&!!me&&me.submitted_ms===null&&Date.now()>=Number(b.started_ms)&&Date.now()<b.expires_ms;
 const qs=show?(JSON.parse(b.questions_json||"[]") as Question[]).map((q,i)=>({position:i,title:q.title,kind:q.kind,code:q.code,options:q.options})):[];
 const metadata=Object.fromEntries(fields.split(",").map(k=>[k,b[k]]));
 const score=Object.fromEntries((["red","blue"] as const).map(side=>[side,{correct:ms.filter(m=>m.team===side).reduce((n,m)=>n+(m.correct??0),0),submitted:ms.filter(m=>m.team===side&&m.submitted_ms!==null).length}]));
 const best=b.status==="completed"?ms.filter(m=>m.submitted_ms!==null&&(m.correct??0)>0).sort((x,y)=>(y.correct??0)-(x.correct??0)||Number(x.submitted_ms)-Number(y.submitted_ms)||x.student_id.localeCompare(y.student_id)): [];
 const mvp=best.length?best.filter(m=>m.correct===best[0].correct&&m.submitted_ms===best[0].submitted_ms).map(m=>m.student_id):[];
 return c.json({...metadata,server_ms:Date.now(),is_host:host(a,b),my_id:a.kind==="student"?a.id:null,questions:qs,score,mvp,
 members:ms.map(m=>({student_id:m.student_id,name:m.name,team:m.team,ready:!!m.ready,submitted:m.submitted_ms!==null,
 ...(b.status==="completed"?{correct:m.correct??0,answered:m.answered??0,reward_xp:m.reward_xp,reward_coins:m.reward_coins}: {})}))});
}
async function list(c:Ctx,a:Actor){
 const t=Date.now();
 // Opportunistically finalize expired rooms even if no one remains in the lobby.
 const expired=await rows<Battle>(c.env.DB,"SELECT * FROM team_battles WHERE tenant_id=? AND status IN ('lobby','running') AND expires_ms<=? AND (?='teacher' OR group_id IS NULL OR group_id=?) LIMIT 30",a.tenant_id,t,a.kind,a.group_id);
 for(const b of expired)await settle(c.env.DB,b);
 const items=await rows(c.env.DB,`SELECT ${fields},(SELECT COUNT(*) FROM team_battle_members m WHERE m.tenant_id=team_battles.tenant_id AND m.battle_id=team_battles.id) member_count FROM team_battles WHERE tenant_id=? AND (?='teacher' OR group_id IS NULL OR group_id=?) ORDER BY CASE WHEN status IN ('lobby','running') THEN 0 ELSE 1 END,created_ms DESC LIMIT 40`,a.tenant_id,a.kind,a.group_id);
 return c.json({items,student_creation_enabled:await studentCreationEnabled(c.env.DB,a.tenant_id)});
}
async function invitees(c:Ctx,a:Actor,b:Battle){
 requireHost(a,b);
 if(b.status!=="lobby"||b.expires_ms<=Date.now())fail("Lobby faol emas",409);
 const items=await rows(c.env.DB,`SELECT s.id,s.name,g.name group_name,
 CASE WHEN m.student_id IS NOT NULL THEN 'joined' WHEN i.declined_ms IS NOT NULL THEN 'declined' WHEN i.student_id IS NOT NULL THEN 'invited' ELSE 'available' END status
 FROM students s JOIN groups g ON g.tenant_id=s.tenant_id AND g.id=s.group_id
 LEFT JOIN team_battle_invites i ON i.tenant_id=s.tenant_id AND i.student_id=s.id AND i.battle_id=?
 LEFT JOIN team_battle_members m ON m.tenant_id=s.tenant_id AND m.student_id=s.id AND m.battle_id=?
 WHERE s.tenant_id=? AND s.status='active' AND (? IS NULL OR s.group_id=?) AND (?='teacher' OR s.id<>?) ORDER BY g.name,s.name,s.id LIMIT 2500`,b.id,b.id,a.tenant_id,b.group_id,b.group_id,a.kind,a.id);
 return c.json({items});
}
async function inviteStudent(c:Ctx,a:Actor,b:Battle){
 requireHost(a,b);await rate(c,"team-battle-invite",45,60,a.id);
 const d=await body(c,z.object({student_id:ID}).strict()),t=Date.now();
 const r=await stmt(c.env.DB,`INSERT INTO team_battle_invites(tenant_id,battle_id,student_id,created_ms)
 SELECT b.tenant_id,b.id,s.id,? FROM team_battles b JOIN students s ON s.tenant_id=b.tenant_id
 WHERE b.tenant_id=? AND b.id=? AND b.status='lobby' AND b.expires_ms>? AND s.id=? AND s.status='active' AND s.group_id IS NOT NULL
 AND (b.group_id IS NULL OR s.group_id=b.group_id) AND (b.host_kind='teacher' OR s.id<>b.host_id)
 AND (SELECT COUNT(*) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id)<b.team_size*2
 AND NOT EXISTS(SELECT 1 FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id AND m.student_id=s.id)
 ON CONFLICT(tenant_id,battle_id,student_id) DO NOTHING`,t,a.tenant_id,b.id,t,d.student_id).run();
 if(r.meta.changes!==1)fail("Taklif mavjud yoki o‘quvchi/lobby mos emas",409);
 return c.json({ok:true},201);
}
async function declineInvite(c:Ctx,a:Actor,b:Battle){
 await body(c,empty);
 const r=await stmt(c.env.DB,"UPDATE team_battle_invites SET declined_ms=? WHERE tenant_id=? AND battle_id=? AND student_id=? AND declined_ms IS NULL",Date.now(),a.tenant_id,b.id,a.id).run();
 if(r.meta.changes!==1)fail("Taklif topilmadi",404);
 return c.json({ok:true});
}
async function create(c:Ctx,a:Actor){
 await rate(c,"team-battle-create",5,600,a.id);
 const d=await body(c,createSchema);
 if(a.kind==="student"&&!await studentCreationEnabled(c.env.DB,a.tenant_id))fail("O‘quvchilar uchun jang yaratish o‘chirilgan",403);
 if(!d.subject&&d.topic)fail("Mavzu uchun fan tanlang",422);
 if(a.kind==="student"&&(d.team_size>10||d.xp_pool||d.coin_pool||d.loser_xp||d.loser_coins))fail("Maxsus sovrinlarni faqat o‘qituvchi belgilaydi",403);
 if(a.kind==="student"&&d.group_id&&d.group_id!==a.group_id)fail("Guruhga ruxsat yo‘q",403);
 if(d.group_id&&!await first(c.env.DB,"SELECT id FROM groups WHERE tenant_id=? AND id=?",a.tenant_id,d.group_id))fail("Guruh topilmadi",404);
 if(a.kind==="teacher"&&(!d.xp_pool&&!d.coin_pool||d.xp_pool%d.team_size||d.coin_pool%d.team_size||(!d.xp_pool&&d.loser_xp)||(!d.coin_pool&&d.loser_coins)||d.xp_pool/d.team_size<d.loser_xp||d.coin_pool/d.team_size<d.loser_coins))fail("Mukofot jamoa a’zolariga teng bo‘linishi va mag‘lub mukofotidan kam bo‘lmasligi kerak",422);
 const count=await first(c.env.DB,`SELECT COUNT(DISTINCT content_json) n FROM (${combined}) WHERE ${filter}`,a.tenant_id,d.subject,d.subject,d.topic,d.topic,d.difficulty,d.difficulty);
 if(Number(count?.n||0)<d.question_count)fail("Yetarli tasdiqlangan savol yo‘q",422);
 const rid=id(),ts=Date.now();
 const insert=stmt(c.env.DB,`INSERT INTO team_battles(id,tenant_id,group_id,host_id,host_kind,title,team_size,question_count,subject,topic,difficulty,xp_pool,coin_pool,loser_xp,loser_coins,created_ms,expires_ms)
 SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM team_battles WHERE tenant_id=? AND host_id=? AND host_kind=? AND status IN ('lobby','running') AND expires_ms>?)
 AND (?='teacher' OR COALESCE((SELECT student_creation_enabled FROM team_battle_settings WHERE tenant_id=?),1)=1)
 AND (?='teacher' OR NOT EXISTS(SELECT 1 FROM student_duels d WHERE d.tenant_id=? AND (d.left_id=? OR d.right_id=?) AND d.status IN ('invited','ready','running') AND d.expires_ms>?))
 AND (?='teacher' OR NOT EXISTS(SELECT 1 FROM team_battle_members m JOIN team_battles b ON b.tenant_id=m.tenant_id AND b.id=m.battle_id WHERE m.tenant_id=? AND m.student_id=? AND b.status IN ('lobby','running') AND b.expires_ms>?))`,
 rid,a.tenant_id,d.group_id,a.id,a.kind,d.title,d.team_size,d.question_count,d.subject,d.topic,d.difficulty,d.xp_pool,d.coin_pool,d.loser_xp,d.loser_coins,ts,ts+1800000,a.tenant_id,a.id,a.kind,ts,a.kind,a.tenant_id,a.kind,a.tenant_id,a.id,a.id,ts,a.kind,a.tenant_id,a.id,ts);
 const result=a.kind==="teacher"?[await insert.run()]:await c.env.DB.batch([insert,stmt(c.env.DB,"INSERT INTO team_battle_members(tenant_id,battle_id,student_id,team,joined_ms) SELECT tenant_id,id,?,'red',? FROM team_battles WHERE tenant_id=? AND id=?",a.id,ts,a.tenant_id,rid)]);
 if(result[0].meta.changes!==1)fail("Faol jang mavjud",409);
 return c.json({id:rid},201);
}
async function join(c:Ctx,a:Actor,b:Battle){
 const d=await body(c,z.object({team}).strict()),t=Date.now();
 const result=await stmt(c.env.DB,`INSERT INTO team_battle_members(tenant_id,battle_id,student_id,team,joined_ms)
 SELECT b.tenant_id,b.id,?,?,? FROM team_battles b WHERE b.tenant_id=? AND b.id=? AND b.status='lobby' AND b.expires_ms>?
 AND (b.group_id IS NULL OR b.group_id=?) AND (SELECT COUNT(*) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id AND m.team=? AND m.student_id<>?)<b.team_size
 AND NOT EXISTS(SELECT 1 FROM team_battle_members m JOIN team_battles x ON x.tenant_id=m.tenant_id AND x.id=m.battle_id WHERE m.tenant_id=b.tenant_id AND m.student_id=? AND m.battle_id<>b.id AND x.status IN ('lobby','running') AND x.expires_ms>?)
 AND NOT EXISTS(SELECT 1 FROM student_duels d WHERE d.tenant_id=b.tenant_id AND (d.left_id=? OR d.right_id=?) AND d.status IN ('invited','ready','running') AND d.expires_ms>?)
 ON CONFLICT(tenant_id,battle_id,student_id) DO UPDATE SET team=excluded.team,ready=CASE WHEN team_battle_members.team=excluded.team THEN team_battle_members.ready ELSE 0 END`,a.id,d.team,t,a.tenant_id,b.id,t,a.group_id,d.team,a.id,a.id,t,a.id,a.id,t).run();
 if(result.meta.changes!==1)fail("Jamoa to‘lgan yoki boshqa faol jang mavjud",409);
 return detail(c,a,b);
}
async function ready(c:Ctx,a:Actor,b:Battle){
 const d=await body(c,z.object({ready:z.boolean()}).strict());
 const r=await stmt(c.env.DB,"UPDATE team_battle_members SET ready=? WHERE tenant_id=? AND battle_id=? AND student_id=? AND EXISTS(SELECT 1 FROM team_battles b WHERE b.tenant_id=? AND b.id=? AND b.status='lobby' AND b.expires_ms>?)",d.ready?1:0,a.tenant_id,b.id,a.id,a.tenant_id,b.id,Date.now()).run();
 if(r.meta.changes!==1)fail("Lobby faol emas",409);
 return detail(c,a,b);
}
async function start(c:Ctx,a:Actor,b:Battle){
 requireHost(a,b);await body(c,empty);
 const candidates=await rows(c.env.DB,`SELECT content_json FROM (${combined}) WHERE ${filter} GROUP BY content_json ORDER BY RANDOM() LIMIT 90`,a.tenant_id,b.subject,b.subject,b.topic,b.topic,b.difficulty,b.difficulty);
 const questions:Question[]=[];
 for(const row of candidates){try{const p=questionSchema.safeParse(JSON.parse(row.content_json));if(p.success)questions.push(p.data);}catch{/* malformed historical rows */}if(questions.length===b.question_count)break;}
 if(questions.length!==b.question_count)fail("Yetarli savol qolmagan",422);
 const ts=Date.now(),start=ts+4000;
 const r=await stmt(c.env.DB,`UPDATE team_battles AS b SET status='running',started_ms=?,expires_ms=?,questions_json=? WHERE tenant_id=? AND id=? AND status='lobby' AND expires_ms>?
 AND (SELECT COUNT(*) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id AND m.team='red')=b.team_size
 AND (SELECT COUNT(*) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id AND m.team='blue')=b.team_size
 AND NOT EXISTS(SELECT 1 FROM team_battle_members m LEFT JOIN students s ON s.tenant_id=m.tenant_id AND s.id=m.student_id WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id AND (m.ready=0 OR s.id IS NULL OR s.status<>'active' OR s.group_id IS NULL OR (b.group_id IS NOT NULL AND s.group_id<>b.group_id)))
 AND (host_kind='teacher' OR EXISTS(SELECT 1 FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id AND m.student_id=b.host_id))`,start,start+duration(b.question_count),json(questions),a.tenant_id,b.id,ts).run();
 if(r.meta.changes!==1)fail("Ikkala jamoa to‘liq va barcha o‘quvchilar tayyor bo‘lishi kerak",409);
 return detail(c,a,b);
}
async function submit(c:Ctx,a:Actor,b:Battle){
 const received=Date.now(),d=await body(c,z.object({answers:z.array(z.array(z.string().max(32)).max(8)).min(5).max(30)}).strict());
 if(!await first(c.env.DB,"SELECT student_id FROM team_battle_members WHERE tenant_id=? AND battle_id=? AND student_id=?",a.tenant_id,b.id,a.id))fail("Siz ushbu jang ishtirokchisi emassiz",403);
 if(b.status==="completed")return detail(c,a,b);
 if(b.status!=="running"||received<Number(b.started_ms)||received>=b.expires_ms)fail("Jang faol emas",409);
 const qs=JSON.parse(b.questions_json||"[]") as Question[];
 if(d.answers.length!==qs.length)fail("Javoblar soni noto‘g‘ri",422);
 let correct=0,answered=0;
 for(let i=0;i<qs.length;i++){const q=qs[i],s=d.answers[i];if(new Set(s).size!==s.length||s.some(x=>!q.options.some(o=>o.id===x))||(q.kind!=="multiple"&&s.length>1))fail("Javob varianti noto‘g‘ri",422);if(s.length)answered++;if(s.length===q.correct.length&&s.every(x=>q.correct.includes(x)))correct++;}
 const r=await stmt(c.env.DB,`UPDATE team_battle_members SET correct=?,answered=?,submitted_ms=? WHERE tenant_id=? AND battle_id=? AND student_id=? AND submitted_ms IS NULL
 AND EXISTS(SELECT 1 FROM team_battles b JOIN students s ON s.tenant_id=b.tenant_id AND s.id=team_battle_members.student_id WHERE b.tenant_id=? AND b.id=? AND b.status='running' AND b.started_ms<=? AND b.expires_ms>? AND s.status='active' AND s.group_id IS NOT NULL AND (b.group_id IS NULL OR s.group_id=b.group_id))`,correct,answered,received,a.tenant_id,b.id,a.id,a.tenant_id,b.id,received,received).run();
 if(r.meta.changes!==1&&!await first(c.env.DB,"SELECT student_id FROM team_battle_members WHERE tenant_id=? AND battle_id=? AND student_id=? AND submitted_ms IS NOT NULL",a.tenant_id,b.id,a.id))fail("Javob qabul qilinmadi",409);
 return detail(c,a,b);
}
async function leave(c:Ctx,a:Actor,b:Battle){
 await body(c,empty);if(host(a,b))fail("Host jangni bekor qilishi kerak",409);
 const r=await stmt(c.env.DB,"DELETE FROM team_battle_members WHERE tenant_id=? AND battle_id=? AND student_id=? AND EXISTS(SELECT 1 FROM team_battles WHERE tenant_id=? AND id=? AND status='lobby')",a.tenant_id,b.id,a.id,a.tenant_id,b.id).run();
 if(r.meta.changes!==1)fail("Lobby faol emas",409);return detail(c,a,b);
}
async function cancel(c:Ctx,a:Actor,b:Battle){
 requireHost(a,b);await body(c,empty);
 const r=await stmt(c.env.DB,"UPDATE team_battles SET status='cancelled' WHERE tenant_id=? AND id=? AND status='lobby'",a.tenant_id,b.id).run();
 if(r.meta.changes!==1)fail("Boshlangan jangni bekor qilib bo‘lmaydi",409);return detail(c,a,b);
}
teamBattleTeacher.get("/settings",async c=>{const a=await actor(c,true);return c.json({student_creation_enabled:await studentCreationEnabled(c.env.DB,a.tenant_id)});});
teamBattleTeacher.post("/settings",async c=>{const a=await actor(c,true),d=await body(c,z.object({student_creation_enabled:z.boolean()}).strict());await stmt(c.env.DB,"INSERT INTO team_battle_settings(tenant_id,student_creation_enabled) VALUES(?,?) ON CONFLICT(tenant_id) DO UPDATE SET student_creation_enabled=excluded.student_creation_enabled",a.tenant_id,d.student_creation_enabled?1:0).run();return c.json(d);});
for(const [router,isTeacher] of [[teamBattleStudent,false],[teamBattleTeacher,true]] as const){
 router.get("/",async c=>list(c,await actor(c,isTeacher)));
 router.post("/",async c=>create(c,await actor(c,isTeacher)));
 router.get("/:id",async c=>{const a=await actor(c,isTeacher);return detail(c,a,await find(c,a,ID.parse(c.req.param("id"))),true);});
 router.get("/:id/invitees",async c=>{const a=await actor(c,isTeacher);return invitees(c,a,await find(c,a,ID.parse(c.req.param("id"))));});
 router.post("/:id/invite",async c=>{const a=await actor(c,isTeacher);return inviteStudent(c,a,await find(c,a,ID.parse(c.req.param("id"))));});
 router.post("/:id/start",async c=>{const a=await actor(c,isTeacher);return start(c,a,await find(c,a,ID.parse(c.req.param("id"))));});
 router.post("/:id/cancel",async c=>{const a=await actor(c,isTeacher);return cancel(c,a,await find(c,a,ID.parse(c.req.param("id"))));});
}
teamBattleStudent.post("/:id/decline-invite",async c=>{const a=await actor(c,false);return declineInvite(c,a,await find(c,a,ID.parse(c.req.param("id"))));});
teamBattleStudent.post("/:id/join",async c=>{const a=await actor(c,false);return join(c,a,await find(c,a,ID.parse(c.req.param("id"))));});
teamBattleStudent.post("/:id/ready",async c=>{const a=await actor(c,false);return ready(c,a,await find(c,a,ID.parse(c.req.param("id"))));});
teamBattleStudent.post("/:id/leave",async c=>{const a=await actor(c,false);return leave(c,a,await find(c,a,ID.parse(c.req.param("id"))));});
teamBattleStudent.post("/:id/submit",async c=>{const a=await actor(c,false);return submit(c,a,await find(c,a,ID.parse(c.req.param("id"))));});
