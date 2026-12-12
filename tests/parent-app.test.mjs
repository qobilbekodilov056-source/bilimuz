import {afterEach,beforeEach,expect,it} from "vitest";
import {harness,tick} from "./harness.mjs";
let h,a,b;
const root="/api/v2/parent-app",teacher="/api/v2/teacher/parent-center";
const phone="+998901234567",code="PA1234",second="PA1235";
const request=(path,data,extra={})=>h.request(root+path,{method:"POST",data,...extra});
const payload={student_code:code,student_name:"O‘ktam G‘aniyev",parent_name:"Ota Ona",phone,consent:true,turnstile_token:"test:parent-registration"};
const start=(input={},extra={})=>request("/registration/start",{...payload,...input},extra);
const profile=(access)=>h.request(root+"/profile",{headers:{Authorization:"Bearer "+access}});
beforeEach(async()=>{
  h=await harness({parent:true});a=await h.seedTeacher("Parent A");b=await h.seedTeacher("Parent B");
  for(const [id,tenant,name,studentCode] of [["parent-child-a",a.tid,"O‘ktam G‘aniyev",code],["parent-child-b",a.tid,"Second Child",second],["parent-child-other",b.tid,"Other Child","PA1236"]]){
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind(id,tenant,studentCode,name,tick()).run();
  }
},60000);
afterEach(async()=>{if(h)await h.close();},30000);

it("links by existing code and name without OTP, preserves codes and rotates persistent mobile sessions",async()=>{
  expect((await start({student_name:"Wrong child"})).status).toBe(401);
  expect((await start({student_code:"BAD999"})).status).toBe(401);
  const s=await start({student_name:"o'ktam g'aniyev"});expect(s.status,s.text).toBe(201);
  const session=s.data;expect(session).not.toHaveProperty("challenge_id");expect(h.sms).toHaveLength(0);
  const p=await profile(session.access_token);expect(p.status,p.text).toBe(200);
  expect(p.data.parent.name).toBe("Ota Ona");expect(p.data.parent.phone_number).toBe(phone);
  expect(p.data.children.map(x=>x.id)).toEqual(["parent-child-a"]);
  expect(p.data.children[0]).not.toHaveProperty("student_code");
  expect((await profile(code)).status).toBe(401);
  const stored=await h.db.prepare("SELECT refresh_hash FROM parent_devices").first();
  expect(stored.refresh_hash).not.toBe(session.refresh_token);
  expect(session.refresh_expires_at).toBeGreaterThan(tick()+365*86400);
  expect((await h.db.prepare("SELECT student_code FROM students WHERE id='parent-child-a'").first()).student_code).toBe(code);
  const refreshInput={device_id:session.device_id,refresh_token:session.refresh_token};
  const rotations=await Promise.all([request("/refresh",refreshInput),request("/refresh",refreshInput)]);
  expect(rotations.map(r=>r.status).sort()).toEqual([200,401]);
  const fresh=rotations.find(r=>r.status===200).data;
  expect(fresh.refresh_token).not.toBe(session.refresh_token);
  expect((await profile(session.access_token)).status).toBe(401);
  expect((await profile(fresh.access_token)).status).toBe(200);
  expect((await request("/logout",{device_id:fresh.device_id,refresh_token:fresh.refresh_token})).status).toBe(200);
  expect((await profile(fresh.access_token)).status).toBe(401);
  expect((await request("/refresh",{device_id:fresh.device_id,refresh_token:fresh.refresh_token})).status).toBe(401);
},60000);
it("does not merge unverified phone numbers into the same parent account",async()=>{
  const s=await start();expect(s.status,s.text).toBe(201);
  const other=await start({student_code:second,student_name:"Second Child"});expect(other.status,other.text).toBe(201);
  expect(other.data.parent.id).not.toBe(s.data.parent.id);
  expect((await profile(other.data.access_token)).data.children.map(x=>x.id)).toEqual(["parent-child-b"]);
  expect((await profile(s.data.access_token)).data.children.map(x=>x.id)).toEqual(["parent-child-a"]);
  expect((await request("/registration/verify",{challenge_id:"unused",otp:"123456"})).status).toBe(404);
  expect(h.sms).toHaveLength(0);
},60000);
it("links another child only in the authenticated tenant and revokes a parent device",async()=>{
  const s=await start();expect(s.status,s.text).toBe(201);
  const headers={Authorization:"Bearer "+s.data.access_token};
  const denied=await start({student_code:"PA1236",student_name:"Other Child"},{headers});expect(denied.status).toBe(401);
  const next=await start({student_code:second,student_name:"Second Child"},{headers});expect(next.status,next.text).toBe(200);
  expect((await profile(s.data.access_token)).data.children.map(x=>x.id).sort()).toEqual(["parent-child-a","parent-child-b"]);
  const c=await h.db.prepare("SELECT id FROM parent_contacts WHERE student_id='parent-child-a'").first();
  const path=teacher+"/students/parent-child-a/contacts/"+c.id+"/revoke";
  expect((await h.request(path,{...b,method:"POST",data:{}})).status).toBe(404);
  expect((await h.request(path,{...a,method:"POST",data:{}})).status).toBe(200);
  expect((await profile(s.data.access_token)).status).toBe(401);
},60000);
it("retains existing browser origin protection and rejects cookie authentication",async()=>{
  expect((await request("/registration/start",payload,{headers:{Origin:"https://other.test"}})).status).toBe(403);
  expect((await request("/registration/start",payload,{cookie:a.cookie})).status).toBe(403);
  expect((await profile("invalid")).status).toBe(401);
});

