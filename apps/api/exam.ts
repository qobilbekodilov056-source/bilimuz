import { guardStudentLookup, invalidStudentLookup } from "./student-security";
import { settings } from "./core";
import { authenticate } from "./auth";
import { pickUniqueAmount } from "./billing";
import { insertOrder } from "./billing-integrity";
import { canReadPaidContent } from "./content-access";
import { educationRead } from "./student-education";
import { cabinetSession } from "./student-cabinet";
function calcAttemptCoins(pct: number, passed: boolean, s: any): number {
  const custom = Number(s?.reward_coins || 0);
  if (passed && custom > 0) return custom;
  const base = pct >= 100 ? 40 : pct >= 90 ? 30 : pct >= 70 ? 20 : 10;
  const mult = Number(s?.mix?.hard || 0) >= 50 ? 1.5 : Number(s?.mix?.medium || 0) >= 50 ? 1.25 : 1;
  return Math.round(base * mult);
}
import { Hono } from "hono";
import { notifyParentExamResult } from "./tgbot";
import { z } from "zod";
import {
  answerSchema,
  type CardSettings,
  type Question,
} from "../../packages/shared/schema";
import type { AppEnv, Bindings, Ctx, Row } from "./types";
import {
  body,
  digest,
  fail,
  first,
  id,
  json,
  now,
  paging,
  passwordVerify,
  rate,
  rows,
  scoped,
  stmt,
} from "./core";
import { portions } from "./teacher";
import { csvSafe, makeXlsx, toCsv } from "./spreadsheet";

