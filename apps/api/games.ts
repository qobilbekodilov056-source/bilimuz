import { guardStudentLookup, invalidStudentLookup } from "./student-security";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Ctx } from "./types";
import { authenticate } from "./auth";
import { body, fail, first, id, now, rate, rows, stmt } from "./core";

export const gamesPublic = new Hono<AppEnv>();
export const gamesOwner = new Hono<AppEnv>();

const gameSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional().default(""),
  category: z.string().trim().min(2).max(60).optional().default("Viktorina"),
  mode: z.enum(["solo", "duel", "team", "multiplayer"]).default("multiplayer"),
  url: z
    .string()
    .trim()
    .url("To‘g‘ri HTTPS havola kiriting")
    .refine((u) => /^https?:\/\//i.test(u), "Havola https:// bilan boshlanishi kerak"),
  cover_url: z.string().trim().max(500).optional().default(""),
  open_mode: z.enum(["embed", "newtab"]).default("embed"),
  active: z.boolean().optional().default(true),
});

// --- SCHOOL/CENTER GAMES API (/api/v2/games) ---

async function requireGamesAccess(c: Ctx) {
  // 1. Tizimga kirgan Teacher yoki Owner bo'lsa ruxsat (learner emas!)
  try {
    const p = await authenticate(c);
    if (p.scope === "owner") return;
    if (p.scope === "teacher") {
      const u = await first(c.env.DB, "SELECT account_type FROM users WHERE id=?", p.userId);
      if (u?.account_type !== "learner") return;
    }
  } catch { /* Continue to the separately checked student-code admission path. */ }

  // 2. O'quv markazi / maktab o'quvchi kodi (ST-... yoki A12345) tekshiruvi
  const code = String(c.req.header("x-student-code") || c.req.query("student_code") || "").trim().toUpperCase();
  if (code) {
    await guardStudentLookup(c);
    const matches = await rows(
      c.env.DB,
      "SELECT s.id FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE UPPER(REPLACE(REPLACE(s.student_code,'-',''),' ',''))=? AND s.status='active' AND t.status='active' LIMIT 2",
      code.replace(/[\s-]+/g, ""),
    );
    if (matches.length === 1) return;
    await invalidStudentLookup(c);
  }

  fail(
    "O‘yinlar bo‘limi faqat o‘quv markazi yoki maktab kabineti va undagi o‘quvchilar (o‘quvchi kodi bilan) uchun ochiq.",
    403,
  );
}

gamesPublic.use("*", async (c, next) => {
  await requireGamesAccess(c);
  await next();
});

