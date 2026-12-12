import {z} from "zod";
import type {Bindings,Ctx} from "./types";
import {fail,first,now,rows,scoped,stmt} from "./core";
import {tashkentDate,tuitionMonth,tuitionView,type TuitionRecord} from "./parent-tuition";
import {applyTuitionPrizes} from "./tuition-prizes";

export const ruleInput=z.object({
 scope_type:z.enum(["all","group","student"]),
 scope_id:z.string().max(120),
 enabled:z.boolean(),
 amount_uzs:z.number().int().min(0).max(1000000000),
 create_day:z.number().int().min(1).max(31),
 due_day:z.number().int().min(1).max(31),
 create_time:z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
 include_new:z.boolean(),
 exempt:z.boolean(),
 effective_month:tuitionMonth,
}).strict().refine(d=>d.due_day>=d.create_day&&(d.scope_type==="all"?d.scope_id==="":d.scope_id.length>0)&&(!d.exempt||d.amount_uzs===0),"Avtomatizatsiya sozlamalarini tekshiring");
export async function saveRule(c:Ctx,tenant:string,d:z.infer<typeof ruleInput>){
 if(d.scope_type==="student")await scoped(c,"students",d.scope_id);
 if(d.scope_type==="group")await scoped(c,"groups",d.scope_id);
 if(d.effective_month<tashkentDate().slice(0,7))fail("Boshlanish oyi o‘tgan davr bo‘lishi mumkin emas",422);
 await stmt(c.env.DB,`INSERT INTO tuition_automation_rules(tenant_id,scope_type,scope_id,enabled,amount_uzs,create_day,due_day,create_time,include_new,exempt,effective_month,updated_by,updated_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tenant_id,scope_type,scope_id) DO UPDATE SET enabled=excluded.enabled,amount_uzs=excluded.amount_uzs,create_day=excluded.create_day,due_day=excluded.due_day,create_time=excluded.create_time,include_new=excluded.include_new,exempt=excluded.exempt,effective_month=excluded.effective_month,updated_by=excluded.updated_by,updated_at=excluded.updated_at`,
 tenant,d.scope_type,d.scope_id,+d.enabled,d.amount_uzs,d.create_day,d.due_day,d.create_time,+d.include_new,+d.exempt,d.effective_month,c.get("principal").userId,now()).run();
}
export async function listRules(c:Ctx,tenant:string){
 return rows(c.env.DB,`SELECT r.scope_type,r.scope_id,r.enabled,r.amount_uzs,r.create_day,r.due_day,r.create_time,r.include_new,r.exempt,r.effective_month,
 CASE r.scope_type WHEN 'all' THEN 'Barcha o‘quvchilar' WHEN 'group' THEN g.name ELSE s.name END scope_name
 FROM tuition_automation_rules r LEFT JOIN groups g ON g.tenant_id=r.tenant_id AND g.id=r.scope_id AND r.scope_type='group'
 LEFT JOIN students s ON s.tenant_id=r.tenant_id AND s.id=r.scope_id AND r.scope_type='student'
 WHERE r.tenant_id=? ORDER BY r.scope_type,r.scope_id`,tenant);
}
// Current-month catch-up is automatic. Never back-bill a historical roster.
export async function generateMonthlyTuition(env:Bindings,at=Date.now(),tenant?:string){
 const local=new Date(at+5*3600000).toISOString();
 const month=local.slice(0,7),today=local.slice(0,16).replace("T"," "),ts=Math.floor(at/1000);
 const lastDay=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
 const r=await stmt(env.DB,`WITH eligible AS MATERIALIZED (
 SELECT s.id,s.tenant_id,s.created_at,r.amount_uzs,r.exempt,r.include_new,r.enabled,r.updated_by,
 ?||'-'||printf('%02d',MIN(r.create_day,?))||' '||r.create_time ready_at,
 ?||'-'||printf('%02d',MIN(r.due_day,?)) due_date,
 ROW_NUMBER() OVER(PARTITION BY s.tenant_id,s.id ORDER BY CASE r.scope_type WHEN 'student' THEN 3 WHEN 'group' THEN 2 ELSE 1 END DESC) priority
 FROM students s JOIN tenants t ON t.id=s.tenant_id AND t.status='active'
 JOIN tuition_automation_rules r ON r.tenant_id=s.tenant_id AND r.effective_month<=? AND
 (r.scope_type='all' OR (r.scope_type='group' AND r.scope_id=s.group_id) OR (r.scope_type='student' AND r.scope_id=s.id))
 WHERE s.status='active' AND (? IS NULL OR s.tenant_id=?)
 AND NOT EXISTS(SELECT 1 FROM parent_tuition p WHERE p.tenant_id=s.tenant_id AND p.student_id=s.id AND p.billing_month=?)
 )
 INSERT INTO parent_tuition(id,tenant_id,student_id,billing_month,due_date,amount_uzs,discount_uzs,discount_reason,paid_uzs,exempt,exemption_reason,updated_by,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),tenant_id,id,?,due_date,amount_uzs,0,'',0,exempt,CASE WHEN exempt=1 THEN 'Doimiy imtiyoz' ELSE '' END,updated_by,?,?
 FROM eligible WHERE priority=1 AND enabled=1 AND ready_at<=? AND (include_new=1 OR created_at<=unixepoch(ready_at||':00','-5 hours'))
 ORDER BY tenant_id,id LIMIT 1000
 ON CONFLICT(tenant_id,student_id,billing_month) DO NOTHING`,
 month,lastDay,month,lastDay,month,tenant??null,tenant??null,month,month,ts,ts,today).run();
 return r.meta.changes;
}
export const receiveInput=z.object({amount_uzs:z.number().int().min(1).max(1000000000),expected_revision:z.number().int().min(1).max(2147483646)}).strict();
export async function receiveTuition(c:Ctx,tenant:string,student:string,month:string,d:z.infer<typeof receiveInput>){
 await applyTuitionPrizes(c.env,tenant);
 const item=await first<TuitionRecord>(c.env.DB,`UPDATE parent_tuition SET paid_uzs=paid_uzs+?,revision=revision+1,updated_at=?,updated_by=?
 WHERE tenant_id=? AND student_id=? AND billing_month=? AND revision=? AND exempt=0 AND amount_uzs-discount_uzs-paid_uzs>=?
 AND EXISTS(SELECT 1 FROM students s JOIN tenants t ON t.id=s.tenant_id AND t.status='active' WHERE s.tenant_id=? AND s.id=? AND s.status='active')
 RETURNING *`,d.amount_uzs,now(),c.get("principal").userId,tenant,student,month,d.expected_revision,d.amount_uzs,tenant,student);
 if(!item)fail("To‘lov o‘zgargan yoki summa qoldiqdan katta. Ro‘yxatni yangilang.",409);
 return tuitionView(item);
}