it("records monthly tuition, isolates parents and handles full payments and exemptions",async()=>{
 const v=await start();expect(v.status,v.text).toBe(201);
 const path=teacher+"/students/parent-child-a/tuition";
 const ppath=root+"/children/parent-child-a/tuition";
 const record={due_date:"2026-12-25",amount_uzs:300000,discount_uzs:60000,discount_reason:"Reward",paid_uzs:100000,expected_revision:0};
 const write=(data,actor=a)=>h.request(path+"/2026-12",{...actor,method:"PUT",data});
 const created=await write(record);expect(created.status,created.text).toBe(200);
 expect(created.data).toMatchObject({total_uzs:240000,balance_uzs:140000,revision:1});
 expect((await write(record)).status).toBe(409);
 expect((await write({...record,expected_revision:1},b)).status).toBe(404);
 const read=await h.request(ppath,{headers:{Authorization:"Bearer "+v.data.access_token}});
 expect(read.status,read.text).toBe(200);expect(read.data.items[0].balance_uzs).toBe(140000);
 expect((await h.request(root+"/children/parent-child-b/tuition",{headers:{Authorization:"Bearer "+v.data.access_token}})).status).toBe(404);
 const paid=await write({...record,paid_uzs:240000,expected_revision:1});
 expect(paid.status,paid.text).toBe(200);
 expect(paid.data).toMatchObject({status:"paid",balance_uzs:0,reminder:null});
 expect((await write({...record,paid_uzs:240000,expected_revision:1})).status).toBe(409);
 const audited=(await h.db.prepare("SELECT previous_paid_uzs,paid_uzs,revision FROM tuition_payment_audit WHERE tenant_id=? AND student_id=? AND billing_month=? ORDER BY revision").bind(a.tid,"parent-child-a","2026-12").all()).results;
 expect(audited).toEqual([{previous_paid_uzs:0,paid_uzs:100000,revision:1},{previous_paid_uzs:100000,paid_uzs:240000,revision:2}]);
 const exempt=await h.request(path+"/2027-01",{...a,method:"PUT",data:{...record,due_date:"2027-01-25",paid_uzs:0,exempt:true,exemption_reason:"Scholarship"}});
 expect(exempt.status,exempt.text).toBe(200);
 expect(exempt.data).toMatchObject({status:"exempt",balance_uzs:0,reminder:null});
},60000);

it("Parent Center counts only the authenticated teacher’s roster and child activity excludes foreign or archived assignments",async()=>{
 const overview=teacher+"/overview";
 const unauth=await h.request(overview);expect(unauth.status).toBeGreaterThanOrEqual(400);
 const s=await start();expect(s.status,s.text).toBe(201);
 const own=await h.request(overview,a);expect(own.status,own.text).toBe(200);
 expect(own.data.summary).toMatchObject({total:2,linked:1,unlinked:1});
 expect(own.data.items.map(x=>x.id).sort()).toEqual(["parent-child-a","parent-child-b"]);
 expect(own.data.items[0]).not.toHaveProperty("student_code");
 const other=await h.request(overview,b);expect(other.status,other.text).toBe(200);
 expect(other.data.summary).toMatchObject({total:1,linked:0,unlinked:1});
 for(const [id,tenant,target,status] of [["own-task",a.tid,"parent-child-a","active"],["sibling-task",a.tid,"parent-child-b","active"],["archived-task",a.tid,"parent-child-a","archived"],["foreign-task",b.tid,"parent-child-other","active"]]){
  await h.db.prepare("INSERT INTO assignments(id,tenant_id,target_student_id,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").bind(id,tenant,target,id,status,tick(),tick()).run();
 }
 const headers={Authorization:"Bearer "+s.data.access_token};
 const path=root+"/children/parent-child-a/activity",activity=await h.request(path,{headers});
 expect(activity.status,activity.text).toBe(200);
 expect(activity.data.items.map(x=>x.id)).toEqual(["assignment:own-task"]);
 expect((await h.request(root+"/children/parent-child-b/activity",{headers})).status).toBe(404);
 expect((await h.request(root+"/children/parent-child-other/activity",{headers})).status).toBe(404);
},60000);
