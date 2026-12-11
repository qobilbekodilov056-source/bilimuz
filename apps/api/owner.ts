import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "./types";
import {
  audit,
  body,
  digest,
  fail,
  first,
  id,
  json,
  now,
  paging,
  rate,
  rows,
  settings,
  stmt,
} from "./core";
import { authenticate, csrf } from "./auth";
import { educationKey, educationRevision } from "./student-education";
import { questionSchema } from "../../packages/shared/schema";
import { validateImport } from "./imports";
import { parseCsv, parseXlsx, type Cell } from "./spreadsheet";
import { createBackup } from "./backup";
import { gamesOwner } from "./games";
import { billingOwner } from "./billing";
import { tgbotOwner } from "./tgbot";
export const owner = new Hono<AppEnv>();
const ADMIN_PERMISSION_SCHEMA = z.enum([
  "moderation",
  "store",
  "library",
  "support",
  "billing",
  "games",
  "shop",
  "reports",
  "teachers",
]);

const ADMIN_PERMISSIONS_SCHEMA = z.array(
  ADMIN_PERMISSION_SCHEMA
).min(1).max(12);

const ROUTE_PERM_MAP: Array<[string, string]> = [
  ["/admins", "__super__"],
  ["/settings", "__super__"],
  ["/operations", "__super__"],
  ["/backup", "__super__"],
  ["/moderation", "moderation"],
  ["/market-cards", "moderation"],
  ["/store-items", "store"],
  ["/library-books", "library"],
  ["/library-catalog", "library"],
  ["/paid-tests", "library"],
  ["/promo-codes", "library"],
  ["/billing", "billing"],
  ["/games", "games"],
  ["/shop", "shop"],
  ["/reports", "reports"],
  ["/support", "support"],
  ["/teachers", "teachers"],
  ["/referrals", "teachers"],
  ["/tgbot", "__super__"],
  ["/sessions", "__super__"],
  ["/audit", "__super__"],
  ["/backups", "__super__"],
  ["/readiness", "__super__"],
  ["/test-orders", "billing"],
  ["/library-orders", "billing"],
  ["/shop-items", "shop"],
];

owner.use("*", async (c, next) => {
  const p = await authenticate(c);
  if (p.scope !== "owner") {
    const adm = await first(
      c.env.DB,
      "SELECT permissions_json FROM platform_admins WHERE user_id=?",
      p.userId,
    );

    if (!adm)
      fail("Owner yoki Admin ruxsati kerak", 403);

    let rawPermissions: unknown;

    try {
      rawPermissions = JSON.parse(String(adm.permissions_json));
    } catch {
      fail("Admin vakolatlari noto‘g‘ri sozlangan", 403);
    }

    const parsed = ADMIN_PERMISSIONS_SCHEMA.safeParse(rawPermissions);

    if (!parsed.success)
      fail("Admin vakolatlari noto‘g‘ri sozlangan", 403);

    const perms = new Set<string>(parsed.data);
    const prefix = "/api/v2/owner";

    if (
      c.req.path !== prefix &&
      !c.req.path.startsWith(prefix + "/")
    ) {
      fail("Endpoint ruxsati aniqlanmadi", 403);
    }

    const subPath = c.req.path.slice(prefix.length) || "/";

    const sharedOverview =
      subPath === "/overview" &&
      ["GET", "HEAD"].includes(c.req.method);

    if (!sharedOverview) {
      const matched = ROUTE_PERM_MAP.find(
        ([route]) =>
          subPath === route ||
          subPath.startsWith(route + "/"),
      );

      if (!matched)
        fail("Endpoint uchun ruxsat belgilanmagan", 403);

      if (matched[1] === "__super__")
        fail("Bu bo‘lim faqat asosiy Owner uchun", 403);

      if (!perms.has(matched[1]))
        fail("Sizda bu bo‘lim uchun admin ruxsati yo‘q", 403);
    }
  }
  if (!["GET", "HEAD"].includes(c.req.method)) await csrf(c);
  await rate(c, "owner", 120, 60, p.userId);
  await next();
});
owner.route("/games", gamesOwner);
owner.route("/billing", billingOwner);
owner.route("/tgbot", tgbotOwner);
owner.get("/overview", async (c) => {
  const stats = await first(
    c.env.DB,
    `SELECT (SELECT COUNT(*) FROM tenants WHERE status!='deleted') tenants,(SELECT COUNT(*) FROM users WHERE role='teacher' AND status='active') teachers,
 (SELECT COUNT(*) FROM questions) questions,(SELECT COUNT(*) FROM cards) cards,(SELECT COUNT(*) FROM attempts) attempts,
 (SELECT COUNT(*) FROM store_submissions WHERE moderation_status='pending') pending,(SELECT COUNT(*) FROM support_tickets WHERE status='open') support_open`,
  );
  const size = {
    bytes: (await stmt(c.env.DB, "SELECT 1").run()).meta.size_after,
  };
  const metric = await first(
    c.env.DB,
    "SELECT * FROM ops_metrics WHERE day=?",
    new Date().toISOString().slice(0, 10),
  );
  const backup = await first(
    c.env.DB,
    "SELECT id,created_at FROM backup_manifest ORDER BY created_at DESC LIMIT 1",
  );
  const d1Limit = 500 * 1024 * 1024; // 500 MB Cloudflare D1 Free
  const d1Used = Number(size?.bytes || 0);
  const r2Limit = 10 * 1024 * 1024 * 1024; // 10 GB Cloudflare R2 Free
  let r2Used = 0;
  let r2Count = 0;
  const r2Breakdown: Record<string, { bytes: number; count: number }> = {
    apk: { bytes: 0, count: 0 },
    cosmetics: { bytes: 0, count: 0 },
    libpdf: { bytes: 0, count: 0 },
    hw: { bytes: 0, count: 0 },
    qimg: { bytes: 0, count: 0 },
    backups: { bytes: 0, count: 0 },
    other: { bytes: 0, count: 0 },
  };
  try {
    let cursor: string | undefined = undefined;
    for (let page = 0; page < 5; page++) {
      const listed = await c.env.FILES.list({ limit: 1000, cursor });
      for (const obj of listed.objects || []) {
        const sz = Number(obj.size || 0);
        r2Used += sz;
        r2Count++;
        const k = obj.key || "";
        const bucket =
          k.startsWith("app/") ? "apk" :
          k.startsWith("cosmetics/") ? "cosmetics" :
          k.startsWith("libpdf/") ? "libpdf" :
          k.startsWith("hw/") ? "hw" :
          k.startsWith("qimg/") ? "qimg" :
          k.startsWith("backup") ? "backups" : "other";
        r2Breakdown[bucket].bytes += sz;
        r2Breakdown[bucket].count++;
      }
      if (!listed.truncated || !listed.cursor) break;
      cursor = listed.cursor;
    }
  } catch { console.warn("QA09_OWNER_R2_INVENTORY_READ"); }

  return c.json({
    stats,
    health: {
      database: "ok",
      storage_bytes: d1Used,
      last_backup: backup || null,
    },
    resources: {
      d1: {
        used_bytes: d1Used,
        limit_bytes: d1Limit,
        free_bytes: Math.max(0, d1Limit - d1Used),
        percent: Number(((d1Used / d1Limit) * 100).toFixed(2)),
      },
      r2: {
        used_bytes: r2Used,
        limit_bytes: r2Limit,
        free_bytes: Math.max(0, r2Limit - r2Used),
        percent: Number(((r2Used / r2Limit) * 100).toFixed(3)),
        files_count: r2Count,
        breakdown: r2Breakdown,
      },
    },
    usage: metric || null,
    usage_notice:
      "D1 (500 MB) va R2 (10 GB) Cloudflare bepul tarif limitlari bo‘yicha jonli hisoblanadi.",
    thresholds: [70, 85, 95],
  });
});
owner.get("/teachers", async (c) => {
  const { limit, offset } = paging(c);
  return c.json({
    items: await rows(
      c.env.DB,
      "SELECT t.id,t.name,t.slug,t.status,t.created_at,u.display_name,CASE WHEN u.email IS NULL THEN NULL ELSE substr(u.email,1,2)||'***@'||substr(u.email,instr(u.email,'@')+1) END email,u.phone_verified FROM tenants t JOIN users u ON u.id=t.owner_user_id ORDER BY t.created_at DESC LIMIT ? OFFSET ?",
      limit,
      offset,
    ),
  });
});
owner.post("/teachers/:id/status", async (c) => {
  const d = await body(
    c,
    z
      .object({
        status: z.enum(["active", "blocked"]),
        reason: z.string().trim().min(10).max(1000),
      })
      .strict(),
  );
  const t = await first(
    c.env.DB,
    "SELECT id,owner_user_id FROM tenants WHERE id=?",
    c.req.param("id"),
  );
  if (!t) fail("Workspace topilmadi", 404);
  await c.env.DB.batch([
    stmt(c.env.DB, "UPDATE tenants SET status=? WHERE id=?", d.status, t.id),
    stmt(
      c.env.DB,
      "UPDATE sessions SET revoked_at=? WHERE tenant_id=?",
      now(),
      t.id,
    ),
    stmt(
      c.env.DB,
      "INSERT INTO owner_audit_logs VALUES(?,?,?,?,?,?,?)",
      id(),
      c.get("principal").userId,
      "tenant_" + d.status,
      "tenant",
      t.id,
      d.reason,
      now(),
    ),
  ]);
  return c.json({ ok: true });
});
owner.get("/admins", async (c) => {
  const items = await rows(
    c.env.DB,
    `SELECT a.user_id, a.permissions_json, a.note, a.created_at, u.display_name, u.email, u.status
     FROM platform_admins a
     JOIN users u ON u.id=a.user_id
     ORDER BY a.created_at DESC`,
  );
  return c.json({
    items: items.map((r: any) => ({
      ...r,
      permissions: JSON.parse(String(r.permissions_json || "[]")),
    })),
  });
});

