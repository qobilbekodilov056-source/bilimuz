import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, Ctx } from './types';
import { body, digest, equal, fail, first, now, rate, rows, stmt, token } from './core';
import { cabinetSession } from './student-cabinet';
import { groupLadder } from './student-ladder';
import { mountAcademyFinance } from './academy-finance';
import { mountAcademyRecovery } from './academy-recovery';
import { pairedDaily } from './academy-concepts';
import { mountAcademyDuel } from './academy-duel';
import { questionSchema } from '../../packages/shared/schema';

export const academyBridge = new Hono<AppEnv>();
export const academyStudent = new Hono<AppEnv>();
const telegram = z.string().regex(/^[1-9][0-9]{0,18}$/);
const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const today = () => new Date(Date.now()+5*3600000).toISOString().slice(0,10);
const hour = () => new Date(Date.now()+5*3600000).getUTCHours();
const hours = [8,11,14,17] as const;
const reviewHour = (c:Ctx) => Number(c.env.ACADEMY_REVIEW_HOUR || '18');
function config(c:Ctx) {
  const t=c.env.ACADEMY_TENANT_ID, secret=c.env.ACADEMY_BRIDGE_SECRET, username=c.env.ACADEMY_BOT_USERNAME;
  if (!t || !secret || secret.length<32 || !username || !/^[A-Za-z0-9_]{5,32}$/.test(username)) fail('Academy bot hali sozlanmagan',503);
  if (!Number.isInteger(reviewHour(c)) || reviewHour(c)<18 || reviewHour(c)>22) fail('Viktorina vaqti noto‘g‘ri',503);
  return {t,secret,username};
}
academyBridge.use('*', async(c,next)=>{
  const {secret}=config(c);
  const h=c.req.header('authorization')||'';
  if (!h.startsWith('Bearer ') || !(await equal(h.slice(7),secret))) fail('Bot ruxsati tasdiqlanmadi',403);
  await next();
});
mountAcademyRecovery(academyBridge);
mountAcademyFinance(academyBridge);
mountAcademyDuel(academyBridge);
async function student(c:Ctx){
  const {t}=config(c), s=await cabinetSession(c);
  if (!s || s.student.tenant_id!==t) fail('O‘quvchi sessiyasi tasdiqlanmadi',401);
  return s.student;
}
academyStudent.get('/status',async c=>{
  if (!c.env.ACADEMY_BRIDGE_SECRET || !c.env.ACADEMY_TENANT_ID || !c.env.ACADEMY_BOT_USERNAME) return c.json({enabled:false,linked:false});
  const s=await student(c);
  const link=await first(c.env.DB,'SELECT linked_at FROM academy_telegram_links WHERE tenant_id=? AND student_id=?',s.tenant_id,s.id);
  const {username}=config(c);
  return c.json({enabled:true,linked:!!link,bot_url:`https://t.me/${username}?start=quiz`});
});
academyStudent.post('/link',async c=>{
  const s=await student(c); const {username}=config(c);
  await rate(c,'academy-link',4,300,String(s.id));
  const previous=await first(c.env.DB,'SELECT student_id FROM academy_telegram_links WHERE tenant_id=? AND student_id=?',s.tenant_id,s.id);
  if(previous)fail('Telegram allaqachon ulangan. Avval uzing.',409);
  const code=token(24), expires=now()+300;
  await stmt(c.env.DB,`INSERT INTO academy_telegram_codes(tenant_id,student_id,token_hash,expires_at) VALUES(?,?,?,?) ON CONFLICT(tenant_id,student_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at`,s.tenant_id,s.id,await digest(code),expires).run();
  return c.json({url:`https://t.me/${username}?start=link_${code}`,expires_at:expires});
});
academyStudent.post('/unlink',async c=>{
  const s=await student(c);
  await c.env.DB.batch([stmt(c.env.DB,'DELETE FROM academy_telegram_links WHERE tenant_id=? AND student_id=?',s.tenant_id,s.id),stmt(c.env.DB,'DELETE FROM academy_telegram_codes WHERE tenant_id=? AND student_id=?',s.tenant_id,s.id)]);
  return c.json({ok:true});
});
const linkQuery=`SELECT l.student_id,s.group_id FROM academy_telegram_links l JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=s.tenant_id WHERE l.tenant_id=? AND l.telegram_id=? AND s.status='active' AND t.status='active'`;
async function linked(c:Ctx,tid:string,tg:string){const s=await first(c.env.DB,linkQuery,tid,tg);if(!s)fail('BilimUZ akkauntini avval bog‘lang',401);return s;}
academyBridge.post('/link',async c=>{
  const {t}=config(c),v=await body(c,z.object({telegram_id:telegram,code:z.string().regex(/^[A-Za-z0-9_-]{32}$/)}).strict());
  const hash=await digest(v.code);
  const [ins]=await c.env.DB.batch([stmt(c.env.DB,`INSERT INTO academy_telegram_links(tenant_id,student_id,telegram_id,linked_at) SELECT c.tenant_id,c.student_id,?,? FROM academy_telegram_codes c JOIN students s ON s.tenant_id=c.tenant_id AND s.id=c.student_id JOIN tenants t ON t.id=s.tenant_id WHERE c.tenant_id=? AND c.token_hash=? AND c.expires_at>=? AND s.status='active' AND t.status='active' ON CONFLICT DO NOTHING`,v.telegram_id,now(),t,hash,now()),stmt(c.env.DB,`DELETE FROM academy_telegram_codes WHERE tenant_id=? AND token_hash=? AND EXISTS(SELECT 1 FROM academy_telegram_links l WHERE l.tenant_id=academy_telegram_codes.tenant_id AND l.student_id=academy_telegram_codes.student_id AND l.telegram_id=?)`,t,hash,v.telegram_id)]);
  if(!ins.meta.changes)fail('Kod eskirgan yoki akkaunt band. Saytdan yangi havola oling.',409);
  return c.json({ok:true});
});
academyBridge.post('/unlink',async c=>{
  const {t}=config(c),v=await body(c,z.object({telegram_id:telegram}).strict());
  await stmt(c.env.DB,'DELETE FROM academy_telegram_links WHERE tenant_id=? AND telegram_id=?',t,v.telegram_id).run();return c.json({ok:true});
});
const alias = async(t:string,id:string)=>'O‘quvchi-'+(await digest(`academy:${t}:${id}`)).slice(0,6).toUpperCase();
const rosterSql=`SELECT s.id,s.name,pt.due_date,pt.amount_uzs,pt.discount_uzs,pt.paid_uzs,pt.exempt FROM students s LEFT JOIN parent_tuition pt ON pt.tenant_id=s.tenant_id AND pt.student_id=s.id AND pt.billing_month=? WHERE s.tenant_id=? AND s.status='active'`;
function tuition(r:Record<string,any>){const amount=r.amount_uzs==null?null:Math.max(0,Number(r.amount_uzs)-Number(r.discount_uzs));return {due:r.due_date||null,status:amount===null?'not_set':r.exempt||Number(r.paid_uzs)>=amount?'paid':Number(r.paid_uzs)>0?'partial':'unpaid',balance:amount===null?null:r.exempt?0:Math.max(0,amount-Number(r.paid_uzs))};}
academyBridge.post('/me',async c=>{
  const {t}=config(c),v=await body(c,z.object({telegram_id:telegram}).strict());const st=await linked(c,t,v.telegram_id);
  const studentId=String(st.student_id);
  const [as,pay]=await Promise.all([rows(c.env.DB,`SELECT a.id,a.title,a.due_at,COALESCE(sub.status,'pending') status FROM assignments a LEFT JOIN assignment_submissions sub ON sub.tenant_id=a.tenant_id AND sub.assignment_id=a.id AND sub.student_id=? WHERE a.tenant_id=? AND a.status='active' AND (a.group_id IS NULL OR a.group_id=?) AND (a.target_student_id IS NULL OR a.target_student_id=?) ORDER BY a.created_at DESC LIMIT 25`,studentId,t,st.group_id,studentId),first(c.env.DB,rosterSql+' AND s.id=?',today().slice(0,7),t,studentId)]);
  return c.json({alias:await alias(t,studentId),assignments:as,payment:pay?tuition(pay):null,cabinet_url:c.env.APP_ORIGIN+'/student?tab=hw'});
});
academyBridge.post('/ranking',async c=>{
  const {t}=config(c);const result=await groupLadder(c,{id:'',tenant_id:t,group_id:null},true);
  return c.json({items:await Promise.all(result.map(async r=>({alias:await alias(t,String(r.id)),name:String(r.name??'').trim().split(/\s+/).slice(0,2).join(' '),rank:r.rank,xp:r.xp}))),updated_at:now()});
});
// Daily earned event XP, distinct from aggregate attendance/test averages.
academyBridge.post('/daily-honors',async c=>{
  const {t}=config(c),v=await body(c,z.object({day:dayString}).strict());
  const start=Date.parse(v.day+'T00:00:00+05:00')/1000;
  if(!Number.isFinite(start)||new Date((start+18000)*1000).toISOString().slice(0,10)!==v.day||v.day>today())fail('Sana noto‘g‘ri',400);
  const end=Math.min(now()+1,start+(reviewHour(c)+1)*3600);
  const q=await rows(c.env.DB,`WITH ledger_earned AS (
    SELECT student_id,points xp FROM lesson_points WHERE tenant_id=?1 AND revoked_at IS NULL AND created_at>=?2 AND created_at<?3
    UNION ALL SELECT student_id,xp FROM game_reward_ledger WHERE tenant_id=?1 AND created_at>=?2 AND created_at<?3
    UNION ALL SELECT student_id,xp FROM duel_reward_ledger WHERE tenant_id=?1 AND created_at>=?2 AND created_at<?3
    UNION ALL SELECT m.student_id,m.reward_xp FROM team_battle_members m JOIN team_battles b ON b.tenant_id=m.tenant_id AND b.id=m.battle_id WHERE m.tenant_id=?1 AND b.status='completed' AND b.completed_ms>=?2*1000 AND b.completed_ms<?3*1000
  ), education_earned AS (
    SELECT student_id,10+ROUND(percentage*0.5) xp FROM student_practice_results WHERE tenant_id=?1 AND submitted_at>=?2 AND submitted_at<?3
    UNION ALL SELECT student_id,10 FROM attempts WHERE tenant_id=?1 AND status='submitted' AND submitted_at>=?2 AND submitted_at<?3
    UNION ALL SELECT student_id,30 FROM assignment_submissions WHERE tenant_id=?1 AND submitted_at>=?2 AND submitted_at<?3
    UNION ALL SELECT s.student_id,ROUND(30.0*MIN(1.0,MAX(0.0,s.score*1.0/a.max_score))) FROM assignment_submissions s JOIN assignments a ON a.id=s.assignment_id AND a.tenant_id=s.tenant_id WHERE s.tenant_id=?1 AND s.status='graded' AND s.score IS NOT NULL AND a.max_score>0 AND s.graded_at>=?2 AND s.graded_at<?3
  ), earned AS (SELECT student_id,xp FROM ledger_earned UNION ALL SELECT student_id,xp FROM education_earned), sums AS (SELECT student_id,SUM(xp) xp FROM earned GROUP BY student_id HAVING SUM(xp)>0)
  SELECT s.id,s.name,sums.xp FROM sums JOIN students s ON s.id=sums.student_id AND s.tenant_id=?1 AND s.status='active' ORDER BY sums.xp DESC,s.id ASC`,t,start,end);
  return c.json({day:v.day,cutoff:end,items:await Promise.all(q.map(async(r,i)=>({alias:await alias(t,String(r.id)),name:String(r.name??'').trim().split(/\s+/).slice(0,2).join(' '),rank:i+1,xp:Number(r.xp)})))});
});
academyBridge.post('/payments',async c=>{
  const {t}=config(c),list=await rows(c.env.DB,rosterSql,today().slice(0,7),t);
  const summary={total:list.length,paid:0,partial:0,unpaid:0,not_set:0};
  for(const r of list){const status=tuition(r).status as keyof Omit<typeof summary,'total'>;summary[status]++;}
  return c.json({month:today().slice(0,7),...summary});
});
academyBridge.post('/admin-payments',async c=>{
 const {t}=config(c),list=await rows(c.env.DB,rosterSql,today().slice(0,7),t);
 return c.json({month:today().slice(0,7),items:list.map(r=>({name:r.name,...tuition(r)}))});
});
academyBridge.post('/assignments',async c=>{
  const {t}=config(c),v=await body(c,z.object({since:z.number().int().min(0)}).strict());
  const items=await rows(c.env.DB,`SELECT a.id,a.title,a.due_at,a.status,a.updated_at,g.name group_name FROM assignments a LEFT JOIN groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id WHERE a.tenant_id=? AND a.target_student_id IS NULL AND a.updated_at>=? AND a.status IN('active','closed','archived') ORDER BY a.updated_at,a.id LIMIT 100`,t,Math.max(v.since,now()-86400*7));
  return c.json({items});
});
// Only approved, version-matched local practice questions; never protected exam questions.
async function getDaily(c:Ctx,t:string,day:string){
  const paired=await pairedDaily(c,t,day);if(paired)return paired;
  let saved=await rows(c.env.DB,'SELECT slot,source_id,content_json FROM academy_daily_questions WHERE tenant_id=? AND day=? ORDER BY slot',t,day);
  if(saved.length)return saved;
  const eligible=await rows(c.env.DB,`SELECT q.id,q.content_json FROM questions q JOIN duel_question_permissions p ON p.tenant_id=q.tenant_id AND p.question_id=q.id AND p.version=q.content_version WHERE q.tenant_id=? AND q.archived=0 AND q.kind IN ('single','truefalse') AND NOT EXISTS(SELECT 1 FROM card_questions cq JOIN question_versions v ON v.tenant_id=cq.tenant_id AND v.id=cq.question_version_id WHERE v.tenant_id=q.tenant_id AND v.question_id=q.id) AND NOT EXISTS(SELECT 1 FROM academy_daily_questions d WHERE d.tenant_id=q.tenant_id AND d.source_id=q.id AND d.day>=date(?,'-7 days')) ORDER BY q.updated_at DESC,q.id LIMIT 80`,t,day);
  const candidates=eligible.flatMap(r=>{try{const p=questionSchema.safeParse(JSON.parse(r.content_json));return p.success&&!p.data.image_url&&p.data.title.length<=1000&&p.data.options.every(o=>o.text.length<=120)?[{id:r.id,q:p.data}]:[];}catch{return [];}});
  // Stable day-specific shuffle, then persist immutable snapshots.
  const ordered=await Promise.all(candidates.map(async x=>({...x,key:await digest(day+':'+x.id)})));
  ordered.sort((a,b)=>a.key.localeCompare(b.key));
  if(ordered.length<4)fail('Bugungi 4 ta tasdiqlangan amaliy savol yetarli emas',409);
  await c.env.DB.batch(ordered.slice(0,4).map((x,i)=>stmt(c.env.DB,'INSERT OR IGNORE INTO academy_daily_questions(tenant_id,day,slot,source_id,content_json) VALUES(?,?,?,?,?)',t,day,i,x.id,JSON.stringify(x.q))));
  saved=await rows(c.env.DB,'SELECT slot,source_id,content_json FROM academy_daily_questions WHERE tenant_id=? AND day=? ORDER BY slot',t,day);
  if(saved.length!==4)fail('Kunlik savollar tayyor emas',503);
  return saved;
}
academyBridge.post('/questions',async c=>{
  const {t}=config(c),v=await body(c,z.object({phase:z.enum(['daily','review']),slot:z.number().int().min(0).max(3).optional()}).strict());
  if(v.phase==='daily'&&(v.slot===undefined||hour()<hours[v.slot]))fail('Savol hali ochilmagan',409);
  if(v.phase==='review'&&hour()<reviewHour(c))fail('Takrorlash hali ochilmagan',409);
  const list=await getDaily(c,t,today());
  const result=list.filter(q=>v.phase==='review'||q.slot===v.slot).map(r=>{const q=questionSchema.parse(JSON.parse(r.content_json));return {slot:r.slot,title:q.title,options:q.options,topic:q.topic,phase:v.phase,day:today()};});
  return c.json({items:result});
});
academyBridge.post('/answer',async c=>{
  const {t}=config(c),v=await body(c,z.object({telegram_id:telegram,day:dayString,slot:z.number().int().min(0).max(3),phase:z.enum(['daily','review']),option_id:z.string().regex(/^[A-Za-z0-9_-]{1,32}$/)}).strict());
  const st=await linked(c,t,v.telegram_id);
  if(!st.group_id||v.day!==today()||(v.phase==='daily'&&(hour()<hours[v.slot]||hour()>=reviewHour(c)))||(v.phase==='review'&&(hour()<reviewHour(c)||hour()>=reviewHour(c)+1)))fail('Savol vaqti tugagan yoki hali boshlanmagan',409);
  const rec=await first(c.env.DB,'SELECT content_json FROM academy_daily_questions WHERE tenant_id=? AND day=? AND slot=?',t,v.day,v.slot);
  if(!rec)fail('Savol topilmadi',404);
  const q=questionSchema.parse(JSON.parse(rec.content_json));if(!q.options.some(o=>o.id===v.option_id))fail('Variant noto‘g‘ri',422);
  const correct=q.correct.includes(v.option_id),xp=correct?(v.phase==='daily'?10:5):0;
  const key='academy-'+await digest([t,st.student_id,v.day,v.slot,v.phase].join(':'));
  const query=stmt(c.env.DB,`INSERT OR IGNORE INTO academy_quiz_answers(tenant_id,student_id,day,slot,phase,option_id,correct,xp,awarded_at) VALUES(?,?,?,?,?,?,?,?,?)`,t,st.student_id,v.day,v.slot,v.phase,v.option_id,correct?1:0,xp,now());
  const [result]=await c.env.DB.batch([query,stmt(c.env.DB,`INSERT OR IGNORE INTO lesson_points(tenant_id,id,student_id,group_id,lesson_date,points,topic,reason,actor_id,created_at) SELECT a.tenant_id,?,a.student_id,s.group_id,a.day,a.xp,'Telegram viktorina',?, 'academy-telegram',a.awarded_at FROM academy_quiz_answers a JOIN students s ON s.tenant_id=a.tenant_id AND s.id=a.student_id WHERE a.tenant_id=? AND a.student_id=? AND a.day=? AND a.slot=? AND a.phase=? AND a.xp>0 AND s.status='active' AND s.group_id IS NOT NULL`,key,v.phase==='review'?'Kunlik takrorlash':'Kunlik savol',t,st.student_id,v.day,v.slot,v.phase)]);
  if(!result.meta.changes)return c.json({accepted:false,reason:'already_answered'});
  // No correctness clue before the review is closed; prevents group answer leakage.
  return c.json({accepted:true});
});
