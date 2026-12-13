import {afterEach,expect,it} from "vitest";
import {randomUUID} from "node:crypto";
import {harness,tick,createQuestion,createCard} from "./harness.mjs";
import {settleTuitionPrizes,applyTuitionPrizes} from "../apps/api/tuition-prizes";
let h;
afterEach(async()=>{await h?.close();});
it("awards exactly one clean highest-ranking attempt and credits only the next month",async()=>{
 h=await harness({parent:true});
 const teacher=await h.seedTeacher("Prize Teacher");
 const env={DB:h.db},t=tick(),end=t+600;
 const question=await createQuestion(h,teacher,1);
 const card=await createCard(h,teacher,[question],{ends_at:end,duration_minutes:10,tuition_reward:{percent:15,min_percent:95,max_minutes:10}});
 const ids=["slower","winner","violation","below","anonymous"];
 for(const id of ids.slice(0,4))await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind(id,teacher.tid,randomUUID().replaceAll("-","").toUpperCase(),id,t).run();
 for(const [i,student] of ids.entries()){
  const key=randomUUID();
  await h.db.prepare("INSERT INTO attempts(id,tenant_id,card_id,card_version,student_id,student_name,identity_hash,token_hash,start_key_hash,started_at,expires_at,submitted_at,status,percentage,violations_count) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'submitted',?,?)")
   .bind(key,teacher.tid,card.id,1,student==="anonymous"?null:student,student,key,key,key,t,end,t+[200,100,30,20,10][i],[100,100,100,90,100][i],student==="violation"?1:0).run();
 }
 expect(await settleTuitionPrizes(env,(end+299)*1000)).toBe(0);
 await settleTuitionPrizes(env,(end+301)*1000);
 await settleTuitionPrizes(env,(end+302)*1000);
 const prizes=(await h.db.prepare("SELECT * FROM tuition_prizes WHERE tenant_id=?").bind(teacher.tid).all()).results;
 expect(prizes).toHaveLength(1);
 const local=new Date(end*1000+5*3600000);
 const current=local.toISOString().slice(0,7);
 const next=new Date(Date.UTC(local.getUTCFullYear(),local.getUTCMonth()+1,1)).toISOString().slice(0,7);
 expect(prizes[0]).toMatchObject({student_id:"winner",billing_month:next,status:"pending",percent:15});
 for(const month of [current,next])await h.db.prepare("INSERT INTO parent_tuition(id,tenant_id,student_id,billing_month,due_date,amount_uzs,updated_by,created_at,updated_at) VALUES(?,?,?,?,?,200000,?,?,?)").bind(randomUUID(),teacher.tid,"winner",month,month+"-20",teacher.uid,t,t).run();
 await applyTuitionPrizes(env,teacher.tid,(end+301)*1000);
 expect((await h.db.prepare("SELECT SUM(discount_uzs) total FROM parent_tuition WHERE tenant_id=?").bind(teacher.tid).first()).total).toBe(0);
 const other=await h.seedTeacher("Other Prize Teacher");
 expect((await h.request("/api/v2/teacher/tuition-prizes/"+card.id+"/approve",{method:"POST",cookie:other.cookie,csrf:other.csrf,data:{}})).status).toBe(404);
 const approval=await h.request("/api/v2/teacher/tuition-prizes/"+card.id+"/approve",{method:"POST",cookie:teacher.cookie,csrf:teacher.csrf,data:{}});
 expect(approval.status,approval.text).toBe(200);
 await applyTuitionPrizes(env,teacher.tid,(end+302)*1000);
 const invoices=(await h.db.prepare("SELECT billing_month,discount_uzs,paid_uzs FROM parent_tuition WHERE tenant_id=? ORDER BY billing_month").bind(teacher.tid).all()).results;
 expect(invoices).toEqual([{billing_month:current,discount_uzs:0,paid_uzs:0},{billing_month:next,discount_uzs:30000,paid_uzs:0}]);
 expect(await h.db.prepare("SELECT status,applied_uzs FROM tuition_prizes WHERE tenant_id=?").bind(teacher.tid).first()).toEqual({status:"applied",applied_uzs:30000});
},60000);
