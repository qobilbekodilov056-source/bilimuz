import {beforeAll,afterAll,expect,it,describe} from 'vitest';
import {harness,tick} from './harness.mjs';
const t='ef2e64d5-735f-4953-815e-f54c41c1c137',owner='8762959789',secret='test-academy-secret-at-least-32-characters';
let h,seq=1000,otherTenant;
const call=(path,data,key=secret)=>h.request('/api/v2/academy-bot/recover/'+path,{method:'POST',data,headers:{Authorization:'Bearer '+key}});
const request=(id,full_name,member=true)=>call('request',{telegram_id:id,full_name,member,update_id:seq++});
const review=(r,actor=owner,caller=r.caller_telegram_id,decision='approve',member=true)=>call('review',{actor_telegram_id:actor,caller_telegram_id:caller,request_id:r.request_id,decision,member,update_id:seq++});
async function seed(id,name,code,tenant=t){
 await h.db.prepare('INSERT INTO students(id,tenant_id,group_id,student_code,name,created_at) VALUES(?,?,?,?,?,?)').bind(id,tenant,null,id.replaceAll('-','').padEnd(32,'1').slice(0,32).toUpperCase(),name,tick()).run();
 if(code)await h.db.prepare('INSERT INTO student_login_codes(tenant_id,student_id,code) VALUES(?,?,?)').bind(tenant,id,code).run();
}
beforeAll(async()=>{
 h=await harness({academy:t});await h.seedTeacher('Recovery','teacher',t);const other=await h.seedTeacher('Other');otherTenant=other.tid;
 await seed('aaaa1','Linked Student','A12345');await seed('bbbb2','Unique Student','B23456');await seed('cccc3','Same Name','C34567');await seed('dddd4','Same Name','D45678');await seed('eeee5','Other Tenant','E56789',otherTenant);await seed('ffff6','Expire Student','F67890');await seed('aaaa7','Change Student','G78901');await seed('bbbb8','New Link','H89012');
 await h.db.prepare('INSERT INTO academy_telegram_links(tenant_id,student_id,telegram_id,linked_at) VALUES(?,?,?,?)').bind(t,'aaaa1','400001',tick()).run();
},180000);
afterAll(async()=>{if(h)await h.close();},120000);
describe('Academy private code recovery',()=>{
 it('authenticates bridge; linked member can recover only own short alias for exact name',async()=>{
  expect((await call('request',{telegram_id:'400001',full_name:'Linked Student',member:true,update_id:seq++},'wrong')).status).toBe(403);
  const good=await request('400001',' linked   STUDENT ');expect(good.status,good.text).toBe(200);expect(good.data.login_code).toBe('A12345');
  expect(good.headers.get('cache-control')).toContain('no-store');
  expect((await request('400001','Unique Student')).data).toEqual({status:'received'});
  expect((await request('400002','Linked Student')).data).toEqual({status:'received'});
  expect((await request('400003','Unique Student',false)).data).toEqual({status:'received'});
  expect((await call('delivery',{delivery_event:good.data.delivery_event,telegram_id:'400001',delivered:true})).data.ok).toBe(true);
  expect((await call('delivery',{delivery_event:good.data.delivery_event,telegram_id:'400001',delivered:true})).data.ok).toBe(false);
 });
 it('gives identical generic result for unmatched, ambiguous, and other-tenant names',async()=>{
  for(const [id,name] of [['400010','Missing Name'],['400011','Same Name'],['400012','Other Tenant']])expect((await request(id,name)).data).toEqual({status:'received'});
 });
 it('requires exact owner, original caller, current unique identity and single-use approval',async()=>{
  const pending=await request('400020','Unique Student');expect(pending.status,pending.text).toBe(200);expect(pending.data.status).toBe('received');expect(pending.data).not.toHaveProperty('login_code');const r=pending.data.review_request;expect(r.caller_telegram_id).toBe('400020');
  expect((await review(r,'400099')).data).toEqual({status:'received'});
  expect((await review(r,owner,'400021')).data).toEqual({status:'received'});
  const ok=await review(r);expect(ok.status,ok.text).toBe(200);expect(ok.data.login_code).toBe('B23456');expect(ok.data.caller_telegram_id).toBe('400020');
  expect((await review(r)).data).toEqual({status:'received'});
  expect((await request('400020','')).data).toEqual({status:'received'});
  expect((await call('delivery',{delivery_event:ok.data.delivery_event,telegram_id:'400020',delivered:true})).data).toEqual({ok:true,linked:true});
  expect((await request('400020','')).data.login_code).toBe('B23456');
  expect((await request('400021','Unique Student')).data).toEqual({status:'received'});
  expect((await request('400020','Expire Student')).data).toEqual({status:'received'});
 });
 it('denies expired requests or reidentified/linked candidates',async()=>{
  const exp=(await request('400030','Expire Student')).data.review_request;
  await h.db.prepare('UPDATE academy_recovery_requests SET expires_at=? WHERE request_id=?').bind(tick()-1,exp.request_id).run();
  expect((await review(exp)).data).toEqual({status:'received'});
  const change=(await request('400040','Change Student')).data.review_request;
  await h.db.prepare('UPDATE students SET name=? WHERE tenant_id=? AND id=?').bind('Changed Name',t,'aaaa7').run();
  expect((await review(change)).data).toEqual({status:'received'});
  const link=(await request('400050','New Link')).data.review_request;
  await h.db.prepare('INSERT INTO academy_telegram_links(tenant_id,student_id,telegram_id,linked_at) VALUES(?,?,?,?)').bind(t,'bbbb8','400051',tick()).run();
  expect((await review(link)).data).toEqual({status:'received'});
 });
 it('recovers unique legacy-only code without creating a duplicate alias; rejects global collisions',async()=>{
  await seed('legacy1','Legacy Student',null);
  await h.db.prepare("UPDATE students SET student_code='L12345' WHERE id='legacy1'").run();
  const pending=await request('400070','Legacy Student');expect(pending.data.review_request).toBeTruthy();expect(pending.data.login_code).toBeUndefined();
  const r=pending.data.review_request;expect((await review(r,'400099')).data).toEqual({status:'received'});
  const ok=await review(r);expect(ok.data.login_code).toBe('L12345');
  expect((await call('delivery',{delivery_event:ok.data.delivery_event,telegram_id:'400070',delivered:true})).data.linked).toBe(true);
  expect((await request('400070','')).data.login_code).toBe('L12345');
  expect((await h.db.prepare("SELECT COUNT(*) n FROM student_login_codes WHERE student_id='legacy1'").first()).n).toBe(0);
  await seed('legacy2','Legacy Collision',null);
  await h.db.prepare("UPDATE students SET student_code='C34567' WHERE id='legacy2'").run();
  expect((await request('400071','Legacy Collision')).data).toEqual({status:'received'});
  await seed('legacy3','Legacy Inactive',null);
  await h.db.prepare("UPDATE students SET student_code='L12346', status='inactive' WHERE id='legacy3'").run();
  expect((await request('400072','Legacy Inactive')).data).toEqual({status:'received'});
  await seed('legacy4','Legacy Other',null,otherTenant);
  await h.db.prepare("UPDATE students SET student_code='L12347' WHERE id='legacy4'").run();
  expect((await request('400073','Legacy Other')).data).toEqual({status:'received'});
 });
 it('rate limits, rejects event replay and records audit without names/codes',async()=>{
  const update=seq++,data={telegram_id:'400060',full_name:'Invalid Name',member:true,update_id:update};
  expect((await call('request',data)).data).toEqual({status:'received'});
  expect((await call('request',data)).data).toEqual({status:'received'});
  for(let i=0;i<3;i++)await request('400060','Invalid Name');
  expect((await h.db.prepare("SELECT COUNT(*) n FROM academy_recovery_audit WHERE caller_telegram_id='400060'").first()).n).toBe(4);
  expect((await h.db.prepare("SELECT COUNT(*) n FROM academy_recovery_audit WHERE caller_telegram_id='400060' AND outcome='rate_limited'").first()).n).toBe(1);
  expect((await call('audit',{actor_telegram_id:'400060'})).status).toBe(403);
  const report=await call('audit',{actor_telegram_id:owner});expect(report.status,report.text).toBe(200);expect(report.data.items.length).toBeGreaterThan(0);
  for(const s of ['A12345','B23456','Linked Student','Unique Student','Other Tenant'])expect(report.text).not.toContain(s);
  const audit=await h.db.prepare('SELECT * FROM academy_recovery_audit WHERE tenant_id=?').bind(t).all();
  expect(audit.results.some(r=>r.outcome==='released_linked_delivered'&&r.matched_student_id==='aaaa1')).toBe(true);
  expect(audit.results.some(r=>r.outcome==='released_approved_delivered'&&r.matched_student_id==='bbbb2')).toBe(true);
  expect(audit.results.some(r=>r.outcome==='ambiguous'&&r.matched_student_id===null)).toBe(true);
 });
});