owner.post("/admins", async (c) => {
  const p = c.get("principal");
  const d = await body(
    c,
    z.object({
      email: z.string().trim().email().transform((v) => v.toLowerCase()),
      permissions: ADMIN_PERMISSIONS_SCHEMA,
      note: z.string().trim().max(180).optional().default(""),
    }).strict(),
  );
  const u: any = await first(
    c.env.DB,
    "SELECT id, display_name, email, role, status FROM users WHERE email=?",
    d.email,
  );
  if (!u) fail("Bunday email bilan foydalanuvchi topilmadi", 404);
  if (u.status !== "active") fail("Foydalanuvchi faol holatda emas", 400);
  if (u.role === "platform_owner") fail("Asosiy Owner allaqachon to‘liq huquqqa ega", 400);
  await stmt(
    c.env.DB,
    `INSERT INTO platform_admins(user_id, permissions_json, assigned_by, note, created_at)
     VALUES(?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET permissions_json=excluded.permissions_json, note=excluded.note`,
    u.id,
    json(d.permissions),
    p.userId,
    d.note,
    now(),
  ).run();
  await audit(c, "assign_admin", "user", u.id, d.permissions.join(","));
  return c.json({ ok: true, user_id: u.id, display_name: u.display_name });
});

owner.delete("/admins/:userId", async (c) => {
  const uid = c.req.param("userId");
  await stmt(c.env.DB, "DELETE FROM platform_admins WHERE user_id=?", uid).run();
  await audit(c, "revoke_admin", "user", uid, "Admin huquqi bekor qilindi");
  return c.json({ ok: true });
});

owner.get("/referrals", async (c) => {
  let items: any[] = [];
  try {
    items = await rows(
      c.env.DB,
      `SELECT r.*, t.name referrer_name, u.email referrer_email
       FROM teacher_referrals r
       LEFT JOIN tenants t ON t.id=r.referrer_tenant_id
       LEFT JOIN users u ON u.id=r.referrer_user_id
       ORDER BY r.created_at DESC LIMIT 100`,
    );
  } catch { console.warn("QA09_OWNER_REFERRAL_LIST"); }
  const rewarded = items.filter((x) => x.status === "rewarded");
  return c.json({
    total: items.length,
    rewarded_count: rewarded.length,
    pending_count: items.length - rewarded.length,
    total_days: rewarded.reduce((a, x) => a + Number(x.reward_days || 15), 0),
    items,
  });
});

owner.get("/store-items", async (c) => {
  const q = (c.req.query("q") || "").trim().toLowerCase();
  const category = (c.req.query("category") || "").trim();
  const level = (c.req.query("level") || "").trim();
  const all = await rows(
    c.env.DB,
    `SELECT id, submission_id, public_content_json,
       category, level, published_at, publication_version,
       EXISTS(
         SELECT 1 FROM store_submissions s
         WHERE s.id=store_items.submission_id
           AND s.tenant_id='tenant_bilimuz_official'
           AND s.consent_source='official'
           AND s.consent_actor_id IS NOT NULL
           AND s.consent_at>0
           AND s.license='CC-BY-4.0'
           AND s.moderation_status='approved'
       ) AS editable
     FROM store_items
     WHERE status='approved'
       AND (?='' OR COALESCE(NULLIF(TRIM(category),''),'Umumiy')=?)
       AND (?='' OR level=?)
     ORDER BY published_at DESC LIMIT 200`,
    category,
    category,
    level,
    level,
  );
  const cats = await rows(
    c.env.DB,
    "SELECT DISTINCT COALESCE(NULLIF(TRIM(category),''),'Umumiy') cat FROM store_items WHERE status='approved' ORDER BY cat",
  );
  const parsed = all
    .map((r: any) => {
      try {
        const cObj = JSON.parse(r.public_content_json);
        return {
          id: r.id,
          submission_id: r.submission_id,
          publication_version: r.publication_version,
          editable: Boolean(r.editable),
          category: r.category,
          level: r.level,
          published_at: r.published_at,
          question: cObj.question,
        };
      } catch {
        return null;
      }
    })
    .filter((x: any) => x && (!q || JSON.stringify(x.question).toLowerCase().includes(q)));
  return c.json({ items: parsed, categories: cats.map((x: any) => x.cat) });
});

