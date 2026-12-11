import {z} from "zod";
import type {Ctx} from "./types";
import {fail,first,id,now,rows,stmt} from "./core";
const money=z.number().int().min(0).max(1000000000);
export function validCalendarDate(value:string):boolean{
  if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)||value<"2000-01-01"||value>"2099-12-31")return false;
  const date=new Date(value+"T00:00:00Z");
  return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value;
}
export const tuitionMonth=z.string().regex(/^20[0-9]{2}-(0[1-9]|1[0-2])$/);
export const tuitionInput=z.object({
 due_date:z.string().refine(validCalendarDate),amount_uzs:money,discount_uzs:money.default(0),
 discount_reason:z.string().trim().max(300).default(""),paid_uzs:money.default(0),
 exempt:z.boolean().default(false),exemption_reason:z.string().trim().max(300).default(""),
 expected_revision:z.number().int().min(0).max(2147483646),
}).strict().refine(d=>d.discount_uzs<=d.amount_uzs&&d.paid_uzs<=d.amount_uzs-d.discount_uzs&&
 (d.discount_uzs===0||d.discount_reason.length>0)&&(!d.exempt||(d.paid_uzs===0&&d.exemption_reason.length>0)),"To‘lov, chegirma va imtiyoz ma’lumotlarini tekshiring");
export type TuitionRecord={id:string;billing_month:string;due_date:string;amount_uzs:number;discount_uzs:number;discount_reason:string;paid_uzs:number;exempt:number;exemption_reason:string;revision:number;created_at:number;updated_at:number};
export function tashkentDate(at:number=Date.now()){return new Date(at+5*3600000).toISOString().slice(0,10);}
export function tuitionView(r:TuitionRecord,today=tashkentDate()){
 const total=r.exempt?0:r.amount_uzs-r.discount_uzs,balance=total-r.paid_uzs;
 const days=Math.round((Date.parse(r.due_date+"T00:00:00Z")-Date.parse(today+"T00:00:00Z"))/86400000);
 const status=r.exempt?"exempt":balance===0?"paid":days<0?"overdue":r.paid_uzs>0?"partial":"unpaid";
 const stage=balance===0?null:days<0?"overdue":days===0?"due_today":days===1?"due_tomorrow":days<=3?"due_soon":null;
 const reminder=stage===null?null:{id:"tuition:"+r.id+":"+r.due_date+":"+stage,kind:"tuition",stage,
 title:stage==="overdue"?"To‘lov muddati o‘tdi":stage==="due_today"?"Bugun to‘lov kuni":stage==="due_tomorrow"?"Ertaga to‘lov kuni":"To‘lov muddati yaqinlashmoqda",
 billing_month:r.billing_month,due_date:r.due_date,balance_uzs:balance};
 return {...r,exempt:Boolean(r.exempt),currency:"UZS",total_uzs:total,balance_uzs:balance,days_until_due:days,status,reminder};
}
const columns="id,billing_month,due_date,amount_uzs,discount_uzs,discount_reason,paid_uzs,exempt,exemption_reason,revision,created_at,updated_at";
export async function listTuition(c:Ctx,tenant:string,student:string){
 const items=await rows<TuitionRecord>(c.env.DB,"SELECT "+columns+" FROM parent_tuition WHERE tenant_id=? AND student_id=? ORDER BY billing_month DESC LIMIT 120",tenant,student);
 const today=tashkentDate();
 return {today,currency:"UZS",items:items.map(row=>tuitionView(row,today))};
}
export async function saveTuition(c:Ctx,tenant:string,student:string,month:string,d:z.infer<typeof tuitionInput>){
 const ts=now(),actor=c.get("principal").userId;
 const fields=[d.due_date,d.amount_uzs,d.discount_uzs,d.discount_uzs>0?d.discount_reason:"",d.paid_uzs,d.exempt?1:0,d.exempt?d.exemption_reason:"",actor];
 const live="EXISTS(SELECT 1 FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE s.id=? AND s.tenant_id=? AND s.status='active' AND t.status='active')";
 const r=d.expected_revision===0?
 await stmt(c.env.DB,"INSERT INTO parent_tuition(id,tenant_id,student_id,billing_month,due_date,amount_uzs,discount_uzs,discount_reason,paid_uzs,exempt,exemption_reason,updated_by,created_at,updated_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE "+live+" ON CONFLICT(tenant_id,student_id,billing_month) DO NOTHING",id(),tenant,student,month,...fields,ts,ts,student,tenant).run():
 await stmt(c.env.DB,"UPDATE parent_tuition SET due_date=?,amount_uzs=?,discount_uzs=?,discount_reason=?,paid_uzs=?,exempt=?,exemption_reason=?,updated_by=?,updated_at=?,revision=revision+1 WHERE tenant_id=? AND student_id=? AND billing_month=? AND revision=? AND "+live,...fields,ts,tenant,student,month,d.expected_revision,student,tenant).run();
 if(r.meta.changes!==1)fail("To‘lov ma’lumoti o‘zgargan yoki o‘quvchi faol emas. Yangilang.",409);
 const item=await first<TuitionRecord>(c.env.DB,"SELECT "+columns+" FROM parent_tuition WHERE tenant_id=? AND student_id=? AND billing_month=?",tenant,student,month);
 return tuitionView(item!);
}
