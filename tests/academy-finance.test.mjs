import {beforeAll,afterAll,describe,it,expect,vi} from 'vitest';
import {Hono} from 'hono';
import {harness,tick} from './harness.mjs';
import {mountAcademyFinance} from '../apps/api/academy-finance.ts';
import {seedAcademyJanuaryTuition} from '../apps/api/academy-january-tuition.ts';
const t='ef2e64d5-735f-4953-815e-f54c41c1c137',owner='8762959789',collector='400001',stranger='400002';
let h,teacher,app,env;
const now=()=>Math.floor(Date.now()/1000);
const actor=(id=owner)=>({actor_telegram_id:id,member:true});
const call=async(path,data)=>{const r=await app.request('/finance/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)},env);return {status:r.status,data:await r.json()};};
const preview=(operation,target,extra={},id=owner)=>call('preview',{...actor(id),operation,target,...extra});
const confirm=(intent_id,extra={},id=owner)=>call('confirm',{...actor(id),intent_id,...extra});
async function student(id,name,code,tenant=t){await h.db.prepare('INSERT INTO students(id,tenant_id,group_id,student_code,name,created_at) VALUES(?,?,?,?,?,?)').bind(id,tenant,null,code,name,tick()).run();}
async function invoice(id,m,base,disc,paid,tenant=t,uid=teacher.uid){await h.db.prepare('INSERT INTO parent_tuition(id,tenant_id,student_id,billing_month,due_date,amount_uzs,discount_uzs,discount_reason,paid_uzs,exempt,exemption_reason,updated_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,0,\'\',?,?,?)').bind(id+m,tenant,id,m,m+'-20',base,disc,disc?'existing discount':'',paid,uid,tick(),tick()).run();}
const row=(id,m='2027-01')=>h.db.prepare('SELECT * FROM parent_tuition WHERE tenant_id=? AND student_id=? AND billing_month=?').bind(t,id,m).first();
beforeAll(async()=>{
 h=await harness({academy:t});teacher=await h.seedTeacher('Finance','teacher',t);
 const o=await h.seedTeacher('Other');
 await student('s-a','Alice Example','A'.repeat(32));await student('s-b','Bob Example','B'.repeat(32));await student('s-c','Cara Example','C'.repeat(32));await student('s-d','Missing Tariff','D'.repeat(32));await student('s-z','Other data','E'.repeat(32),o.tid);
 const u=await h.db.prepare('SELECT owner_user_id FROM tenants WHERE id=?').bind(t).first();teacher.uid=u.owner_user_id;
 const other=await h.db.prepare('SELECT owner_user_id FROM tenants WHERE id=?').bind(o.tid).first();
 await invoice('s-a','2026-12',200000,20000,180000);await invoice('s-b','2026-12',300000,0,50000);await invoice('s-c','2026-12',400000,10000,0);await invoice('s-c','2027-01',450000,0,0);await invoice('s-z','2026-12',999999,0,0,o.tid,other.owner_user_id);
 app=new Hono();app.onError((e,c)=>c.json({error:e.message},e.status||500));mountAcademyFinance(app);env={DB:h.db,ACADEMY_TENANT_ID:t};
},180000);
afterAll(async()=>{vi.useRealTimers();if(h)await h.close();},120000);
describe('Academy finance – synthetic fixture only',()=>{
 it('blocks December collection; one-time Jan seeds only valid active tariffs with zero paid, no overwrite or cross tenant',async()=>{
  vi.setSystemTime(new Date('2026-12-31T18:59:59Z'));expect((await call('students',actor())).status).toBe(409);expect(await seedAcademyJanuaryTuition(env,Date.now())).toBe(0);
  vi.setSystemTime(new Date('2026-12-31T19:00:00Z'));expect(await seedAcademyJanuaryTuition(env,Date.now())).toBe(2);expect(await seedAcademyJanuaryTuition(env,Date.now())).toBe(0);
  expect((await row('s-a')).paid_uzs).toBe(0);expect((await row('s-a')).discount_uzs).toBe(20000);expect((await row('s-a','2026-12')).paid_uzs).toBe(180000);expect((await row('s-c')).amount_uzs).toBe(450000);expect(await row('s-d')).toBeNull();expect(await row('s-z')).toBeNull();
  expect((await call('students',actor(stranger))).status).toBe(403);
 });
 it('owner creates one private invite, exact recipient only, collector cannot invite',async()=>{
  expect((await call('access_request',actor(collector))).data.requested).toBe(true);expect((await call('role',{actor_telegram_id:collector})).data.role).toBe('none');
  const p=await preview('invite',collector,{target_member:true});expect(p.status,p.data.error).toBe(200);
  expect((await confirm(p.data.intent_id,{target_member:true,target_telegram_id:stranger})).status).toBe(403);
  const q=await confirm(p.data.intent_id,{target_member:true,target_telegram_id:collector});expect(q.status,q.data.error).toBe(200);
  expect((await call('accept',{...actor(stranger),invite:q.data.invite})).status).toBe(409);
  expect((await call('accept',{...actor(collector),invite:q.data.invite})).status).toBe(200);
  expect((await call('role',{actor_telegram_id:collector})).data.role).toBe('collector');
  expect((await preview('invite',stranger,{target_member:true},collector)).status).toBe(403);
  expect((await call('staff',actor(collector))).status).toBe(403);
 });
 it('lists only canonical current-month student amounts, searches, no code or other tenant',async()=>{
  const r=await call('students',{...actor(collector),search:'Alice'});expect(r.status,r.data.error).toBe(200);expect(r.data.items).toHaveLength(1);expect(r.data.items[0]).toMatchObject({name:'Alice Example',expected:180000,paid:0,remaining:180000});
  expect(JSON.stringify(r.data)).not.toContain('A'.repeat(32));expect(JSON.stringify(r.data)).not.toContain('Other data');
  expect((await call('students',actor(collector))).data.items.find(x=>x.name==='Missing Tariff').expected).toBeNull();
 });
 it('partial/full payments atomically alter canonical amount and audit, duplicate and stale confirmations cannot overpay',async()=>{
  const x=await preview('payment','s-a',{amount:80000},collector),y=await preview('payment','s-a',{amount:100000},collector);
  expect(x.status,x.data.error).toBe(200);expect((await confirm(x.data.intent_id,{},stranger)).status).toBe(403);
  const r=await confirm(x.data.intent_id,{},collector);expect(r.status,r.data.error).toBe(200);expect((await row('s-a')).paid_uzs).toBe(80000);
  const dup=await confirm(x.data.intent_id,{},collector);expect(dup.data.replayed).toBe(true);expect((await row('s-a')).paid_uzs).toBe(80000);
  expect((await confirm(y.data.intent_id,{},collector)).status).toBe(409);
  expect((await preview('payment','s-a',{amount:100001},collector)).status).toBe(422);
  const full=await preview('payment','s-a',{},collector);expect(full.data.preview.amount).toBe(100000);
  const f=await confirm(full.data.intent_id,{},collector);expect(f.status,f.data.error).toBe(200);expect((await row('s-a')).paid_uzs).toBe(180000);
  const audit=await h.db.prepare("SELECT COUNT(*) n FROM tuition_payment_audit WHERE tenant_id=? AND student_id='s-a' AND billing_month='2027-01'").bind(t).first();expect(audit.n).toBe(2);
 });
 it('bank deposits/owner-confirmed returns are separate, no over-deposit or duplicate return',async()=>{
  expect((await preview('deposit',collector,{amount:180001},collector)).status).toBe(422);
  const p=await preview('deposit',collector,{amount:100000,reference:'Fixture deposit'},collector);const d=await confirm(p.data.intent_id,{},collector);expect(d.status,d.data.error).toBe(200);expect((await row('s-a')).paid_uzs).toBe(180000);
  expect((await preview('return',d.data.bank.id,{amount:40000},collector)).status).toBe(403);
  const q=await preview('return',d.data.bank.id,{amount:40000});const rr=await confirm(q.data.intent_id);expect(rr.status,rr.data.error).toBe(200);
  expect((await preview('return',d.data.bank.id,{amount:60001})).status).toBe(422);
  expect((await confirm(q.data.intent_id)).data.replayed).toBe(true);
  const report=await call('report',actor(collector));expect(report.data.totals[0]).toMatchObject({collected:180000,deposited:100000,returned:40000,custody:80000,pending_bank:60000});expect(report.data.reconciliation).toBeNull();
  expect((await call('report',actor())).data.reconciliation.unmatched_audit).toBe(0);
 });
 it('owner bonus adds explicit percentage to prior discount, blocks duplicate and overpaid, collector denied',async()=>{
  expect((await preview('bonus','s-b',{billing_month:'2027-01',percent:15,reference:'Contest win'},collector)).status).toBe(403);
  const p=await preview('bonus','s-b',{billing_month:'2027-01',percent:15,reference:'Contest win'});expect(p.status,p.data.error).toBe(200);expect(p.data.preview.amount).toBe(45000);
  const r=await confirm(p.data.intent_id);expect(r.status,r.data.error).toBe(200);expect((await row('s-b')).discount_uzs).toBe(45000);expect((await row('s-b')).paid_uzs).toBe(0);
  expect((await preview('bonus','s-b',{billing_month:'2027-01',percent:15,reference:'Contest win'})).status).toBe(409);
  expect((await preview('bonus','s-a',{billing_month:'2027-01',percent:10,reference:'Overpaid risk'})).status).toBe(409);
  const rv=await preview('bonus_reversal',r.data.bonus.id,{reference:'Fixture reversal'});expect(rv.status,rv.data.error).toBe(200);expect((await confirm(rv.data.intent_id)).status).toBe(200);expect((await row('s-b')).discount_uzs).toBe(0);
 });
 it('parallel confirms apply exactly once; owner reversal, cancel, and expiration remain guarded',async()=>{
  const p=await preview('payment','s-c',{amount:10000}),q=await preview('payment','s-c',{amount:20000});
  const results=await Promise.all([confirm(p.data.intent_id),confirm(q.data.intent_id)]);
  expect(results.map(x=>x.status).sort()).toEqual([200,409]);
  const ok=results.find(x=>x.status===200).data.receipt;expect((await row('s-c')).paid_uzs).toBe(ok.amount);
  const rv=await preview('payment_reversal',ok.id,{reference:'Fixture correction'});expect(rv.status,rv.data.error).toBe(200);expect((await confirm(rv.data.intent_id)).status).toBe(200);expect((await row('s-c')).paid_uzs).toBe(0);
  const cancelled=await preview('payment','s-c',{amount:1000});expect((await call('cancel',{...actor(),intent_id:cancelled.data.intent_id})).status).toBe(200);expect((await confirm(cancelled.data.intent_id)).status).toBe(409);
  const expired=await preview('payment','s-c',{amount:1000});vi.setSystemTime(new Date('2027-01-01T00:06:00+05:00'));expect((await confirm(expired.data.intent_id)).status).toBe(409);
 });
 it('revocation denies old pending financial intents and history; immutable ledger',async()=>{
  const p=await preview('payment','s-b',{amount:1000},collector);const q=await preview('revoke',collector);expect((await confirm(q.data.intent_id)).status).toBe(200);expect((await confirm(p.data.intent_id,{},collector)).status).toBe(403);expect((await call('history',{...actor(collector),kind:'receipts'})).status).toBe(403);
  await expect(h.db.prepare("DELETE FROM academy_finance_receipts WHERE tenant_id=?").bind(t).run()).rejects.toThrow(/FINANCE_IMMUTABLE/);
 });
});