owner.post("/store-items/import", async (c) => {
  const p = c.get("principal");
  const form = await c.req.formData();
  const file = form.get("file");
  const mode = String(form.get("mode") || "preview");

  if (!["preview", "commit"].includes(mode))
    fail("Import rejimi noto‘g‘ri", 422);

  if (
    mode === "commit" &&
    (
      form.get("publication_rights") !== "true" ||
      form.get("license") !== "CC-BY-4.0"
    )
  ) {
    fail("Rasmiy nashr huquqini tasdiqlang", 422);
  }
  if (!(file instanceof File)) fail("Excel (.xlsx) yoki CSV faylni tanlang");
  if (file.size > 10 * 1024 * 1024) fail("Fayl 10 MB dan oshmasin", 413);
  const ext = file.name.toLowerCase().split(".").pop();
  if (ext !== "csv" && ext !== "xlsx") fail("Faqat XLSX yoki CSV fayllar qabul qilinadi");

  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if ((ext === "xlsx" && !isZip) || (ext === "csv" && (isZip || bytes.includes(0)))) {
    fail("Fayl tarkibi formatiga mos emas");
  }

  let cells: Cell[][];
  if (ext === "xlsx") cells = parseXlsx(bytes);
  else {
    let text = "";
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    } catch {
      fail("CSV fayl UTF-8 formatida bo‘lsin");
    }
    cells = parseCsv(text);
  }

  const preview = await validateImport(cells);
  const fps = preview.filter((x) => x.fingerprint).map((x) => x.fingerprint!);
  const hashes = new Set<string>();
  for (let i = 0; i < fps.length; i += 200) {
    const slice = fps.slice(i, i + 200);
    const existing = await rows(
      c.env.DB,
      `SELECT fingerprint FROM (
         SELECT fingerprint FROM store_items WHERE status='approved'
         UNION
         SELECT fingerprint FROM questions
         WHERE tenant_id='tenant_bilimuz_official'
       ) WHERE fingerprint IN (SELECT value FROM json_each(?))`,
      json(slice),
    );
    for (const r of existing) hashes.add(String(r.fingerprint));
  }

  for (const r of preview) {
    if (r.status === "valid" && r.fingerprint && hashes.has(r.fingerprint)) {
      r.status = "duplicate";
    }
  }

  const validRows = preview.filter((r) => r.status === "valid" && r.question && r.fingerprint);
  const invalidRows = preview.filter((r) => r.status === "invalid");
  const duplicateRows = preview.filter((r) => r.status === "duplicate");

  if (mode !== "commit") {
    return c.json({
      summary: {
        total: preview.length,
        valid: validRows.length,
        duplicate: duplicateRows.length,
        invalid: invalidRows.length,
      },
      rows: preview.slice(0, 250).map((r) => ({
        row: r.row,
        status: r.status,
        title: r.question?.title || "",
        category: r.question?.category || "",
        level: r.question?.level || "",
        correct: (r.question?.correct || []).join(", "),
        options_count: r.question?.options?.length || 0,
        errors: r.errors || [],
      })),
    });
  }

  if (!validRows.length) {
    fail("Yuklash uchun yangi yaroqli savol topilmadi (barchasi mavjud yoki xato)", 400);
  }

  const t = now();
  const tid = "tenant_bilimuz_official";

  const data = validRows.map((r) => {
    const q = r.question!;

    return {
      id: "q_imp_" + id(),
      version_id: id(),
      submission_id: "sub_imp_" + id(),
      item_id: "st_imp_" + id(),
      title: q.title,
      category: q.category,
      topic: q.topic,
      level: q.level,
      kind: q.kind,
      fingerprint: r.fingerprint!,
      content_json: json(q),
      public_content_json: json({
        question: q,
        license: "CC-BY-4.0",
        attribution: "Bilim UZ Rasmiy Bazasi",
        source_version: 1,
      }),
    };
  });

  const statements: D1PreparedStatement[] = [
    stmt(c.env.DB, `
      INSERT INTO tenants(
        id,owner_user_id,slug,name,status,quotas_json,created_at
      )
      VALUES(?,?,'bilimuz-official','Bilim UZ Rasmiy Bazasi',
             'active','{"questions":50000,"students":50000}',?)
      ON CONFLICT(id) DO NOTHING
    `, tid,p.userId,t),
  ];

  const blocks: string[][] = [];
  const encoder = new TextEncoder();

  let chunk: string[] = [];
  let chunkBytes = 2;

  for (const record of data) {
    const serialized = json(record);
    const bytes = encoder.encode(serialized).length + 1;

    if (
      chunk.length &&
      (chunk.length >= 100 || chunkBytes + bytes > 256 * 1024)
    ) {
      blocks.push(chunk);
      chunk = [];
      chunkBytes = 2;
    }

    chunk.push(serialized);
    chunkBytes += bytes;
  }

  if (chunk.length) blocks.push(chunk);

  const publicationIndexes: number[] = [];

  for (const records of blocks) {
    const payload = "[" + records.join(",") + "]";

    statements.push(
      stmt(c.env.DB, `
        INSERT INTO questions(
          id,tenant_id,title,category,topic,level,kind,
          content_json,fingerprint,created_at,updated_at
        )
        SELECT
          json_extract(j.value,'$.id'),?,
          json_extract(j.value,'$.title'),
          json_extract(j.value,'$.category'),
          json_extract(j.value,'$.topic'),
          json_extract(j.value,'$.level'),
          json_extract(j.value,'$.kind'),
          json_extract(j.value,'$.content_json'),
          json_extract(j.value,'$.fingerprint'),?,?
        FROM json_each(?) j
        WHERE NOT EXISTS (
          SELECT 1 FROM store_items i
          WHERE i.status='approved'
            AND i.fingerprint=json_extract(j.value,'$.fingerprint')
        )
        AND NOT EXISTS (
          SELECT 1 FROM questions q
          WHERE q.tenant_id=?
            AND q.fingerprint=json_extract(j.value,'$.fingerprint')
        )
        ON CONFLICT(tenant_id,fingerprint) DO NOTHING
      `,tid,t,t,payload,tid),

      stmt(c.env.DB, `
        INSERT INTO question_versions(
          id,tenant_id,question_id,version,content_json,created_at
        )
        SELECT
          json_extract(j.value,'$.version_id'),
          q.tenant_id,q.id,1,q.content_json,?
        FROM json_each(?) j
        JOIN questions q
          ON q.id=json_extract(j.value,'$.id')
          AND q.tenant_id=?
      `,t,payload,tid),

      stmt(c.env.DB, `
        INSERT INTO store_submissions(
          id,tenant_id,question_id,source_version,
          content_json,fingerprint,consent_at,license,
          attribution,moderation_status,reviewer_id,
          reviewed_at,reason,consent_source,consent_actor_id
        )
        SELECT
          json_extract(j.value,'$.submission_id'),
          q.tenant_id,q.id,1,q.content_json,q.fingerprint,
          ?,'CC-BY-4.0','Bilim UZ Rasmiy Bazasi',
          'approved',?,?,'Owner/Admin import','official',?
        FROM json_each(?) j
        JOIN questions q
          ON q.id=json_extract(j.value,'$.id')
          AND q.tenant_id=?
      `,t,p.userId,t,p.userId,payload,tid),

      stmt(c.env.DB, `
        INSERT INTO store_items(
          id,submission_id,publication_version,public_content_json,
          category,level,fingerprint,status,published_at
        )
        SELECT
          json_extract(j.value,'$.item_id'),
          s.id,1,
          json_extract(j.value,'$.public_content_json'),
          q.category,q.level,q.fingerprint,'approved',?
        FROM json_each(?) j
        JOIN questions q
          ON q.id=json_extract(j.value,'$.id')
          AND q.tenant_id=?
        JOIN store_submissions s
          ON s.id=json_extract(j.value,'$.submission_id')
          AND s.tenant_id=q.tenant_id
          AND s.question_id=q.id
          AND s.source_version=1
      `,t,payload,tid),
    );

    publicationIndexes.push(statements.length - 1);
  }

  const results = await c.env.DB.batch(statements);

  const inserted = publicationIndexes.reduce(
    (total,index) => total + results[index].meta.changes,
    0
  );

  if (!inserted)
    fail("Yangi yaroqli savol topilmadi", 400);

  return c.json(
    {
      ok: true,
      inserted,
      duplicate: duplicateRows.length + validRows.length - inserted,
      invalid: invalidRows.length,
    },
    201,
  );
});

owner.post("/store-items", async (c) => {
  const p = c.get("principal");
  const publication = await body(c, z.object({
    question: questionSchema,
    publication_rights: z.literal(true),
    license: z.literal("CC-BY-4.0"),
  }).strict());

  const d = publication.question;
  const qJson = json(d);
  const fp = await digest(qJson);
  const t = now();
  const tid = "tenant_bilimuz_official";
  await stmt(
    c.env.DB,
    `INSERT OR IGNORE INTO tenants(id, owner_user_id, slug, name, status, quotas_json, created_at)
     VALUES(?, ?, 'bilimuz-official', 'Bilim UZ Rasmiy Bazasi', 'active', '{"questions":50000,"students":50000}', ?)`,
    tid,
    p.userId,
    t,
  ).run();

  const qid = "q_own_" + id().slice(0, 12);
  const subId = "sub_own_" + id().slice(0, 12);
  const itemId = "st_own_" + id().slice(0, 12);
  const pubContent = json({
    question: d,
    license: "CC-BY-4.0",
    attribution: "Bilim UZ Rasmiy Bazasi",
    source_version: 1,
  });

  await c.env.DB.batch([
    stmt(
      c.env.DB,
      "INSERT INTO questions(id,tenant_id,title,category,topic,level,kind,content_json,fingerprint,provenance_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      qid,
      tid,
      d.title,
      d.category,
      d.topic,
      d.level,
      d.kind,
      qJson,
      fp,
      "{}",
      t,
      t,
    ),
    stmt(
      c.env.DB,
      "INSERT INTO question_versions(id,tenant_id,question_id,version,content_json,created_at) VALUES(?,?,?,1,?,?)",
      id(),
      tid,
      qid,
      qJson,
      t,
    ),
    stmt(
      c.env.DB,
      "INSERT INTO store_submissions(id,tenant_id,question_id,source_version,content_json,fingerprint,consent_at,license,attribution,moderation_status,reviewer_id,reviewed_at,reason,consent_source,consent_actor_id) VALUES(?,?,?,1,?,?,?,'CC-BY-4.0','Bilim UZ Rasmiy Bazasi','approved',?,?,'Owner qo‘shdi','official',?)",
      subId,
      tid,
      qid,
      qJson,
      fp,
      t,
      p.userId,
      t,
      p.userId,
    ),
    stmt(
      c.env.DB,
      "INSERT INTO store_items(id,submission_id,publication_version,public_content_json,category,level,fingerprint,status,published_at) VALUES(?,?,1,?,?,?,?,'approved',?)",
      itemId,
      subId,
      pubContent,
      d.category,
      d.level,
      fp,
      t,
    ),
  ]);
  return c.json({ ok: true, id: itemId }, 201);
});

