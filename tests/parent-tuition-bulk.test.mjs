import {describe,it,expect,beforeAll,afterAll} from "vitest";
import {harness,tick} from "./harness.mjs";
import {randomUUID,randomBytes} from "node:crypto";

describe("bulk monthly tuition tenant and payment safety",()=>{
 let h,a,b;
 beforeAll(async()=>{h=await harness({parent:true});a=await h.seedTeacher("Bulk Tuition A");b=await h.seedTeacher("Bulk Tuition B");});
 afterAll(async()=>{await h?.close();});
 it("applies price to active students across all pages, preserves protected rows and rejects foreign groups",async()=>{
  const request=(teacher,path,method="GET",data)=>h.request("/api/v2/teacher"+path,{...teacher,method,data});
  const group=async teacher=>{const r=await request(teacher,"/groups","POST",{name:"Bulk Group"});expect(r.status).toBe(201);return r.data.id;};
  const g=await group(a),foreign=await group(b);
  const student=async(teacher,name,group_id)=>{const r=await request(teacher,"/students","POST",{name,group_id});expect(r.status).toBe(201);return r.data.id;};
  const missing=await student(a,"Missing Tuition",g),protectedId=await student(a,"Protected Tuition",g),plain=await student(a,"Plain Tuition",g),outside=await student(a,"Other Group",null),inactive=await student(a,"Inactive Student",g),other=await student(b,"Foreign Student",foreign);
  await h.db.prepare("UPDATE students SET status='archived' WHERE id=? AND tenant_id=?").bind(inactive,a.tid).run();
  const month="2026-12",due="2026-12-25",path=id=>"/parent-center/students/"+id+"/tuition";
  const initial={due_date:due,amount_uzs:200000,discount_uzs:15000,discount_reason:"Reward",paid_uzs:10000,expected_revision:0};
  expect((await request(a,path(protectedId)+"/"+month,"PUT",initial)).status).toBe(200);
  expect((await request(a,path(plain)+"/"+month,"PUT",{...initial,discount_uzs:0,discount_reason:"",paid_uzs:0})).status).toBe(200);
  const bulk="/parent-center/tuition/bulk",d={billing_month:month,due_date:due,amount_uzs:250000,group_id:g,update_unpaid:false};
  expect((await h.request("/api/v2/teacher"+bulk,{method:"POST",data:d})).status).toBe(401);
  expect((await request(a,bulk,"POST",{...d,group_id:foreign})).status).toBe(404);
  expect((await request(a,bulk,"POST",d)).data).toMatchObject({total:3,changed:1,unchanged:2});
  expect((await request(a,bulk,"POST",{...d,update_unpaid:true})).data).toMatchObject({total:3,changed:1,unchanged:2});
  expect((await request(a,bulk,"POST",{...d,update_unpaid:true})).data).toMatchObject({changed:0});
  expect((await request(a,path(protectedId))).data.items[0]).toMatchObject({amount_uzs:200000,discount_uzs:15000,paid_uzs:10000,revision:1});
  expect((await request(a,path(plain))).data.items[0]).toMatchObject({amount_uzs:250000,revision:2});
  expect((await request(a,path(missing))).data.items[0]).toMatchObject({amount_uzs:250000,balance_uzs:250000});
  expect((await request(a,path(outside))).data.items).toHaveLength(0);
  expect((await request(a,path(inactive))).data.items).toHaveLength(0);
  expect((await request(b,path(other))).data.items).toHaveLength(0);
  expect((await request(a,bulk,"POST",{...d,group_id:null})).data).toMatchObject({total:4,changed:1,unchanged:3});
  expect((await request(a,path(outside))).data.items[0]).toMatchObject({amount_uzs:250000});
  // The roster endpoint returns at most 50 students; the bulk write is not paginated.
  const extraGroup=await request(a,"/groups","POST",{name:"Pagination Group"});
  expect(extraGroup.status).toBe(201);
  // A pagination fixture needs a subscription that allows more than 50 students.
  // Keep the actual quota trigger enabled; only this isolated tenant receives Pro.
  await h.db.prepare("INSERT INTO tenant_plans(tenant_id,plan,expires_at,note,updated_at) VALUES(?,'pro',?,'pagination fixture',?) ON CONFLICT(tenant_id) DO UPDATE SET plan=excluded.plan,expires_at=excluded.expires_at,note=excluded.note,updated_at=excluded.updated_at").bind(a.tid,tick()+86400,tick()).run();
  const limits=await h.db.prepare("SELECT plan,max_students FROM tenant_effective_limits WHERE tenant_id=?").bind(a.tid).first();
  expect(limits).toMatchObject({plan:"pro",max_students:300});
  // Seed the roster directly: do not bypass production rate limits for HTTP requests.
  const pageIds=Array.from({length:51},()=>randomUUID());
  await h.db.batch(pageIds.map((id,i)=>h.db.prepare("INSERT INTO students(id,tenant_id,group_id,student_code,name,note,created_at) VALUES(?,?,?,?,?,?,?)").bind(id,a.tid,extraGroup.data.id,randomBytes(16).toString("hex").toUpperCase(),"Pagination Student "+String(i).padStart(2,"0"),"",tick())));
  expect((await request(a,bulk,"POST",{...d,group_id:extraGroup.data.id})).data).toMatchObject({total:51,changed:51,unchanged:0});
  expect((await request(a,path(pageIds[50]))).data.items[0]).toMatchObject({amount_uzs:250000});
 },60000);
});
