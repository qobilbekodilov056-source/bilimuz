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

it("accepts real opaque Chromium WebP with ICCP, preserves the frame and strips the profile",async()=>{
 const path=root+"/photo/photo-one";
 // Real 16x9 Chromium canvas.toDataURL("image/webp",0.94) fixture.
 const chrome=Buffer.from("UklGRlICAABXRUJQVlA4WAoAAAAgAAAADwAACAAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggZAAAADACAJ0BKhAACQAAgAolAF2FoQA+0i8S+OAAAP7//uSP/+9kVP/3gt9CtGf1tPBVf++Apv4efxaa+3wwcLy6vFDT+t7jf+6I+vv/H5R+F//mi//Ipr/5Cy/Evl/5MkEpUf1AAAA=","base64");
 expect(chrome.toString("ascii",12,16)).toBe("VP8X");
 expect(chrome.toString("ascii",30,34)).toBe("ICCP");
 const start=38+chrome.readUInt32LE(34)+(chrome.readUInt32LE(34)%2);
 const malformed=Buffer.from(chrome);malformed[24]++;
 const forbidden=Buffer.from(chrome);forbidden[20]|=0x08;
 const truncated=chrome.subarray(0,chrome.length-1);
 for(const bad of [malformed,forbidden,truncated]){
  expect((await h.request(path,{...one,method:"POST",form:form(bad)})).status).toBe(422);
 }
 const shared=form(chrome);shared.append("share_group","1");
 const saved=await h.request(path,{...one,method:"POST",form:shared});
 expect(saved.status,saved.text).toBe(200);
 expect(saved.data).toMatchObject({width:16,height:9,shared:true,bytes:12+chrome.length-start});
 const stored=await h.db.prepare("SELECT image_b64,share_group FROM student_profile_photos WHERE student_id='photo-one'").first();
 const bytes=Buffer.from(stored.image_b64,"base64");
 expect(bytes.toString("ascii",12,16)).toBe("VP8 ");
 expect(bytes.subarray(12)).toEqual(chrome.subarray(start));
 expect(bytes.readUInt32LE(4)).toBe(bytes.length-8);
 expect(stored.share_group).toBe(1);
 expect((await h.request(path,two)).status).toBe(404);
 expect((await h.request(path,one)).headers.get("content-type")).toBe("image/webp");
},60000);