owner.put("/store-items/:id", async (c) => {
  const itemId = c.req.param("id");
  const p = c.get("principal");

  const publication = await body(c, z.object({
    question: questionSchema,
    publication_version: z.number().int().positive(),
    publication_rights: z.literal(true),
    license: z.literal("CC-BY-4.0"),
  }).strict());

  const cur = await first(c.env.DB, `
    SELECT i.id,i.submission_id,i.publication_version,i.status,
           s.tenant_id,s.question_id,s.source_version,
           s.consent_source,s.consent_actor_id,s.consent_at,
           s.license,s.moderation_status,
           s.content_json AS submission_json,
           q.content_version,q.archived,
           q.content_json AS question_json,
           v.content_json AS version_json
    FROM store_items i
    JOIN store_submissions s ON s.id=i.submission_id
    JOIN questions q
      ON q.id=s.question_id AND q.tenant_id=s.tenant_id
    LEFT JOIN question_versions v
      ON v.question_id=q.id AND v.tenant_id=q.tenant_id
      AND v.version=s.source_version
    WHERE i.id=?
  `, itemId);

  if (!cur) fail("Savol topilmadi", 404);

  if (cur.tenant_id !== "tenant_bilimuz_official")
    fail("O‘qituvchi nashrini bevosita tahrirlash mumkin emas", 403);

  if (
    cur.consent_source !== "official" ||
    !cur.consent_actor_id ||
    Number(cur.consent_at) <= 0 ||
    cur.license !== "CC-BY-4.0"
  ) fail("Eski nashr alohida tekshiruv talab qiladi", 409);

  if (
    cur.status !== "approved" ||
    cur.moderation_status !== "approved" ||
    cur.archived ||
    Number(cur.publication_version) !== publication.publication_version ||
    cur.source_version !== cur.content_version ||
    cur.version_json !== cur.question_json ||
    cur.submission_json !== cur.question_json
  ) fail("Nashr versiyasi o‘zgargan yoki nomuvofiq", 409);

  const d = publication.question;
  const qJson = json(d);
  const fp = await digest(qJson);

  if (qJson === cur.question_json)
    return c.json({
      ok: true,
      id: itemId,
      publication_version: cur.publication_version,
    });

  const version = Number(cur.content_version) + 1;
  const nextPublication = Number(cur.publication_version) + 1;
  const subId = id();
  const t = now();

  const pubContent = json({
    question: d,
    license: "CC-BY-4.0",
    attribution: "Bilim UZ Rasmiy Bazasi",
    source_version: version,
  });

  try {
    await c.env.DB.batch([
      stmt(c.env.DB, `
        INSERT INTO question_versions(
          id,tenant_id,question_id,version,content_json,created_at
        ) VALUES(
          ?,?,
          (
            SELECT q.id FROM questions q
            JOIN store_submissions s
              ON s.question_id=q.id AND s.tenant_id=q.tenant_id
            JOIN store_items i ON i.submission_id=s.id
            WHERE i.id=? AND i.submission_id=?
              AND i.publication_version=? AND i.status='approved'
              AND q.content_version=? AND q.archived=0
              AND s.moderation_status='approved'
          ),
          ?,?,?
        )
      `,
        id(),cur.tenant_id,itemId,cur.submission_id,
        cur.publication_version,cur.content_version,
        version,qJson,t
      ),

      stmt(c.env.DB, `
        UPDATE questions
        SET title=?,category=?,topic=?,level=?,kind=?,
            content_json=?,fingerprint=?,content_version=?,updated_at=?
        WHERE tenant_id=? AND id=? AND content_version=?
      `,
        d.title,d.category,d.topic,d.level,d.kind,
        qJson,fp,version,t,
        cur.tenant_id,cur.question_id,cur.content_version
      ),

      stmt(c.env.DB, `
        INSERT INTO store_submissions(
          id,tenant_id,question_id,source_version,
          content_json,fingerprint,consent_at,license,
          attribution,moderation_status,reviewer_id,
          reviewed_at,reason,consent_source,consent_actor_id
        ) VALUES(
          ?,?,?,?,?,?,?,'CC-BY-4.0',
          'Bilim UZ Rasmiy Bazasi','approved',?,?,
          'Rasmiy tahrir','official',?
        )
      `,
        subId,cur.tenant_id,cur.question_id,version,
        qJson,fp,t,p.userId,t,p.userId
      ),

      stmt(c.env.DB,
        "UPDATE store_submissions SET moderation_status='revoked' WHERE id=?",
        cur.submission_id
      ),

      stmt(c.env.DB, `
        UPDATE store_items
        SET submission_id=?,publication_version=?,
            public_content_json=?,category=?,level=?,
            fingerprint=?,published_at=?
        WHERE id=? AND submission_id=? AND publication_version=?
      `,
        subId,nextPublication,pubContent,d.category,d.level,
        fp,t,itemId,cur.submission_id,cur.publication_version
      ),

      stmt(c.env.DB,
        "INSERT INTO owner_audit_logs VALUES(?,?,?,?,?,?,?)",
        id(),p.userId,"official_publication_update","store_item",
        itemId,"Rasmiy nashr versiyasi: "+nextPublication,t
      ),
    ]);
  } catch (error) {
    const latest = await first(c.env.DB,
      "SELECT submission_id,publication_version,status FROM store_items WHERE id=?",
      itemId
    );

    if (
      !latest ||
      latest.submission_id !== cur.submission_id ||
      latest.publication_version !== cur.publication_version ||
      latest.status !== cur.status
    ) fail("Nashr o‘zgargan. Sahifani yangilang.", 409);

    throw error;
  }

  return c.json({
    ok: true,
    id: itemId,
    publication_version: nextPublication,
  });
});

owner.delete("/store-items/:id", async (c) => {
  const itemId = c.req.param("id");
  const cur: any = await first(c.env.DB, "SELECT submission_id FROM store_items WHERE id=?", itemId);
  if (!cur) fail("Savol topilmadi", 404);
  await c.env.DB.batch([
    stmt(c.env.DB, "DELETE FROM store_reports WHERE item_id=?", itemId),
    stmt(c.env.DB, "DELETE FROM store_items WHERE id=?", itemId),
    stmt(c.env.DB, "UPDATE store_submissions SET moderation_status='revoked' WHERE id=?", cur.submission_id),
  ]);
  return c.json({ ok: true });
});