gamesPublic.get("/", async (c) => {
  const q = (c.req.query("q") || "").trim().toLowerCase();
  const mode = (c.req.query("mode") || "").trim();
  const list = await rows(
    c.env.DB,
    "SELECT * FROM games WHERE active=1 ORDER BY created_at DESC LIMIT 100",
  );
  const filtered = list.filter((g: any) => {
    if (mode && g.mode !== mode) return false;
    if (q) {
      const hay = `${g.title} ${g.description} ${g.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  return c.json({ items: filtered });
});

gamesPublic.get("/tower-questions", async (c) => {
  const categoryFilter = (c.req.query("category") || "").trim();
  const limitRaw = Number(c.req.query("limit") || 400);
  const limit = Math.max(20, Math.min(500, Number.isFinite(limitRaw) ? limitRaw : 400));

  const list = await rows(
    c.env.DB,
    `SELECT id, category, level, public_content_json
     FROM store_items
     WHERE status='approved'
     ORDER BY published_at DESC
     LIMIT ?`,
    limit,
  );

  const levelToDiff = (lvl: string) => {
    const v = String(lvl || "").toLowerCase();
    if (v === "easy") return "Junior";
    if (v === "hard" || v === "expert") return "Senior";
    return "Middle";
  };

  const questions: any[] = [];
  const catCounts = new Map<string, number>();

  for (const r of list as any[]) {
    try {
      const content = JSON.parse(String(r.public_content_json || "{}"));
      const q = content?.question;
      if (!q || !q.title || !Array.isArray(q.options) || q.options.length !== 4) continue;
      if (!Array.isArray(q.correct) || q.correct.length !== 1) continue;
      const ansIdx = q.options.findIndex((o: any) => o && o.id === q.correct[0]);
      if (ansIdx < 0) continue;

      const track = String(q.category || r.category || "Umumiy").trim() || "Umumiy";
      catCounts.set(track, (catCounts.get(track) || 0) + 1);

      if (categoryFilter && categoryFilter !== "ALL" && track !== categoryFilter) continue;

      const qText = q.code ? `${String(q.title).trim()}\n\n${String(q.code).trim()}` : String(q.title).trim();
      questions.push({
        id: r.id,
        track,
        diff: levelToDiff(q.level || r.level),
        q: qText,
        opts: q.options.map((o: any) => String(o.text || "").trim()),
        ans: ansIdx,
        exp: String(q.explanation || "").trim() || "To'g'ri javob bazadan tasdiqlangan.",
      });
    } catch { console.warn("QA09_LEGACY_GAME_QUESTION_PARSE"); }
  }

  const categories = Array.from(catCounts.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  return c.json({
    total: questions.length,
    categories,
    questions,
  });
});

const towerRewardSchema = z.object({
  student_code: z.string().trim().min(2).max(40).optional(),
  coins_earned: z.coerce.number().int().min(0).max(200),
  floors_climbed: z.coerce.number().int().min(0).max(100).optional().default(0),
  boss_wins: z.coerce.number().int().min(0).max(50).optional().default(0),
});

gamesPublic.post("/tower-reward", async (c) => {
  await rate(c, "game-tower-reward", 30, 60);
  const d = await body(c, towerRewardSchema);
  const code = String(
    d.student_code || c.req.header("x-student-code") || c.req.query("student_code") || "",
  )
    .trim()
    .toUpperCase();

  if (!code) {
    return c.json({
      ok: true,
      synced: false,
      added_coins: 0,
      daily_total: 0,
      daily_cap: 150,
      daily_remaining: 150,
      message: "O'quvchi kodi aniqlanmadi (mehmon rejimi)",
    });
  }

  const st = (await first(
    c.env.DB,
    "SELECT id, full_name FROM students WHERE UPPER(student_code)=? AND status='active' LIMIT 1",
    code,
  )) as any;
  if (!st) fail("Faol o‘quvchi topilmadi", 404);

  const DAILY_CAP = 150;
  const today = new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10);
  const ts = now();

  const existing = (await first(
    c.env.DB,
    "SELECT student_id, bonus_coins, daily_quests_json FROM student_cosmetics WHERE student_id=?",
    st.id,
  )) as any;

  let dq: Record<string, any> = {};
  if (existing?.daily_quests_json) {
    try {
      dq = JSON.parse(String(existing.daily_quests_json)) || {};
    } catch { console.warn("QA09_LEGACY_GAME_QUEST_PARSE"); }
  }

  const already = dq.tower_coins_date === today ? Number(dq.tower_coins_today || 0) : 0;
  const grant = Math.max(0, Math.min(d.coins_earned, DAILY_CAP - already));
  dq.tower_coins_date = today;
  dq.tower_coins_today = already + grant;
  dq.game_done_date = today;

  if (existing) {
    await stmt(
      c.env.DB,
      "UPDATE student_cosmetics SET bonus_coins = bonus_coins + ?, daily_quests_json = ?, updated_at = ? WHERE student_id = ?",
      grant,
      JSON.stringify(dq),
      ts,
      st.id,
    ).run();
  } else {
    await stmt(
      c.env.DB,
      "INSERT INTO student_cosmetics(student_id, bonus_coins, daily_quests_json, updated_at) VALUES(?,?,?,?)",
      st.id,
      grant,
      JSON.stringify(dq),
      ts,
    ).run();
  }

  return c.json({
    ok: true,
    synced: true,
    student_name: st.full_name,
    added_coins: grant,
    daily_total: already + grant,
    daily_cap: DAILY_CAP,
    daily_remaining: Math.max(0, DAILY_CAP - already - grant),
  });
});

gamesPublic.get("/:id", async (c) => {
  const g = await first(
    c.env.DB,
    "SELECT * FROM games WHERE id=? AND active=1",
    c.req.param("id"),
  );
  if (!g) fail("O‘yin topilmadi", 404);
  return c.json({ game: g });
});

gamesPublic.post("/:id/play", async (c) => {
  await rate(c, "game-play", 60, 60);
  await stmt(
    c.env.DB,
    "UPDATE games SET plays_count = plays_count + 1 WHERE id=? AND active=1",
    c.req.param("id"),
  ).run();
  return c.json({ ok: true });
});

// --- OWNER GAMES MANAGEMENT (/api/v2/owner/games) ---

gamesOwner.get("/", async (c) => {
  const items = await rows(
    c.env.DB,
    "SELECT * FROM games ORDER BY created_at DESC LIMIT 200",
  );
  return c.json({ items });
});

gamesOwner.post("/", async (c) => {
  const d = await body(c, gameSchema);
  const gid = id();
  const ts = now();
  await stmt(
    c.env.DB,
    "INSERT INTO games(id,title,description,category,mode,url,cover_url,open_mode,plays_count,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,0,?,?,?)",
    gid,
    d.title,
    d.description,
    d.category,
    d.mode,
    d.url,
    d.cover_url,
    d.open_mode,
    d.active ? 1 : 0,
    ts,
    ts,
  ).run();
  return c.json({ id: gid }, 201);
});

gamesOwner.put("/:id", async (c) => {
  const gid = c.req.param("id");
  const cur = await first(c.env.DB, "SELECT id FROM games WHERE id=?", gid);
  if (!cur) fail("O‘yin topilmadi", 404);
  const d = await body(c, gameSchema);
  await stmt(
    c.env.DB,
    "UPDATE games SET title=?,description=?,category=?,mode=?,url=?,cover_url=?,open_mode=?,active=?,updated_at=? WHERE id=?",
    d.title,
    d.description,
    d.category,
    d.mode,
    d.url,
    d.cover_url,
    d.open_mode,
    d.active ? 1 : 0,
    now(),
    gid,
  ).run();
  return c.json({ ok: true });
});

gamesOwner.delete("/:id", async (c) => {
  await stmt(c.env.DB, "DELETE FROM games WHERE id=?", c.req.param("id")).run();
  return c.json({ ok: true });
});
