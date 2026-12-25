import { questionSchema,type Question } from '../../packages/shared/schema';
import type { Ctx } from './types';
import { digest,fail,first,rows,stmt,now } from './core';
export type Variant={id:string;duel:Question;daily:Question};
export function parseConcept(r:Record<string,any>):Variant|null{
 try{
  const duel=questionSchema.parse(JSON.parse(r.duel_json)),daily=questionSchema.parse(JSON.parse(r.daily_json));
  const valid=(q:Question)=>q.kind==='single'&&!q.image_url&&!q.code&&q.correct.length===1&&q.options.length===4&&q.options.every(o=>o.text.length<=100)&&q.title.length<=750&&q.options.find(o=>o.id===q.correct[0])?.text===r.answer_key;
  return valid(duel)&&valid(daily)&&duel.title!==daily.title?{id:String(r.id),duel,daily}:null;
 }catch{return null;}
}
export async function concepts(c:Ctx,t:string){const list=await rows(c.env.DB,'SELECT id,answer_key,duel_json,daily_json FROM academy_learning_concepts WHERE tenant_id=? AND active=1 ORDER BY id LIMIT 256',t);return list.flatMap(r=>{const p=parseConcept(r);return p?[p]:[];});}
export async function pairedDaily(c:Ctx,t:string,day:string){
 const cut=await first(c.env.DB,'SELECT start_day FROM academy_concept_cutover WHERE tenant_id=?',t);
 if(!cut||day<cut.start_day)return null;
 const existing=await rows(c.env.DB,'SELECT slot,source_id,content_json FROM academy_daily_questions WHERE tenant_id=? AND day=? ORDER BY slot',t,day);
 if(existing.length===4&&existing.every(r=>String(r.source_id).startsWith('concept:')))return existing;
 // Never rewrite a day once any actual student answer exists.
 if(await first(c.env.DB,'SELECT 1 FROM academy_quiz_answers WHERE tenant_id=? AND day=? LIMIT 1',t,day))return existing.length===4?existing:null;
 const recent=await rows(c.env.DB,"SELECT DISTINCT source_id FROM academy_daily_questions WHERE tenant_id=? AND day>=date(?,'-7 days') AND day<? AND source_id LIKE 'concept:%'",t,day,day);
 const seen=new Set(recent.map(r=>String(r.source_id).slice(8)));
 const choices=await concepts(c,t);
 const candidates=await Promise.all(choices.filter(x=>!seen.has(x.id)).map(async x=>({...x,key:await digest(day+':'+x.id)})));candidates.sort((a,b)=>a.key.localeCompare(b.key));
 if(candidates.length<4)fail('Yangi umumiy mashq savollari yetarli emas',409);
 const ops=[];
 // Archive, not delete, upcoming legacy snapshots. Keep current and past days intact.
 ops.push(stmt(c.env.DB,`INSERT OR IGNORE INTO academy_daily_question_archive(tenant_id,day,slot,source_id,content_json,archived_at)
 SELECT tenant_id,day,slot,source_id,content_json,? FROM academy_daily_questions WHERE tenant_id=? AND day=? AND source_id NOT LIKE 'concept:%' AND NOT EXISTS(SELECT 1 FROM academy_quiz_answers a WHERE a.tenant_id=? AND a.day=?)`,now(),t,day,t,day));
 for(const [i,x] of candidates.slice(0,4).entries())ops.push(stmt(c.env.DB,`INSERT INTO academy_daily_questions(tenant_id,day,slot,source_id,content_json)
 SELECT ?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM academy_quiz_answers a WHERE a.tenant_id=? AND a.day=?)
 ON CONFLICT(tenant_id,day,slot) DO UPDATE SET source_id=excluded.source_id,content_json=excluded.content_json WHERE academy_daily_questions.source_id NOT LIKE 'concept:%'`,t,day,i,'concept:'+x.id,JSON.stringify(x.daily),t,day));
 await c.env.DB.batch(ops);
 const saved=await rows(c.env.DB,'SELECT slot,source_id,content_json FROM academy_daily_questions WHERE tenant_id=? AND day=? ORDER BY slot',t,day);
 if(saved.length!==4)fail('Kun savollari tayyor emas',503);
 return saved;
}