owner.get("/moderation", async (c) => {
  const status = c.req.query("status") || "pending";
  if (
    ![
      "pending",
      "approved",
      "rejected",
      "revoked",
      "changes_requested",
    ].includes(status)
  )
    fail("Status noto‘g‘ri");
  const { limit, offset } = paging(c);
  const items = await rows(
    c.env.DB,
    "SELECT s.*,(SELECT COUNT(*) FROM store_items i WHERE i.fingerprint=s.fingerprint AND i.status='approved') duplicate_count FROM store_submissions s WHERE s.moderation_status=? ORDER BY s.consent_at LIMIT ? OFFSET ?",
    status,
    limit,
    offset,
  );
  return c.json({
    items: items.map((r) => ({
      ...r,
      content: JSON.parse(r.content_json),
      content_json: undefined,
    })),
  });
});
owner.post("/moderation/bulk", async (c) => {
  const d = await body(
    c,
    z
      .object({
        ids: z.array(z.string().min(1)).min(1).max(200),
        decision: z.enum([
          "approved",
          "rejected",
          "changes_requested",
          "revoked",
        ]),
        reason: z.string().trim().max(2000).optional().default(""),
      })
      .strict(),
  );
  const reason =
    d.reason.length >= 3
      ? d.reason
      : d.decision === "approved"
        ? "Owner tomonidan ommaviy tasdiqlandi va nashr qilindi"
        : d.decision === "rejected"
          ? "Owner tomonidan ommaviy rad etildi"
          : "Owner tomonidan ommaviy holat yangilandi";
  const ts = now();
  const uid = c.get("principal").userId;
  let processed = 0;
  let skipped = 0;
  const batches: any[] = [];

  for (const sid of d.ids) {
    const s = await first(
      c.env.DB,
      "SELECT * FROM store_submissions WHERE id=?",
      sid,
    );
    if (!s) {
      skipped++;
      continue;
    }
    if (d.decision === "approved") {
      if (
      !s.consent_at ||
      s.license !== "CC-BY-4.0" ||
      (
        s.consent_source !== "teacher_explicit" &&
        !(
          s.consent_source === "official" &&
          s.tenant_id === "tenant_bilimuz_official"
        )
      ) ||
      !s.consent_actor_id
    ) {
        skipped++;
        continue;
      }
      if (s.tenant_id === "tenant_bilimuz_official") {
        const current = await first(
          c.env.DB,
          "SELECT content_version,archived FROM questions WHERE tenant_id=? AND id=?",
          s.tenant_id,
          s.question_id,
        );

        if (
          !current ||
          current.archived ||
          Number(current.content_version) !== Number(s.source_version)
        ) {
          skipped++;
          continue;
        }
      }
      const q = questionSchema.parse(JSON.parse(s.content_json));
      const publicContent = {
        question: q,
        license: s.license,
        attribution: s.attribution,
        source_version: s.source_version,
      };
      batches.push(
        stmt(
          c.env.DB,
          "INSERT INTO store_items(id,submission_id,publication_version,public_content_json,category,level,fingerprint,status,published_at) VALUES(?,?,1,?,?,?,?,'approved',?) ON CONFLICT(submission_id) DO UPDATE SET status='approved',published_at=excluded.published_at",
          id(),
          s.id,
          json(publicContent),
          q.category,
          q.level,
          s.fingerprint,
          ts,
        ),
      );
    } else {
      batches.push(
        stmt(
          c.env.DB,
          "UPDATE store_items SET status='revoked' WHERE submission_id=?",
          s.id,
        ),
      );
    }
    batches.push(
      stmt(
        c.env.DB,
        "UPDATE store_submissions SET moderation_status=?,reviewer_id=?,reviewed_at=?,reason=? WHERE id=?",
        d.decision,
        uid,
        ts,
        reason,
        s.id,
      ),
    );
    processed++;
  }

  if (processed > 0) {
    batches.push(
      stmt(
        c.env.DB,
        "INSERT INTO owner_audit_logs VALUES(?,?,?,?,?,?,?)",
        id(),
        uid,
        "store_bulk_" + d.decision,
        "submission",
        `bulk:${processed}`,
        reason,
        ts,
      ),
    );
    // D1 batch chunking (max ~80 statements per batch for safety)
    for (let i = 0; i < batches.length; i += 80) {
      await c.env.DB.batch(batches.slice(i, i + 80));
    }
  }
  return c.json({ ok: true, processed, skipped });
});
owner.post("/moderation/:id", async (c) => {
  const d = await body(
    c,
    z
      .object({
        decision: z.enum([
          "approved",
          "rejected",
          "changes_requested",
          "revoked",
        ]),
        reason: z.string().trim().min(10).max(2000),
      })
      .strict(),
  );
  const s = await first(
    c.env.DB,
    "SELECT * FROM store_submissions WHERE id=?",
    c.req.param("id"),
  );
  if (!s) fail("Taklif topilmadi", 404);
  const batches = [];
  if (d.decision === "approved") {
    if (
      !s.consent_at ||
      s.license !== "CC-BY-4.0" ||
      (
        s.consent_source !== "teacher_explicit" &&
        !(
          s.consent_source === "official" &&
          s.tenant_id === "tenant_bilimuz_official"
        )
      ) ||
      !s.consent_actor_id
    )
      fail("Muallif roziligi mavjud emas", 403);
    if (s.tenant_id === "tenant_bilimuz_official") {
        const current = await first(
          c.env.DB,
          "SELECT content_version,archived FROM questions WHERE tenant_id=? AND id=?",
          s.tenant_id,
          s.question_id,
        );

        if (
          !current ||
          current.archived ||
          Number(current.content_version) !== Number(s.source_version)
        ) {
          fail("Nashrning eski versiyasini tasdiqlash mumkin emas", 409);
        }
      }
      const q = questionSchema.parse(JSON.parse(s.content_json));
    const publicContent = {
      question: q,
      license: s.license,
      attribution: s.attribution,
      source_version: s.source_version,
    };
    batches.push(
      stmt(
        c.env.DB,
        "INSERT INTO store_items(id,submission_id,publication_version,public_content_json,category,level,fingerprint,status,published_at) VALUES(?,?,1,?,?,?,?,'approved',?) ON CONFLICT(submission_id) DO UPDATE SET status='approved',published_at=excluded.published_at",
        id(),
        s.id,
        json(publicContent),
        q.category,
        q.level,
        s.fingerprint,
        now(),
      ),
    );
  } else
    batches.push(
      stmt(
        c.env.DB,
        "UPDATE store_items SET status='revoked' WHERE submission_id=?",
        s.id,
      ),
    );
  batches.push(
    stmt(
      c.env.DB,
      "UPDATE store_submissions SET moderation_status=?,reviewer_id=?,reviewed_at=?,reason=? WHERE id=?",
      d.decision,
      c.get("principal").userId,
      now(),
      d.reason,
      s.id,
    ),
  );
  batches.push(
    stmt(
      c.env.DB,
      "INSERT INTO owner_audit_logs VALUES(?,?,?,?,?,?,?)",
      id(),
      c.get("principal").userId,
      "store_" + d.decision,
      "submission",
      s.id,
      d.reason,
      now(),
    ),
  );
  await c.env.DB.batch(batches);
  return c.json({ ok: true });
});
owner.get("/audit", async (c) => {
  const { limit, offset } = paging(c);
  return c.json({
    items: await rows(
      c.env.DB,
      "SELECT * FROM owner_audit_logs ORDER BY timestamp DESC LIMIT ? OFFSET ?",
      limit,
      offset,
    ),
  });
});
owner.get("/market-cards", async (c) => {
  const st = c.req.query("status") || "pending";
  const items = await rows(
    c.env.DB,
    `SELECT c.id, c.slug, c.title, c.settings_json, c.market_status, c.market_solves, c.updated_at, t.name tenant_name
     FROM cards c JOIN tenants t ON t.id=c.tenant_id
     WHERE c.market_status=?
     ORDER BY c.updated_at DESC LIMIT 100`,
    st,
  );
  return c.json({
    items: items.map((r) => {
      const s = JSON.parse(r.settings_json || "{}");
      return {
        id: r.id,
        slug: r.slug,
        title: r.title,
        category: s.category || "",
        question_count: s.question_count || 0,
        duration_minutes: s.duration_minutes || 0,
        description: s.description || "",
        tenant_name: r.tenant_name,
        market_status: r.market_status,
        market_solves: Number(r.market_solves || 0),
        updated_at: r.updated_at,
      };
    }),
  });
});
owner.post("/market-cards/:id", async (c) => {
  const d = await body(
    c,
    z.object({ decision: z.enum(["approved", "rejected"]) }),
  );
  const cid = c.req.param("id");
  await stmt(
    c.env.DB,
    "UPDATE cards SET market_status=?, updated_at=? WHERE id=?",
    d.decision,
    now(),
    cid,
  ).run();
  return c.json({ ok: true, market_status: d.decision });
});
owner.get("/library-books", async (c) => {
  const st = c.req.query("status") || "pending";
  const items = await rows(
    c.env.DB,
    `SELECT b.id, b.title, b.subject, b.summary, b.author_name, b.moderation_status, b.updated_at,
      t.name tenant_name,
      (SELECT COUNT(*) FROM library_chapters ch WHERE ch.book_id=b.id) chapter_count
     FROM library_books b JOIN tenants t ON t.id=b.tenant_id
     WHERE b.published=1 AND b.moderation_status=?
     ORDER BY b.updated_at DESC LIMIT 100`,
    st,
  );
  return c.json({ items });
});

// Owner: barcha kitoblar (narx, muqova, bob soni bilan)
owner.get("/library-catalog", async (c) => {
  const items = await rows(
    c.env.DB,
    `SELECT b.*, t.name tenant_name,
      EXISTS(SELECT 1 FROM system_settings es WHERE es.key='education_access:book:'||b.id) education_granted,
      (SELECT COUNT(*) FROM library_chapters ch WHERE ch.book_id=b.id) chapter_count,
      (SELECT COUNT(*) FROM library_book_orders o WHERE o.book_id=b.id AND o.status='paid') sales_count
     FROM library_books b
     LEFT JOIN tenants t ON t.id=b.tenant_id
     ORDER BY b.updated_at DESC LIMIT 200`,
  );
  const orders = await rows(
    c.env.DB,
    `SELECT o.*, b.title book_title
     FROM library_book_orders o
     JOIN library_books b ON b.id=o.book_id
     ORDER BY o.created_at DESC LIMIT 100`,
  );
  return c.json({ items, orders });
});

