import { Hono } from "hono";
import type { AppEnv, Ctx } from "./types";
import { body, fail, first, id, now, rows, stmt } from "./core";
import { z } from "zod";
import { hasTeacherFeature } from "./plan-engine";
import { toCsv } from "./spreadsheet";

export const educationStudio = new Hono<AppEnv>();

// All routes inherit teacher workspace authentication, CSRF and rate limits.
async function filters(c: Ctx) {
  const tid = c.get("principal").tenantId!;
  const days = Number(c.req.query("days") || "30");
  if (![7, 30, 90].includes(days)) fail("Davr 7, 30 yoki 90 kun bo‘lishi kerak", 422);
  const group = c.req.query("group") || "";
  if (group && !await first(c.env.DB, "SELECT id FROM groups WHERE tenant_id=? AND id=?", tid, group)) fail("Guruh topilmadi", 404);
  const end = now();
  return { tid, group, since: end - days * 86400, end, days };
}

const studentStats = `SELECT s.id,s.name,g.name group_name,COUNT(a.id) attempts,
 ROUND(AVG(a.percentage),1) average,MAX(a.percentage) best
 FROM students s LEFT JOIN groups g ON g.tenant_id=s.tenant_id AND g.id=s.group_id
 LEFT JOIN attempts a ON a.tenant_id=s.tenant_id AND a.student_id=s.id AND a.status='submitted' AND a.submitted_at>=? AND a.submitted_at<=?
 WHERE s.tenant_id=? AND s.status='active' AND (?='' OR s.group_id=?)
 GROUP BY s.id,s.name,g.name ORDER BY average DESC,s.id LIMIT 2501`;

educationStudio.get("/overview", async c => {
  const {tid,group,since,end,days} = await filters(c);
  const db = c.env.DB;
  const pro = await hasTeacherFeature(db,tid,"education_analytics");
  const ultra = await hasTeacherFeature(db,tid,"knowledge_map");
  const homework = await hasTeacherFeature(db,tid,"individual_homework");
  if (!pro && (group || days !== 30)) fail("Filtrlar PRO va ULTRA tarifida",403);
  const students = await first(db, `SELECT COUNT(*) total FROM students WHERE tenant_id=? AND status='active' AND (?='' OR group_id=?)`,tid,group,group);
  const attendance = await first(db, `SELECT COUNT(*) marked,SUM(CASE WHEN r.status IN ('present','late') THEN 1 ELSE 0 END) attended
    FROM attendance_records r JOIN students s ON s.tenant_id=r.tenant_id AND s.id=r.student_id
    WHERE r.tenant_id=? AND s.status='active' AND (?='' OR s.group_id=?) AND r.lesson_date>=date(?,'unixepoch','+5 hours') AND r.lesson_date<=date(?,'unixepoch','+5 hours')`,tid,group,group,since,end);
  const attempts = await first(db, `SELECT COUNT(*) completed,ROUND(AVG(a.percentage),1) average FROM attempts a JOIN students s ON s.tenant_id=a.tenant_id AND s.id=a.student_id WHERE a.tenant_id=? AND s.status='active' AND (?='' OR s.group_id=?) AND a.status='submitted' AND a.submitted_at BETWEEN ? AND ?`,tid,group,group,since,end);
  const pending = await first(db, `SELECT COUNT(*) total FROM assignment_submissions sub JOIN students s ON s.tenant_id=sub.tenant_id AND s.id=sub.student_id JOIN assignments a ON a.tenant_id=sub.tenant_id AND a.id=sub.assignment_id WHERE sub.tenant_id=? AND s.status='active' AND (?='' OR s.group_id=?) AND sub.status='submitted' AND a.status!='archived'`,tid,group,group);
  const groups = await rows(db,"SELECT id,name FROM groups WHERE tenant_id=? ORDER BY name,id",tid);
  const ranking = pro ? await rows(db,studentStats,since,end,tid,group,group) : [];
  const trend = pro ? await rows(db,`SELECT date(a.submitted_at,'unixepoch','+5 hours') day,COUNT(*) attempts,ROUND(AVG(a.percentage),1) average FROM attempts a JOIN students s ON s.tenant_id=a.tenant_id AND s.id=a.student_id WHERE a.tenant_id=? AND s.status='active' AND (?='' OR s.group_id=?) AND a.status='submitted' AND a.submitted_at BETWEEN ? AND ? GROUP BY day ORDER BY day`,tid,group,group,since,end) : [];
  return c.json({students:students?.total || 0,attendance,attempts,pending:pending?.total || 0,groups,ranking:ranking.slice(0,2500),truncated:ranking.length>2500,trend,pro,ultra,homework,days});
});

