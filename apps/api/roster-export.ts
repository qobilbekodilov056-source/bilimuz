import { Hono } from "hono";
import type { AppEnv } from "./types";
import { fail, rate, rows } from "./core";
import { makeWorkbook } from "./spreadsheet";

export const rosterExport = new Hono<AppEnv>();
rosterExport.get("/groups", async c => {
  const groups = await rows(c.env.DB, "SELECT id,name FROM groups WHERE tenant_id=? ORDER BY normalized_name,id LIMIT 1001", c.get("principal").tenantId);
  if (groups.length > 1000) fail("Guruhlar soni eksport limitidan oshdi",413);
  return c.json({items:groups});
});
rosterExport.get("/xlsx", async c => {
  const p = c.get("principal");
  await rate(c,"roster-export",10,3600,p.userId);
  const all = c.req.query("scope") === "all";
  const ids = [...new Set(c.req.queries("group_id") || [])];
  if ((!all && !ids.length) || (all && ids.length) || ids.length > 100 || ids.some(x=>!x || x.length>80)) fail("Guruhlarni tanlang",422);
  const groups = await rows(c.env.DB, `SELECT id,name FROM groups WHERE tenant_id=? AND (?=1 OR id IN (SELECT value FROM json_each(?))) ORDER BY normalized_name,id LIMIT 1001`,p.tenantId,all?1:0,JSON.stringify(ids));
  if (!all && groups.length!==ids.length) fail("Guruh topilmadi",404);
  if (groups.length>1000) fail("Guruhlar soni eksport limitidan oshdi",413);
  const students = await rows(c.env.DB,`SELECT name,group_id,status FROM students WHERE tenant_id=? AND (?=1 OR group_id IN (SELECT value FROM json_each(?))) ORDER BY name COLLATE NOCASE,id LIMIT 10001`,p.tenantId,all?1:0,JSON.stringify(ids));
  if (students.length>10000) fail("Bir eksportda 10 000 o‘quvchigacha; kamroq guruh tanlang",413);
  const byGroup = new Map<string,typeof students>();
  for (const s of students) { const k=String(s.group_id||""); const list=byGroup.get(k)||[]; list.push(s); byGroup.set(k,list); }
  const date=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tashkent"}).format(new Date());
  const sheet=(name:string, members:typeof students)=>({name, data:[["Guruh",name],["O‘quvchilar soni",members.length],["Eksport sanasi",date],["№","Familiya va ism","Guruh","Holati"],...members.sort((a,b)=>String(a.name).localeCompare(String(b.name),"uz")).map((s,i)=>[i+1,String(s.name),name,s.status==="active"?"Faol":s.status==="archived"?"Arxiv":String(s.status)])]});
  const sheets=groups.map(g=>sheet(String(g.name),byGroup.get(String(g.id))||[]));
  if (all && (byGroup.has("") || !sheets.length)) sheets.push(sheet("Guruhsiz",byGroup.get("")||[]));
  c.header("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  c.header("Content-Disposition",'attachment; filename="BilimUZ_Guruhlar.xlsx"');
  c.header("Cache-Control","private, no-store");
  return c.body(makeWorkbook(sheets));
});