// Owner: yangi rasmiy kitob / IELTS qo‘llanma yaratish (darhol tasdiqlangan)
owner.post("/library-books/create", async (c) => {
  const p = c.get("principal");
  const d = await body(
    c,
    z.object({
      title: z.string().trim().min(2).max(180),
      subject: z.string().trim().min(2).max(80),
      summary: z.string().trim().max(1200).optional().default(""),
      author_name: z.string().trim().max(100).optional().default("Bilim UZ Rasmiy"),
      price_uzs: z.coerce.number().int().min(0).max(5000000).default(0),
      chapter_title: z.string().trim().max(180).optional().default(""),
      chapter_content: z.string().max(40000).optional().default(""),
    }).strict(),
  );
  const t = now();
  // Rasmiy tenant mavjud bo‘lmasa yaratamiz
  await stmt(
    c.env.DB,
    `INSERT OR IGNORE INTO tenants(id, owner_user_id, slug, name, status, quotas_json, created_at)
     VALUES('tenant_bilimuz_official', ?, 'bilimuz-official', 'Bilim UZ Rasmiy Bazasi', 'active', '{"questions":50000,"students":50000}', ?)`,
    p.userId,
    t,
  ).run();
  const bid = id();
  await stmt(
    c.env.DB,
    `INSERT INTO library_books(id,tenant_id,title,subject,summary,tags,author_name,linked_card_slug,published,moderation_status,views_count,cover_key,price_uzs,created_at,updated_at)
     VALUES(?,'tenant_bilimuz_official',?,?,?,'',?,'',1,'approved',0,'',?,?,?)`,
    bid,
    d.title,
    d.subject,
    d.summary,
    d.author_name || "Bilim UZ Rasmiy",
    d.price_uzs,
    t,
    t,
  ).run();
  if (d.chapter_title && d.chapter_content) {
    await stmt(
      c.env.DB,
      `INSERT INTO library_chapters(id,tenant_id,book_id,position,title,summary,content,created_at,updated_at)
       VALUES(?,'tenant_bilimuz_official',?,1,?,'',?,?,?)`,
      id(),
      bid,
      d.chapter_title,
      d.chapter_content,
      t,
      t,
    ).run();
  }
  return c.json({ ok: true, id: bid }, 201);
});

// Owner: mavjud kitobga yangi bob qo‘shish
owner.post("/library-books/:id/chapters", async (c) => {
  const bid = c.req.param("id");
  const d = await body(
    c,
    z.object({
      title: z.string().trim().min(2).max(180),
      content: z.string().trim().min(5).max(50000),
    }).strict(),
  );
  const book = await first(c.env.DB,"SELECT tenant_id FROM library_books WHERE id=?",bid);
  if (!book) fail("Kitob topilmadi",404);
  const mx: any = await first(c.env.DB, "SELECT COALESCE(MAX(position),0) m FROM library_chapters WHERE book_id=?", bid);
  const t = now();
  await stmt(
    c.env.DB,
    "INSERT INTO library_chapters(id,tenant_id,book_id,position,title,summary,content,created_at,updated_at) VALUES(?,?,?,?,?, '', ?, ?, ?)",
    id(),
    book.tenant_id,
    bid,
    Number(mx?.m || 0) + 1,
    d.title,
    d.content,
    t,
    t,
  ).run();
  await stmt(c.env.DB, "UPDATE library_books SET updated_at=? WHERE id=?", t, bid).run();
  return c.json({ ok: true }, 201);
});

// Owner: istalgan kitob narxini belgilash (0 = bepul)
owner.post("/library-books/:id/pricing", async (c) => {
  const bid = c.req.param("id");
  const d = await body(
    c,
    z.object({
      price_uzs: z.coerce.number().int().min(0).max(5000000),
    }).strict(),
  );
  await stmt(
    c.env.DB,
    "UPDATE library_books SET price_uzs=?, updated_at=? WHERE id=?",
    d.price_uzs,
    now(),
    bid,
  ).run();
  return c.json({ ok: true, price_uzs: d.price_uzs });
});

// Owner: kitobga yengil WebP muqova yuklash
owner.delete("/library-books/:id/cover", async (c) => {
  const bid = c.req.param("id");
  const b: any = await first(c.env.DB, "SELECT cover_key FROM library_books WHERE id=?", bid);
  if (b?.cover_key) {
    try { await c.env.FILES.delete(String(b.cover_key)); } catch { console.warn("QA09_OWNER_COVER_DELETE"); }
  }
  await stmt(c.env.DB, "UPDATE library_books SET cover_key='', updated_at=? WHERE id=?", now(), bid).run();
  return c.json({ ok: true });
});

owner.post("/library-books/:id/cover", async (c) => {
  const bid = c.req.param("id");
  const fd = await c.req.formData();
  const file = fd.get("file");
  if (!(file instanceof File)) fail("Muqova rasmi tanlanmadi", 400);
  if (file.size > 350 * 1024) fail("Muqova hajmi 350 KB dan oshmasligi kerak", 400);
  if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) fail("Rasm formati noto‘g‘ri", 400);
  const key = `library/covers/${bid}.webp`;
  await c.env.FILES.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type || "image/webp" },
  });
  await stmt(c.env.DB, "UPDATE library_books SET cover_key=?, updated_at=? WHERE id=?", key, now(), bid).run();
  return c.json({ ok: true, cover_key: key });
});

// Owner: kitob buyurtmasini qo‘lda tasdiqlash / rad etish

owner.get("/paid-tests", async (c) => {
  const cards = await rows(
    c.env.DB,
    `SELECT c.id, c.slug, c.title, c.price_uzs, c.market_solves, c.updated_at, c.tenant_id, t.name tenant_name,
      EXISTS(SELECT 1 FROM system_settings es WHERE es.key='education_access:test:'||c.id) education_granted,
      (SELECT COUNT(*) FROM test_card_orders o WHERE o.card_id=c.id AND o.status='paid') sales_count
     FROM cards c
     JOIN tenants t ON t.id=c.tenant_id
     WHERE c.status='active' AND c.group_id IS NULL AND c.settings_json LIKE '%"access_mode":"open"%'
     ORDER BY c.updated_at DESC LIMIT 200`,
  );
  const orders = await rows(
    c.env.DB,
    `SELECT o.*, c.title card_title
     FROM test_card_orders o
     JOIN cards c ON c.id=o.card_id
     ORDER BY o.created_at DESC LIMIT 100`,
  );
  return c.json({ cards, orders });
});