const topicStats = `SELECT json_extract(v.content_json,'$.category') category,COALESCE(NULLIF(json_extract(v.content_json,'$.topic'),''),'') topic,
 COUNT(*) observations,SUM(CASE WHEN aa.is_correct=1 THEN 1 ELSE 0 END) correct,
 ROUND(100.0*SUM(CASE WHEN aa.is_correct=1 THEN 1 ELSE 0 END)/COUNT(*),1) accuracy
 FROM attempts a JOIN attempt_questions aq ON aq.tenant_id=a.tenant_id AND aq.attempt_id=a.id
 JOIN question_versions v ON v.tenant_id=aq.tenant_id AND v.id=aq.question_version_id
 LEFT JOIN attempt_answers aa ON aa.tenant_id=aq.tenant_id AND aa.attempt_id=aq.attempt_id AND aa.position=aq.position
 WHERE a.tenant_id=? AND a.student_id=? AND a.status='submitted' AND a.submitted_at BETWEEN ? AND ?
 GROUP BY category,topic ORDER BY accuracy,category,topic LIMIT 201`;

educationStudio.get("/students/:id/knowledge", async c => {
  const {tid,since,end,days} = await filters(c);
  if (!await hasTeacherFeature(c.env.DB,tid,"knowledge_map")) fail("Bilim xaritasi ULTRA tarifida",403);
  const student = await first(c.env.DB,"SELECT id,name FROM students WHERE tenant_id=? AND id=? AND status='active'",tid,c.req.param("id"));
  if (!student) fail("O‘quvchi topilmadi",404);
  const topics = await rows(c.env.DB,topicStats,tid,student.id,since,end);
  return c.json({student,days,truncated:topics.length>200,topics:topics.slice(0,200).map(t=>({...t,level: Number(t.observations)<5 ? "insufficient" : Number(t.accuracy)<60 ? "support" : Number(t.accuracy)>=80 ? "strong" : "developing"}))});
});

educationStudio.get("/report.csv", async c => {
  const {tid,group,since,end} = await filters(c);
  if (!await hasTeacherFeature(c.env.DB,tid,"education_analytics")) fail("Hisobot PRO va ULTRA tarifida",403);
  const items = await rows(c.env.DB,studentStats,since,end,tid,group,group);
  if (items.length>2500) fail("Hisobot uchun bitta guruhni tanlang",422);
  c.header("Content-Type","text/csv; charset=utf-8");
  c.header("Content-Disposition",'attachment; filename="bilimuz-education.csv"');
  return c.body(toCsv([["O‘quvchi","Guruh","Testlar","O‘rtacha %","Eng yuqori %"],...items.map(x=>[x.name,x.group_name,x.attempts,x.average,x.best])]));
});

// Explicit teacher approval: this is a text assignment, not a synthetic exam score.
educationStudio.post("/students/:id/homework", async c => {
  const tid = c.get("principal").tenantId!;
  if (!await hasTeacherFeature(c.env.DB,tid,"individual_homework")) fail("Individual vazifa ULTRA tarifida",403);
  const student = await first(c.env.DB,"SELECT id,student_code FROM students WHERE tenant_id=? AND id=? AND status='active'",tid,c.req.param("id"));
  if (!student) fail("O‘quvchi topilmadi",404);
  if (!/^[A-F0-9]{32}$/.test(String(student.student_code))) fail("Avval o‘quvchi kodini xavfsiz yangilang",409);
  const d = await body(c,z.object({title:z.string().trim().min(2).max(160),description:z.string().trim().min(10).max(4000),due_at:z.number().int().nullable().optional().default(null)}));
  const ts=now();
  if (d.due_at !== null && (d.due_at<=ts || d.due_at>ts+365*86400)) fail("Vazifa muddati kelgusi 365 kun ichida bo‘lishi kerak",422);
  const aid=id();
  const result=await stmt(c.env.DB,`INSERT INTO assignments(id,tenant_id,group_id,target_student_id,title,description,kind,max_score,due_at,status,created_at,updated_at)
     SELECT ?,s.tenant_id,NULL,s.id,?,?,'text',100,?,'active',?,? FROM students s JOIN tenants t ON t.id=s.tenant_id
     JOIN tenant_effective_limits e ON e.tenant_id=s.tenant_id
     WHERE s.tenant_id=? AND s.id=? AND s.status='active' AND t.status='active' AND e.plan='center' AND s.student_code=?
       AND NOT EXISTS (SELECT 1 FROM system_settings cfg, json_each(CASE WHEN json_valid(cfg.value_json) THEN CASE WHEN json_type(cfg.value_json,'$.disabled_features')='array' THEN json_extract(cfg.value_json,'$.disabled_features') ELSE '[]' END ELSE '[]' END) flags
         WHERE cfg.key='teacher_plan:center' AND flags.value IN ('education_analytics','knowledge_map','individual_homework'))`,aid,d.title,d.description,d.due_at,ts,ts,tid,student.id,student.student_code).run();
  if (!result.meta.changes) fail("O‘quvchi yoki tarif holati o‘zgardi",409);
  return c.json({id:aid},201);
});
