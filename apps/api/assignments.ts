import { Hono } from "hono";
import { notifyParentNewAssignment, notifyParentHomeworkGraded } from "./tgbot";
import { z } from "zod";
import type { AppEnv, Ctx } from "./types";
import { guardStudentLookup, invalidStudentLookup } from "./student-security";
import { body, fail, first, id, now, rate, rows, stmt } from "./core";
import { studentXp, homeworkGradeBonus } from "./student-progress";

export const assignmentsTeacher = new Hono<AppEnv>();
export const assignmentsPublic = new Hono<AppEnv>();

const assignmentSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(4000).optional().default(""),
  group_id: z.string().max(80).nullable().optional().default(null),
  kind: z.enum(["text", "link", "image", "file", "test"]).default("text"),
  linked_card_slug: z.string().trim().max(80).optional().default(""),
  max_score: z.coerce.number().int().min(1).max(1000).default(100),
  due_at: z.number().int().nullable().optional().default(null),
  status: z.enum(["active", "closed", "archived"]).optional().default("active"),
});

const gradeSchema = z.object({
  score: z.coerce.number().int().min(0).max(1000).nullable(),
  feedback: z.string().trim().max(1500).optional().default(""),
  status: z.enum(["graded", "returned"]).default("graded"),
});

const submitSchema = z.object({
  answer_text: z.string().trim().max(10000).optional().default(""),
  answer_link: z.string().trim().max(500).optional().default(""),
  file_key: z.string().trim().max(240).optional().default(""),
  file_name: z.string().trim().max(200).optional().default(""),
  file_size: z.coerce.number().int().min(0).max(6 * 1024 * 1024).optional().default(0),
});

// --- O'QITUVCHI API (/api/v2/teacher/assignments) ---

assignmentsTeacher.get("/", async (c) => {
  const tid = c.get("principal").tenantId!;
  const items = await rows(
    c.env.DB,
    `SELECT a.*,
      g.name group_name,
      (SELECT name FROM students s WHERE s.tenant_id=a.tenant_id AND s.id=a.target_student_id) target_student_name,
      (SELECT COUNT(*) FROM students s WHERE s.tenant_id=a.tenant_id AND s.status='active' AND (a.group_id IS NULL OR s.group_id=a.group_id) AND (a.target_student_id IS NULL OR a.target_student_id=s.id)) student_count,
      (SELECT COUNT(*) FROM assignment_submissions sub WHERE sub.assignment_id=a.id) submitted_count,
      (SELECT COUNT(*) FROM assignment_submissions sub WHERE sub.assignment_id=a.id AND sub.status='graded') graded_count
     FROM assignments a
     LEFT JOIN groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id
     WHERE a.tenant_id=? AND a.status != 'archived'
     ORDER BY a.created_at DESC
     LIMIT 100`,
    tid,
  );
  const groups = await rows(
    c.env.DB,
    "SELECT id, name FROM groups WHERE tenant_id=? ORDER BY name",
    tid,
  );
  const cards = await rows(
    c.env.DB,
    "SELECT id, title, slug FROM cards WHERE tenant_id=? AND status='active' ORDER BY created_at DESC LIMIT 80",
    tid,
  );
  return c.json({ items, groups, cards });
});