owner.post("/paid-tests/create", async (c) => {
  const p = c.get("principal");
  const d = await body(
    c,
    z.object({
      title: z.string().trim().min(2).max(160),
      category: z.string().trim().min(1).max(120),
      level: z.enum(["", "easy", "medium", "hard"]).optional().default(""),
      question_count: z.coerce.number().int().min(1).max(100).default(15),
      duration_minutes: z.coerce.number().int().min(1).max(240).default(20),
      pass_percent: z.coerce.number().int().min(1).max(100).default(70),
      price_uzs: z.coerce.number().int().min(0).max(5000000).default(0),
      description: z.string().trim().max(500).optional().default(""),
    }).strict(),
  );

  const items = await rows(
    c.env.DB,
    `SELECT id, public_content_json, fingerprint
     FROM store_items
     WHERE status='approved'
       AND COALESCE(NULLIF(TRIM(category), ''), 'Umumiy')=?
       AND (?='' OR level=?)
     ORDER BY published_at DESC
     LIMIT ?`,
    d.category,
    d.level,
    d.level,
    d.question_count,
  );
  if (!items.length) {
    fail("Tanlangan fan/packda tasdiqlangan savollar topilmadi", 404);
  }

  const t = now();
  const tid = "tenant_bilimuz_official";
  await stmt(
    c.env.DB,
    `INSERT OR IGNORE INTO tenants(id, owner_user_id, slug, name, status, quotas_json, created_at)
     VALUES(?, ?, 'bilimuz-official', 'Bilim UZ Rasmiy Bazasi', 'active', '{"questions":50000,"students":50000}', ?)`,
    tid,
    p.userId,
    t,
  ).run();

  const versionIds: string[] = [];
  for (const item of items) {
    const parsed = JSON.parse(item.public_content_json);
    const q = questionSchema.parse(parsed.question);
    const qJson = json(q);
    const fp = item.fingerprint || (await digest(qJson));
    const existing: any = await first(
      c.env.DB,
      "SELECT id, content_version FROM questions WHERE tenant_id=? AND fingerprint=? LIMIT 1",
      tid,
      fp,
    );
    if (existing) {
      const vRow: any = await first(
        c.env.DB,
        "SELECT id FROM question_versions WHERE tenant_id=? AND question_id=? AND version=? LIMIT 1",
        tid,
        existing.id,
        existing.content_version,
      );
      if (vRow) {
        versionIds.push(vRow.id);
        continue;
      }
    }
    const qid = id();
    const vid = id();
    await c.env.DB.batch([
      stmt(
        c.env.DB,
        "INSERT INTO questions(id,tenant_id,title,category,topic,level,kind,content_json,fingerprint,provenance_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        qid,
        tid,
        q.title,
        q.category,
        q.topic,
        q.level,
        q.kind,
        qJson,
        fp,
        json({ store_item_id: item.id }),
        t,
        t,
      ),
      stmt(
        c.env.DB,
        "INSERT INTO question_versions VALUES(?,?,?,?,?,?)",
        vid,
        tid,
        qid,
        1,
        qJson,
        t,
      ),
    ]);
    versionIds.push(vid);
  }

  const cardId = id();
  const slug = "UZ-" + Math.random().toString(36).slice(2, 7).toUpperCase();
  const settingsObj = {
    title: d.title,
    description: d.description || `${d.category} bo‘yicha rasmiy test (${versionIds.length} ta savol)`,
    category: d.category,
    topic: "",
    mode: "manual",
    question_count: versionIds.length,
    mix: { easy: 34, medium: 33, hard: 33 },
    selected_ids: [],
    duration_minutes: d.duration_minutes,
    pass_percent: d.pass_percent,
    shuffle_questions: true,
    shuffle_options: true,
    access_mode: "open",
    pin: "",
    group_id: null,
    max_attempts: 5,
    show_explanations: true,
    reward: "",
  };

  await c.env.DB.batch([
    stmt(
      c.env.DB,
      `INSERT INTO cards(id,tenant_id,slug,title,settings_json,pin_hash,group_id,status,published_version,market_status,price_uzs,created_at,updated_at)
       VALUES(?,?,?,?,?,NULL,NULL,'active',1,'approved',?,?,?)`,
      cardId,
      tid,
      slug,
      d.title,
      json(settingsObj),
      d.price_uzs,
      t,
      t,
    ),
    stmt(
      c.env.DB,
      "INSERT INTO card_releases VALUES(?,?,1,?,?)",
      tid,
      cardId,
      json(settingsObj),
      t,
    ),
    stmt(
      c.env.DB,
      "INSERT INTO card_questions SELECT ?,?,1,json_extract(value,'$.vid'),CAST(key AS INTEGER)+1 FROM json_each(?)",
      tid,
      cardId,
      json(versionIds.map((vid) => ({ vid }))),
    ),
  ]);

  return c.json({ ok: true, id: cardId, slug, question_count: versionIds.length }, 201);
});

// Explicit educational distribution rights; no automatic grants for legacy material.
for (const [path, kind, table] of [["/library-books/:id/education-access", "book", "library_books"], ["/paid-tests/:id/education-access", "test", "cards"]] as const) {
  owner.put(path, async (c) => {
    const principal = c.get("principal");
    if (principal.scope !== "owner") fail("Faqat asosiy Owner ta’lim litsenziyasini tasdiqlaydi", 403);
    const d = await body(c, z.object({ enabled: z.boolean(), publication_rights: z.boolean(), reason: z.string().trim().min(8).max(500) }).strict());
    const target = c.req.param("id");
    const item = await first(c.env.DB, `SELECT * FROM ${table} WHERE id=?`, target);
    if (!item) fail("Kontent topilmadi", 404);
    if (item.tenant_id !== "tenant_bilimuz_official") fail("Faqat rasmiy kontentga ta’lim ruxsati beriladi", 403);
    const revision = d.enabled ? await educationRevision(c.env,kind,item) : null;
    if (d.enabled && (!d.publication_rights || !revision)) fail("Kontent huquqi yoki tasdiqlangan versiyasi yetarli emas", 422);
    const key = educationKey(kind,target);
    await c.env.DB.batch([
      d.enabled
        ? stmt(c.env.DB,"INSERT INTO system_settings(key,value_json) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json",key,json({enabled:true,revision,actor:principal.userId,at:now(),reason:d.reason}))
        : stmt(c.env.DB,"DELETE FROM system_settings WHERE key=?",key),
      stmt(c.env.DB,"INSERT INTO owner_audit_logs VALUES(?,?,?,?,?,?,?)",id(),principal.userId,d.enabled ? "education_grant" : "education_revoke",kind,target,d.reason,now()),
    ]);
    return c.json({ ok:true, enabled:d.enabled });
  });
}

owner.post("/paid-tests/:cardId/pricing", async (c) => {
  const cid = c.req.param("cardId");
  const d = await body(c, z.object({ price_uzs: z.coerce.number().int().min(0).max(5000000) }).strict());
  await stmt(c.env.DB, "UPDATE cards SET price_uzs=?, updated_at=? WHERE id=?", d.price_uzs, now(), cid).run();
  return c.json({ ok: true, price_uzs: d.price_uzs });
});


owner.get("/promo-codes", async (c) => {
  const items = await rows(
    c.env.DB,
    "SELECT * FROM content_promo_codes ORDER BY created_at DESC LIMIT 200",
  );
  return c.json({ items });
});

owner.post("/promo-codes", async (c) => {
  const d = await body(
    c,
    z.object({
      code: z.string().trim().min(3).max(32),
      target_type: z.enum(["all", "book", "test"]).default("all"),
      target_id: z.string().trim().max(80).optional().default(""),
      discount_percent: z.coerce.number().int().min(0).max(100).default(100),
      discount_uzs: z.coerce.number().int().min(0).max(5000000).default(0),
      max_uses: z.coerce.number().int().min(1).max(100000).default(50),
      expires_days: z.coerce.number().int().min(0).max(3650).default(0),
    }).strict(),
  );
  const code = d.code.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (code.length < 3) fail("Promokod faqat harf va raqamlardan iborat bo‘lsin (kamida 3 belgi)", 400);
  const ts = now();
  const expiresAt = d.expires_days > 0 ? ts + d.expires_days * 86400 : 0;
  const pid = id();
  await stmt(
    c.env.DB,
    `INSERT INTO content_promo_codes(id, code, target_type, target_id, discount_percent, discount_uzs, max_uses, used_count, expires_at, status, created_at)
     VALUES(?,?,?,?,?,?,?,0,?,'active',?)`,
    pid,
    code,
    d.target_type,
    d.target_id,
    d.discount_percent,
    d.discount_uzs,
    d.max_uses,
    expiresAt,
    ts,
  ).run();
  return c.json({ ok: true, id: pid, code }, 201);
});

owner.post("/promo-codes/:pid/toggle", async (c) => {
  const pid = c.req.param("pid");
  const cur: any = await first(c.env.DB, "SELECT status FROM content_promo_codes WHERE id=?", pid);
  if (!cur) fail("Promokod topilmadi", 404);
  const next = cur.status === "active" ? "disabled" : "active";
  await stmt(c.env.DB, "UPDATE content_promo_codes SET status=? WHERE id=?", next, pid).run();
  return c.json({ ok: true, status: next });
});

owner.delete("/promo-codes/:pid", async (c) => {
  await stmt(c.env.DB, "DELETE FROM content_promo_codes WHERE id=?", c.req.param("pid")).run();
  return c.json({ ok: true });
});

// Legacy decisions may only reject pending orders. Paid decisions must use the bank ledger.
for (const [path, table] of [["test-orders", "test_card_orders"], ["library-orders", "library_book_orders"]] as const) {
  owner.post(`/${path}/:oid/decision`, async c => {
    const d=await body(c,z.object({status:z.enum(["paid","rejected"])}).strict());
    if (d.status === "paid") fail("Bank tranzaksiyasi bilan Billing bo‘limida tasdiqlang",409);
    const oid=c.req.param("oid");
    const result=await stmt(c.env.DB,`UPDATE ${table} SET status='rejected',tx_note='Owner rad etdi' WHERE id=? AND status='pending'`,oid).run();
    if (result.meta.changes!==1) fail("Buyurtma faol emas",409);
    await audit(c,"billing_reject",table,oid,"To‘lov rad etildi");
    return c.json({ok:true});
  });
}

