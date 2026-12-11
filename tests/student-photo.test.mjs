import {afterEach,beforeEach,expect,it} from "vitest";
import {harness,tick} from "./harness.mjs";
let h,a,one,two;
const root="/api/v2/student-cabinet",code="PH1234";
// Real 1x1 static lossless WebP fixture, not a renamed JPEG.
const image=Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==","base64");
async function login(code){
 const r=await h.request(root+"/login",{method:"POST",data:{code,turnstile_token:"test:student-cabinet"}});
 expect(r.status,r.text).toBe(200);return {cookie:/bilimuz_student_cabinet=[^;]+/.exec(r.headers.get("set-cookie"))[0]};
}
function form(bytes=image,type="image/webp"){
 const f=new FormData();f.append("photo",new Blob([bytes],{type}),"profile.webp");return f;
}
beforeEach(async()=>{
 h=await harness();a=await h.seedTeacher("Photo owner");
 for(const [id,c] of [["photo-one",code],["photo-two","PH1235"]])await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind(id,a.tid,c,id,tick()).run();
 one=await login(code);two=await login("PH1235");
},60000);
afterEach(async()=>{if(h)await h.close();},30000);
it("accepts bounded WebP only for the active student's private profile",async()=>{
 const path=root+"/photo/photo-one";
 expect((await h.request(path,{method:"POST",form:form()})).status).toBe(401);
 expect((await h.request(path,{...two,method:"POST",form:form()})).status).toBe(404);
 expect((await h.request(path,{...one,method:"POST",form:form(Buffer.from("not an image"))})).status).toBe(422);
 const saved=await h.request(path,{...one,method:"POST",form:form()});expect(saved.status,saved.text).toBe(200);
 expect(saved.data).toMatchObject({width:1,height:1,bytes:image.length});
 expect((await h.request(root+"/session",one)).data.photo_version).toBe(saved.data.version);
 expect((await h.request(path,two)).status).toBe(404);
 expect((await h.request(path)).status).toBe(401);
 const stored=await h.db.prepare("SELECT image_b64 FROM student_profile_photos WHERE student_id='photo-one'").first();
 expect(stored.image_b64).toBe(image.toString("base64"));
 expect((await h.request(path,one)).headers.get("content-type")).toBe("image/webp");
 expect((await h.request(path,{...one,method:"DELETE"})).status).toBe(200);
 expect((await h.request(root+"/session",one)).data.photo_version).toBeNull();
 expect((await h.request(path,one)).status).toBe(404);
 expect((await h.db.prepare("SELECT student_code FROM students WHERE id='photo-one'").first()).student_code).toBe(code);
},60000);
