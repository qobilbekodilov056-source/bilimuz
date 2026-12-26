import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import type { AppEnv, Bindings } from "./types";
import { auth } from "./auth";
import { textbooksStudent } from "./textbooks";
import { serveMedia } from "./media";
import { teacher } from "./teacher";
import { owner } from "./owner";
import { exam, finalizeExpired } from "./exam";
import { libraryPublic } from "./library";
import { gamesPublic } from "./games";
import { externalGamePath, gameSdk, tugArena, tugExternalPost } from "./game-sdk";
import { chatRoutes } from "./chat";
import { chatReady } from "./chat-firebase";
import { billingWebhook } from "./billing";
import { getTeacherPlans } from "./plan-engine";
import { tgbotPublic } from "./tgbot";
import { academyBridge, academyStudent } from "./academy-telegram";
import { assignmentsPublic } from "./assignments";
import { studentCabinetRoutes } from "./student-cabinet";
import { parentApp } from "./parent-app";
import { studentDuelRoutes } from "./student-duels";
import { teamBattleStudent, finalizeExpiredTeamBattles } from "./team-battles";
import {
  fail,
  first,
  id,
  likePattern,
  now,
  paging,
  rows,
  settings,
} from "./core";
import { runDailyMaintenance } from "./backup";
import {runParentNotifications} from "./parent-notifications";
import {seedAcademyJanuaryTuition,cleanupAcademyFinanceIntents} from "./academy-january-tuition";
import {generateMonthlyTuition} from "./tuition-automation";
import {settleTuitionPrizes,applyTuitionPrizes} from "./tuition-prizes";
const app = new Hono<AppEnv>();
app.use("*", async (c, next) => {
  const reqUrl = new URL(c.req.url);
  const appUrl = new URL(c.env.APP_ORIGIN);
  const isHttp = reqUrl.protocol === "http:" || c.req.header("x-forwarded-proto") === "http";
  if (
    c.env.ENVIRONMENT !== "development" &&
    (c.req.method === "GET" || c.req.method === "HEAD") &&
    ((reqUrl.host !== appUrl.host && reqUrl.host.endsWith(".workers.dev")) ||
      (reqUrl.host === appUrl.host && appUrl.protocol === "https:" && isHttp))
  ) {
    return c.redirect(c.env.APP_ORIGIN + reqUrl.pathname + reqUrl.search, 301);
  }
  const requestId = id();
  c.set("requestId", requestId);
  const started = Date.now();
  c.header("X-Request-ID", requestId);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "SAMEORIGIN");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' https://challenges.cloudflare.com https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://challenges.cloudflare.com https://cloudflareinsights.com; frame-src 'self' blob: https: https://challenges.cloudflare.com; object-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
  );
  if (c.env.ENVIRONMENT !== "development")
    c.header(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains",
    );
  if (c.req.path.startsWith("/api/")) c.header("Cache-Control", "no-store");
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    if (
      c.req.path !== "/api/v2/billing/auto-webhook" &&
      c.req.path !== "/api/v2/tgbot/webhook" &&
      !c.req.path.startsWith("/api/v2/academy-bot/") &&
      !externalGamePath(c.req.path) &&
      !(c.req.method === "POST" && tugExternalPost(c.req.path)) &&
      (c.req.header("origin") !== c.env.APP_ORIGIN ||
        c.req.header("x-requested-with") !== "XMLHttpRequest")
    )
      fail("So‘rov manbasi tasdiqlanmadi", 403);
    const length = Number(c.req.header("content-length"));
    const path = c.req.path;
    const mb = 1024 * 1024;
    const max = tugExternalPost(path) ? 8192 : path === "/api/v2/teacher/imports/preview" || path === "/api/v2/owner/store-items/import"
      ? 10 * mb + 65536
      : (path === "/api/v2/teacher/library/import-pdf" || path === "/api/v2/teacher/textbooks" || path === "/api/v2/teacher/textbooks/") ? 15 * mb + 65536
      : path === "/api/v2/teacher/uploads/image" ? 3 * mb + 65536
      : /^\/api\/v2\/public\/assignments\/student\/[^/]+\/upload$/.test(path) ? 5 * mb + 65536
      : path === "/api/v2/owner/shop-items" ? 2 * mb + 65536
      : 512 * 1024;
    if (length > max) fail("So‘rov hajmi katta", 413);
    // Bound actual bytes as well as Content-Length; streaming/chunked uploads cannot evade this cap.
    if (c.req.raw.body) {
      const reader = c.req.raw.body.getReader();
      let count = 0;
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const r = await reader.read();
          if (r.done) {
            controller.close();
            return;
          }
          count += r.value.length;
          if (count > max) {
            await reader.cancel();
            controller.error(
              new HTTPException(413, { message: "So‘rov hajmi katta" }),
            );
            return;
          }
          controller.enqueue(r.value);
        },
        cancel() {
          return reader.cancel();
        },
      });
      c.req.raw = new Request(c.req.raw, {
        body: stream,
        duplex: "half",
      } as RequestInit);
    }
  }
  await next();
  console.log(
    JSON.stringify({
      request_id: requestId,
      method: c.req.method,
      status: c.res.status,
      duration_ms: Date.now() - started,
      service: "testlab",
    }),
  );
});
app.get("/api/health", async (c) => {
  await first(c.env.DB, "SELECT 1 ok");
  return c.json({
    ok: true,
    service: "sysone-testlab",
    version: "2.0.0",
    time: now(),
  });
});
app.get("/api/v2/config", async (c) => {
  const s = await settings(c.env);
  return c.json({
    registration_open: c.env.REGISTRATION_OPEN === "true",
    telegram_enabled: !!(
      c.env.TELEGRAM_CLIENT_ID && c.env.TELEGRAM_CLIENT_SECRET
    ),
    email_enabled: !!((c.env.RESEND_API_KEY || c.env.BREVO_API_KEY) && c.env.EMAIL_FROM),
    turnstile_site_key: c.env.TURNSTILE_SITE_KEY || "",
    support_email: s.support_email,
    support_telegram: s.support_telegram,
    maintenance: s.maintenance,
    store_enabled: s.store_enabled !== false,
    games_enabled: s.games_enabled !== false,
    chat_enabled: chatReady(c.env, s),
    firebase_configured: chatReady(c.env, s),
    tg_bot_username: String(s.tg_bot_username || "").replace(/^@/, ""),
    library_enabled: s.library_enabled !== false,
    assignments_enabled: s.assignments_enabled !== false,
    journal_enabled: s.journal_enabled !== false,
    parent_enabled: s.parent_enabled !== false,
    practice_enabled: s.practice_enabled !== false,
    apk_enabled: s.apk_enabled !== false,
    parent_apk_enabled: c.env.PARENT_APP_ENABLED === "true" && c.env.PARENT_APK_PUBLISHED === "true" && !!(await c.env.FILES.head("app/BilimUZ-Parent.apk")) ,
  });
});
app.get("/api/v2/templates/:file", async (c) => {
  const file = c.req.param("file");
  const names: Record<string, string> = {
    "questions.xlsx": "SysOne_TestLab_Import_Shablon_UZ_v2.xlsx",
    "questions.csv": "SysOne_TestLab_Import_Shablon_UZ_v2.csv",
  };
  if (!names[file]) fail("Shablon topilmadi", 404);
  const response = await c.env.ASSETS.fetch(
    new Request(new URL("/templates/" + names[file], c.req.url)),
  );
  if (response.status !== 200) fail("Shablon topilmadi", 404);
  c.header(
    "Content-Type",
    file.endsWith(".xlsx")
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : "text/csv; charset=utf-8",
  );
  c.header("Content-Disposition", `attachment; filename="${names[file]}"`);
  c.header("Cache-Control", "public, max-age=86400");
  return response.body ? c.body(response.body as ReadableStream, 200) : c.body(null, 200);
});
app.route("/api/v2/auth", auth);
app.route("/api/v2/teacher", teacher);
app.route("/api/v2/public/textbooks", textbooksStudent);
app.route("/api/v2/owner", owner);
app.route("/api/v2/public", exam);
app.route("/api/v2/library", libraryPublic);
app.route("/api/v2/games", tugArena);
app.route("/api/v2/games", gamesPublic);
app.route("/api/v2/game-sdk", gameSdk);
app.route("/api/v2/chat", chatRoutes);
app.route("/api/v2/billing", billingWebhook);
app.route("/api/v2/tgbot", tgbotPublic);
app.route("/api/v2/academy-bot", academyBridge);
app.route("/api/v2/student-cabinet/academy", academyStudent);
app.route("/api/v2/public/assignments", assignmentsPublic);
app.route("/api/v2/student-cabinet", studentCabinetRoutes);
app.route("/api/v2/parent-app", parentApp);
app.route("/api/v2/student-duels", studentDuelRoutes);
app.route("/api/v2/team-battles", teamBattleStudent);
app.get("/api/v2/app/bilimuz.apk", async (c) => {
  const obj = await c.env.FILES.get("app/BilimUZ.apk");
  if (!obj) fail("Android ilova hali yuklanmagan. Tez orada qo‘shiladi.", 404);
  const headers = new Headers();
  headers.set("Content-Type", "application/vnd.android.package-archive");
  headers.set("Content-Disposition", 'attachment; filename="BilimUZ.apk"');
  headers.set("Cache-Control", "public, max-age=3600");
  return new Response(obj.body, { headers });
});
app.get("/api/v2/app/bilimuz-parent.apk", async c=>{
  if(c.env.PARENT_APP_ENABLED!=="true"||c.env.PARENT_APK_PUBLISHED!=="true")fail("Ota-ona ilovasi hali nashr qilinmagan",404);
  const obj=await c.env.FILES.get("app/BilimUZ-Parent.apk");
  if(!obj)fail("Ota-ona ilovasi hali yuklanmagan",404);
  return new Response(obj.body,{headers:{"Content-Type":"application/vnd.android.package-archive","Content-Disposition":'attachment; filename="BilimUZ-Parent.apk"',"Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
});
app.get("/api/v2/media/*", serveMedia);
app.get("/api/v2/public/teacher-plans", async (c) => c.json({ plans: await getTeacherPlans(c.env.DB) }));
app.get("/api/v2/store", async (c) => {
  const s = await settings(c.env);
  if (!s.store_enabled) fail("Savollar do‘koni vaqtincha yopiq", 503);
  const { limit, offset } = paging(c);
  const q = (c.req.query("q") || "").slice(0, 120),
    category = c.req.query("category") || "",
    level = c.req.query("level") || "";
  const list = await rows(
    c.env.DB,
    "SELECT id,public_content_json,category,level,published_at FROM store_items WHERE status='approved' AND (?='' OR category=?) AND (?='' OR level=?) AND json_extract(public_content_json,'$.question.title') LIKE ? ORDER BY published_at DESC LIMIT ? OFFSET ?",
    category,
    category,
    level,
    level,
    likePattern(q),
    limit,
    offset,
  );
  return c.json({
    items: list.map((r) => ({
      id: r.id,
      ...JSON.parse(r.public_content_json),
      published_at: r.published_at,
    })),
  });
});

app.get("/api/v2/store/packs", async (c) => {
  const s = await settings(c.env);
  if (!s.store_enabled) fail("Savollar do‘koni vaqtincha yopiq", 503);
  const q = (c.req.query("q") || "").trim().toLowerCase();
  const grouped = await rows(
    c.env.DB,
    `SELECT COALESCE(NULLIF(TRIM(category), ''), 'Umumiy') category,
            COUNT(*) total,
            SUM(CASE WHEN level='easy' THEN 1 ELSE 0 END) easy,
            SUM(CASE WHEN level='medium' THEN 1 ELSE 0 END) medium,
            SUM(CASE WHEN level='hard' THEN 1 ELSE 0 END) hard,
            MAX(published_at) latest_at
     FROM store_items
     WHERE status='approved'
     GROUP BY COALESCE(NULLIF(TRIM(category), ''), 'Umumiy')
     ORDER BY total DESC, latest_at DESC`,
  );
  const packs = [];
  for (const g of grouped) {
    const cat = String(g.category || "Umumiy");
    if (q && !cat.toLowerCase().includes(q)) continue;
    const samples = await rows(
      c.env.DB,
      `SELECT json_extract(public_content_json, '$.question.title') title
       FROM store_items
       WHERE status='approved' AND COALESCE(NULLIF(TRIM(category), ''), 'Umumiy')=?
       ORDER BY published_at DESC LIMIT 3`,
      cat,
    );
    packs.push({
      category: cat,
      total: Number(g.total || 0),
      easy: Number(g.easy || 0),
      medium: Number(g.medium || 0),
      hard: Number(g.hard || 0),
      latest_at: Number(g.latest_at || 0),
      sample_titles: samples.map((x: any) => String(x.title || "")).filter(Boolean),
    });
  }
  return c.json({ packs });
});

app.get("/api/v2/store/:id", async (c) => {
  if (!(await settings(c.env)).store_enabled)
    fail("Savollar do‘koni vaqtincha yopiq", 503);
  const r = await first(
    c.env.DB,
    "SELECT id,public_content_json,published_at FROM store_items WHERE id=? AND status='approved'",
    c.req.param("id"),
  );
  if (!r) fail("Savol topilmadi", 404);
  return c.json({
    id: r.id,
    ...JSON.parse(r.public_content_json),
    published_at: r.published_at,
  });
});
app.all("/api/*", (c) => c.json({ error: "API manzili topilmadi" }, 404));
function escHtml(v: string) {
  return String(v || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

app.get("/robots.txt", (c) => {
  const origin = c.env.APP_ORIGIN.replace(/\/+$/, "");
  c.header("Content-Type", "text/plain; charset=utf-8");
  c.header("Cache-Control", "public, max-age=3600");
  return c.body(
    [
      "User-agent: *",
      "Allow: /",
      "Allow: /practice",
      "Allow: /library",
      "Allow: /store",
      "Disallow: /studio",
      "Disallow: /owner",
      "Disallow: /api/",
      "",
      "Sitemap: " + origin + "/sitemap.xml",
    ].join("\n"),
  );
});

app.get("/sitemap.xml", async (c) => {
  const origin = c.env.APP_ORIGIN.replace(/\/+$/, "");
  const today = new Date().toISOString().slice(0, 10);
  const urls: { loc: string; lastmod?: string; priority: string }[] = [
    { loc: origin + "/", lastmod: today, priority: "1.0" },
    { loc: origin + "/practice", lastmod: today, priority: "0.9" },
    { loc: origin + "/library", lastmod: today, priority: "0.9" },
    { loc: origin + "/store", lastmod: today, priority: "0.8" },
    { loc: origin + "/student", lastmod: today, priority: "0.7" },
    { loc: origin + "/parent", lastmod: today, priority: "0.7" },
  ];
  try {
    const cards = await rows(
      c.env.DB,
      `SELECT slug, updated_at FROM cards
       WHERE status='active' AND group_id IS NULL AND settings_json LIKE '%"access_mode":"open"%'
       ORDER BY updated_at DESC LIMIT 300`,
    );
    for (const r of cards) {
      const lm = r.updated_at ? new Date(Number(r.updated_at) * 1000).toISOString().slice(0, 10) : today;
      urls.push({ loc: origin + "/practice/" + encodeURIComponent(String(r.slug)), lastmod: lm, priority: "0.8" });
    }
  } catch { console.warn("QA09_SITEMAP_CARDS_READ"); }
  try {
    const books = await rows(
      c.env.DB,
      `SELECT id, updated_at FROM library_books WHERE published=1 AND moderation_status='approved' ORDER BY updated_at DESC LIMIT 300`,
    );
    for (const b of books) {
      const lm = b.updated_at ? new Date(Number(b.updated_at) * 1000).toISOString().slice(0, 10) : today;
      urls.push({ loc: origin + "/library/" + encodeURIComponent(String(b.id)), lastmod: lm, priority: "0.8" });
    }
  } catch { console.warn("QA09_SITEMAP_BOOKS_READ"); }
  try {
    const games = await rows(
      c.env.DB,
      `SELECT id, created_at FROM games WHERE status='published' ORDER BY created_at DESC LIMIT 100`,
    );
    for (const g of games) {
      const lm = g.created_at ? new Date(Number(g.created_at) * 1000).toISOString().slice(0, 10) : today;
      urls.push({ loc: origin + "/games/" + encodeURIComponent(String(g.id)), lastmod: lm, priority: "0.7" });
    }
  } catch { console.warn("QA09_SITEMAP_GAMES_READ"); }

  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls
      .map(
        (u) =>
          `  <url><loc>${escHtml(u.loc)}</loc><lastmod>${u.lastmod || today}</lastmod><priority>${u.priority}</priority></url>`,
      )
      .join("\n") +
    "\n</urlset>";
  c.header("Content-Type", "application/xml; charset=utf-8");
  c.header("Cache-Control", "public, max-age=900");
  return c.body(xml);
});

app.get("*", async (c) => {
  let res = await c.env.ASSETS.fetch(c.req.raw);
  let ct = res.headers.get("content-type") || "";
  const pathname = new URL(c.req.url).pathname;
  // Keep nosniff enabled: repair mislabeled static assets only.
  if (res.status === 200 && (!ct || ct.toLowerCase().startsWith("application/octet-stream"))) {
    let mime = "";
    if (/^\/assets\/[^/]+\.(?:js|mjs)$/i.test(pathname)) {
      mime = "application/javascript; charset=utf-8";
    } else if (!pathname.startsWith("/api/") && !/\.[^/]+$/.test(pathname)) {
      const text = await res.clone().text();
      if (/^\s*<!doctype html\b/i.test(text)) mime = "text/html; charset=utf-8";
    } else if (pathname === "/index.html") {
      const text = await res.clone().text();
      if (/^\s*<!doctype html\b/i.test(text)) mime = "text/html; charset=utf-8";
    }
    if (mime) {
      const headers = new Headers(res.headers);
      headers.set("Content-Type", mime);
      res = new Response(res.body, { status: res.status, statusText: res.statusText, headers });
      ct = mime;
    }
  }

  if (ct.includes("text/html")) {
    let seoTitle = "";
    let seoDesc = "";
    const origin = c.env.APP_ORIGIN.replace(/\/+$/, "");
    const canonicalUrl = origin + pathname;

    const mPractice = /^\/practice\/([^/]+)$/.exec(pathname);
    const mExam = /^\/t\/([^/]+)$/.exec(pathname);
    const mBook = /^\/library\/([^/]+)$/.exec(pathname);

    try {
      if (mPractice || mExam) {
        const slug = decodeURIComponent((mPractice || mExam)![1]);
        const card: any = await first(
          c.env.DB,
          "SELECT title, description FROM cards WHERE UPPER(slug)=UPPER(?) AND status='active' LIMIT 1",
          slug,
        );
        if (card?.title) {
          seoTitle = `${card.title} — Onlayn test | Bilim UZ`;
          seoDesc = String(card.description || "").trim() || `${card.title} bo‘yicha bepul onlayn mashq testi va natija tahlili — Bilim UZ.`;
        }
      } else if (mBook) {
        const bid = decodeURIComponent(mBook[1]);
        const book: any = await first(
          c.env.DB,
          "SELECT title, subject, summary FROM library_books WHERE id=? AND published=1 AND moderation_status='approved' LIMIT 1",
          bid,
        );
        if (book?.title) {
          seoTitle = `${book.title} (${book.subject}) — Elektron kutubxona | Bilim UZ`;
          seoDesc = String(book.summary || "").trim() || `${book.title} elektron darsligi va qo‘llanmasi — Bilim UZ kutubxonasida bepul o‘qing.`;
        }
      } else if (pathname === "/practice") {
        seoTitle = "Ochiq mashq testlari — Informatika, Ingliz tili, Matematika | Bilim UZ";
        seoDesc = "Barcha fanlardan bepul onlayn mashq testlari, tezkor natija va xatolar tahlili — Bilim UZ.";
      } else if (pathname === "/library") {
        seoTitle = "Elektron kutubxona — Darsliklar va qo‘llanmalar | Bilim UZ";
        seoDesc = "Informatika, Python, Ingliz tili va boshqa fanlardan bepul elektron darsliklar hamda PDF qo‘llanmalar.";
      } else if (pathname === "/store") {
        seoTitle = "Savollar do‘koni — Tayyor fan va mavzu packlari | Bilim UZ";
        seoDesc = "O‘qituvchilar uchun mavzu va fan bo‘yicha tayyor savollar packlari va test kartalari.";
      }
    } catch { console.warn("QA09_SEO_METADATA_READ"); }

    if (seoTitle || pathname !== "/") {
      let html = await res.text();
      if (seoTitle) {
        const tEsc = escHtml(seoTitle);
        const dEsc = escHtml(seoDesc.slice(0, 165));
        html = html
          .replace(/<title>[^<]*<\/title>/, `<title>${tEsc}</title>`)
          .replace(/(<meta[^>]+name="description"[^>]+content=")[^"]*(")/, `$1${dEsc}$2`)
          .replace(/(<meta[^>]+property="og:title"[^>]+content=")[^"]*(")/, `$1${tEsc}$2`)
          .replace(/(<meta[^>]+property="og:description"[^>]+content=")[^"]*(")/, `$1${dEsc}$2`)
          .replace(/(<meta[^>]+name="twitter:title"[^>]+content=")[^"]*(")/, `$1${tEsc}$2`)
          .replace(/(<meta[^>]+name="twitter:description"[^>]+content=")[^"]*(")/, `$1${dEsc}$2`);
      }
      html = html
        .replace(/(<link[^>]+rel="canonical"[^>]+href=")[^"]*(")/, `$1${escHtml(canonicalUrl)}$2`)
        .replace(/(<meta[^>]+property="og:url"[^>]+content=")[^"]*(")/, `$1${escHtml(canonicalUrl)}$2`);
      res.headers.forEach((v, k) => {
        if (k.toLowerCase() !== "content-length") c.header(k, v);
      });
      return c.body(html, res.status as 200);
    }
  }

  res.headers.forEach((v, k) => c.header(k, v));
  return res.body ? c.body(res.body as ReadableStream, res.status as 200) : c.body(null, res.status as 200);
});
app.onError((e, c) => {
  if (e instanceof HTTPException)
    return c.json(
      { error: e.message, request_id: c.get("requestId") },
      e.status,
    );
  if (e instanceof ZodError)
    return c.json(
      {
        error: "Kiritilgan ma’lumotni tekshiring",
        issues: e.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        })),
      },
      422,
    );
  const message = String(e.message);
  if (/student_quota_exceeded/.test(message))
    return c.json(
      {
        error: "Tarif bo‘yicha o‘quvchilar limiti tugagan",
        code: "STUDENT_QUOTA_EXCEEDED",
        request_id: c.get("requestId"),
      },
      429,
    );

  if (/group_quota_exceeded/.test(message))
    return c.json(
      {
        error: "Tarif bo‘yicha guruhlar limiti tugagan",
        code: "GROUP_QUOTA_EXCEEDED",
        request_id: c.get("requestId"),
      },
      429,
    );

  if (/question_quota_exceeded/.test(message))
    return c.json(
      {
        error: "Tarif bo‘yicha savollar limiti tugagan",
        code: "QUESTION_QUOTA_EXCEEDED",
        request_id: c.get("requestId"),
      },
      429,
    );

  if (
    /UNIQUE constraint|attempt_limit|immutable_|FOREIGN KEY|card_inactive|tenant_blocked|quota_exceeded|answer_revision_collision/.test(
      message,
    )
  )
    return c.json(
      {
        error: /attempt_limit/.test(message)
          ? "Urinishlar limiti tugagan"
          : "Ma’lumot takrorlangan, bog‘langan yoki o‘zgargan. Yangilab qayta urinib ko‘ring.",
      },
      409,
    );
  if (/quota|D1_ERROR.*(limit|overload)/i.test(message))
    return c.json(
      { error: "Xizmat limiti vaqtincha tugagan. Keyinroq urinib ko‘ring." },
      503,
    );
  console.error(
    JSON.stringify({
      request_id: c.get("requestId"),
      error_type: e.name,
      service: "testlab",
      ...(c.env.ENVIRONMENT === "development" ? { debug: e.message } : {}),
    }),
  );
  return c.json(
    {
      error: "Ichki xatolik. So‘rov raqami bilan Supportga murojaat qiling.",
      request_id: c.get("requestId"),
    },
    500,
  );
});
export default {
  fetch: app.fetch,
  async scheduled(
    event: ScheduledController,
    env: Bindings,
    ctx: ExecutionContext,
  ) {
    ctx.waitUntil(
      (async () => {
        await finalizeExpired(env);
        await finalizeExpiredTeamBattles(env).catch(()=>console.warn("TEAM_BATTLE_SETTLEMENT_FAILED"));
        await settleTuitionPrizes(env).catch(()=>console.warn("TUITION_PRIZE_SETTLEMENT_FAILED"));
        await generateMonthlyTuition(env).catch(()=>console.warn("TUITION_AUTOMATION_CYCLE_FAILED"));
        await seedAcademyJanuaryTuition(env).catch(()=>console.warn("ACADEMY_JANUARY_TUITION_SEED_FAILED"));
        await applyTuitionPrizes(env).catch(()=>console.warn("TUITION_PRIZE_APPLICATION_FAILED"));
        await runParentNotifications(env).catch(()=>console.warn("PARENT_NOTIFICATION_CYCLE_FAILED"));
        if (event.cron === "17 2 * * *") {
          await runDailyMaintenance(env);
          await cleanupAcademyFinanceIntents(env).catch(()=>console.warn("ACADEMY_FINANCE_INTENT_CLEANUP_FAILED"));
        }
      })(),
    );
  },
};
export { app };
export { GameRoom } from "./tug-arena/room.mjs";
