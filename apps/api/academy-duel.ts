import type { Hono } from 'hono';
import type { AppEnv,Ctx } from './types';
import { z } from 'zod';
import { body,fail,first,rows,stmt,digest } from './core';
import { questionSchema } from '../../packages/shared/schema';
const tg=z.string().regex(/^[1-9][0-9]{0,18}$/);
const match=z.string().uuid();
const day=()=>new Date(Date.now()+5*3600000).toISOString().slice(0,10);
const playerQuery=`SELECT s.id,s.name,s.group_id FROM academy_telegram_links l JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=s.tenant_id WHERE l.tenant_id=? AND l.telegram_id=? AND s.status='active' AND s.group_id IS NOT NULL AND t.status='active'`;
async function player(c:Ctx,t:string,id:string){const p=await first(c.env.DB,playerQuery,t,id);if(!p)fail('BilimUZ akkauntini ulang',401);return p;}
const display=(s:unknown)=>String(s??'').trim().split(/\s+/).slice(0,2).join(' ');
const publicQ=(q:any)=>({title:q.title,options:q.options,topic:q.topic,correct:q.correct});
function eligible(raw:string){try{const x=questionSchema.safeParse(JSON.parse(raw));if(!x.success)return null;const q=x.data;return !q.image_url&&!q.code&&['single','truefalse'].includes(q.kind)&&q.correct.length===1&&q.title.length<=750&&q.options.length>=2&&q.options.length<=6&&q.options.every(o=>o.text.length<=100)?q:null;}catch{return null;}}
async function pool(c:Ctx,t:string){
 // Only previous shared daily reviews, already released to all groups.
 // Never expose future scheduled questions or live examinations.
 const rec=await rows(c.env.DB,`SELECT source_id,content_json FROM academy_daily_questions WHERE tenant_id=? AND day<? ORDER BY day DESC,slot LIMIT 160`,t,day());
 // Explicitly teacher-approved non-exam, version-matched practice questions are also eligible.
 // Avoid scans of the complete private question bank, and never reuse scheduled questions.
 const approved=await rows(c.env.DB,`SELECT q.id source_id,q.content_json FROM duel_question_permissions p JOIN questions q ON q.tenant_id=p.tenant_id AND q.id=p.question_id AND q.content_version=p.version WHERE p.tenant_id=? AND q.archived=0 AND q.kind IN ('single','truefalse') AND NOT EXISTS(SELECT 1 FROM academy_daily_questions a WHERE a.tenant_id=q.tenant_id AND a.source_id=q.id AND a.day>=?) AND NOT EXISTS(SELECT 1 FROM question_versions v JOIN card_questions cq ON cq.tenant_id=v.tenant_id AND cq.question_version_id=v.id WHERE v.tenant_id=q.tenant_id AND v.question_id=q.id) LIMIT 160`,t,day());
 const unique=new Map<string,any>();
 for(const a of [...rec,...approved]){const q=eligible(a.content_json);if(q&&!unique.has(q.title.trim().toLocaleLowerCase()))unique.set(q.title.trim().toLocaleLowerCase(),q);}
 return unique;
}
export function mountAcademyDuel(app:Hono<AppEnv>){
 app.post('/duel/availability',async c=>{const t=c.env.ACADEMY_TENANT_ID!;await body(c,z.object({}).strict());return c.json({available:(await pool(c,t)).size});});
 app.post('/duel/profile',async c=>{const t=c.env.ACADEMY_TENANT_ID!,v=await body(c,z.object({telegram_id:tg}).strict()),p=await player(c,t,v.telegram_id);return c.json({name:display(p.name),alias:"O‘quvchi-"+(await digest("academy:"+t+":"+p.id)).slice(0,6).toUpperCase()});});
 app.post('/duel/start',async c=>{
  const t=c.env.ACADEMY_TENANT_ID!,v=await body(c,z.object({match_id:match,left:tg,right:tg,count:z.union([z.literal(5),z.literal(10)])}).strict());
  if(v.left===v.right)fail('Bir xil o‘quvchi',422);
  const [l,r]=await Promise.all([player(c,t,v.left),player(c,t,v.right)]);
  if(l.id===r.id)fail('Bir xil o‘quvchi',422);
  const existing=()=>first(c.env.DB,'SELECT * FROM academy_duel_matches WHERE tenant_id=? AND id=?',t,v.match_id);
  let row=await existing();
  if(!row){
   const unique=await pool(c,t);
   const candidates=await Promise.all([...unique.values()].map(async q=>({q,key:await digest(v.match_id+':'+q.title)})));candidates.sort((a,b)=>a.key.localeCompare(b.key));
   const selected=candidates.slice(0,v.count).map(x=>publicQ(x.q));
   if(selected.length!==v.count)fail('Oldin o‘tilgan umumiy savollar yetarli emas',409);
   await stmt(c.env.DB,`INSERT OR IGNORE INTO academy_duel_matches(tenant_id,id,left_id,right_id,left_tg,right_tg,questions_json,created_ms) VALUES(?,?,?,?,?,?,?,?)`,t,v.match_id,l.id,r.id,v.left,v.right,JSON.stringify(selected),Date.now()).run();
   row=await existing();
  }
  if(!row||row.left_id!==l.id||row.right_id!==r.id||row.left_tg!==v.left||row.right_tg!==v.right||row.completed_ms!==null)fail('Duel identifikatori band',409);
  const questions=JSON.parse(row.questions_json);
  if(questions.length!==v.count)fail('Savollar soni mos emas',409);
  return c.json({questions});
 });
 app.post('/duel/settle',async c=>{
  const t=c.env.ACADEMY_TENANT_ID!,ans=z.array(z.string().max(32).nullable()).min(5).max(10),v=await body(c,z.object({match_id:match,left:tg,right:tg,left_answers:ans,right_answers:ans}).strict());
  const row=await first(c.env.DB,'SELECT * FROM academy_duel_matches WHERE tenant_id=? AND id=?',t,v.match_id);
  if(!row||row.left_tg!==v.left||row.right_tg!==v.right)fail('Duel topilmadi',404);
  const la=JSON.stringify(v.left_answers),ra=JSON.stringify(v.right_answers);
  const qs=JSON.parse(row.questions_json);
  if(v.left_answers.length!==qs.length||v.right_answers.length!==qs.length)fail('Javob soni mos emas',422);
  const score=(answers:(string|null)[])=>answers.reduce((n,a,i)=>{if(a!==null&&!qs[i].options.some((o:any)=>o.id===a))fail('Variant noto‘g‘ri',422);return n+(a!==null&&qs[i].correct.includes(a)?1:0);},0);
  const lc=score(v.left_answers),rc=score(v.right_answers),outcome=lc===rc?'draw':lc>rc?'left':'right';
  if(row.completed_ms===null){
   if(Date.now()-Number(row.created_ms)>86400000)fail('Duel muddati tugagan',409);
   const [l,r]=await Promise.all([player(c,t,v.left),player(c,t,v.right)]);
   if(l.id!==row.left_id||r.id!==row.right_id)fail('O‘quvchi ulanishi o‘zgargan',409);
   await stmt(c.env.DB,`UPDATE academy_duel_matches SET left_answers=?,right_answers=?,left_correct=?,right_correct=?,outcome=?,completed_ms=? WHERE tenant_id=? AND id=? AND completed_ms IS NULL`,la,ra,lc,rc,outcome,Date.now(),t,v.match_id).run();
  }
  const done=await first(c.env.DB,'SELECT left_answers,right_answers,outcome FROM academy_duel_matches WHERE tenant_id=? AND id=?',t,v.match_id);
  if(done?.left_answers!==la||done?.right_answers!==ra)fail('Duel avval yakunlangan',409);
  const rewards=await rows(c.env.DB,'SELECT student_id,xp,coins FROM duel_reward_ledger WHERE tenant_id=? AND match_id=?',t,'tg:'+v.match_id);
  const get=(id:string)=>rewards.find(x=>x.student_id===id)??{xp:0,coins:0};
  return c.json({outcome:done.outcome,left:{correct:lc,xp:get(row.left_id).xp,coins:get(row.left_id).coins},right:{correct:rc,xp:get(row.right_id).xp,coins:get(row.right_id).coins}});
 });
}