function shuffle<T>(array: T[]): T[] {
  const out = [...array];
  for (let i = out.length - 1; i > 0; i--) {
    let n: number;
    const range = Math.floor(0x100000000 / (i + 1)) * (i + 1);
    do {
      n = crypto.getRandomValues(new Uint32Array(1))[0];
    } while (n >= range);
    const j = n % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function publicCard(r: Row) {
  const s = JSON.parse(r.settings_json);
  return {
    slug: r.slug,
    title: r.title,
    description: s.description,
    reward: s.reward || "",
    reward_coins: Number(s.reward_coins || 0),
    tuition_reward: s.tuition_reward || null,
    price_uzs: Number(r.price_uzs || 0),
    category: s.category,
    question_count: s.question_count,
    duration_minutes: s.duration_minutes,
    pass_percent: s.pass_percent,
    access_mode: s.access_mode,
    roster_required: !!r.group_id || !!s.tuition_reward,
    starts_at: s.starts_at,
    ends_at: s.ends_at,
    status: r.status,
    show_results: s.show_results,
    show_leaderboard: s.show_leaderboard,
    anti_cheat: s.anti_cheat || "monitor",
    max_violations: Number(s.max_violations ?? 3),
    require_fullscreen: !!s.require_fullscreen,
  };
}
async function getPublicCard(c: Ctx) {
  const raw = (c.req.param("slug") || "").trim();
  const m = /^([A-Za-z]{2})[\s-]?(\d{5})$/.exec(raw);
  const slug = m ? `${m[1].toUpperCase()}-${m[2]}` : raw;
  const r = await first(
    c.env.DB,
    "SELECT c.* FROM cards c JOIN tenants t ON t.id=c.tenant_id WHERE c.slug=? AND c.status IN ('active','closed') AND t.status='active'",
    slug,
  );
  if (!r) fail("Test topilmadi", 404);
  return r;
}
async function requireAttempt(c: Ctx) {
  const raw = c.req.header("x-attempt-token") || "";
  if (raw.length < 43 || raw.length > 128) fail("Test sessiyasi kerak", 401);
  const a = await first(
    c.env.DB,
    "SELECT a.*,r.settings_json FROM attempts a JOIN card_releases r ON r.tenant_id=a.tenant_id AND r.card_id=a.card_id AND r.version=a.card_version JOIN tenants t ON t.id=a.tenant_id WHERE a.id=? AND a.token_hash=? AND t.status='active'",
    c.req.param("id"),
    await digest(raw + ":attempt"),
  );
  if (!a) fail("Test sessiyasi yaroqsiz", 401);
  return a;
}
const joinedQuestions = (db: D1Database, tid: string, aid: string) =>
  rows(
    db,
    `SELECT aq.position,aq.question_version_id,aq.option_order_json,v.content_json,aa.selected_json,aa.revision,aa.active_time_ms,aa.is_correct,aa.earned_points
 FROM attempt_questions aq JOIN question_versions v ON v.tenant_id=aq.tenant_id AND v.id=aq.question_version_id
 JOIN attempt_answers aa ON aa.tenant_id=aq.tenant_id AND aa.attempt_id=aq.attempt_id AND aa.position=aq.position
 WHERE aq.tenant_id=? AND aq.attempt_id=? ORDER BY aq.position`,
    tid,
    aid,
  );
export async function finalize(env: Bindings, tid: string, aid: string) {
  const tick = now();
  // Compute each answer's correctness once; aggregate totals in a single pass.
  // D1 batch remains atomic, and the active guard protects duplicate finishes.
  const finalized = await env.DB.batch([
    stmt(env.DB,
      `WITH graded AS MATERIALIZED (
        SELECT aa.position,
          CASE WHEN json_array_length(aa.selected_json)>0
            AND json_array_length(aa.selected_json)=json_array_length(json_extract(v.content_json,'$.correct'))
            AND NOT EXISTS(SELECT 1 FROM json_each(aa.selected_json) ans WHERE ans.value NOT IN (SELECT value FROM json_each(json_extract(v.content_json,'$.correct'))))
            THEN 1 ELSE 0 END AS correct,
          CAST(json_extract(v.content_json,'$.points') AS REAL) AS points
        FROM attempt_answers aa
        JOIN attempt_questions aq ON aq.tenant_id=aa.tenant_id AND aq.attempt_id=aa.attempt_id AND aq.position=aa.position
        JOIN question_versions v ON v.tenant_id=aq.tenant_id AND v.id=aq.question_version_id
        WHERE aa.tenant_id=? AND aa.attempt_id=?
          AND EXISTS(SELECT 1 FROM attempts a WHERE a.tenant_id=? AND a.id=? AND a.status='active')
      )
      UPDATE attempt_answers AS aa SET is_correct=graded.correct,
        earned_points=CASE WHEN graded.correct=1 THEN graded.points ELSE 0 END
      FROM graded WHERE aa.tenant_id=? AND aa.attempt_id=? AND aa.position=graded.position`,
      tid,aid,tid,aid,tid,aid),
    stmt(env.DB,
      `WITH totals AS MATERIALIZED (
        SELECT COALESCE(SUM(earned_points),0) score,
          COALESCE(SUM(is_correct),0) correct_count,
          COUNT(CASE WHEN json_array_length(selected_json)>0 AND is_correct=0 THEN 1 END) incorrect_count,
          COUNT(CASE WHEN json_array_length(selected_json)=0 THEN 1 END) unanswered_count
        FROM attempt_answers WHERE tenant_id=? AND attempt_id=?
      ), maximum AS MATERIALIZED (
        SELECT SUM(CAST(json_extract(v.content_json,'$.points') AS REAL)) max_score
        FROM attempt_questions aq JOIN question_versions v ON v.tenant_id=aq.tenant_id AND v.id=aq.question_version_id
        WHERE aq.tenant_id=? AND aq.attempt_id=?
      )
      UPDATE attempts SET status='submitted',submitted_at=MIN(?,expires_at),
        score=totals.score,max_score=maximum.max_score,correct_count=totals.correct_count,
        incorrect_count=totals.incorrect_count,unanswered_count=totals.unanswered_count,
        percentage=CASE WHEN maximum.max_score>0 THEN ROUND(totals.score*100.0/maximum.max_score,2) ELSE 0 END
      FROM totals,maximum WHERE tenant_id=? AND id=? AND status='active'`,
      tid,aid,tid,aid,tick,tid,aid),
    stmt(env.DB,
      `UPDATE cards SET market_solves=COALESCE(market_solves,0)+1,
        market_score_sum=COALESCE(market_score_sum,0)+(SELECT percentage FROM attempts WHERE tenant_id=? AND id=?)
        WHERE tenant_id=? AND id=(SELECT card_id FROM attempts WHERE tenant_id=? AND id=?) AND changes()=1`,
      tid,aid,tid,tid,aid),
    stmt(env.DB,"SELECT * FROM attempts WHERE tenant_id=? AND id=?",tid,aid),
  ]);
  const result = finalized[3].results[0] as Row | undefined;
  return result ? { ...result, newly_submitted: finalized[1].meta.changes === 1 } as Row : null;
}
export async function finalizeExpired(
  env: Bindings,
  tid?: string,
  cid?: string,
) {
  const clauses = ["status='active'", "expires_at<=?"],
    args: unknown[] = [now()];
  if (tid) {
    clauses.push("tenant_id=?");
    args.push(tid);
  }
  if (cid) {
    clauses.push("card_id=?");
    args.push(cid);
  }
  const expired = await rows(
    env.DB,
    `SELECT tenant_id,id FROM attempts WHERE ${clauses.join(" AND ")} ORDER BY expires_at LIMIT 8`,
    ...args,
  );
  for (const a of expired) await finalize(env, a.tenant_id, a.id);
  return expired.length;
}
async function maybeFinalize(c: Ctx, a: Row) {
  if (a.status === "active" && now() >= a.expires_at) {
    const updated = await finalize(c.env, a.tenant_id, a.id);
    return { ...a, ...updated };
  }
  return a;
}
export const exam = new Hono<AppEnv>();
exam.get("/cards/:slug", async (c) =>
  c.json({ card: publicCard(await getPublicCard(c)), server_time: now() }),
);
exam.post("/cards/:slug/attempts", async (c) => {
  await rate(c, "exam-start", 300, 60);
  const d = await body(
    c,
    z
      .object({
        name: z.string().trim().max(120).default(""),
        student_code: z.string().trim().max(64).default(""),
        pin: z.string().max(32).default(""),
        resume_key: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
      })
      .strict(),
  );
  const card = await getPublicCard(c);
  const s = JSON.parse(card.settings_json) as CardSettings;
  const startHash = await digest(d.resume_key + ":start");
  const previous = await first(
    c.env.DB,
    "SELECT id,card_id,started_at,expires_at FROM attempts WHERE start_key_hash=?",
    startHash,
  );
  if (previous) {
    if (previous.card_id !== card.id)
      fail("Sessiya boshqa kartaga tegishli", 409);
    return c.json(
      {
        attempt_id: previous.id,
        started_at: previous.started_at,
        expires_at: previous.expires_at,
        replayed: true,
      },
      200,
    );
  }
  if (card.status !== "active") fail("Test hozir faol emas", 403);
  if (Number(card.price_uzs || 0) > 0) {
    const p = await authenticate(c);
    if (!(await canReadPaidContent(c.env, p, "test", card)))
      fail("Pullik test uchun xarid yoki obuna kerak", 403);
  }
  const tick = now();
  if (s.starts_at && tick < s.starts_at) fail("Test hali boshlanmagan", 403);
  if (s.ends_at && tick >= s.ends_at) fail("Test muddati tugagan", 403);
  if (s.access_mode === "pin" && !(await passwordVerify(d.pin, card.pin_hash)))
    fail("PIN noto‘g‘ri", 403);
  let student: Row | null = null;
  const cleanCode = d.student_code.trim().toUpperCase().replace(/[\s-]+/g, "");
  if (cleanCode)
    student = await first(
      c.env.DB,
      "SELECT id,name,group_id FROM students WHERE tenant_id=? AND (UPPER(REPLACE(REPLACE(student_code,'-',''),' ',''))=? OR UPPER(student_code)=?) AND status='active'",
      card.tenant_id,
      cleanCode,
      d.student_code.trim().toUpperCase(),
    );
  if (
    (cleanCode && !student) ||
    (card.group_id && (!student || student.group_id !== card.group_id))
  )
    fail("O‘quvchi kodi yoki guruh mos kelmadi", 403);
  if(s.tuition_reward){
    const verified=await cabinetSession(c);
    if(!student||!verified||verified.student.id!==student.id||verified.student.tenant_id!==card.tenant_id)
      fail("Chegirmali testni o‘quvchi kabinetidan, o‘z kodingiz bilan boshlang",403);
  }
  if (!student && d.name.trim().length < 2)
    fail("Ism va familiyangizni kiriting", 422);
  const name = student?.name || d.name.replace(/\s+/g, " ");
  const identity = await digest(
    student
      ? "student:" + student.id
      : "guest:" + name.normalize("NFKC").toLowerCase(),
  );
  await rate(c, "exam-identity", 10, 60, card.id + identity);
  const candidates = await rows(
    c.env.DB,
    "SELECT cq.position,v.id version_id,json_extract(v.content_json,'$.level') level FROM card_questions cq JOIN question_versions v ON v.tenant_id=cq.tenant_id AND v.id=cq.question_version_id WHERE cq.tenant_id=? AND cq.card_id=? AND cq.card_version=? ORDER BY cq.position",
    card.tenant_id,
    card.id,
    card.published_version,
  );
  let chosen: Row[] = [];
  if (s.mode === "manual") chosen = candidates;
  else
    for (const [level, n] of Object.entries(portions(s))) {
      const pool = candidates.filter((x) => x.level === level);
      if (pool.length < n) fail("Karta savollari yetarli emas", 409);
      chosen.push(...shuffle(pool).slice(0, n));
    }
  if (s.random_order) chosen = shuffle(chosen);
  if (chosen.length !== s.question_count)
    fail("Karta versiyasi to‘liq emas", 409);
  const contents = await rows(
    c.env.DB,
    "SELECT id,content_json FROM question_versions WHERE tenant_id=? AND id IN (SELECT value FROM json_each(?))",
    card.tenant_id,
    json(chosen.map((r) => r.version_id)),
  );
  const byId = new Map(contents.map((r) => [r.id, r.content_json]));
  const data = chosen.map((r, i) => {
    const q = JSON.parse(byId.get(r.version_id)!) as Question;
    const order = q.options.map((x) => x.id);
    return {
      position: i + 1,
      version: r.version_id,
      order: s.shuffle_options ? shuffle(order) : order,
    };
  });
  const aid = id(),
    expires = Math.min(
      tick + s.duration_minutes * 60,
      s.ends_at || Number.MAX_SAFE_INTEGER,
    );
  try {
    await c.env.DB.batch([
      stmt(
        c.env.DB,
        "INSERT INTO attempts(id,tenant_id,card_id,card_version,student_id,student_name,identity_hash,token_hash,start_key_hash,started_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        aid,
        card.tenant_id,
        card.id,
        card.published_version,
        student?.id || null,
        name,
        identity,
        await digest(d.resume_key + ":attempt"),
        startHash,
        tick,
        expires,
      ),
      stmt(
        c.env.DB,
        "INSERT INTO attempt_questions SELECT ?,?,json_extract(value,'$.position'),json_extract(value,'$.version'),json_extract(value,'$.order') FROM json_each(?)",
        card.tenant_id,
        aid,
        json(data),
      ),
      stmt(
        c.env.DB,
        "INSERT INTO attempt_answers(tenant_id,attempt_id,position) SELECT tenant_id,attempt_id,position FROM attempt_questions WHERE tenant_id=? AND attempt_id=?",
        card.tenant_id,
        aid,
      ),
    ]);
  } catch (error) {
    const existing = await first(
      c.env.DB,
      "SELECT id,started_at,expires_at FROM attempts WHERE start_key_hash=? AND tenant_id=? AND card_id=?",
      startHash,
      card.tenant_id,
      card.id,
    );
    if (existing)
      return c.json({
        attempt_id: existing.id,
        started_at: existing.started_at,
        expires_at: existing.expires_at,
        replayed: true,
      });
    throw error;
  }
  return c.json(
    { attempt_id: aid, started_at: tick, expires_at: expires },
    201,
  );
});
exam.get("/attempts/:id", async (c) => {
  const a = await maybeFinalize(c, await requireAttempt(c));
  const card = await first(
    c.env.DB,
    "SELECT * FROM cards WHERE tenant_id=? AND id=?",
    a.tenant_id,
    a.card_id,
  );
  const questions = await joinedQuestions(c.env.DB, a.tenant_id, a.id);
  return c.json({
    attempt: {
      id: a.id,
      student_name: a.student_name,
      status: a.status,
      started_at: a.started_at,
      expires_at: a.expires_at,
      submitted_at: a.submitted_at,
      violations_count: Number(a.violations_count || 0),
      away_seconds: Number(a.away_seconds || 0),
      auto_submitted: !!a.auto_submitted,
      multi_screen: !!a.multi_screen,
    },
    card: publicCard({ ...card!, settings_json: a.settings_json }),
    server_time: now(),
    questions: questions.map((r) => {
      const {
        correct: _correct,
        explanation: _explanation,
        ...q
      } = JSON.parse(r.content_json) as Question;
      const order = JSON.parse(r.option_order_json) as string[];
      return {
        ...q,
        options: order.map((optionId) =>
          q.options.find((o) => o.id === optionId)!,
        ),
        position: r.position,
        answer: JSON.parse(r.selected_json),
        revision: r.revision,
        active_time_ms: r.active_time_ms,
      };
    }),
  });
});
exam.put("/attempts/:id/answers", async (c) => {
  const a = await maybeFinalize(c, await requireAttempt(c));
  if (a.status !== "active") fail("Test yakunlangan", 409);
  await rate(c, "answers", 90, 60, a.id);
  const d = await body(c, answerSchema);
  if (new Set(d.answers.map((x) => x.position)).size !== d.answers.length)
    fail("Javob pozitsiyasi takrorlangan");
  const qs = await joinedQuestions(c.env.DB, a.tenant_id, a.id);
  for (const x of d.answers) {
    const r = qs.find((q) => q.position === x.position);
    if (!r) fail("Savol topilmadi", 404);
    const q = JSON.parse(r.content_json) as Question;
    if (
      new Set(x.selected).size !== x.selected.length ||
      x.selected.some((v) => !q.options.some((o) => o.id === v)) ||
      (q.kind !== "multiple" && x.selected.length > 1)
    )
      fail("Javob variantlari noto‘g‘ri");
    x.selected.sort();
    x.active_time_ms = Math.min(
      x.active_time_ms,
      Math.max(0, now() - a.started_at) * 1000,
    );
  }
  const r = await c.env.DB.batch([
    stmt(
      c.env.DB,
      // Materialize the validated batch once instead of scanning the same
      // JSON array four times for every answer. Keep the active/expiry and
      // revision guards in the atomic write, not just in the earlier read.
      `WITH incoming AS MATERIALIZED (
        SELECT CAST(json_extract(value,'$.position') AS INTEGER) AS position,
          json_extract(value,'$.selected') AS selected_json,
          CAST(json_extract(value,'$.active_time_ms') AS INTEGER) AS active_time_ms,
          CAST(json_extract(value,'$.revision') AS INTEGER) AS revision
        FROM json_each(?)
      )
      UPDATE attempt_answers AS aa SET
        selected_json=incoming.selected_json,
        active_time_ms=MAX(aa.active_time_ms,incoming.active_time_ms),
        revision=incoming.revision,saved_at=?
      FROM incoming
      WHERE aa.tenant_id=? AND aa.attempt_id=? AND aa.position=incoming.position
        AND incoming.revision>=aa.revision
        AND EXISTS(SELECT 1 FROM attempts a WHERE a.tenant_id=? AND a.id=? AND a.status='active' AND a.expires_at>?)`,
      json(d.answers),
      now(),
      a.tenant_id,
      a.id,
      a.tenant_id,
      a.id,
      now(),
    ),
    stmt(
      c.env.DB,
      "SELECT status,expires_at FROM attempts WHERE tenant_id=? AND id=?",
      a.tenant_id,
      a.id,
    ),
    stmt(
      c.env.DB,
      "SELECT position,revision,selected_json FROM attempt_answers WHERE tenant_id=? AND attempt_id=? ORDER BY position",
      a.tenant_id,
      a.id,
    ),
  ]);
  const state = r[1].results[0] as Row;
  if (state.status !== "active" || state.expires_at <= now()) {
    await finalize(c.env, a.tenant_id, a.id);
    fail("Test vaqti tugagan", 409);
  }
  return c.json({ ok: true, revisions: r[2].results, server_time: now() });
});
exam.post("/attempts/:id/violation", async (c) => {
  const a = await requireAttempt(c);
  if (a.status !== "active") return c.json({ ok: true, ignored: true });
  await rate(c, "violation", 120, 60, a.id);
  const d = await body(
    c,
    z.object({
      type: z.enum([
        "tab_switch",
        "window_blur",
        "mouse_leave",
        "fullscreen_exit",
        "copy_attempt",
        "devtools",
        "split_screen",
        "multi_screen_info",
      ]),
      away_seconds: z.number().int().min(0).max(3600).default(0),
      multi_screen: z.boolean().default(false),
    }),
  );
  const policy = JSON.parse(a.settings_json) as CardSettings;
  if (policy.anti_cheat === "off") return c.json({ ok: true, ignored: true });
  const tick = now();
  const inc = d.type === "multi_screen_info" ? 0 : 1;
  const event = json({ type: d.type, at: tick, away: d.away_seconds });
  const updated = await first(c.env.DB,
    `UPDATE attempts SET
       violations_count=violations_count+?,
       away_seconds=MIN(away_seconds+?,MAX(0,?-started_at)),
       multi_screen=MAX(multi_screen,?),
       violation_log_json=CASE WHEN ?=0 THEN violation_log_json ELSE
         json_insert(CASE WHEN json_array_length(violation_log_json)>=50
           THEN json_remove(violation_log_json,'$[0]') ELSE violation_log_json END,'$[#]',json(?)) END
     WHERE tenant_id=? AND id=? AND status='active' AND expires_at>?
     RETURNING violations_count,away_seconds`,
    inc, d.away_seconds, tick, d.multi_screen ? 1 : 0, inc, event,
    a.tenant_id, a.id, tick,
  );
  if (!updated) return c.json({ ok: true, ignored: true });
  return c.json({ ok: true, violations_count: updated.violations_count, away_seconds: updated.away_seconds });
});
exam.post("/attempts/:id/finish", async (c) => {
  const a = await requireAttempt(c);
  await rate(c, "finish", 20, 60, a.id);
  let autoSubmitted = false;
  try {
    const raw = await c.req.json();
    autoSubmitted = !!raw?.auto_submitted;
  } catch { /* The optional finish payload may be absent; keep manual submission. */ }
  if (autoSubmitted && a.status === "active") {
    await stmt(
      c.env.DB,
      "UPDATE attempts SET auto_submitted=1 WHERE tenant_id=? AND id=? AND status='active'",
      a.tenant_id,
      a.id,
    ).run();
  }
  const result = await finalize(c.env, a.tenant_id, a.id);
  if (result?.newly_submitted && result.status === "submitted") {
    const cs = JSON.parse(a.settings_json || "{}");
    notifyParentExamResult(c, a.tenant_id, a.student_id, {
      cardTitle: cs.title || "Onlayn test",
      percentage: Number(result.percentage || 0),
      score: Number(result.score || 0),
      maxScore: Number(result.max_score || 0),
      passed: Number(result.percentage || 0) >= Number(cs.pass_percent ?? 70),
    });
  }
  return c.json({ ok: true, status: result!.status });
});
async function bestAttempts(
  db: D1Database,
  tid: string,
  cid: string,
  limit = 100,
) {
  return rows(
    db,
    `SELECT id,student_name,identity_hash,percentage,submitted_at-started_at duration_seconds,submitted_at FROM (SELECT a.id,a.student_name,a.identity_hash,a.percentage,a.started_at,a.submitted_at,ROW_NUMBER() OVER(PARTITION BY identity_hash ORDER BY percentage DESC,submitted_at-started_at ASC,submitted_at ASC,id ASC) best FROM attempts a WHERE tenant_id=? AND card_id=? AND status='submitted') WHERE best=1 ORDER BY percentage DESC,duration_seconds ASC,submitted_at ASC,id ASC LIMIT ?`,
    tid,
    cid,
    limit,
  );
}
exam.get("/attempts/:id/result", async (c) => {
  const a = await maybeFinalize(c, await requireAttempt(c));
  if (a.status !== "submitted") fail("Test hali tugamagan", 409);
  const s = JSON.parse(a.settings_json) as CardSettings;
  if (!s.show_results)
    return c.json({
      hidden: true,
      message: "Natijani o‘qituvchingiz e’lon qiladi.",
    });
  const qs = await joinedQuestions(c.env.DB, a.tenant_id, a.id);
  const durations = qs
    .map((r) => r.active_time_ms / 1000)
    .sort((a, b) => a - b);
  const m = Math.floor(durations.length / 2);
  const leaderboard = s.show_leaderboard
    ? await bestAttempts(c.env.DB, a.tenant_id, a.card_id, 10000)
    : [];
  const rank =
    leaderboard.findIndex((r) => r.identity_hash === a.identity_hash) + 1;
  return c.json({
    result: {
      id: a.id,
      student_name: a.student_name,
      card_title: s.title || "",
      card_category: s.category || "",
      submitted_at: a.submitted_at,
      pass_percent: s.pass_percent,
      score: a.score,
      max_score: a.max_score,
      percentage: a.percentage,
      passed: a.percentage >= s.pass_percent,
      reward: s.reward || "",
      earned_coins: calcAttemptCoins(a.percentage, a.percentage >= s.pass_percent, s),
      correct_count: a.correct_count,
      incorrect_count: a.incorrect_count,
      unanswered_count: a.unanswered_count,
      duration_seconds: a.submitted_at - a.started_at,
      average_question_seconds:
        durations.reduce((v, n) => v + n, 0) / (durations.length || 1),
      median_question_seconds: durations.length
        ? durations.length % 2
          ? durations[m]
          : (durations[m - 1] + durations[m]) / 2
        : 0,
      telemetry_notice:
        "Savolga sarflangan vaqt taxminiy telemetriya hisoblanadi.",
      rank: s.show_leaderboard ? rank : null,
      anti_cheat: s.anti_cheat || "monitor",
      violations_count: Number(a.violations_count || 0),
      away_seconds: Number(a.away_seconds || 0),
      auto_submitted: !!a.auto_submitted,
      multi_screen: !!a.multi_screen,
      violation_log: (() => {
        try {
          return JSON.parse(a.violation_log_json || "[]");
        } catch {
          return [];
        }
      })(),
      participants: s.show_leaderboard ? leaderboard.length : null,
      questions: qs.map((r) => {
        const q = JSON.parse(r.content_json);
        return {
          position: r.position,
          title: q.title,
          active_time_ms: r.active_time_ms,
          is_correct: !!r.is_correct,
          answered: JSON.parse(r.selected_json).length > 0,
          ...(s.show_answers
            ? {
                correct: q.correct,
                options: q.options,
                answer: JSON.parse(r.selected_json),
                explanation: q.explanation,
                image_url: q.image_url || "",
                code: q.code || "",
              }
            : {}),
        };
      }),
    },
  });
});
exam.get("/cards/:slug/leaderboard", async (c) => {
  const card = await getPublicCard(c);
  const s = JSON.parse(card.settings_json);
  if (!s.show_leaderboard || !s.show_results) fail("Reyting yopiq", 403);
  const list = await bestAttempts(c.env.DB, card.tenant_id, card.id);
  const short = (name: string) => {
    const parts = name.trim().split(/\s+/);
    return parts.length > 1
      ? parts[0] +
          " " +
          parts
            .slice(1)
            .map((x) => x[0] + ".")
            .join("")
      : name[0] + "***";
  };
  return c.json({
    items: list.map((r, i) => ({
      rank: i + 1,
      name: short(r.student_name),
      percentage: r.percentage,
      duration_seconds: r.duration_seconds,
    })),
  });
});
export async function analytics(c: Ctx, cid: string, exportAll = false) {
  const card = await scoped(c, "cards", cid),
    tid = card.tenant_id;
  const { limit, offset } = paging(c);
  const s = JSON.parse(card.settings_json);
  const attempts = await rows(
    c.env.DB,
    `SELECT a.id,a.student_name,s.student_code,COALESCE(s.note,'') student_note,a.started_at,a.submitted_at,a.status,a.score,a.max_score,a.percentage,a.correct_count,a.incorrect_count,a.unanswered_count,COALESCE(a.violations_count,0) violations_count,COALESCE(a.away_seconds,0) away_seconds,COALESCE(a.auto_submitted,0) auto_submitted,COALESCE(a.multi_screen,0) multi_screen,COALESCE(a.submitted_at,MIN(?,a.expires_at))-a.started_at duration_seconds FROM attempts a LEFT JOIN students s ON s.tenant_id=a.tenant_id AND s.id=a.student_id WHERE a.tenant_id=? AND a.card_id=? ORDER BY a.started_at DESC,a.id LIMIT ? OFFSET ?`,
    now(),
    tid,
    cid,
    exportAll ? 10001 : limit,
    exportAll ? 0 : offset,
  );
  if (exportAll && attempts.length > 10000)
    fail("Bitta eksport 10000 urinishdan oshmasin", 413);
  const summary = await first(
    c.env.DB,
    "SELECT COUNT(*) attempts,SUM(status='submitted') completed,COALESCE(ROUND(AVG(CASE WHEN status='submitted' THEN percentage END),1),0) average,COALESCE(MAX(percentage),0) best,COALESCE(ROUND(AVG(CASE WHEN status='submitted' THEN CASE WHEN percentage>=? THEN 100.0 ELSE 0 END END),1),0) pass_rate FROM attempts WHERE tenant_id=? AND card_id=?",
    s.pass_percent,
    tid,
    cid,
  );
  const questions = await rows(
    c.env.DB,
    `SELECT aq.question_version_id,MAX(json_extract(v.content_json,'$.title')) title,MAX(json_extract(v.content_json,'$.level')) level,COUNT(*) total,ROUND(AVG(aa.is_correct)*100,1) correct_rate,ROUND(AVG(aa.active_time_ms)/1000,1) avg_seconds FROM attempt_questions aq JOIN question_versions v ON v.tenant_id=aq.tenant_id AND v.id=aq.question_version_id JOIN attempts a ON a.tenant_id=aq.tenant_id AND a.id=aq.attempt_id JOIN attempt_answers aa ON aa.tenant_id=aq.tenant_id AND aa.attempt_id=aq.attempt_id AND aa.position=aq.position WHERE a.tenant_id=? AND a.card_id=? AND a.status='submitted' GROUP BY aq.question_version_id ORDER BY correct_rate`,
    tid,
    cid,
  );
  return {
    card: { id: card.id, title: card.title, slug: card.slug },
    summary,
    attempts,
    questions,
    total: summary!.attempts,
  };
}
function exportRows(attempts: Row[]) {
  return [
    [
      "O‘quvchi",
      "Kodi",
      "Holat",
      "Natija %",
      "Ball",
      "Maksimal ball",
      "To‘g‘ri",
      "Xato",
      "Javobsiz",
      "Boshlanish UTC",
      "Yakun UTC",
      "Vaqt (sek)",
      "Qoidabuzarlik",
      "Tashqarida (sek)",
      "Avto-yakunlandi",
      "2-ekran",
    ],
    ...attempts.map((a) => [
      csvSafe(a.student_name),
      csvSafe(a.student_code),
      a.status,
      a.percentage,
      a.score,
      a.max_score,
      a.correct_count,
      a.incorrect_count,
      a.unanswered_count,
      new Date(a.started_at * 1000).toISOString(),
      a.submitted_at ? new Date(a.submitted_at * 1000).toISOString() : "",
      a.duration_seconds,
      a.violations_count ?? 0,
      a.away_seconds ?? 0,
      a.auto_submitted ? "Ha" : "Yo‘q",
      a.multi_screen ? "Ha" : "Yo‘q",
    ]),
  ];
}
// Stateless public practice (guest mode) — zero database writes

exam.get("/landing-stats", async (c) => {
  await rate(c, "landing-stats", 240, 60);
  c.header("Cache-Control", "public, max-age=300");
  const safeCount = async (sql: string) => {
    try {
      const r: any = await first(c.env.DB, sql);
      return Number(r?.cnt || 0);
    } catch {
      return 0;
    }
  };
  const [students, questions, attempts, marketSolves, books, teachers] = await Promise.all([
    safeCount("SELECT COUNT(*) cnt FROM students WHERE status='active'"),
    safeCount("SELECT COUNT(*) cnt FROM questions WHERE archived=0"),
    safeCount("SELECT COUNT(*) cnt FROM attempts WHERE status='submitted'"),
    safeCount("SELECT COALESCE(SUM(market_solves), 0) cnt FROM cards"),
    safeCount("SELECT COUNT(*) cnt FROM library_books WHERE published=1 AND moderation_status='approved'"),
    safeCount("SELECT COUNT(*) cnt FROM tenants WHERE status='active'"),
  ]);
  let hot_tests: any[] = [];
  try {
    hot_tests = await rows(
      c.env.DB,
      `SELECT c.slug, c.title, json_extract(c.settings_json,'$.description') description, COALESCE(c.market_solves, 0) solves
       FROM cards c JOIN tenants t ON t.id=c.tenant_id
       WHERE c.status='active' AND c.market_status='approved' AND c.published_version>0 AND c.group_id IS NULL AND json_extract(c.settings_json,'$.access_mode')='open' AND t.status='active'
       ORDER BY COALESCE(c.market_solves, 0) DESC, c.updated_at DESC
       LIMIT 4`,
    );
  } catch { console.warn("QA09_PARENT_RECOMMENDATIONS_READ"); }
  return c.json({
    students,
    questions,
    solves: attempts + marketSolves,
    books,
    teachers,
    hot_tests,
  });
});

exam.get("/practice", async (c) => {
  const list = await rows(
    c.env.DB,
    "SELECT c.* FROM cards c JOIN tenants t ON t.id=c.tenant_id WHERE c.status='active' AND c.market_status='approved' AND c.group_id IS NULL AND c.published_version>0 AND t.status='active' ORDER BY c.updated_at DESC LIMIT 100",
  );
  const items = list
    .map((r) => publicCard(r))
    .filter((card) => card.access_mode === "open");
  return c.json({ items });
});


exam.post("/practice/:slug/buy", async (c) => {
  const principal = await authenticate(c);
  await rate(c, "practice-buy", 30, 60, principal.userId);
  const card = await getPublicCard(c);
  const s = JSON.parse(card.settings_json);
  if (card.status !== "active" || card.market_status !== "approved" || !card.published_version || s.access_mode !== "open" || card.group_id)
    fail("Bu test ochiq sotuvda mavjud emas", 403);
  const price = Number(card.price_uzs || 0);
  if (price <= 0) fail("Bu test bepul, sotib olish shart emas", 400);

  const d = await body(
    c,
    z.object({
      buyer_name: z.string().trim().min(2).max(120),
      buyer_phone: z.string().trim().max(40).optional().default(""),
      promo_code: z.string().trim().max(40).optional().default(""),
    }).strict(),
  );

  const ts = now();
  let finalPrice = price;
  let promoApplied = "";
  let promo: Record<string, any> | undefined;
  const rawPromo = String(d.promo_code || "").trim().toUpperCase();
  if (rawPromo) {
    const pr: any = await first(
      c.env.DB,
      "SELECT * FROM content_promo_codes WHERE UPPER(code)=? AND status='active' LIMIT 1",
      rawPromo,
    );
    if (!pr) fail("Promokod topilmadi yoki faol emas", 400);
    if (pr.expires_at > 0 && Number(pr.expires_at) < ts) fail("Promokod muddati tugagan", 400);
    if (Number(pr.used_count) >= Number(pr.max_uses)) fail("Promokod limiti tugagan", 400);
    if (pr.target_type === "book") fail("Bu promokod faqat kitoblar uchun", 400);
    if (pr.target_id && pr.target_id.toUpperCase() !== String(card.slug).toUpperCase() && pr.target_id !== card.id) {
      fail("Bu promokod boshqa test uchun belgilangan", 400);
    }
    if (Number(pr.discount_percent) >= 100) {
      finalPrice = 0;
    } else if (Number(pr.discount_percent) > 0) {
      finalPrice = Math.max(0, Math.round((price * (100 - Number(pr.discount_percent))) / 100));
    } else if (Number(pr.discount_uzs) > 0) {
      finalPrice = Math.max(0, price - Number(pr.discount_uzs));
    }
    promoApplied = String(pr.code);
    promo = pr;
  }

  if (finalPrice <= 0) {
    const oid = id();
    const unlockToken = id() + id();
    await insertOrder(
      c.env.DB, "test_card_orders", oid,
      `INSERT INTO test_card_orders(id, card_id, card_slug, user_id, buyer_name, buyer_phone, amount, unique_amount, status, unlock_token, tx_note, created_at, expires_at, paid_at)
       VALUES(?,?,?,?,?,?,0,0,'paid',?,?,?, ?, ?)`,
      [oid,
      card.id,
      card.slug,
      principal.userId,
      d.buyer_name,
      d.buyer_phone,
      unlockToken,
      "Promokod: " + promoApplied,
      ts,
      ts,
      ts], 0, ts, promo,
    );
    return c.json({
      order_id: oid,
      card_slug: card.slug,
      card_title: card.title,
      paid: true,
      free_unlock: true,
      promo_code: promoApplied,
      unlock_token: unlockToken,
      amount: 0,
      unique_amount: 0,
    }, 201);
  }

  const stg = await settings(c.env);
  if (!String(stg.billing_card_number || "").trim()) fail("To‘lov kartasi hali sozlanmagan",400);
  const uniqueAmount = await pickUniqueAmount(c.env.DB, finalPrice, ts);

  const oid = id();
  const unlockToken = id() + id();
  const expiresAt = ts + 30 * 60;
  await insertOrder(
    c.env.DB, "test_card_orders", oid,
    `INSERT INTO test_card_orders(id, card_id, card_slug, user_id, buyer_name, buyer_phone, amount, unique_amount, status, unlock_token, tx_note, created_at, expires_at)
     VALUES(?,?,?,?,?,?,?,?,'pending',?,'',?,?)`,
    [oid,
    card.id,
    card.slug,
    principal.userId,
    d.buyer_name,
    d.buyer_phone,
    finalPrice,
    uniqueAmount,
    unlockToken,
    ts,
    expiresAt], uniqueAmount, ts, promo,
  );

  const bankCard = {
    card_number: String(stg.billing_card_number || ""),
    card_holder: String(stg.billing_card_holder || ""),
    bank_name: String(stg.billing_bank_name || ""),
  };

  return c.json({
    order_id: oid,
    card_slug: card.slug,
    card_title: card.title,
    amount: finalPrice,
    original_amount: price,
    promo_code: promoApplied,
    unique_amount: uniqueAmount,
    unlock_token: unlockToken,
    expires_at: expiresAt,
    card_number: bankCard.card_number,
    card_holder: bankCard.card_holder,
    bank_name: bankCard.bank_name,
  }, 201);
});

exam.get("/practice/order/:orderId/status", async (c) => {
  const p = await authenticate(c);
  await rate(c, "test-order-status", 60, 60, p.userId);
  const o: any = await first(
    c.env.DB,
    "SELECT id, card_slug, status, unlock_token FROM test_card_orders WHERE id=? AND user_id=?",
    c.req.param("orderId"), p.userId,
  );
  if (!o) fail("Buyurtma topilmadi", 404);
  return c.json({
    order_id: o.id,
    card_slug: o.card_slug,
    status: o.status,
    paid: o.status === "paid",
    unlock_token: o.status === "paid" ? o.unlock_token : "",
  });
});

exam.get("/practice/:slug", async (c) => {
  const card = await getPublicCard(c);
  const s = JSON.parse(card.settings_json);
  if (card.status !== "active" || card.market_status !== "approved" || !card.published_version || s.access_mode !== "open" || card.group_id)
    fail("Bu test ochiq mashq rejimida mavjud emas", 403);
  const access = await educationRead(c, "test", card);
  if (!access.unlocked) {
    return c.json({
      card: { ...publicCard(card), auth_required: !access.authenticated, locked: true, unlocked: false },
      questions: [],
    });
  }
  const release = await first(
    c.env.DB,
    "SELECT version, settings_json FROM card_releases WHERE tenant_id=? AND card_id=? AND version=?",
    card.tenant_id,
    card.id,
    card.published_version,
  );
  if (!release) fail("Test tayyor emas", 404);
  const qRows = await rows(
    c.env.DB,
    "SELECT cq.position, qv.id version_id, qv.content_json FROM card_questions cq JOIN question_versions qv ON qv.tenant_id=cq.tenant_id AND qv.id=cq.question_version_id WHERE cq.tenant_id=? AND cq.card_id=? AND cq.card_version=? ORDER BY cq.position",
    card.tenant_id,
    card.id,
    release.version,
  );
  let items = qRows.map((r) => {
    const q = JSON.parse(r.content_json) as Question;
    const opts = s.shuffle_options ? shuffle(q.options) : q.options;
    return {
      version_id: r.version_id,
      title: q.title,
      kind: q.kind,
      points: q.points,
      code: q.code || "",
      image_url: q.image_url || "",
      options: opts,
    };
  });
  if (s.random_order) items = shuffle(items);
  items = items.slice(0, s.question_count);
  return c.json({
    card: { ...publicCard(card), unlocked: true, unlocked_via: access.via, education_attribution: access.via === "student_education" ? "Bilim UZ Rasmiy Bazasi · CC BY 4.0" : "" },
    questions: items.map((q, idx) => ({ ...q, position: idx + 1 })),
  });
});

exam.post("/practice/:slug/grade", async (c) => {
  await rate(c, "practice-grade", 180, 60);
  const card = await getPublicCard(c);
  const s = JSON.parse(card.settings_json);
  if (card.status !== "active" || card.market_status !== "approved" || !card.published_version || s.access_mode !== "open" || card.group_id)
    fail("Bu test ochiq mashq rejimida mavjud emas", 403);
  const access = await educationRead(c, "test", card);
  if (!access.authenticated) fail("Hisobingizga kiring", 401);
  if (!access.unlocked) fail("Bu test uchun xarid, obuna yoki ta’lim ruxsati kerak", 403);
  const d = await body(
    c,
    z.object({
      answers: z.record(z.string(), z.array(z.string().max(32)).max(8)),
      order: z.array(z.string().max(80)).min(1).max(150),
      duration_seconds: z.number().int().min(0).max(86400).default(0),
      student_code: z.string().max(64).optional().default(""),
    }),
  );
  const release = await first(
    c.env.DB,
    "SELECT version FROM card_releases WHERE tenant_id=? AND card_id=? AND version=?",
    card.tenant_id,
    card.id,
    card.published_version,
  );
  if (!release) fail("Test tayyor emas", 404);
  const qRows = await rows(
    c.env.DB,
    "SELECT qv.id version_id, qv.content_json FROM card_questions cq JOIN question_versions qv ON qv.tenant_id=cq.tenant_id AND qv.id=cq.question_version_id WHERE cq.tenant_id=? AND cq.card_id=? AND cq.card_version=?",
    card.tenant_id,
    card.id,
    release.version,
  );
  const byId = new Map<string, Question>();
  for (const r of qRows) byId.set(r.version_id, JSON.parse(r.content_json));
  const order = new Set(d.order);
  if (order.size !== d.order.length || d.order.length !== Number(s.question_count) || d.order.some(vid => !byId.has(vid)) || Object.keys(d.answers).some(vid => !order.has(vid)))
    fail("Mashq savollari yoki tartibi noto‘g‘ri", 422);
  for (const vid of d.order) {
    const q = byId.get(vid)!;
    const picked = d.answers[vid] || [];
    if (new Set(picked).size !== picked.length || picked.some(v => !q.options.some(o => o.id === v)) || (q.kind !== "multiple" && picked.length > 1))
      fail("Javob variantlari noto‘g‘ri", 422);
  }
  let score = 0,
    maxScore = 0,
    correctCount = 0,
    incorrectCount = 0,
    unansweredCount = 0;
  const review: any[] = [];
  d.order.forEach((vid, i) => {
    const q = byId.get(vid);
    if (!q) return;
    const picked = Array.from(new Set(d.answers[vid] || [])).sort();
    const expected = [...q.correct].sort();
    const isCorrect =
      picked.length === expected.length &&
      picked.every((v, idx) => v === expected[idx]);
    maxScore += q.points;
    if (!picked.length) unansweredCount++;
    else if (isCorrect) {
      correctCount++;
      score += q.points;
    } else incorrectCount++;
    review.push({
      position: i + 1,
      title: q.title,
      code: q.code || "",
      image_url: q.image_url || "",
      is_correct: isCorrect,
      answered: picked.length > 0,
      correct: q.correct,
      options: q.options,
      answer: picked,
      explanation: q.explanation || "",
    });
  });
  const percentage = maxScore ? Math.round((score / maxScore) * 1000) / 10 : 0;
  let creditedCoins = 0;
  let practiceSaved = false;
  if (access.student && maxScore > 0 && correctCount + incorrectCount > 0) {
    const stu = access.student;
    const ts = now();
    const day = new Date((ts + 5 * 3600) * 1000).toISOString().slice(0, 10);
    const coins = calcAttemptCoins(percentage, percentage >= s.pass_percent, s);
    const saved = await stmt(c.env.DB, `INSERT INTO student_practice_results(
      id,tenant_id,student_id,card_tenant_id,card_id,card_version,card_slug,card_title,category,
      score,max_score,percentage,pass_percent,correct_count,incorrect_count,unanswered_count,
      earned_coins,duration_seconds,submitted_at,reward_day)
      SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (
        SELECT 1 FROM students st JOIN tenants t ON t.id=st.tenant_id
        WHERE st.id=? AND st.tenant_id=? AND st.status='active' AND t.status='active'
        AND UPPER(REPLACE(REPLACE(st.student_code,'-',''),' ',''))=?
      ) ON CONFLICT(tenant_id,student_id,card_tenant_id,card_id,reward_day) DO NOTHING`,
      id(),stu.tenant_id,stu.id,card.tenant_id,card.id,release.version,card.slug,card.title,card.category || '',
      score,maxScore,percentage,Number(s.pass_percent),correctCount,incorrectCount,unansweredCount,
      coins,d.duration_seconds,ts,day,stu.id,stu.tenant_id,
      String(stu.student_code || '').trim().toUpperCase().replace(/[\s-]+/g,''),
    ).run();
    practiceSaved = saved.meta.changes === 1;
    creditedCoins = practiceSaved ? coins : 0;
  }
  try {
    const lpUser = access.principal;
    if (lpUser?.userId) {
      await stmt(
        c.env.DB,
        `INSERT INTO learner_test_history(id, user_id, card_slug, card_title, score, max_score, percentage, passed, duration_seconds, created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?)`,
        id(),
        lpUser.userId,
        card.slug,
        card.title,
        score,
        maxScore,
        percentage,
        percentage >= s.pass_percent ? 1 : 0,
        d.duration_seconds,
        now(),
      ).run();
    }
  } catch { console.warn("QA09_LEARNER_PRACTICE_HISTORY_WRITE"); }
  await stmt(
    c.env.DB,
    "UPDATE cards SET market_solves=COALESCE(market_solves,0)+1, market_score_sum=COALESCE(market_score_sum,0)+? WHERE tenant_id=? AND id=?",
    percentage,
    card.tenant_id,
    card.id,
  ).run();
  return c.json({
    result: {
      score,
      max_score: maxScore,
      percentage,
      passed: percentage >= s.pass_percent,
      reward: s.reward || "",
      earned_coins: creditedCoins,
      student_practice: Boolean(access.student),
      practice_saved: practiceSaved,
      correct_count: correctCount,
      incorrect_count: incorrectCount,
      unanswered_count: unansweredCount,
      duration_seconds: d.duration_seconds,
      questions: review,
    },
  });
});

// Tasdiqlangan Market kartochkalari (ochiq ro'yxat + statistika)
exam.get("/market-cards", async (c) => {
  const list = await rows(
    c.env.DB,
    `SELECT c.*, t.name tenant_name,
      (SELECT COUNT(*) FROM card_comments cc WHERE cc.card_id=c.id) comments_count,
      (SELECT ROUND(AVG(rating),1) FROM card_comments cc WHERE cc.card_id=c.id) avg_rating
     FROM cards c
     JOIN tenants t ON t.id=c.tenant_id
     WHERE c.status='active' AND c.market_status='approved' AND c.published_version>0 AND c.group_id IS NULL AND json_extract(c.settings_json,'$.access_mode')='open' AND t.status='active'
     ORDER BY c.market_solves DESC, c.updated_at DESC LIMIT 100`,
  );
  const items = list.map((r) => {
    const baseCard = publicCard(r);
    const solves = Number(r.market_solves || 0);
    const scoreSum = Number(r.market_score_sum || 0);
    return {
      ...baseCard,
      author_name: r.tenant_name || "O‘qituvchi",
      market_solves: solves,
      avg_score: solves > 0 ? Math.round((scoreSum / solves) * 10) / 10 : null,
      comments_count: Number(r.comments_count || 0),
      avg_rating: r.avg_rating !== null && r.avg_rating !== undefined ? Number(r.avg_rating) : null,
    };
  });
  return c.json({ items });
});

// Test kartochkasi fikrlari (comments)
exam.get("/cards/:slug/comments", async (c) => {
  const card = await getPublicCard(c);
  const items = await rows(
    c.env.DB,
    "SELECT id, author_name, rating, comment, score_percent, created_at FROM card_comments WHERE card_id=? ORDER BY created_at DESC LIMIT 100",
    card.id,
  );
  const stat = await first(
    c.env.DB,
    "SELECT COUNT(*) count, ROUND(AVG(rating),1) avg_rating FROM card_comments WHERE card_id=?",
    card.id,
  );
  return c.json({
    items,
    count: Number(stat?.count || 0),
    avg_rating: stat?.avg_rating ? Number(stat.avg_rating) : null,
    market_solves: Number(card.market_solves || 0),
  });
});

exam.post("/cards/:slug/comments", async (c) => {
  await rate(c, "card-comment", 5, 600);
  const card = await getPublicCard(c);
  const d = await body(
    c,
    z.object({
      author_name: z.string().trim().min(2).max(120),
      rating: z.number().int().min(1).max(5),
      comment: z.string().trim().max(400).default(""),
      score_percent: z.number().min(0).max(100).nullable().optional(),
    }),
  );
  const cid = id();
  await stmt(
    c.env.DB,
    "INSERT INTO card_comments(id,tenant_id,card_id,author_name,rating,comment,score_percent,created_at) VALUES(?,?,?,?,?,?,?,?)",
    cid,
    card.tenant_id,
    card.id,
    d.author_name,
    d.rating,
    d.comment,
    d.score_percent ?? null,
    now(),
  ).run();
  return c.json({ ok: true, id: cid }, 201);
});

// Ota-ona va o'quvchi kabineti — kod orqali natija, davomat, yutuq/chegirmalar (sana filtri bilan)
exam.get("/parent/:code", async (c) => {
  const raw = decodeURIComponent(c.req.param("code") || "").trim();
  if (!raw || raw === "__empty__") {
    return c.json({ student: null, summary: null, tests: { items: [] }, attendance: { items: [] }, rewards: [] });
  }
  await rate(c, "parent-lookup", 180, 60);
  await guardStudentLookup(c);
  const norm = raw.toUpperCase().replace(/[\s-]+/g, "");
  if (norm.length < 3) fail("O‘quvchi kodini to‘g‘ri kiriting", 422);

  const matches = await rows(
    c.env.DB,
    `SELECT s.id, s.tenant_id, s.group_id, s.student_code, s.name, g.name group_name, t.name center_name
     FROM students s
     JOIN tenants t ON t.id=s.tenant_id
     LEFT JOIN groups g ON g.id=s.group_id AND g.tenant_id=s.tenant_id
     WHERE (UPPER(REPLACE(REPLACE(s.student_code,'-',''),' ',''))=? OR UPPER(s.student_code)=?)
       AND s.status='active' AND t.status='active'
     LIMIT 2`,
    norm,
    raw.toUpperCase(),
  );
  const student = matches.length === 1 ? matches[0] : null;
  if (!student) { await invalidStudentLookup(c); fail("Bunday kodli o‘quvchi topilmadi. Kodni qayta tekshiring.", 404); }

  const fromStr = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query("from") || "") ? c.req.query("from")! : "";
  const toStr = /^\d{4}-\d{2}-\d{2}$/.test(c.req.query("to") || "") ? c.req.query("to")! : "";
  const fromTs = fromStr ? Math.floor(Date.parse(fromStr + "T00:00:00+05:00") / 1000) : 0;
  const toTs = toStr ? Math.floor(Date.parse(toStr + "T23:59:59+05:00") / 1000) : 9999999999;

  const attList = await rows(
    c.env.DB,
    `SELECT lesson_date, status
     FROM attendance_records
     WHERE tenant_id=? AND student_id=?
       AND (?='' OR lesson_date>=?)
       AND (?='' OR lesson_date<=?)
     ORDER BY lesson_date DESC LIMIT 200`,
    student.tenant_id,
    student.id,
    fromStr,
    fromStr,
    toStr,
    toStr,
  );

  let present = 0, late = 0, absent = 0, excused = 0;
  for (const r of attList) {
    if (r.status === "present") present++;
    else if (r.status === "late") late++;
    else if (r.status === "absent") absent++;
    else if (r.status === "excused") excused++;
  }
  const attMarked = present + late + absent + excused;
  const attPct = attMarked ? Math.round(((present + late) / attMarked) * 1000) / 10 : null;


  const rawAttempts = await rows(
    c.env.DB,
    `SELECT a.id, a.student_id, a.student_name, a.score, a.max_score, a.percentage,
      a.correct_count, a.incorrect_count, a.unanswered_count, a.started_at, a.submitted_at,
      COALESCE(a.violations_count,0) violations_count, COALESCE(a.auto_submitted,0) auto_submitted,
      c.title card_title, c.slug card_slug, c.settings_json
     FROM attempts a
     JOIN cards c ON c.id=a.card_id AND c.tenant_id=a.tenant_id
     WHERE a.tenant_id=? AND a.student_id=? AND a.status='submitted' AND a.submitted_at>=? AND a.submitted_at<=?
     ORDER BY a.submitted_at DESC LIMIT 300`,
    student.tenant_id,
    student.id,
    fromTs,
    toTs,
  );

  const tests: any[] = [];
  for (const a of rawAttempts) {
    if (a.student_id === student.id) {
      const cfg = JSON.parse(a.settings_json || "{}");
      const passPct = Number(cfg.pass_percent ?? 70);
      const pct = Number(a.percentage || 0);
      tests.push({
        id: a.id,
        title: a.card_title,
        slug: a.card_slug,
        category: cfg.category || "",
        score: Number(a.score || 0),
        max_score: Number(a.max_score || 0),
        percentage: pct,
        pass_percent: passPct,
        passed: pct >= passPct,
        reward: cfg.reward || "",
        correct_count: Number(a.correct_count || 0),
        incorrect_count: Number(a.incorrect_count || 0),
        unanswered_count: Number(a.unanswered_count || 0),
        violations_count: Number(a.violations_count || 0),
        auto_submitted: !!a.auto_submitted,
        submitted_at: Number(a.submitted_at),
        duration_seconds: Math.max(0, Number(a.submitted_at) - Number(a.started_at)),
      });
    }
  }
  // Legacy archives without a student ID are kept in the teacher archive only.
  const archived = await rows(c.env.DB, `SELECT * FROM archived_results WHERE tenant_id=? AND student_id=? AND submitted_at BETWEEN ? AND ? ORDER BY submitted_at DESC LIMIT 200`,student.tenant_id,student.id,fromTs,toTs);
  for (const a of archived) tests.push({
    id: a.id, title: a.card_title, slug: a.card_slug, category: a.card_category,
    score: Number(a.score), max_score: Number(a.max_score), percentage: Number(a.percentage),
    pass_percent: Number(a.pass_percent), passed: Boolean(a.passed), reward: "",
    correct_count: Number(a.correct_count), incorrect_count: Number(a.incorrect_count), unanswered_count: Number(a.unanswered_count),
    violations_count: 0, auto_submitted: false, submitted_at: Number(a.submitted_at), duration_seconds: Number(a.duration_seconds),
  });
  const practice = await rows(c.env.DB, `SELECT * FROM student_practice_results WHERE tenant_id=? AND student_id=? AND submitted_at BETWEEN ? AND ? ORDER BY submitted_at DESC LIMIT 300`,student.tenant_id,student.id,fromTs,toTs);
  for (const a of practice) tests.push({
    id:a.id,title:a.card_title,slug:a.card_slug,category:a.category,
    score:Number(a.score),max_score:Number(a.max_score),percentage:Number(a.percentage),
    pass_percent:Number(a.pass_percent),passed:Number(a.percentage)>=Number(a.pass_percent),reward:'',
    correct_count:Number(a.correct_count),incorrect_count:Number(a.incorrect_count),unanswered_count:Number(a.unanswered_count),
    violations_count:0,auto_submitted:false,submitted_at:Number(a.submitted_at),duration_seconds:Number(a.duration_seconds),practice:true,
  });
  tests.sort((a, b) => b.submitted_at - a.submitted_at);
  const taken = tests.length;
  const passed = tests.filter((t) => t.passed).length;
  const avgPct = taken
    ? Math.round((tests.reduce((acc, t) => acc + t.percentage, 0) / taken) * 10) / 10
    : null;
  const earnedRewards = tests
    .filter((t) => t.passed && t.reward)
    .map((t) => ({
      test_title: t.title,
      percentage: t.percentage,
      reward: t.reward,
      submitted_at: t.submitted_at,
    }));

  return c.json({
    student: {
      name: student.name,
      student_code: student.student_code,
      group_name: student.group_name || "Guruhsiz",
      center_name: student.center_name || "Bilim UZ",
    },
    summary: {
      avg_percent: avgPct,
      tests_taken: taken,
      tests_passed: passed,
      attendance_percent: attPct,
      present_count: present,
      late_count: late,
      absent_count: absent,
      excused_count: excused,
      rewards_count: earnedRewards.length,
    },
    rewards: earnedRewards,
    tests,
    attendance: attList,
  });
});

export function csvExport(c: Ctx, attempts: Row[]) {
  c.header("Content-Type", "text/csv; charset=utf-8");
  c.header("Content-Disposition", 'attachment; filename="testlab-results.csv"');
  return c.body(toCsv(exportRows(attempts)));
}
export function xlsxExport(c: Ctx, attempts: Row[]) {
  c.header(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  c.header(
    "Content-Disposition",
    'attachment; filename="testlab-results.xlsx"',
  );
  return c.body(makeXlsx(exportRows(attempts)));
}