assignmentsTeacher.post("/", async (c) => {
  const tid = c.get("principal").tenantId!;
  const d = await body(c, assignmentSchema);
  if (d.kind === "test") {
    const card = await first(c.env.DB, "SELECT id FROM cards WHERE tenant_id=? AND slug=? AND status='active'", tid, d.linked_card_slug);
    if (!card) fail("Faol test topilmadi", 404);
  }
  if (d.group_id) {
    const g = await first(c.env.DB, "SELECT id FROM groups WHERE tenant_id=? AND id=?", tid, d.group_id);
    if (!g) fail("Guruh topilmadi", 404);
  }
  const aid = id();
  const ts = now();
  await stmt(
    c.env.DB,
    `INSERT INTO assignments(id,tenant_id,group_id,title,description,kind,linked_card_slug,max_score,due_at,status,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    aid,
    tid,
    d.group_id || null,
    d.title,
    d.description,
    d.kind,
    d.linked_card_slug,
    d.max_score,
    d.due_at ?? null,
    d.status,
    ts,
    ts,
  ).run();
  notifyParentNewAssignment(c, tid, d.group_id || null, d.title, d.due_at || null);
  return c.json({ id: aid }, 201);
});

assignmentsTeacher.put("/:id", async (c) => {
  const tid = c.get("principal").tenantId!;
  const aid = c.req.param("id");
  const cur = await first(c.env.DB, "SELECT id,target_student_id FROM assignments WHERE tenant_id=? AND id=?", tid, aid);
  if (!cur) fail("Vazifa topilmadi", 404);
  const d = await body(c, assignmentSchema);
  if (cur.target_student_id && (d.group_id || d.kind === "test")) fail("Individual vazifani guruh yoki test vazifasiga aylantirib bo‘lmaydi",422);
  if (d.kind === "test") {
    const card = await first(c.env.DB, "SELECT id FROM cards WHERE tenant_id=? AND slug=? AND status='active'", tid, d.linked_card_slug);
    if (!card) fail("Faol test topilmadi", 404);
  }
  if (d.group_id) {
    const g = await first(c.env.DB, "SELECT id FROM groups WHERE tenant_id=? AND id=?", tid, d.group_id);
    if (!g) fail("Guruh topilmadi", 404);
  }
  await stmt(
    c.env.DB,
    `UPDATE assignments SET group_id=?,title=?,description=?,kind=?,linked_card_slug=?,max_score=?,due_at=?,status=?,updated_at=?
     WHERE tenant_id=? AND id=?`,
    d.group_id || null,
    d.title,
    d.description,
    d.kind,
    d.linked_card_slug,
    d.max_score,
    d.due_at ?? null,
    d.status,
    now(),
    tid,
    aid,
  ).run();
  return c.json({ ok: true });
});

assignmentsTeacher.delete("/:id", async (c) => {
  const tid = c.get("principal").tenantId!;
  const aid = c.req.param("id");
  const cur = await first(c.env.DB, "SELECT id FROM assignments WHERE tenant_id=? AND id=?", tid, aid);
  if (!cur) fail("Vazifa topilmadi", 404);
  const files = await rows(
    c.env.DB,
    "SELECT file_key FROM assignment_submissions WHERE tenant_id=? AND assignment_id=? AND file_key != ''",
    tid,
    aid,
  );
  for (const f of files) {
    if (f.file_key && String(f.file_key).startsWith(`hw/${tid}/`)) {
      try { await c.env.FILES.delete(f.file_key); } catch { console.warn("QA09_HOMEWORK_DELETE_FILE"); }
    }
  }
  await stmt(c.env.DB, "DELETE FROM assignments WHERE tenant_id=? AND id=?", tid, aid).run();
  return c.json({ ok: true });
});

assignmentsTeacher.get("/:id/submissions", async (c) => {
  const tid = c.get("principal").tenantId!;
  const aid = c.req.param("id");
  const a = await first(
    c.env.DB,
    `SELECT a.*, g.name group_name
     FROM assignments a
     LEFT JOIN groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id
     WHERE a.tenant_id=? AND a.id=?`,
    tid,
    aid,
  );
  if (!a) fail("Vazifa topilmadi", 404);

  const studs = await rows(
    c.env.DB,
    `SELECT id, name, student_code, COALESCE(note,'') note
     FROM students
     WHERE tenant_id=? AND status='active' AND (? IS NULL OR group_id=?) AND (? IS NULL OR id=?)
     ORDER BY name`,
    tid,
    a.group_id,
    a.group_id,
    a.target_student_id,
    a.target_student_id,
  );
  const subs = await rows(
    c.env.DB,
    "SELECT * FROM assignment_submissions WHERE tenant_id=? AND assignment_id=?",
    tid,
    aid,
  );
  const subMap = new Map<string, any>();
  for (const s of subs) subMap.set(s.student_id, s);

  const testScores = new Map<string, any>();
  if (a.kind === "test" && a.linked_card_slug) {
    const att = await rows(
      c.env.DB,
      `SELECT at.student_id, MAX(at.percentage) best_pct, MAX(at.submitted_at) last_at
       FROM attempts at
       JOIN cards cd ON cd.id=at.card_id AND cd.tenant_id=at.tenant_id
       WHERE at.tenant_id=? AND cd.slug=? AND at.status='submitted' AND at.student_id IS NOT NULL
       GROUP BY at.student_id`,
      tid,
      a.linked_card_slug,
    );
    for (const r of att) testScores.set(r.student_id, r);
  }

  const list = studs.map((st: any) => ({
    student: st,
    submission: subMap.get(st.id) || null,
    test_attempt: testScores.get(st.id) || null,
  }));

  return c.json({ assignment: a, items: list });
});

assignmentsTeacher.put("/:id/submissions/:subId/grade", async (c) => {
  const tid = c.get("principal").tenantId!;
  const aid = c.req.param("id");
  const subId = c.req.param("subId");
  const a = await first(c.env.DB, "SELECT title, max_score FROM assignments WHERE tenant_id=? AND id=?", tid, aid);
  if (!a) fail("Vazifa topilmadi", 404);
  const sub = await first(
    c.env.DB,
    "SELECT * FROM assignment_submissions WHERE tenant_id=? AND assignment_id=? AND id=?",
    tid,
    aid,
    subId,
  );
  if (!sub) fail("Topshiriq topilmadi", 404);
  const d = await body(c, gradeSchema);
  if (d.status === "graded" && d.score === null) fail("Baholash uchun ball kiriting", 422);
  if (d.score !== null && d.score > a.max_score) {
    fail(`Ball maksimal balldan (${a.max_score}) oshmasligi kerak`, 400);
  }
  const graded = await stmt(
    c.env.DB,
    `UPDATE assignment_submissions SET score=?, feedback=?, status=?, graded_at=?
     WHERE tenant_id=? AND assignment_id=? AND id=? AND status=? AND submitted_at=?
       AND answer_text=? AND answer_link=? AND file_key=? AND file_name=? AND file_size=?
       AND score IS ? AND graded_at IS ? AND feedback=?
       AND EXISTS(SELECT 1 FROM assignments a WHERE a.tenant_id=assignment_submissions.tenant_id AND a.id=assignment_submissions.assignment_id AND a.max_score=?)`,
    d.score,
    d.feedback,
    d.status,
    now(),
    tid,
    aid, subId, sub.status, sub.submitted_at, sub.answer_text, sub.answer_link, sub.file_key, sub.file_name, sub.file_size, sub.score, sub.graded_at, sub.feedback, a.max_score,
  ).run();
  if (graded.meta.changes !== 1) fail("Topshiriq o‘zgargan. Sahifani yangilang", 409);
  notifyParentHomeworkGraded(c, tid, sub.student_id, a.title || "Vazifa", d.score, Number(a.max_score || 100), d.feedback || "");
  return c.json({ ok: true });
});

assignmentsTeacher.post("/cleanup-files", async (c) => {
  const tid = c.get("principal").tenantId!;
  const cutoff = now() - 90 * 86400;
  const old = await rows(
    c.env.DB,
    `SELECT id, file_key FROM assignment_submissions
     WHERE tenant_id=? AND status='graded' AND file_key != '' AND COALESCE(graded_at, submitted_at) < ?
     LIMIT 200`,
    tid,
    cutoff,
  );
  let cleaned = 0;
  for (const r of old) {
    if (String(r.file_key).startsWith(`hw/${tid}/`)) {
      try { await c.env.FILES.delete(r.file_key); } catch { console.warn("QA09_HOMEWORK_CLEANUP_FILE"); }
    }
    await stmt(
      c.env.DB,
      "UPDATE assignment_submissions SET file_key='', file_name='', file_size=0 WHERE tenant_id=? AND id=?",
      tid,
      r.id,
    ).run();
    cleaned++;
  }
  return c.json({ ok: true, cleaned });
});

// --- O'QUVCHI API (/api/v2/public/assignments) ---

async function findStudentByCode(c: Ctx, rawCode: string) {
  const code = rawCode.trim().toUpperCase().replace(/[\s-]+/g, "");
  if (!code || code === "__EMPTY__") return null;
  await guardStudentLookup(c);
  const matches = await rows(
    c.env.DB,
    `SELECT s.id, s.tenant_id, s.group_id, s.name, s.student_code, COALESCE(s.note,'') note, g.name group_name
     FROM students s
     LEFT JOIN groups g ON g.tenant_id=s.tenant_id AND g.id=s.group_id
     JOIN tenants t ON t.id=s.tenant_id
     WHERE UPPER(REPLACE(REPLACE(s.student_code, '-', ''), ' ', ''))=? AND s.status='active' AND t.status='active'
     LIMIT 2`,
    code,
  );
  if (matches.length !== 1) { await invalidStudentLookup(c); return null; }
  return matches[0];
}

assignmentsPublic.get("/student/:code", async (c) => {
  const rawCode = c.req.param("code") || "";
  if (rawCode === "__empty__") return c.json({ student: null, items: [], summary: null });
  await rate(c, "student-hw", 240, 60);
  const st = await findStudentByCode(c, rawCode);
  if (!st) fail("Bunday o‘quvchi kodi topilmadi. O‘qituvchingizdan aniq kodingizni so‘rang.", 404);

  const list = await rows(
    c.env.DB,
    `SELECT a.*, g.name group_name
     FROM assignments a
     LEFT JOIN groups g ON g.tenant_id=a.tenant_id AND g.id=a.group_id
     WHERE a.tenant_id=? AND a.status != 'archived' AND (a.group_id IS NULL OR a.group_id=?) AND (a.target_student_id IS NULL OR a.target_student_id=?)
     ORDER BY CASE WHEN a.status='active' THEN 0 ELSE 1 END, COALESCE(a.due_at, 9999999999) ASC, a.created_at DESC
     LIMIT 100`,
    st.tenant_id,
    st.group_id,
    st.id,
  );

  const subs = await rows(
    c.env.DB,
    "SELECT * FROM assignment_submissions WHERE tenant_id=? AND student_id=?",
    st.tenant_id,
    st.id,
  );
  const subMap = new Map<string, any>();
  for (const s of subs) subMap.set(s.assignment_id, s);

  const testSlugs = list.filter((a: any) => a.kind === "test" && a.linked_card_slug).map((a: any) => a.linked_card_slug);
  const testMap = new Map<string, any>();
  if (testSlugs.length) {
    const att = await rows(
      c.env.DB,
      `SELECT cd.slug, MAX(at.percentage) best_pct, MAX(at.submitted_at) last_at
       FROM attempts at
       JOIN cards cd ON cd.id=at.card_id AND cd.tenant_id=at.tenant_id
       WHERE at.tenant_id=? AND at.student_id=? AND at.status='submitted'
       GROUP BY cd.slug`,
      st.tenant_id,
      st.id,
    );
    for (const r of att) testMap.set(r.slug, r);
  }

  let submittedCount = 0;
  let gradedCount = 0;
  let sumPct = 0;
  let pctCount = 0;

  const items = list.map((a: any) => {
    const sub = subMap.get(a.id) || null;
    const tAtt = a.linked_card_slug ? testMap.get(a.linked_card_slug) || null : null;
    if (sub || tAtt) submittedCount++;
    if (sub && sub.status === "graded" && sub.score !== null) {
      gradedCount++;
      sumPct += (sub.score / Math.max(1, a.max_score)) * 100;
      pctCount++;
    } else if (!sub && tAtt) {
      gradedCount++;
      sumPct += Number(tAtt.best_pct || 0);
      pctCount++;
    }
    return { ...a, submission: sub, test_attempt: tAtt };
  });

  return c.json({
    student: {
      id: st.id,
      name: st.name,
      student_code: st.student_code,
      note: st.note,
      group_name: st.group_name || "Umumiy",
    },
    summary: {
      total: items.length,
      submitted: submittedCount,
      graded: gradedCount,
      pending: Math.max(0, items.length - submittedCount),
      avg_percent: pctCount ? Math.round(sumPct / pctCount) : null,
    },
    items,
  });
});

assignmentsPublic.post("/student/:code/upload", async (c) => {
  await rate(c, "hw-upload", 20, 600);
  const st = await findStudentByCode(c, c.req.param("code") || "");
  if (!st) fail("O‘quvchi kodi topilmadi", 404);

  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") fail("Fayl tanlanmadi", 400);

  const f = file as File;
  const maxBytes = 5 * 1024 * 1024; // 5 MB
  if (f.size <= 0) fail("Bo‘sh fayl yuklab bo‘lmaydi", 400);
  if (f.size > maxBytes) fail("Fayl hajmi 5 MB dan oshmasligi kerak", 413);

  const extMatch = /\.([a-zA-Z0-9]{2,6})$/.exec(f.name || "");
  const ext = (extMatch ? extMatch[1] : "").toLowerCase();
  const allowed: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    pdf: "application/pdf",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    zip: "application/zip",
    txt: "text/plain; charset=utf-8",
  };
  if (!allowed[ext]) {
    fail("Ruxsat etilgan formatlar: JPG, PNG, WebP, PDF, DOCX, XLSX, PPTX, ZIP, TXT", 400);
  }

  const key = `hw/${st.tenant_id}/${id()}.${ext}`;
  await c.env.FILES.put(key, await f.arrayBuffer(), {
    httpMetadata: { contentType: allowed[ext] },
    customMetadata: { student_id: String(st.id), tenant_id: String(st.tenant_id) },
  });

  return c.json({
    file_key: key,
    file_name: (f.name || `fayl.${ext}`).slice(0, 180),
    file_size: f.size,
    url: "/api/v2/media/" + key,
  });
});

assignmentsPublic.post("/student/:code/:assignmentId/submit", async (c) => {
  await rate(c, "hw-submit", 30, 600);
  const st = await findStudentByCode(c, c.req.param("code") || "");
  if (!st) fail("O‘quvchi kodi topilmadi", 404);
  const aid = c.req.param("assignmentId");
  const a = await first(
    c.env.DB,
    "SELECT * FROM assignments WHERE tenant_id=? AND id=? AND (group_id IS NULL OR group_id=?) AND (target_student_id IS NULL OR target_student_id=?)",
    st.tenant_id,
    aid,
    st.group_id,
    st.id,
  );
  if (!a) fail("Vazifa topilmadi", 404);
  if (a.status !== "active") fail("Ushbu vazifa yopilgan — topshirib bo‘lmaydi", 403);
  if (a.due_at !== null && Number(a.due_at) <= now()) fail("Vazifa muddati tugagan", 409);
  if (a.kind === "test") fail("Vazifani bog‘langan test orqali bajaring", 400);

  const d = await body(c, submitSchema);
  if (a.kind === "text" && !d.answer_text) fail("Javob matnini kiriting", 400);
  if (a.kind === "link" && !/^https?:\/\//i.test(d.answer_link)) fail("To‘g‘ri havola kiriting (https://...)", 400);
  if ((a.kind === "image" || a.kind === "file") && !d.file_key) fail("Avval fayl yoki rasm yuklang", 400);
  if (d.file_key) {
    if (!d.file_key.startsWith(`hw/${st.tenant_id}/`)) fail("Noto‘g‘ri fayl manzili", 400);
    const object = await c.env.FILES.head(d.file_key);
    const previous = await first(c.env.DB,
      "SELECT id FROM assignment_submissions WHERE tenant_id=? AND student_id=? AND assignment_id=? AND file_key=?",
      st.tenant_id, st.id, aid, d.file_key);
    if (!object || (!previous && (object.customMetadata?.student_id !== String(st.id) || object.customMetadata?.tenant_id !== String(st.tenant_id))))
      fail("Fayl ushbu o‘quvchiga tegishli emas", 403);
    if (Number(d.file_size) !== object.size) fail("Fayl hajmi mos kelmadi", 400);
    if (a.kind === "image" && !["image/png", "image/jpeg", "image/webp"].includes(object.httpMetadata?.contentType || "")) fail("Rasm fayli talab qilinadi", 400);
  }

  const ts = now();
  const subId = id();
  const submitted = await stmt(
    c.env.DB,
    `INSERT INTO assignment_submissions(id,tenant_id,assignment_id,student_id,answer_text,answer_link,file_key,file_name,file_size,status,submitted_at)
     SELECT ?,?,?,?,?,?,?,?,?,'submitted',?
     WHERE EXISTS(SELECT 1 FROM assignments a JOIN students s ON s.tenant_id=a.tenant_id JOIN tenants t ON t.id=a.tenant_id
       WHERE a.id=? AND a.tenant_id=? AND s.id=? AND s.status='active' AND t.status='active'
       AND (a.group_id IS NULL OR a.group_id=s.group_id) AND (a.target_student_id IS NULL OR a.target_student_id=s.id) AND a.status='active' AND a.kind=? AND (a.due_at IS NULL OR a.due_at>?))
     ON CONFLICT(assignment_id, student_id) DO UPDATE SET
       answer_text=excluded.answer_text,
       answer_link=excluded.answer_link,
       file_key=CASE WHEN excluded.file_key != '' THEN excluded.file_key ELSE assignment_submissions.file_key END,
       file_name=CASE WHEN excluded.file_name != '' THEN excluded.file_name ELSE assignment_submissions.file_name END,
       file_size=CASE WHEN excluded.file_size > 0 THEN excluded.file_size ELSE assignment_submissions.file_size END,
       status='submitted', score=NULL, feedback='', graded_at=NULL,
       submitted_at=excluded.submitted_at
     WHERE assignment_submissions.tenant_id=excluded.tenant_id AND assignment_submissions.status!='graded'`,
    subId,
    st.tenant_id,
    aid,
    st.id,
    d.answer_text,
    d.answer_link,
    d.file_key,
    d.file_name,
    d.file_size,
    ts,
    aid, st.tenant_id, st.id, a.kind, ts,
  ).run();
  if (submitted.meta.changes !== 1) fail("Vazifa baholangan yoki topshirish shartlari o‘zgargan", 409);

  return c.json({ ok: true });
});


assignmentsPublic.get("/leaderboard/:code", async (c) => {
  const rawCode = c.req.param("code") || "";
  if (rawCode === "__empty__") return c.json({ group_name: "", my_rank: null, total_students: 0, top10: [], me: null });
  await rate(c, "student-lb", 240, 60);
  const st = await findStudentByCode(c, rawCode);
  if (!st) fail("O‘quvchi kodi topilmadi", 404);

  const peers = await rows(
    c.env.DB,
    `SELECT id, name, COALESCE(note,'') note
     FROM students
     WHERE tenant_id=? AND status='active' AND (? IS NULL OR group_id=?)
     LIMIT 120`,
    st.tenant_id,
    st.group_id,
    st.group_id,
  );

  const peerIds = peers.map((p: any) => p.id);
  if (!peerIds.length) {
    return c.json({ group_name: st.group_name || "Umumiy", my_rank: 1, total_students: 0, top10: [], me: null });
  }

  const attStats = await rows(
    c.env.DB,
    `SELECT student_id,
      COUNT(*) total_days,
      SUM(CASE WHEN status IN ('present','late') THEN 1 ELSE 0 END) good_days
     FROM attendance_records
     WHERE tenant_id=?
     GROUP BY student_id`,
    st.tenant_id,
  );
  const attMap = new Map<string, { total: number; good: number }>();
  for (const r of attStats) {
    attMap.set(r.student_id, { total: Number(r.total_days || 0), good: Number(r.good_days || 0) });
  }

  const testStats = await rows(
    c.env.DB,
    `SELECT student_id,
      COUNT(*) tests_taken,
      ROUND(AVG(percentage), 1) avg_pct
     FROM attempts WHERE tenant_id=? AND status='submitted' AND student_id IS NOT NULL
     GROUP BY student_id`,
    st.tenant_id,
  );
  const testMap = new Map<string, { taken: number; avg: number }>();
  for (const r of testStats) {
    testMap.set(r.student_id, { taken: Number(r.tests_taken || 0), avg: Number(r.avg_pct || 0) });
  }

  const practiceStats = await rows(c.env.DB, `SELECT student_id,COUNT(*) taken,COALESCE(SUM(percentage),0) pct_sum,COALESCE(SUM(10+ROUND(percentage*0.5)),0) bonus FROM student_practice_results WHERE tenant_id=? GROUP BY student_id`,st.tenant_id);
  const practiceMap = new Map(practiceStats.map(r=>[r.student_id,{taken:Number(r.taken),sum:Number(r.pct_sum),bonus:Number(r.bonus)}]));

  const hwStats = await rows(
    c.env.DB,
    `SELECT s.student_id, COUNT(*) hw_done, ${homeworkGradeBonus} grade_bonus
     FROM assignment_submissions s JOIN assignments a ON a.id=s.assignment_id AND a.tenant_id=s.tenant_id
     WHERE s.tenant_id=?
     GROUP BY s.student_id`,
    st.tenant_id,
  );
  const hwMap = new Map<string, {done:number; bonus:number}>();
  for (const r of hwStats) {
    hwMap.set(r.student_id, {done:Number(r.hw_done || 0),bonus:Number(r.grade_bonus || 0)});
  }

  const cosMap = new Map<string, { banner: string; frame: string; avatar: string; title: string }>();
  try {
    const cosRows = await rows(
      c.env.DB,
      `SELECT sc.student_id, sc.equipped_banner, sc.equipped_frame, sc.equipped_avatar, sc.equipped_title
       FROM student_cosmetics sc
       JOIN students s ON s.id = sc.student_id
       WHERE s.tenant_id=?`,
      st.tenant_id,
    );
    for (const r of cosRows) {
      cosMap.set(r.student_id, {
        banner: r.equipped_banner || "default_navy",
        frame: r.equipped_frame || "none",
        avatar: r.equipped_avatar || "initials",
        title: r.equipped_title || "",
      });
    }
  } catch { /* Optional cosmetic decorations unavailable; keep default peer display. */ }

  const ranked = peers
    .map((p: any) => {
      const a = attMap.get(p.id) || { total: 0, good: 0 };
      const t = testMap.get(p.id) || { taken: 0, avg: 0 };
      const hw = hwMap.get(p.id) || {done:0,bonus:0};
      const attPct = a.total ? Math.round((a.good / a.total) * 100) : 0;
      const practice = practiceMap.get(p.id) || {taken:0,sum:0,bonus:0};
      const totalTests = t.taken + practice.taken;
      const avgAll = totalTests ? Math.round((t.avg * t.taken + practice.sum) / totalTests * 10) / 10 : null;
      const xp = studentXp(t.avg,t.taken,attPct,hw.done,hw.bonus,practice.bonus);
      return {
        id: p.id,
        name: p.name,
        note: p.note,
        is_me: p.id === st.id,
        avg_test: avgAll,
        tests_taken: totalTests,
        att_pct: a.total ? attPct : null,
        hw_done: hw.done,
        xp,
        cosmetics: cosMap.get(p.id) || { banner: "default_navy", frame: "none", avatar: "initials", title: "" },
      };
    })
    .sort((a: any, b: any) => b.xp - a.xp || (b.avg_test || 0) - (a.avg_test || 0) || a.name.localeCompare(b.name))
    .map((row: any, idx: number) => ({ ...row, rank: idx + 1 }));

  const me = ranked.find((r: any) => r.is_me) || null;
  const custom_items = await loadCustomShopItems(c.env.DB);
  return c.json({
    custom_items,
    group_name: st.group_name || "Umumiy",
    my_rank: me?.rank || null,
    total_students: ranked.length,
    top10: ranked.slice(0, 10),
    me,
  });
});


const SHOP_ITEMS: Record<string, { slot: "banner" | "frame" | "avatar" | "title"; price: number }> = {
  default_navy: { slot: "banner", price: 0 },
  cyber_neon: { slot: "banner", price: 120 },
  emerald_matrix: { slot: "banner", price: 150 },
  solar_flare: { slot: "banner", price: 220 },
  cosmic_aurora: { slot: "banner", price: 300 },
  royal_gold: { slot: "banner", price: 450 },
  none: { slot: "frame", price: 0 },
  emerald_glow: { slot: "frame", price: 80 },
  cyber_cyan: { slot: "frame", price: 140 },
  fire_ring: { slot: "frame", price: 200 },
  galaxy_spin: { slot: "frame", price: 320 },
  gold_crown: { slot: "frame", price: 500 },
  initials: { slot: "avatar", price: 0 },
  coder: { slot: "avatar", price: 60 },
  astronaut: { slot: "avatar", price: 90 },
  ninja: { slot: "avatar", price: 120 },
  robot: { slot: "avatar", price: 150 },
  lion: { slot: "avatar", price: 180 },
  wizard: { slot: "avatar", price: 220 },
  dragon: { slot: "avatar", price: 300 },
  crown: { slot: "avatar", price: 400 },
  "": { slot: "title", price: 0 },
  kod_ustasi: { slot: "title", price: 100 },
  snayper: { slot: "title", price: 140 },
  olimpiadachi: { slot: "title", price: 220 },
  kiber_qahramon: { slot: "title", price: 280 },
  afsona: { slot: "title", price: 450 },
};

const WEEKLY_REWARDS = [5, 5, 8, 10, 12, 15, 30];

function uzTodayDate(): string {
  // Uzbekistan UTC+5
  const d = new Date(Date.now() + 5 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

function uzYesterdayDate(): string {
  const d = new Date(Date.now() + 5 * 3600 * 1000 - 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

function uzTodayStartSec(): number {
  const today = uzTodayDate();
  return Math.floor(new Date(today + "T00:00:00+05:00").getTime() / 1000);
}

function seedHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

async function loadCustomShopItems(db: any) {
  try {
    return await rows(
      db,
      "SELECT id, slot, name, description, price, rarity, image_url, title_text FROM shop_items_custom WHERE active=1 ORDER BY created_at DESC LIMIT 200",
    );
  } catch {
    return [];
  }
}

async function resolveShopItem(db: any, itemId: string): Promise<{ slot: "banner" | "frame" | "avatar" | "title"; price: number } | null> {
  if (Object.prototype.hasOwnProperty.call(SHOP_ITEMS, itemId)) return SHOP_ITEMS[itemId];
  try {
    const r = await first(
      db,
      "SELECT slot, price FROM shop_items_custom WHERE id=? AND active=1",
      itemId,
    );
    if (r && ["banner", "frame", "avatar", "title"].includes(r.slot) && Number.isSafeInteger(r.price) && r.price >= 0) return { slot: r.slot, price: Number(r.price) };
  } catch { console.warn("QA09_CUSTOM_SHOP_LOOKUP"); }
  return null;
}

async function computeEarnedCoins(db: any, st: any) {
  const att = await first(
    db,
    `SELECT COUNT(*) total_days,
            SUM(CASE WHEN status IN ('present','late') THEN 1 ELSE 0 END) good_days
     FROM attendance_records WHERE tenant_id=? AND student_id=?`,
    st.tenant_id,
    st.id,
  );
  const attemptRows = await rows(
    db,
    `SELECT a.percentage, c.settings_json
     FROM attempts a JOIN card_releases c ON c.tenant_id=a.tenant_id AND c.card_id=a.card_id AND c.version=a.card_version
     WHERE a.tenant_id=? AND a.student_id=? AND a.status='submitted'`,
    st.tenant_id,
    st.id,
  );
  let testCoinsSum = 0;
  let pctSum = 0;
  for (const ar of attemptRows) {
    const pct = Number(ar.percentage || 0);
    pctSum += pct;
    let cfg: any = {};
    try { cfg = JSON.parse(ar.settings_json || "{}"); } catch { /* Keep default scoring configuration for an unreadable historical release. */ }
    const passed = pct >= Number(cfg.pass_percent ?? 70);
    const custom = Number(cfg.reward_coins || 0);
    if (passed && custom > 0) {
      testCoinsSum += custom;
    } else {
      const base = pct >= 100 ? 40 : pct >= 90 ? 30 : pct >= 70 ? 20 : 10;
      const mult = Number(cfg.mix?.hard || 0) >= 50 ? 1.5 : Number(cfg.mix?.medium || 0) >= 50 ? 1.25 : 1;
      testCoinsSum += Math.round(base * mult);
    }
  }
  const practice = await first(db, `SELECT COUNT(*) taken,COALESCE(SUM(percentage),0) pct_sum,COALESCE(SUM(earned_coins),0) coins,COALESCE(SUM(10+ROUND(percentage*0.5)),0) bonus FROM student_practice_results WHERE tenant_id=? AND student_id=?`,st.tenant_id,st.id);
  const totalTaken = attemptRows.length + Number(practice?.taken || 0);
  const tst = {
    tests_taken: totalTaken,
    avg_pct: totalTaken ? Math.round(((pctSum + Number(practice?.pct_sum || 0)) / totalTaken) * 10) / 10 : 0,
    test_coins: testCoinsSum + Number(practice?.coins || 0),
  };
  const hw = await first(
    db,
    `SELECT COUNT(*) hw_done,
            SUM(CASE WHEN s.status='graded' AND a.max_score > 0 AND (s.score * 100.0 / a.max_score) >= 80 THEN 35 ELSE 20 END) hw_coins,
            ${homeworkGradeBonus} grade_bonus
     FROM assignment_submissions s
     JOIN assignments a ON a.id=s.assignment_id AND a.tenant_id=s.tenant_id
     WHERE s.tenant_id=? AND s.student_id=?`,
    st.tenant_id,
    st.id,
  );
  const totalDays = Number(att?.total_days || 0);
  const goodDays = Number(att?.good_days || 0);
  const attPct = totalDays ? Math.round((goodDays / totalDays) * 100) : 0;
  const hwDone = Number(hw?.hw_done || 0);
  const xp = studentXp(attemptRows.length ? Math.round(pctSum/attemptRows.length*10)/10 : 0,attemptRows.length,attPct,hwDone,Number(hw?.grade_bonus || 0),Number(practice?.bonus || 0));
  // Strictly merit-based: 0 coins if student hasn't completed tests or homework!
  const testCoins = Number(tst?.test_coins || 0);
  const hwCoins = Number(hw?.hw_coins || 0);
  const baseEarned = testCoins + hwCoins;
  return { xp, baseEarned };
}

async function getCosmeticsRow(db: any, studentId: string) {
  try {
    const r = await first(
      db,
      "SELECT * FROM student_cosmetics WHERE student_id=?",
      studentId,
    );
    if (r) {
      let owned: string[] = [];
      let dq: { date?: string; claimed?: string[]; practice_done_date?: string; book_done_date?: string; game_done_date?: string } = {};
      try { owned = JSON.parse(r.owned_json || "[]"); } catch { console.warn("QA09_COSMETIC_OWNED_PARSE"); }
      try { dq = JSON.parse(r.daily_quests_json || "{}"); } catch { console.warn("QA09_DAILY_QUEST_PARSE"); }
      return {
        snapshot: r,
        equipped: {
          banner: r.equipped_banner || "default_navy",
          frame: r.equipped_frame || "none",
          avatar: r.equipped_avatar || "initials",
          title: r.equipped_title || "",
        },
        owned,
        spent_coins: Number(r.spent_coins || 0),
        bonus_coins: Number(r.bonus_coins || 0),
        streak_days: Number(r.streak_days || 0),
        last_checkin_date: String(r.last_checkin_date || ""),
        daily_quests: dq,
      };
    }
  } catch { console.warn("QA09_COSMETIC_SNAPSHOT_READ"); }
  return {
    snapshot: null,
    equipped: { banner: "default_navy", frame: "none", avatar: "initials", title: "" },
    owned: [] as string[],
    spent_coins: 0,
    bonus_coins: 0,
    streak_days: 0,
    last_checkin_date: "",
    daily_quests: {} as { date?: string; claimed?: string[]; practice_done_date?: string; book_done_date?: string; game_done_date?: string },
  };
}

// Compare the exact stored snapshot, not second-resolution updated_at.
// A concurrent mutation returns 409 rather than overwriting newer state.
const cosmeticsGuard = ` WHERE ?=1 AND student_cosmetics.owned_json=?
  AND student_cosmetics.spent_coins=? AND student_cosmetics.bonus_coins=?
  AND student_cosmetics.streak_days=? AND student_cosmetics.last_checkin_date=?
  AND student_cosmetics.daily_quests_json=? AND student_cosmetics.equipped_banner=?
  AND student_cosmetics.equipped_frame=? AND student_cosmetics.equipped_avatar=?
  AND student_cosmetics.equipped_title=?`;
function cosmeticsSnapshot(cos: any) {
  const r = cos.snapshot;
  return [r ? 1 : 0, r?.owned_json ?? "[]", r?.spent_coins ?? 0,
    r?.bonus_coins ?? 0, r?.streak_days ?? 0, r?.last_checkin_date ?? "",
    r?.daily_quests_json ?? "{}", r?.equipped_banner ?? "default_navy",
    r?.equipped_frame ?? "none", r?.equipped_avatar ?? "initials", r?.equipped_title ?? ""];
}

// Build 3 personalized daily random quests based on student's teacher/group direction + global DB
async function buildDailyQuests(db: any, st: any, cos: any) {
  const today = uzTodayDate();
  const todayStart = uzTodayStartSec();
  const claimed: string[] = cos.daily_quests?.date === today ? (cos.daily_quests?.claimed || []) : [];
  const seed = seedHash(`${st.id}:${today}`);

  // Detect student's primary subject/direction from group name, teacher's question categories, and cards
  const groupHint = String(st.group_name || "").toLowerCase();
  let topCat = "";
  try {
    const catRow = await first(
      db,
      `SELECT category, COUNT(*) cnt FROM questions WHERE tenant_id=? AND category != '' GROUP BY category ORDER BY cnt DESC LIMIT 1`,
      st.tenant_id,
    );
    topCat = String(catRow?.category || "");
  } catch { console.warn("QA09_QUEST_CATEGORY_READ"); }

  // Check if student completed a test today
  let testsToday = 0;
  try {
    const tRow = await first(
      db,
      `SELECT COUNT(*) cnt FROM (SELECT id FROM attempts WHERE tenant_id=? AND student_id=? AND status='submitted' AND submitted_at>=? UNION ALL SELECT id FROM student_practice_results WHERE tenant_id=? AND student_id=? AND submitted_at>=?)`,
      st.tenant_id,st.id,todayStart,st.tenant_id,st.id,todayStart,
    );
    testsToday = Number(tRow?.cnt || 0);
  } catch { console.warn("QA09_QUEST_TEST_COUNT_READ"); }

  // Pick a relevant active test card (teacher's active cards first, else public practice)
  let pickedCard: any = null;
  try {
    const teacherCards = await rows(
      db,
      `SELECT slug, title, category FROM cards WHERE tenant_id=? AND status='active' ORDER BY created_at DESC LIMIT 12`,
      st.tenant_id,
    );
    if (teacherCards.length) {
      pickedCard = teacherCards[seed % teacherCards.length];
    }
  } catch { console.warn("QA09_QUEST_CARD_READ"); }

  // Pick a relevant library book matching teacher/group direction or random approved book
  let pickedBook: any = null;
  try {
    const books = await rows(
      db,
      `SELECT b.id, b.title, b.subject FROM library_books b JOIN tenants t ON t.id=b.tenant_id WHERE b.moderation_status='approved' AND b.published=1 AND t.status='active' AND b.price_uzs=0 ORDER BY b.created_at DESC LIMIT 20`,
    );
    if (books.length) {
      const matched = books.filter((b: any) => {
        const sub = String(b.subject || b.title || "").toLowerCase();
        return (
          (topCat && sub.includes(topCat.toLowerCase().slice(0, 4))) ||
          (groupHint.includes("it") && (sub.includes("kompyuter") || sub.includes("excel") || sub.includes("kiber") || sub.includes("it")))
        );
      });
      const pool = matched.length ? matched : books;
      pickedBook = pool[(seed >>> 3) % pool.length];
    }
  } catch { console.warn("QA09_QUEST_BOOK_READ"); }

  // Pick a game from games hub (if any published)
  let pickedGame: any = null;
  try {
    const games = await rows(
      db,
      `SELECT id, title FROM games WHERE active=1 ORDER BY created_at DESC LIMIT 12`,
    );
    if (games.length) {
      pickedGame = games[(seed >>> 5) % games.length];
    }
  } catch { console.warn("QA09_QUEST_GAME_READ"); }

  const subjectLabel = topCat || st.group_name || "Yo‘nalishingiz";
  const quests = [
    {
      id: "q_test",
      icon: "🎯",
      title: pickedCard
        ? `Bugungi test: ${pickedCard.title} (yoki boshqa test)`
        : `${subjectLabel} bo‘yicha kamida 1 ta testni yakunlang`,
      desc: pickedCard
        ? "O‘qituvchingiz bazasidan bugungi tanlangan test"
        : "Ochiq mashq testlaridan yo‘nalishingizga mos savollar",
      reward: 25,
      link: pickedCard ? `/t/${encodeURIComponent(pickedCard.slug)}` : "/practice",
      link_label: "Testga o‘tish",
      auto_done: testsToday > 0,
      claimed: claimed.includes("q_test"),
    },
    {
      id: "q_book",
      icon: "📖",
      title: pickedBook
        ? `«${pickedBook.title}» kitobidan 1 bob o‘qing`
        : "Kutubxonadan 1 ta foydali bob o‘qing",
      desc: "Yo‘nalishingizga mos raqamli kutubxona topshirig‘i",
      reward: 10,
      link: pickedBook ? `/library/${encodeURIComponent(pickedBook.id)}` : "/library",
      link_label: "Kitobni ochish",
      auto_done: cos.daily_quests?.book_done_date === today,
      claimed: claimed.includes("q_book"),
    },
    {
      id: "q_game",
      icon: "🎮",
      title: pickedGame
        ? `«${pickedGame.title}» o‘yinida 1 raund o‘ynang`
        : "O‘yinlar markazida bilim bellashuvini sinab ko‘ring",
      desc: "Tezkor fikrlash va xotirani mustahkamlash uchun o‘yin topshirig‘i",
      reward: 15,
      link: pickedGame ? `/games/${encodeURIComponent(pickedGame.id)}` : "/games",
      link_label: "O‘yinga kirish",
      auto_done: cos.daily_quests?.game_done_date === today,
      claimed: claimed.includes("q_game"),
    },
  ];

  return { today, subject_label: subjectLabel, quests };
}

assignmentsPublic.get("/shop/:code", async (c) => {
  const rawCode = c.req.param("code") || "";
  if (rawCode === "__empty__") {
    return c.json({
      xp: 0,
      earned_coins: 0,
      spent_coins: 0,
      balance: 0,
      equipped: { banner: "default_navy", frame: "none", avatar: "initials", title: "" },
      owned: [],
      streak_days: 0,
      checked_in_today: false,
      next_reward: WEEKLY_REWARDS[0],
      daily_quests: [],
      subject_label: "",
    });
  }
  await rate(c, "student-shop", 240, 60);
  const st = await findStudentByCode(c, rawCode);
  if (!st) fail("O‘quvchi kodi topilmadi", 404);
  const { xp, baseEarned } = await computeEarnedCoins(c.env.DB, st);
  const cos = await getCosmeticsRow(c.env.DB, st.id);
  const today = uzTodayDate();
  const yesterday = uzYesterdayDate();
  const checkedInToday = cos.last_checkin_date === today;
  const effectiveStreak =
    checkedInToday || cos.last_checkin_date === yesterday ? cos.streak_days : 0;
  const nextDayIdx = checkedInToday ? (effectiveStreak - 1) % 7 : effectiveStreak % 7;
  const earnedTotal = baseEarned + cos.bonus_coins;
  const dq = await buildDailyQuests(c.env.DB, st, cos);
  const custom_items = await loadCustomShopItems(c.env.DB);

  return c.json({
    custom_items,
    xp,
    earned_coins: earnedTotal,
    spent_coins: cos.spent_coins,
    balance: Math.max(0, earnedTotal - cos.spent_coins),
    equipped: cos.equipped,
    owned: cos.owned,
    streak_days: effectiveStreak,
    checked_in_today: checkedInToday,
    next_reward: WEEKLY_REWARDS[nextDayIdx],
    daily_quests: dq.quests,
    subject_label: dq.subject_label,
  });
});

assignmentsPublic.post("/shop/:code/checkin", async (c) => {
  await rate(c, "student-checkin", 120, 60);
  const st = await findStudentByCode(c, c.req.param("code") || "");
  if (!st) fail("O‘quvchi kodi topilmadi", 404);
  const cos = await getCosmeticsRow(c.env.DB, st.id);
  const today = uzTodayDate();
  const yesterday = uzYesterdayDate();
  if (cos.last_checkin_date === today) {
    fail("Bugungi kunlik sovg‘ani allaqachon olgansiz", 400);
  }
  const nextStreak = cos.last_checkin_date === yesterday ? cos.streak_days + 1 : 1;
  const dayIdx = (nextStreak - 1) % 7;
  const reward = WEEKLY_REWARDS[dayIdx];
  const nextBonus = cos.bonus_coins + reward;

  const changed = await stmt(
    c.env.DB,
    `INSERT INTO student_cosmetics
      (student_id, equipped_banner, equipped_frame, equipped_avatar, equipped_title, owned_json, spent_coins, bonus_coins, streak_days, last_checkin_date, daily_quests_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id) DO UPDATE SET
      bonus_coins=excluded.bonus_coins,
      streak_days=excluded.streak_days,
      last_checkin_date=excluded.last_checkin_date,
      updated_at=excluded.updated_at${cosmeticsGuard}`,
    st.id,
    cos.equipped.banner,
    cos.equipped.frame,
    cos.equipped.avatar,
    cos.equipped.title,
    JSON.stringify(cos.owned),
    cos.spent_coins,
    nextBonus,
    nextStreak,
    today,
    JSON.stringify(cos.daily_quests || {}),
    now(),
    ...cosmeticsSnapshot(cos),
  ).run();
  if (changed.meta.changes !== 1) fail("Ma’lumot yangilandi. Qayta urinib ko‘ring", 409);

  return c.json({ ok: true, reward, streak_days: nextStreak });
});

assignmentsPublic.post("/shop/:code/quest-visit", async (c) => {
  await rate(c, "student-quest", 180, 60);
  const st = await findStudentByCode(c, c.req.param("code") || "");
  if (!st) fail("O‘quvchi kodi topilmadi", 404);
  const d = await body(c, z.object({ quest_id: z.enum(["q_book", "q_game"]) }).strict());
  const cos = await getCosmeticsRow(c.env.DB, st.id);
  const today = uzTodayDate();
  const nextDq: any = { ...(cos.daily_quests || {}) };
  if (d.quest_id === "q_book") nextDq.book_done_date = today;
  if (d.quest_id === "q_game") nextDq.game_done_date = today;
  const changed = await stmt(
    c.env.DB,
    `INSERT INTO student_cosmetics
      (student_id, equipped_banner, equipped_frame, equipped_avatar, equipped_title, owned_json, spent_coins, bonus_coins, streak_days, last_checkin_date, daily_quests_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id) DO UPDATE SET daily_quests_json=excluded.daily_quests_json, updated_at=excluded.updated_at${cosmeticsGuard}`,
    st.id,
    cos.equipped.banner,
    cos.equipped.frame,
    cos.equipped.avatar,
    cos.equipped.title,
    JSON.stringify(cos.owned),
    cos.spent_coins,
    cos.bonus_coins,
    cos.streak_days,
    cos.last_checkin_date,
    JSON.stringify(nextDq),
    now(),
    ...cosmeticsSnapshot(cos),
  ).run();
  if (changed.meta.changes !== 1) fail("Ma’lumot yangilandi. Qayta urinib ko‘ring", 409);
  return c.json({ ok: true });
});

assignmentsPublic.post("/shop/:code/quest-claim", async (c) => {
  await rate(c, "student-quest", 120, 60);
  const st = await findStudentByCode(c, c.req.param("code") || "");
  if (!st) fail("O‘quvchi kodi topilmadi", 404);
  const d = await body(c, z.object({ quest_id: z.enum(["q_test", "q_book", "q_game"]) }).strict());
  const cos = await getCosmeticsRow(c.env.DB, st.id);
  const today = uzTodayDate();
  const prevClaimed: string[] = cos.daily_quests?.date === today ? (cos.daily_quests?.claimed || []) : [];
  if (prevClaimed.includes(d.quest_id)) {
    fail("Bu quest mukofotini bugun allaqachon olgansiz", 400);
  }
  if (d.quest_id === "q_test") {
    const tRow = await first(
      c.env.DB,
      `SELECT COUNT(*) cnt FROM (SELECT id FROM attempts WHERE tenant_id=? AND student_id=? AND status='submitted' AND submitted_at>=? UNION ALL SELECT id FROM student_practice_results WHERE tenant_id=? AND student_id=? AND submitted_at>=?)`,
      st.tenant_id,st.id,uzTodayStartSec(),st.tenant_id,st.id,uzTodayStartSec(),
    );
    if (!Number(tRow?.cnt || 0)) {
      fail("Avval bugun kamida 1 ta test yechib yakunlang!", 400);
    }
  }
  if (d.quest_id === "q_book" && cos.daily_quests?.book_done_date !== today) {
    fail("Avval «Kitobni ochish ↗» orqali kitobga kirib o‘qing!", 400);
  }
  if (d.quest_id === "q_game" && cos.daily_quests?.game_done_date !== today) {
    fail("Avval «O‘yinga kirish ↗» orqali o‘yinga kirib o‘ynang!", 400);
  }
  const rewardsMap: Record<string, number> = { q_test: 25, q_book: 10, q_game: 15 };
  const reward = rewardsMap[d.quest_id] || 30;
  const nextDq = { ...cos.daily_quests, date: today, claimed: [...prevClaimed, d.quest_id] };
  const nextBonus = cos.bonus_coins + reward;

  const changed = await stmt(
    c.env.DB,
    `INSERT INTO student_cosmetics
      (student_id, equipped_banner, equipped_frame, equipped_avatar, equipped_title, owned_json, spent_coins, bonus_coins, streak_days, last_checkin_date, daily_quests_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id) DO UPDATE SET
      bonus_coins=excluded.bonus_coins,
      daily_quests_json=excluded.daily_quests_json,
      updated_at=excluded.updated_at${cosmeticsGuard}`,
    st.id,
    cos.equipped.banner,
    cos.equipped.frame,
    cos.equipped.avatar,
    cos.equipped.title,
    JSON.stringify(cos.owned),
    cos.spent_coins,
    nextBonus,
    cos.streak_days,
    cos.last_checkin_date,
    JSON.stringify(nextDq),
    now(),
    ...cosmeticsSnapshot(cos),
  ).run();
  if (changed.meta.changes !== 1) fail("Ma’lumot yangilandi. Qayta urinib ko‘ring", 409);

  return c.json({ ok: true, reward, quest_id: d.quest_id });
});

assignmentsPublic.post("/shop/:code/buy", async (c) => {
  await rate(c, "student-shop-buy", 120, 60);
  const st = await findStudentByCode(c, c.req.param("code") || "");
  if (!st) fail("O‘quvchi kodi topilmadi", 404);
  const d = await body(c, z.object({ item_id: z.string().max(64) }).strict());
  const item = await resolveShopItem(c.env.DB, d.item_id);
  if (!item) fail("Do‘konda bunday buyum topilmadi", 404);

  const { xp, baseEarned } = await computeEarnedCoins(c.env.DB, st);
  const cos = await getCosmeticsRow(c.env.DB, st.id);
  const earnedTotal = baseEarned + cos.bonus_coins;
  const alreadyOwned = item.price === 0 || cos.owned.includes(d.item_id);
  const balance = Math.max(0, earnedTotal - cos.spent_coins);

  if (!alreadyOwned && balance < item.price) {
    fail(`Bilim Coin yetarli emas (kerak: ${item.price}, sizda: ${balance})`, 400);
  }

  const nextOwned = alreadyOwned ? cos.owned : [...cos.owned, d.item_id];
  const nextSpent = alreadyOwned ? cos.spent_coins : cos.spent_coins + item.price;
  const nextEq = { ...cos.equipped, [item.slot]: d.item_id };

  const changed = await stmt(
    c.env.DB,
    `INSERT INTO student_cosmetics
      (student_id, equipped_banner, equipped_frame, equipped_avatar, equipped_title, owned_json, spent_coins, bonus_coins, streak_days, last_checkin_date, daily_quests_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id) DO UPDATE SET
      equipped_banner=excluded.equipped_banner,
      equipped_frame=excluded.equipped_frame,
      equipped_avatar=excluded.equipped_avatar,
      equipped_title=excluded.equipped_title,
      owned_json=excluded.owned_json,
      spent_coins=excluded.spent_coins,
      updated_at=excluded.updated_at${cosmeticsGuard}`,
    st.id,
    nextEq.banner,
    nextEq.frame,
    nextEq.avatar,
    nextEq.title,
    JSON.stringify(nextOwned),
    nextSpent,
    cos.bonus_coins,
    cos.streak_days,
    cos.last_checkin_date,
    JSON.stringify(cos.daily_quests || {}),
    now(),
    ...cosmeticsSnapshot(cos),
  ).run();
  if (changed.meta.changes !== 1) fail("Ma’lumot yangilandi. Qayta urinib ko‘ring", 409);

  return c.json({
    ok: true,
    xp,
    earned_coins: earnedTotal,
    spent_coins: nextSpent,
    balance: Math.max(0, earnedTotal - nextSpent),
    equipped: nextEq,
    owned: nextOwned,
  });
});

assignmentsPublic.post("/shop/:code/equip", async (c) => {
  await rate(c, "student-shop-equip", 120, 60);
  const st = await findStudentByCode(c, c.req.param("code") || "");
  if (!st) fail("O‘quvchi kodi topilmadi", 404);
  const d = await body(
    c,
    z.object({
      slot: z.enum(["banner", "frame", "avatar", "title"]),
      item_id: z.string().max(64),
    }).strict(),
  );
  const item = await resolveShopItem(c.env.DB, d.item_id);
  if (!item || item.slot !== d.slot) fail("Buyum noto‘g‘ri tanlandi", 400);

  const { xp, baseEarned } = await computeEarnedCoins(c.env.DB, st);
  const cos = await getCosmeticsRow(c.env.DB, st.id);
  const earnedTotal = baseEarned + cos.bonus_coins;
  if (item.price > 0 && !cos.owned.includes(d.item_id)) {
    fail("Avval ushbu buyumni sotib oling", 403);
  }
  const nextEq = { ...cos.equipped, [d.slot]: d.item_id };

  const changed = await stmt(
    c.env.DB,
    `INSERT INTO student_cosmetics
      (student_id, equipped_banner, equipped_frame, equipped_avatar, equipped_title, owned_json, spent_coins, bonus_coins, streak_days, last_checkin_date, daily_quests_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(student_id) DO UPDATE SET
      equipped_banner=excluded.equipped_banner,
      equipped_frame=excluded.equipped_frame,
      equipped_avatar=excluded.equipped_avatar,
      equipped_title=excluded.equipped_title,
      updated_at=excluded.updated_at${cosmeticsGuard}`,
    st.id,
    nextEq.banner,
    nextEq.frame,
    nextEq.avatar,
    nextEq.title,
    JSON.stringify(cos.owned),
    cos.spent_coins,
    cos.bonus_coins,
    cos.streak_days,
    cos.last_checkin_date,
    JSON.stringify(cos.daily_quests || {}),
    now(),
    ...cosmeticsSnapshot(cos),
  ).run();
  if (changed.meta.changes !== 1) fail("Ma’lumot yangilandi. Qayta urinib ko‘ring", 409);

  return c.json({
    ok: true,
    xp,
    earned_coins: earnedTotal,
    spent_coins: cos.spent_coins,
    balance: Math.max(0, earnedTotal - cos.spent_coins),
    equipped: nextEq,
    owned: cos.owned,
  });
});