owner.post("/library-books/:id", async (c) => {
  const d = await body(c, z.object({ decision: z.enum(["approved", "rejected"]) }));
  await stmt(
    c.env.DB,
    "UPDATE library_books SET moderation_status=?, updated_at=? WHERE id=?",
    d.decision,
    now(),
    c.req.param("id"),
  ).run();
  return c.json({ ok: true, moderation_status: d.decision });
});
owner.get("/reports", async (c) =>
  c.json({
    items: await rows(
      c.env.DB,
      "SELECT id,item_id,reason,created_at,status FROM store_reports ORDER BY created_at DESC LIMIT 100",
    ),
  }),
);
owner.post("/reports/:id/resolve", async (c) => {
  const d = await body(
    c,
    z.object({ reason: z.string().min(10).max(1000) }).strict(),
  );
  const r = await first(
    c.env.DB,
    "SELECT id FROM store_reports WHERE id=?",
    c.req.param("id"),
  );
  if (!r) fail("Shikoyat topilmadi", 404);
  await stmt(
    c.env.DB,
    "UPDATE store_reports SET status='resolved' WHERE id=?",
    r.id,
  ).run();
  await audit(c, "report_resolved", "report", r.id, d.reason);
  return c.json({ ok: true });
});
owner.get("/support", async (c) =>
  c.json({
    items: await rows(
      c.env.DB,
      "SELECT id,tenant_id,subject,message,status,reply,created_at FROM support_tickets ORDER BY created_at DESC LIMIT 100",
    ),
  }),
);
owner.post("/support/:id/reply", async (c) => {
  const d = await body(
    c,
    z
      .object({
        reply: z.string().trim().min(3).max(4000),
        status: z.enum(["open", "resolved"]),
      })
      .strict(),
  );
  const r = await first(
    c.env.DB,
    "SELECT id FROM support_tickets WHERE id=?",
    c.req.param("id"),
  );
  if (!r) fail("Murojaat topilmadi", 404);
  await stmt(
    c.env.DB,
    "UPDATE support_tickets SET reply=?,status=? WHERE id=?",
    d.reply,
    d.status,
    r.id,
  ).run();
  await audit(c, "support_reply", "support", r.id, "Murojaatga javob berildi");
  return c.json({ ok: true });
});
owner.get("/settings", async (c) => c.json(await settings(c.env)));
owner.put("/settings", async (c) => {
  const d = await body(
    c,
    z
      .object({
        support_email: z.union([z.email(), z.literal("")]),
        support_telegram: z
          .string()
          .regex(/^(https:\/\/t\.me\/\+?[-A-Za-z0-9_]{5,64})?$/),
        maintenance: z.string().max(500),
        retention_days: z.number().int().min(30).max(730),
        store_enabled: z.boolean().default(true),
        games_enabled: z.boolean().default(true),
        library_enabled: z.boolean().default(true),
        assignments_enabled: z.boolean().default(true),
        journal_enabled: z.boolean().default(true),
        parent_enabled: z.boolean().default(true),
        practice_enabled: z.boolean().default(true),
        apk_enabled: z.boolean().default(true),
        chat_enabled: z.boolean().default(true),
        firebase_db_url: z.string().max(300).optional().default(""),
        billing_card_number: z.string().max(40).optional().default(""),
        billing_card_holder: z.string().max(80).optional().default(""),
        tg_bot_username: z.string().max(80).optional().default(""),
        reason: z.string().min(5).max(1000),
      })
      .strict(),
  );
  const { reason, ...data } = d;
  await c.env.DB.batch([
    stmt(
      c.env.DB,
      "UPDATE system_settings SET value_json=? WHERE key='platform'",
      json(data),
    ),
    stmt(
      c.env.DB,
      "INSERT INTO owner_audit_logs VALUES(?,?,?,?,?,?,?)",
      id(),
      c.get("principal").userId,
      "settings_updated",
      "settings",
      "platform",
      reason,
      now(),
    ),
  ]);
  return c.json({ ok: true });
});
owner.get("/sessions", async (c) =>
  c.json({
    items: await rows(
      c.env.DB,
      "SELECT id_hash,created_at,expires_at,revoked_at FROM sessions WHERE user_id=? AND scope='owner' ORDER BY created_at DESC",
      c.get("principal").userId,
    ),
  }),
);
owner.delete("/sessions/:id", async (c) => {
  await stmt(
    c.env.DB,
    "UPDATE sessions SET revoked_at=? WHERE id_hash=? AND user_id=?",
    now(),
    c.req.param("id"),
    c.get("principal").userId,
  ).run();
  return c.json({ ok: true });
});
owner.get("/backups", async (c) =>
  c.json({
    items: await rows(
      c.env.DB,
      "SELECT id,sha256,created_at,table_counts_json,format_version FROM backup_manifest ORDER BY created_at DESC LIMIT 30",
    ),
  }),
);
owner.post("/backups", async (c) => {
  const d = await body(
    c,
    z.object({ reason: z.string().min(10).max(1000) }).strict(),
  );
  await rate(c, "backup", 2, 3600, c.get("principal").userId);
  const b = await createBackup(c.env);
  await audit(c, "backup_created", "backup", b.id, d.reason);
  return c.json(b, 201);
});
owner.get("/readiness", async (c) =>
  c.json({
    registration_open: c.env.REGISTRATION_OPEN === "true",
    telegram: !!(c.env.TELEGRAM_CLIENT_ID && c.env.TELEGRAM_CLIENT_SECRET),
    email: !!(c.env.RESEND_API_KEY && c.env.EMAIL_FROM),
    turnstile: !!(c.env.TURNSTILE_SECRET && c.env.TURNSTILE_SITE_KEY),
    owner_mfa_key: !!c.env.MFA_ENCRYPTION_KEY,
    backup_key: !!c.env.BACKUP_ENCRYPTION_KEY,
    origin: c.env.APP_ORIGIN,
    environment: c.env.ENVIRONMENT,
  }),
);

// Owner Cosmetic Packs (Banners, Transparent PNG Frames, Avatars, Titles)
owner.get("/shop-items", async (c) => {
  try {
    const items = await rows(
      c.env.DB,
      "SELECT * FROM shop_items_custom ORDER BY created_at DESC LIMIT 200",
    );
    return c.json({ items });
  } catch {
    return c.json({ items: [] });
  }
});

owner.post("/shop-items", async (c) => {
  const fd = await c.req.formData();
  const slot = String(fd.get("slot") || "").trim();
  if (!["banner", "frame", "avatar", "title"].includes(slot)) {
    fail("Tur noto‘g‘ri (banner, frame, avatar, title)", 400);
  }
  const name = String(fd.get("name") || "").trim().slice(0, 80);
  if (name.length < 2) fail("Nomini kiriting", 400);
  const description = String(fd.get("description") || "").trim().slice(0, 200);
  const price = Math.max(0, Math.min(100000, Math.round(Number(fd.get("price") || 0))));
  const rarityRaw = String(fd.get("rarity") || "rare").trim();
  const rarity = ["free", "common", "rare", "epic", "legendary"].includes(rarityRaw) ? rarityRaw : "rare";
  const titleText = String(fd.get("title_text") || "").trim().slice(0, 60);
  let imageUrl = String(fd.get("image_url") || "").trim().slice(0, 500);
  let imageKey = "";

  const file = fd.get("file");
  const itemId = "pack_" + id().slice(0, 12);

  if (file && typeof file !== "string" && file.size > 0) {
    if (file.size > 2 * 1024 * 1024) {
      fail("Fayl hajmi 2 MB dan oshmasligi kerak (WebP/PNG tavsiya etiladi)", 400);
    }
    const mime = file.type || "image/png";
    const ext =
      mime.includes("webp") ? "webp" :
      mime.includes("gif") ? "gif" :
      mime.includes("svg") ? "svg" :
      mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png";
    imageKey = `cosmetics/${itemId}.${ext}`;
    await c.env.FILES.put(imageKey, await file.arrayBuffer(), {
      httpMetadata: { contentType: mime },
    });
    imageUrl = `/api/v2/media/${imageKey}`;
  }

  await stmt(
    c.env.DB,
    `INSERT INTO shop_items_custom
      (id, slot, name, description, price, rarity, image_key, image_url, title_text, active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    itemId,
    slot,
    name,
    description,
    price,
    rarity,
    imageKey,
    imageUrl,
    titleText,
    now(),
  ).run();

  return c.json({ ok: true, id: itemId, image_url: imageUrl });
});

owner.delete("/shop-items/:id", async (c) => {
  const itemId = c.req.param("id");
  const row = await first(c.env.DB, "SELECT image_key FROM shop_items_custom WHERE id=?", itemId);
  if (!row) fail("Pack topilmadi", 404);
  if (row.image_key) {
    try { await c.env.FILES.delete(row.image_key); } catch { console.warn("QA09_OWNER_SHOP_IMAGE_DELETE"); }
  }
  await stmt(c.env.DB, "DELETE FROM shop_items_custom WHERE id=?", itemId).run();
  return c.json({ ok: true });
});
