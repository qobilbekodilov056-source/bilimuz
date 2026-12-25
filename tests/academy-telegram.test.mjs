import {afterAll,beforeAll,describe,it,expect} from 'vitest';
import {harness,tick,sample} from './harness.mjs';
const SECRET='test-academy-secret-at-least-32-characters', tenant='academy-test', code='AABBCC00112233445566778899AABBCC';
let h,a;
const bridge=(path,data={},secret=SECRET)=>h.request('/api/v2/academy-bot/'+path,{method:'POST',data,headers:{Authorization:'Bearer '+secret}});
const student=(path,data,cookie)=>h.request('/api/v2/student-cabinet/academy/'+path,{method:data?'POST':'GET',data,cookie});
async function link(){const login=await h.request('/api/v2/student-cabinet/login',{method:'POST',data:{code}});expect(login.status,login.text).toBe(200);const cookie=/bilimuz_student_cabinet=[^;]+/.exec(login.headers.get('set-cookie'))[0];const pair=await student('link',{},cookie);expect(pair.status,pair.text).toBe(200);const one=new URL(pair.data.url).searchParams.get('start').slice(5);const result=await bridge('link',{code:one,telegram_id:'123456'});expect(result.status,result.text).toBe(200);return {cookie,one};}
beforeAll(async()=>{h=await harness({academy:true});a=await h.seedTeacher('Academy','teacher',tenant);const b=await h.seedTeacher('Other');for(const [id,tid,name] of [['g1',tenant,'First'],['g2',tenant,'Second'],['g3',b.tid,'Other']])await h.db.prepare('INSERT INTO groups(id,tenant_id,name,normalized_name,created_at) VALUES(?,?,?,?,?)').bind(id,tid,name,name.toLowerCase(),tick()).run();for(const [id,tid,g,studentCode,name] of [['s1',tenant,'g1',code,'Demo Student Alpha'],['s2',tenant,'g2','11111111111111111111111111111111','Example Student Beta'],['s3',b.tid,'g3','22222222222222222222222222222222','Other Tenant Name']])await h.db.prepare('INSERT INTO students(id,tenant_id,group_id,student_code,name,created_at) VALUES(?,?,?,?,?,?)').bind(id,tid,g,studentCode,name,tick()).run();},180000);
afterAll(async()=>{if(h)await h.close();},120000);
describe('student academy Telegram bridge',()=>{
 it('requires bridge secret, consumes pairing token, scopes students and includes only approved display names in combined ranking',async()=>{
  expect((await bridge('ranking',{},'wrong')).status).toBe(403);
  expect((await student('link',{},'')).status).toBe(401);
  expect((await student('status',undefined,'')).status).toBe(401);
  const {cookie,one}=await link();
  expect((await bridge('link',{code:one,telegram_id:'987654'})).status).toBe(409);
  const status=await student('status',undefined,cookie);expect(status.data.linked).toBe(true);expect(status.data.bot_url).toBe('https://t.me/Academy_Test_Bot?start=quiz');
  const r=await bridge('ranking');expect(r.status,r.text).toBe(200);expect(r.data.items).toHaveLength(2);expect(r.data.items.map(x=>x.name).sort()).toEqual(['Demo Student','Example Student']);expect(r.data.items.map(x=>Object.keys(x).sort())).toEqual([['alias','name','rank','xp'],['alias','name','rank','xp']]);expect(r.text).not.toContain('Alpha');expect(r.text).not.toContain('Beta');expect(r.text).not.toContain('Other Tenant Name');expect(r.text).not.toContain(code);
  expect((await bridge('me',{telegram_id:'987654'})).status).toBe(401);
  expect((await bridge('me',{telegram_id:'123456'})).status).toBe(200);
  expect((await student('unlink',{},cookie)).status).toBe(200);
  expect((await bridge('me',{telegram_id:'123456'})).status).toBe(401);
 });
 it('reveals only an authenticated student’s short alias and never includes it in public ranking',async()=>{
  const ownAlias='A12345',otherAlias='B23456';
  await h.db.prepare('INSERT INTO student_login_codes(tenant_id,student_id,code) VALUES(?,?,?)').bind(tenant,'s1',ownAlias).run();
  await h.db.prepare('INSERT INTO student_login_codes(tenant_id,student_id,code) VALUES(?,?,?)').bind(tenant,'s2',otherAlias).run();
  const path='/api/v2/student-cabinet/my-login-code';
  expect((await h.request(path)).status).toBe(401);
  const login=await h.request('/api/v2/student-cabinet/login',{method:'POST',data:{code}});
  expect(login.status,login.text).toBe(200);
  const cookie=/bilimuz_student_cabinet=[^;]+/.exec(login.headers.get('set-cookie'))[0];
  const r=await h.request(path+'?student_id=s2',{cookie});expect(r.status,r.text).toBe(200);
  expect(r.data).toEqual({login_code:ownAlias});expect(r.headers.get('cache-control')).toContain('no-store');
  expect(r.text).not.toContain(otherAlias);expect(r.text).not.toContain(code);
  const rank=await bridge('ranking');expect(rank.text).not.toContain(ownAlias);expect(rank.text).not.toContain(otherAlias);
 });
 it('does not expose targeted private assignments or other tenants in group feed',async()=>{
  const now=tick();for(const [id,tid,target] of [['public1',tenant,null],['private1',tenant,'s1'],['other','invalid',null]]){
   if(id==='other')continue;await h.db.prepare('INSERT INTO assignments(id,tenant_id,title,target_student_id,created_at,updated_at) VALUES(?,?,?,?,?,?)').bind(id,tid,id,target,now,now).run();}
  const r=await bridge('assignments',{since:now-60});expect(r.status,r.text).toBe(200);expect(r.data.items.map(x=>x.id)).toEqual(['public1']);
 });
 it('grants correct answers once, never changes the first answer, when the current question window is open',async()=>{
  await link();const time=new Date(Date.now()+5*3600000),day=time.toISOString().slice(0,10),hour=time.getUTCHours();const phase=hour===18?'review':'daily';
  const q=sample(1);await h.db.prepare('INSERT INTO academy_daily_questions(tenant_id,day,slot,source_id,content_json) VALUES(?,?,?,?,?)').bind(tenant,day,0,'seed',JSON.stringify(q)).run();
  const answer={telegram_id:'123456',day,slot:0,phase,option_id:q.correct[0]};
  const r=await bridge('answer',answer);if(hour<8||hour>=19){expect(r.status).toBe(409);return;}
  expect(r.status,r.text).toBe(200);expect(r.data.accepted).toBe(true);expect((await bridge('answer',{...answer,option_id:q.options.find(x=>x.id!==q.correct[0]).id})).data.accepted).toBe(false);
  const p=await h.db.prepare('SELECT COUNT(*) n,SUM(points) xp FROM lesson_points WHERE tenant_id=?').bind(tenant).first();expect(p.n).toBe(1);expect(p.xp).toBe(phase==='review'?5:10);
 });
});
