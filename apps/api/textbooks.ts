import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Ctx } from "./types";
import { body, fail, first, id, now, rate, rows, stmt } from "./core";
import { educationStudent } from "./student-education";

export const textbooksTeacher = new Hono<AppEnv>();
export const textbooksStudent = new Hono<AppEnv>();
const validDate=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10)===s;
const schema=z.object({title:z.string().trim().min(2).max(160),subject:z.string().trim().min(2).max(100),topic:z.string().trim().max(160).default(""),author_name:z.string().trim().max(120).default(""),summary:z.string().trim().max(1000).default(""),lesson_number:z.number().int().min(1).max(999).nullable(),lesson_date:z.string().refine(validDate),audience:z.enum(["all","groups"]),group_ids:z.array(z.string().min(1).max(80)).max(1000),status:z.enum(["draft","published"])}).strict().refine(d=>d.audience==="all"?d.group_ids.length===0:d.group_ids.length>0,{message:"Guruhlarni tanlang"});
type Details=z.infer<typeof schema>;
const fields="b.id,b.title,b.subject,b.topic,b.author_name,b.summary,b.lesson_number,b.lesson_date,b.audience,b.status,b.pdf_name,b.pdf_size,b.created_at,b.updated_at";
async function validateGroups(c:Ctx,d:Details) {
  const ids=[...new Set(d.group_ids)];
  if(ids.length!==d.group_ids.length) fail("Takroriy guruh",422);
  const matched=await rows(c.env.DB,"SELECT id FROM groups WHERE tenant_id=? AND id IN (SELECT value FROM json_each(?))",c.get("principal").tenantId,JSON.stringify(ids));
  if(matched.length!==ids.length) fail("Guruh topilmadi",404);
}
async function own(c:Ctx) {
  const book=await first(c.env.DB,"SELECT * FROM teacher_textbooks WHERE tenant_id=? AND id=? AND status!='archived'",c.get("principal").tenantId,c.req.param("id"));
  if(!book) fail("Darslik topilmadi",404);
  return book;
}
function groupInsert(c:Ctx,tid:string,bid:string,d:Details) {return stmt(c.env.DB,"INSERT INTO teacher_textbook_groups(tenant_id,textbook_id,group_id) SELECT ?,?,value FROM json_each(?)",tid,bid,JSON.stringify(d.group_ids));}
textbooksTeacher.get("/",async c=>{
  const tid=c.get("principal").tenantId;
  const group=c.req.query("group_id")||"", month=c.req.query("month")||"";
  if(month&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail("Oy noto‘g‘ri",422);
  if(group&&!await first(c.env.DB,"SELECT id FROM groups WHERE tenant_id=? AND id=?",tid,group)) fail("Guruh topilmadi",404);
  const items=await rows(c.env.DB,`SELECT ${fields},(SELECT json_group_array(g.group_id) FROM teacher_textbook_groups g WHERE g.tenant_id=b.tenant_id AND g.textbook_id=b.id) group_ids FROM teacher_textbooks b WHERE b.tenant_id=? AND b.status!='archived' AND (?='' OR b.lesson_date LIKE ?) AND (?='' OR b.audience='all' OR EXISTS(SELECT 1 FROM teacher_textbook_groups g WHERE g.tenant_id=b.tenant_id AND g.textbook_id=b.id AND g.group_id=?)) ORDER BY b.lesson_date DESC,b.lesson_number,b.id LIMIT 1001`,tid,month,month+"%",group,group);
  if(items.length>1000) fail("Darsliklar soni limitdan oshdi; oy bo‘yicha tanlang",413);
  return c.json({items:items.map(b=>({...b,group_ids:JSON.parse(b.group_ids||"[]")}))});
});
textbooksTeacher.post("/",async c=>{
  const p=c.get("principal"),tid=p.tenantId!;
  await rate(c,"textbook-upload",20,3600,p.userId);
  const form=await c.req.formData().catch(()=>null);
  let raw:unknown;try{raw=JSON.parse(String(form?.get("metadata")||""));}catch{fail("Darslik ma’lumotlari noto‘g‘ri",422);}
  const d=schema.parse(raw); await validateGroups(c,d);
  const file=form?.get("file");
  if(!file||typeof file==="string") fail("PDF tanlanmadi",422);
  if(file.size>15*1024*1024) fail("PDF 15 MB dan oshmasligi kerak",413);
  if(file.size<5||!/\.pdf$/i.test(file.name)||!["","application/pdf","application/octet-stream"].includes(file.type)||await file.slice(0,5).text()!=="%PDF-") fail("PDF formati noto‘g‘ri",422);
  const count=await first(c.env.DB,"SELECT COUNT(*) n FROM teacher_textbooks WHERE tenant_id=? AND status!='archived'",tid);
  if(Number(count?.n)>=1000) fail("Darsliklar limiti tugadi",413);
  const bid=id(),key=`textbooks/${tid}/${bid}.pdf`,t=now();
  await c.env.FILES.put(key,await file.arrayBuffer(),{httpMetadata:{contentType:"application/pdf"}});
  try {await c.env.DB.batch([stmt(c.env.DB,`INSERT INTO teacher_textbooks(id,tenant_id,title,subject,topic,author_name,lesson_number,lesson_date,summary,audience,status,pdf_key,pdf_name,pdf_size,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,bid,tid,d.title,d.subject,d.topic,d.author_name,d.lesson_number,d.lesson_date,d.summary,d.audience,d.status,key,file.name.slice(0,180),file.size,t,t),groupInsert(c,tid,bid,d)]);}
  catch(e){ /* Do not delete a committed object after an ambiguous DB response. */
    try {const existing=await first(c.env.DB,"SELECT id FROM teacher_textbooks WHERE tenant_id=? AND id=?",tid,bid);if(!existing) await c.env.FILES.delete(key);}catch{console.warn("TEXTBOOK_UPLOAD_RECONCILE_REQUIRED");} throw e;
  }
  return c.json({id:bid},201);
});
textbooksTeacher.put("/:id",async c=>{
  const b=await own(c),tid=c.get("principal").tenantId!,d=await body(c,schema);await validateGroups(c,d);
  await c.env.DB.batch([stmt(c.env.DB,`UPDATE teacher_textbooks SET title=?,subject=?,topic=?,author_name=?,lesson_number=?,lesson_date=?,summary=?,audience=?,status=?,updated_at=? WHERE tenant_id=? AND id=? AND status!='archived'`,d.title,d.subject,d.topic,d.author_name,d.lesson_number,d.lesson_date,d.summary,d.audience,d.status,now(),tid,b.id),stmt(c.env.DB,"DELETE FROM teacher_textbook_groups WHERE tenant_id=? AND textbook_id=?",tid,b.id),groupInsert(c,tid,b.id,d)]);
  return c.json({ok:true});
});
textbooksTeacher.delete("/:id",async c=>{const b=await own(c);await stmt(c.env.DB,"UPDATE teacher_textbooks SET status='archived',updated_at=? WHERE tenant_id=? AND id=?",now(),b.tenant_id,b.id).run();return c.json({ok:true});});
async function sendPdf(c:Ctx,key:string) {
  const file=await c.env.FILES.get(key);if(!file||file.httpMetadata?.contentType!=="application/pdf") fail("PDF topilmadi",404);
  return new Response(file.body,{headers:{"Content-Type":"application/pdf","Content-Disposition":c.req.query("download")==="1"?'attachment; filename="darslik.pdf"':'inline; filename="darslik.pdf"',"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
}
textbooksTeacher.get("/:id/pdf",async c=>sendPdf(c,String((await own(c)).pdf_key)));
const access=`FROM teacher_textbooks b JOIN students s ON s.tenant_id=b.tenant_id AND s.id=? AND s.status='active' JOIN tenants t ON t.id=b.tenant_id AND t.status='active' WHERE b.tenant_id=? AND b.status='published' AND (b.audience='all' OR EXISTS(SELECT 1 FROM teacher_textbook_groups g WHERE g.tenant_id=b.tenant_id AND g.textbook_id=b.id AND g.group_id=s.group_id))`;
async function student(c:Ctx){const s=await educationStudent(c);if(!s)fail("O‘quvchi kodi tasdiqlanmadi",401);return s;}
textbooksStudent.get("/",async c=>{const s=await student(c);const items=await rows(c.env.DB,`SELECT ${fields} ${access} ORDER BY b.lesson_date DESC,b.lesson_number,b.id LIMIT 1001`,s.id,s.tenant_id);if(items.length>1000)fail("Darsliklar soni limitdan oshdi",413);return c.json({items});});
textbooksStudent.get("/:id/pdf",async c=>{const s=await student(c);const b=await first(c.env.DB,`SELECT b.pdf_key ${access} AND b.id=?`,s.id,s.tenant_id,c.req.param("id"));if(!b)fail("Darslik topilmadi",404);return sendPdf(c,b.pdf_key);});
