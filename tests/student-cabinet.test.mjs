import { afterEach,beforeEach,describe,expect,it } from "vitest";
import { harness,tick,hash } from "./harness.mjs";
import { SignJWT } from "jose";
let h,a,b;
const code="ABCDEF0123456789ABCDEF0123456789";
const base="/api/v2/student-cabinet";
beforeEach(async()=>{
  h=await harness();a=await h.seedTeacher("Cabinet A");b=await h.seedTeacher("Cabinet B");
  await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind("student-a",a.tid,code,"Student A",tick()).run();
  await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind("student-b",b.tid,"1234567890ABCDEF1234567890ABCDEF","Student B",tick()).run();
},60000);
afterEach(async()=>{if(h)await h.close();},30000);
async function login(){
  const r=await h.request(base+"/login",{method:"POST",data:{code}});
  expect(r.status,r.text).toBe(200);
  const set=r.headers.get("set-cookie");
  expect(set).toContain("HttpOnly");expect(set).toContain("Max-Age=7200");expect(set).toContain("SameSite=Strict");
  return {cookie:/bilimuz_student_cabinet=[^;]+/.exec(set)[0],expires:r.data.expires_at};
}
describe("student cabinet fixed lifetime and notifications",()=>{
  it("restores a fixed two hour session, rejects missing/invalid and rotated codes",async()=>{
    expect((await h.request(base+"/session")).status).toBe(401);
    expect((await h.request(base+"/login",{method:"POST",data:{code:"ABC123"}})).status).toBe(401);
    const s=await login();
    expect(s.expires-tick()).toBeGreaterThanOrEqual(7195);
    const again=await h.request(base+"/session",{cookie:s.cookie});
    expect(again.data.expires_at).toBe(s.expires);
    expect(again.data.student_id).toBe("student-a");
    expect((await h.request(base+"/session",{cookie:"bilimuz_student_cabinet=bad"})).status).toBe(401);
    await h.db.prepare("UPDATE students SET student_code=? WHERE id='student-a'").bind("FEDCBA0123456789FEDCBA0123456789").run();
    expect((await h.request(base+"/session",{cookie:s.cookie})).status).toBe(401);
    expect((await h.request(base+"/notifications",{cookie:s.cookie})).status).toBe(401);
  });
  it("keeps legacy codes unchanged and requires a verified challenge plus a valid cabinet session for education",async()=>{
    const legacy="K48291";
    await h.db.prepare("UPDATE students SET student_code=? WHERE id='student-a'").bind(legacy).run();
    const books="/api/v2/public/textbooks";
    expect((await h.request(base+"/login",{method:"POST",data:{code:legacy}})).status).toBe(401);
    expect((await h.request(base+"/login",{method:"POST",data:{code:legacy,turnstile_token:"invalid"}})).status).toBe(403);
    expect((await h.request(books,{headers:{"X-Student-Code":legacy}})).status).toBe(401);
    const r=await h.request(base+"/login",{method:"POST",data:{code:legacy,turnstile_token:"test:student-cabinet"}});
    expect(r.status,r.text).toBe(200);
    expect(r.data.code).toBe(legacy);
    const cookie=/bilimuz_student_cabinet=[^;]+/.exec(r.headers.get("set-cookie"))[0];
    expect((await h.request(base+"/session",{cookie})).data.expires_at).toBe(r.data.expires_at);
    expect((await h.request(books,{cookie,headers:{"X-Student-Code":legacy}})).status).toBe(200);
    expect((await h.request(books,{cookie,headers:{"X-Student-Code":"B12345"}})).status).toBe(401);
    await h.db.prepare("UPDATE students SET student_code=? WHERE id='student-b'").bind(legacy).run();
    expect((await h.request(base+"/session",{cookie})).status).toBe(401);
    expect((await h.request(books,{cookie,headers:{"X-Student-Code":legacy}})).status).toBe(401);
    expect((await h.request(base+"/login",{method:"POST",data:{code:legacy,turnstile_token:"test:student-cabinet"}})).status).toBe(401);
    expect((await h.db.prepare("SELECT student_code FROM students WHERE id='student-a'").first()).student_code).toBe(legacy);
  });
  it("rejects an expired, correctly signed session",async()=>{
    const exp=tick()-1;
    const key=new TextEncoder().encode(hash("bilimuz-student-cabinet-v1:test-only-pepper-very-long-random-key"));
    const jwt=await new SignJWT({tenant:a.tid,codeHash:hash(code)}).setProtectedHeader({alg:"HS256"}).setIssuer("bilimuz-student-cabinet").setAudience("bilimuz-student-cabinet").setSubject("student-a").setIssuedAt(exp-7200).setExpirationTime(exp).sign(key);
    expect((await h.request(base+"/session",{cookie:"bilimuz_student_cabinet="+jwt})).status).toBe(401);
  });
  it("returns only assigned homework and own grading notifications",async()=>{
    const t=tick();
    for(const [id,tenant,target] of [["hw-a",a.tid,"student-a"],["hw-b",b.tid,"student-b"]]){
      await h.db.prepare("INSERT INTO assignments(id,tenant_id,title,target_student_id,created_at,updated_at) VALUES(?,?,?,?,?,?)").bind(id,tenant,id,target,t,t).run();
    }
    await h.db.prepare("INSERT INTO assignment_submissions(id,tenant_id,assignment_id,student_id,status,score,submitted_at,graded_at) VALUES(?,?,?,?, 'graded',90,?,?)").bind("sub-a",a.tid,"hw-a","student-a",t,t).run();
    const s=await login();const r=await h.request(base+"/notifications",{cookie:s.cookie});
    expect(r.status,r.text).toBe(200);expect(r.data.items.map(i=>i.kind).sort()).toEqual(["assignment","grade"]);
    expect(r.data.items.every(i=>i.detail==="hw-a")).toBe(true);
    const logout=await h.request(base+"/logout",{method:"POST",cookie:s.cookie,data:{}});
    expect(logout.status).toBe(200);expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
