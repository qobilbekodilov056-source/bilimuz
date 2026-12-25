import {afterAll,beforeAll,describe,it,expect} from 'vitest';
import {harness,tick,sample} from './harness.mjs';
import {randomUUID} from 'node:crypto';
const tenant='academy-test', secret='test-academy-secret-at-least-32-characters';
let h;
const bridge=(p,data,s=secret)=>h.request('/api/v2/academy-bot/duel/'+p,{method:'POST',data,headers:{Authorization:'Bearer '+s}});
beforeAll(async()=>{h=await harness({academy:true});await h.seedTeacher('Academy','teacher',tenant);for(const id of ['g1','g2'])await h.db.prepare('INSERT INTO groups(id,tenant_id,name,normalized_name,created_at) VALUES(?,?,?,?,?)').bind(id,tenant,id,id,tick()).run();for(const [id,g,tg,code] of [['s1','g1','101','11111111111111111111111111111111'],['s2','g2','102','22222222222222222222222222222222']]){await h.db.prepare('INSERT INTO students(id,tenant_id,group_id,student_code,name,created_at) VALUES(?,?,?,?,?,?)').bind(id,tenant,g,code,'Test '+id,tick()).run();await h.db.prepare('INSERT INTO academy_telegram_links(tenant_id,student_id,telegram_id,linked_at) VALUES(?,?,?,?)').bind(tenant,id,tg,tick()).run();}},180000);
afterAll(async()=>{if(h)await h.close()},120000);
describe('canonical Telegram duel bridge',()=>{
 it('authenticates callers, refuses legacy daily snapshots or missing concept bank',async()=>{expect((await bridge('profile',{telegram_id:'101'},'wrong')).status).toBe(403);expect((await bridge('profile',{telegram_id:'999'})).status).toBe(401);const date=new Date(Date.now()+5*3600000).toISOString().slice(0,10);for(let i=0;i<4;i++){const q={...sample(i+1),title:'Future '+i};await h.db.prepare('INSERT INTO academy_daily_questions(tenant_id,day,slot,source_id,content_json) VALUES(?,?,?,?,?)').bind(tenant,date,i,'future'+i,JSON.stringify(q)).run();}expect((await bridge('start',{match_id:randomUUID(),left:'101',right:'102',count:5})).status).toBe(409);});
 it('grades approved past questions, writes one canonical ledger per participant, rejects altered retry and gives no repeat-pair XP',async()=>{
  for(let i=0;i<14;i++){
   const answer='Correct '+i,options=[{id:'a',text:answer},{id:'b',text:'Wrong B'},{id:'c',text:'Wrong C'},{id:'d',text:'Wrong D'}];
   const q={...sample(i+1),title:'Shared practice question '+i,code:'',image_url:'',kind:'single',options,correct:['a'],level:'easy'};
   const daily={...q,title:'Daily applied context question '+i,level:'medium',options:[options[1],{id:'c',text:answer},{id:'a',text:'Another wrong'},options[3]],correct:['c']};
   await h.db.prepare('INSERT INTO academy_learning_concepts(tenant_id,id,lesson,answer_key,duel_json,daily_json,created_at) VALUES(?,?,?,?,?,?,?)').bind(tenant,'concept-'+i,'Lesson',answer,JSON.stringify(q),JSON.stringify(daily),tick()).run();
  }
  const today=new Date(Date.now()+5*3600000).toISOString().slice(0,10);
  await h.db.prepare('INSERT INTO academy_concept_cutover(tenant_id,start_day) VALUES(?,?)').bind(tenant,today).run();
  const localHour=new Date(Date.now()+5*3600000).getUTCHours();
  if(localHour>=8){
   const daily=await h.request('/api/v2/academy-bot/questions',{method:'POST',data:{phase:'daily',slot:0},headers:{Authorization:'Bearer '+secret}});
   expect(daily.status,daily.text).toBe(200);expect(daily.data.items[0].title).toContain('Daily applied');
   const archive=await h.db.prepare('SELECT COUNT(*) n FROM academy_daily_question_archive WHERE tenant_id=?').bind(tenant).first();expect(archive.n).toBe(4);
   const reserved=await h.db.prepare('SELECT COUNT(*) n FROM academy_daily_questions WHERE tenant_id=? AND source_id LIKE ?').bind(tenant,'concept:%').first();expect(reserved.n).toBe(4);
   const available=await bridge('availability',{});expect(available.data.available).toBe(10);
  }
  const before=await bridge('profile',{telegram_id:'101'});expect(before.status,before.text).toBe(200);
  const rq={match_id:randomUUID(),left:'101',right:'102',count:5};const start=await bridge('start',rq);expect(start.status,start.text).toBe(200);expect(start.data.questions).toHaveLength(5);expect(start.data.questions.every(q=>q.title.startsWith('Shared'))).toBe(true);
  const payload={match_id:rq.match_id,left:rq.left,right:rq.right,left_answers:start.data.questions.map(q=>q.correct[0]),right_answers:start.data.questions.map(q=>q.options.find(o=>!q.correct.includes(o.id)).id)};
  const settled=await bridge('settle',payload);expect(settled.status,settled.text).toBe(200);expect(settled.data.left).toMatchObject({correct:5,xp:10});expect(settled.data.right.correct).toBe(0);
  expect((await bridge('settle',payload)).data).toEqual(settled.data);expect((await bridge('settle',{...payload,left_answers:payload.right_answers})).status).toBe(409);
  const rank=await h.request('/api/v2/academy-bot/ranking',{method:'POST',data:{},headers:{Authorization:'Bearer '+secret}});expect(rank.status,rank.text).toBe(200);expect(rank.data.items.find(x=>x.name==='Test s1').xp-rank.data.items.find(x=>x.name==='Test s2').xp).toBe(10);
  const rq2={...rq,match_id:randomUUID()};const s2=await bridge('start',rq2);expect(s2.status,s2.text).toBe(200);const again=await bridge('settle',{match_id:rq2.match_id,left:rq2.left,right:rq2.right,left_answers:s2.data.questions.map(q=>q.correct[0]),right_answers:s2.data.questions.map(q=>q.options.find(o=>!q.correct.includes(o.id)).id)});expect(again.status,again.text).toBe(200);expect(again.data.left.xp).toBe(0);
  const ledger=await h.db.prepare("SELECT COUNT(*) n,SUM(xp) xp FROM duel_reward_ledger WHERE tenant_id=?").bind(tenant).first();expect(ledger.n).toBe(4);expect(ledger.xp).toBe(10);
 });
});
