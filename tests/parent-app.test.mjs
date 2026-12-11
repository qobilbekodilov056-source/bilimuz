import {afterEach,beforeEach,expect,it} from "vitest";
import {harness,tick} from "./harness.mjs";
let h,a,b;
const root="/api/v2/parent-app",teacher="/api/v2/teacher/parent-center";
const phone="+998901234567",code="PA1234",second="PA1235";
const request=(path,data,extra={})=>h.request(root+path,{method:"POST",data,...extra});
const payload={student_code:code,student_name:"O‘ktam G‘aniyev",parent_name:"Ota Ona",phone,consent:true,turnstile_token:"test:parent-registration"};
const contact=(student="parent-child-a",actor=a)=>h.request(teacher+"/students/"+student+"/contacts",{...actor,method:"POST",data:{phone,guardian_contact_confirmed:true}});
const start=(input={})=>request("/registration/start",{...payload,...input});
const otp=()=>h.sms.at(-1).message.match(/\b[0-9]{6}\b/)[0];
const verify=(challenge_id,value=otp())=>request("/registration/verify",{challenge_id,otp:value});
const profile=(access)=>h.request(root+"/profile",{headers:{Authorization:"Bearer "+access}});
beforeEach(async()=>{
  h=await harness({parent:true});a=await h.seedTeacher("Parent A");b=await h.seedTeacher("Parent B");
  for(const [id,tenant,name,studentCode] of [["parent-child-a",a.tid,"O‘ktam G‘aniyev",code],["parent-child-b",a.tid,"Second Child",second],["parent-child-other",b.tid,"Other Child","PA1236"]]){
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind(id,tenant,studentCode,name,tick()).run();
  }
},60000);
afterEach(async()=>{if(h)await h.close();},30000);

it("automatically links a verified guardian, preserves codes and rotates mobile sessions",async()=>{
  expect((await contact("parent-child-a",b)).status).toBe(404);
  const c=await contact();expect(c.status,c.text).toBe(201);
  expect(c.data.phone_last4).toBe("4567");expect(c.data).not.toHaveProperty("phone_hash");
  expect((await start({student_name:"Wrong child"})).status).toBe(401);
  expect((await start({phone:"+998909999999"})).status).toBe(401);
  expect(h.sms).toHaveLength(0);
  const s=await start({student_name:"o'ktam g'aniyev"});
  expect(s.status,s.text).toBe(202);expect(h.sms).toHaveLength(1);
  expect(s.data).not.toHaveProperty("otp");
  expect(s.data).not.toHaveProperty("student");
  const correct=otp(),wrong=correct==="000000"?"111111":"000000";
  expect((await verify(s.data.challenge_id,wrong)).status).toBe(401);
  const results=await Promise.all([verify(s.data.challenge_id,correct),verify(s.data.challenge_id,correct)]);
  expect(results.map(r=>r.status).sort()).toEqual([201,401]);
  const session=results.find(r=>r.status===201).data;
  const p=await profile(session.access_token);expect(p.status,p.text).toBe(200);
  expect(p.data.parent.name).toBe("Ota Ona");
  expect(p.data.children.map(x=>x.id)).toEqual(["parent-child-a"]);
  expect(p.data.children[0]).not.toHaveProperty("student_code");
  expect((await profile(code)).status).toBe(401);
  const stored=await h.db.prepare("SELECT refresh_hash FROM parent_devices").first();
  expect(stored.refresh_hash).not.toBe(session.refresh_token);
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
it("rejects expired and exhausted OTPs; no arbitrary phone enrollment",async()=>{
  expect((await start()).status).toBe(401);
  expect((await contact()).status).toBe(201);
  const s=await start();expect(s.status,s.text).toBe(202);
  const correct=otp(),wrong=correct==="000000"?"111111":"000000";
  for(let i=0;i<5;i++)expect((await verify(s.data.challenge_id,wrong)).status).toBe(401);
  expect((await verify(s.data.challenge_id,correct)).status).toBe(401);
  const next=await start();expect(next.status,next.text).toBe(202);
  await h.db.prepare("UPDATE parent_registration_challenges SET expires_at=created_at+1,created_at=created_at-600 WHERE id=?").bind(next.data.challenge_id).run();
  // Make the expiration unambiguously earlier than the server clock.
  await h.db.prepare("UPDATE parent_registration_challenges SET expires_at=created_at+1 WHERE id=?").bind(next.data.challenge_id).run();
  expect((await verify(next.data.challenge_id)).status).toBe(401);
  expect((await h.db.prepare("SELECT COUNT(*) n FROM parent_accounts").first()).n).toBe(0);
},60000);
it("links multiple children only after independent verified enrollment and revokes contact access",async()=>{
  const c=await contact();expect(c.status,c.text).toBe(201);
  const c2=await contact("parent-child-b");expect(c2.status,c2.text).toBe(201);
  const first=await start(),v=await verify(first.data.challenge_id);expect(v.status,v.text).toBe(201);
  const next=await start({student_code:second,student_name:"Second Child"});
  expect(next.status,next.text).toBe(202);
  const w=await verify(next.data.challenge_id);expect(w.status,w.text).toBe(201);
  expect(w.data.parent.id).toBe(v.data.parent.id);
  expect((await profile(w.data.access_token)).data.children.map(x=>x.id).sort()).toEqual(["parent-child-a","parent-child-b"]);
  const bad=await h.request(teacher+"/students/parent-child-a/contacts/"+c.data.id+"/revoke",{...b,method:"POST",data:{}});
  expect(bad.status).toBe(404);
  const revoked=await h.request(teacher+"/students/parent-child-a/contacts/"+c.data.id+"/revoke",{...a,method:"POST",data:{}});
  expect(revoked.status,revoked.text).toBe(200);
  expect((await profile(w.data.access_token)).status).toBe(401);
  expect((await profile(v.data.access_token)).status).toBe(401);
  expect((await start()).status).toBe(401);
  expect((await h.db.prepare("SELECT COUNT(*) n FROM parent_student_links WHERE revoked_at IS NULL").first()).n).toBe(1);
},60000);
it("retains existing browser origin protection and rejects cookie authentication",async()=>{
  expect((await request("/registration/start",payload,{headers:{Origin:"https://other.test"}})).status).toBe(403);
  expect((await request("/registration/start",payload,{cookie:a.cookie})).status).toBe(403);
  expect((await profile("invalid")).status).toBe(401);
});

it("records monthly tuition, isolates parents and handles full payments and exemptions",async()=>{
 const c=await contact();expect(c.status,c.text).toBe(201);
 const s=await start();expect(s.status,s.text).toBe(202);
 const v=await verify(s.data.challenge_id);expect(v.status,v.text).toBe(201);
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
 const exempt=await h.request(path+"/2027-01",{...a,method:"PUT",data:{...record,due_date:"2027-01-25",paid_uzs:0,exempt:true,exemption_reason:"Scholarship"}});
 expect(exempt.status,exempt.text).toBe(200);
 expect(exempt.data).toMatchObject({status:"exempt",balance_uzs:0,reminder:null});
},60000);
