import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "./types";
import { audit, body, equal, fail, first, id, now, rate, rows, settings, stmt } from "./core";

import { availableAmount, insertOrder, matchPayment, planUpsert, redeemProductKey, settleOrder } from "./billing-integrity";

import { getEffectivePlan, getTeacherPlan, getTeacherPlans } from "./plan-engine";
import { CONFIGURABLE_TEACHER_FEATURES, normalizeDisabledFeatures, teacherFeatureAllowed } from "../../packages/shared/teacher-plans";
import { financeOverview, teacherContentOverview } from "./business-overview";
export { getEffectivePlan } from "./plan-engine";

export const billingTeacher = new Hono<AppEnv>();
export const billingOwner = new Hono<AppEnv>();
export const billingWebhook = new Hono<AppEnv>();

export const LEARNER_PLANS = {
  free: {
    id: "free",
    name: "Bepul",
    price: 0,
  },
  learner_books: {
    id: "learner_books",
    name: "Kitobxon Plus",
    price: 29000,
  },
  learner_pro: {
    id: "learner_pro",
    name: "Abituriyent Pro",
    price: 59000,
  },
} as const;

export type LearnerPlanId = keyof typeof LEARNER_PLANS;

export async function getEffectiveLearnerPlan(db: D1Database, userId: string) {
  try {
    const row: any = await first(db, "SELECT * FROM learner_plans WHERE user_id=?", userId);
    const ts = now();
    if (row && row.plan !== "free" && (Number(row.expires_at) === 0 || Number(row.expires_at) > ts)) {
      const lp = LEARNER_PLANS[row.plan as LearnerPlanId] || LEARNER_PLANS.free;
      return { ...lp, expires_at: Number(row.expires_at || 0), note: String(row.note || "") };
    }
  } catch { console.warn("QA09_LEARNER_PLAN_READ"); }
  return { ...LEARNER_PLANS.free, expires_at: 0, note: "" };
}

export async function activateLearnerPlan(
  db: D1Database,
  userId: string,
  plan: "free" | "learner_books" | "learner_pro",
  days: number,
  note = "",
) {
  const ts = now();
  if (plan === "free" || days <= 0) {
    await stmt(
      db,
      `INSERT INTO learner_plans(user_id, plan, expires_at, note, updated_at)
       VALUES(?, 'free', 0, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET plan='free', expires_at=0, note=excluded.note, updated_at=excluded.updated_at`,
      userId,
      note,
      ts,
    ).run();
    return 0;
  }
  const row = await first(db, planUpsert("learner_plans", "user_id", "SELECT ?,?,?,?,? WHERE 1") + " RETURNING expires_at", userId, plan, ts+days*86400, note, ts);
  return Number(row?.expires_at);
}


export async function pickUniqueAmount(
  db: D1Database,
  baseAmount: number,
  ts: number,
): Promise<number> {
  return availableAmount(db, baseAmount, ts);
}

export async function activateTenantPlan(
  db: D1Database,
  tenantId: string,
  plan: "free" | "pro" | "center",
  days: number,
  note = "",
) {
  const ts = now();
  if (plan === "free" || days <= 0) {
    await stmt(
      db,
      `INSERT INTO tenant_plans(tenant_id, plan, expires_at, note, updated_at)
       VALUES(?, 'free', 0, ?, ?)
       ON CONFLICT(tenant_id) DO UPDATE SET plan='free', expires_at=0, note=excluded.note, updated_at=excluded.updated_at`,
      tenantId,
      note,
      ts,
    ).run();
    return 0;
  }
  const row = await first(db, planUpsert("tenant_plans", "tenant_id", "SELECT ?,?,?,?,? WHERE 1") + " RETURNING expires_at", tenantId, plan, ts+days*86400, note, ts);
  return Number(row?.expires_at);
}

// ============================================================================
// TEACHER ROUTES (/api/v2/teacher/billing/*)
// ============================================================================
billingTeacher.get("/status", async (c) => {
  const p = c.get("principal");
  const tenantId = p.tenantId!;
  const s = await settings(c.env);
  const plan = await getEffectivePlan(c.env.DB, tenantId);

  const counts = await first(
    c.env.DB,
    `SELECT
       (SELECT COUNT(*) FROM groups WHERE tenant_id=?) groups_count,
       (SELECT COUNT(*) FROM students WHERE tenant_id=? AND status='active') students_count,
       (SELECT COUNT(*) FROM questions WHERE tenant_id=?) questions_count`,
    tenantId,
    tenantId,
    tenantId,
  );

  let orders: any[] = [];
  try {
    orders = await rows(
      c.env.DB,
      `SELECT id, plan, months, base_amount, unique_amount, status, receipt_key, tx_note, created_at, expires_at, paid_at
       FROM billing_orders WHERE tenant_id=? ORDER BY created_at DESC LIMIT 20`,
      tenantId,
    );
  } catch { console.warn("QA09_BILLING_ORDER_LIST"); }

  return c.json({
    plan,
    plans: await getTeacherPlans(c.env.DB),
    usage: {
      groups: Number(counts?.groups_count || 0),
      students: Number(counts?.students_count || 0),
      questions: Number(counts?.questions_count || 0),
    },
    card: {
      number: String(s.billing_card_number || "").trim(),
      holder: String(s.billing_card_holder || "").trim(),
    },
    orders,
  });
});

billingTeacher.post("/create-order", async (c) => {
  const p = c.get("principal");
  const tenantId = p.tenantId!;
  await rate(c,"teacher-billing-create",20,60,p.userId);
  const d = await body(
    c,
    z.object({
      plan: z.enum(["pro", "center"]),
      months: z.number().int().min(1).max(12).default(1),
    }).strict(),
  );

  const s = await settings(c.env);
  if (!String(s.billing_card_number || "").trim()) {
    fail("To‘lov kartasi hali Owner tomonidan kiritilmagan", 400);
  }

  const ts = now();
  const baseAmount = (await getTeacherPlan(c.env.DB, d.plan)).price * d.months;

  const uniqueAmount = await pickUniqueAmount(c.env.DB, baseAmount, ts);

  const orderId = "ord_" + id();
  const expiresAt = ts + 1800; // 30 minutes

  await insertOrder(
    c.env.DB, "billing_orders", orderId,
    `INSERT INTO billing_orders
      (id, tenant_id, user_id, plan, months, base_amount, unique_amount, status, receipt_key, tx_note, created_at, expires_at, paid_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '', '', ?, ?, NULL)`,
    [orderId,
    tenantId,
    p.userId,
    d.plan,
    d.months,
    baseAmount,
    uniqueAmount,
    ts,
    expiresAt], uniqueAmount, ts,
  );

  return c.json({
    id: orderId,
    plan: d.plan,
    months: d.months,
    base_amount: baseAmount,
    unique_amount: uniqueAmount,
    expires_at: expiresAt,
  });
});

billingTeacher.post("/upload-receipt/:orderId", async (c) => {
  const p = c.get("principal");
  const orderId = c.req.param("orderId");
  const ord = await first(
    c.env.DB,
    "SELECT * FROM billing_orders WHERE id=? AND tenant_id=?",
    orderId,
    p.tenantId!,
  );
  if (!ord) fail("Buyurtma topilmadi", 404);
  if (ord.status !== "pending") fail("Buyurtma faol emas", 409);

  const fd = await c.req.formData();
  const file = fd.get("file");
  const note = String(fd.get("note") || "").trim().slice(0, 200);
  if (!file || typeof file === "string" || file.size === 0) {
    fail("Chek rasmini tanlang", 400);
  }
  if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) fail("Rasm formati noto‘g‘ri", 400);
  if (file.size > 480 * 1024) {
    fail("Rasm hajmi 480 KB dan kichik bo‘lishi kerak", 400);
  }
  const key = `receipts/${orderId}-${id()}.webp`;
  await c.env.FILES.put(key, await file.arrayBuffer(), {
    httpMetadata: { contentType: file.type || "image/webp" },
  });
  const updated = await stmt(
    c.env.DB,
    "UPDATE billing_orders SET receipt_key=?, tx_note=? WHERE id=? AND tenant_id=? AND status='pending'",
    key,
    note,
    orderId, p.tenantId!,
  ).run();
  if (updated.meta.changes!==1) { await c.env.FILES.delete(key); fail("Buyurtma holati o‘zgargan",409); }
  return c.json({ ok: true, receipt_url: "/api/v2/media/" + key });
});

// ============================================================================
// OWNER ROUTES (/api/v2/owner/billing/*)
// ============================================================================
billingOwner.get("/plans", async (c) => c.json({ plans: await getTeacherPlans(c.env.DB), can_edit: c.get("principal").scope === "owner" }));

billingOwner.put("/plans/:plan", async (c) => {
  // Billing delegates may reconcile payments, but only the MFA Owner may change global prices.
  const principal = c.get("principal");
  if (principal.scope !== "owner") fail("Faqat asosiy Owner tariflarni o‘zgartirishi mumkin", 403);
  const planId = z.enum(["free", "pro", "center"]).parse(c.req.param("plan"));
  const d = await body(c, z.object({
    revision: z.string().min(1).max(64),
    price: z.number().int().min(0).max(10000000),
    max_groups: z.number().int().min(1).max(1000),
    max_students: z.number().int().min(1).max(50000),
    max_questions: z.number().int().min(1).max(250000),
    reason: z.string().trim().min(3).max(300),
    disabled_features: z.array(z.enum(CONFIGURABLE_TEACHER_FEATURES)).max(CONFIGURABLE_TEACHER_FEATURES.length).optional(),
  }).strict());
  if (planId === "free" ? d.price !== 0 : d.price < 1000) fail("Tarif narxi noto‘g‘ri", 422);
  const before = await getTeacherPlan(c.env.DB, planId);
  if (before.revision !== d.revision) fail("Tarif o‘zgargan. Sahifani yangilang", 409);
  const { reason, revision: expected, disabled_features: requested, ...values } = d;
  // Old clients sending only price/limits must not reset feature settings.
  if (requested && (new Set(requested).size !== requested.length || requested.some(f => !teacherFeatureAllowed(planId, f)))) fail("Tarif funksiyalari noto‘g‘ri", 422);
  const next = { ...values, disabled_features: requested === undefined ? before.disabled_features : normalizeDisabledFeatures(planId, requested), revision: id() };
  const key = "teacher_plan:" + planId;
  // Compare-and-swap and audit in the same D1 batch; a stale write cannot create an audit row.
  const result = await c.env.DB.batch([
    stmt(c.env.DB, `INSERT INTO system_settings(key,value_json)
      SELECT ?,? WHERE ?='default' OR EXISTS(SELECT 1 FROM system_settings WHERE key=? AND json_extract(value_json,'$.revision')=?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json
      WHERE json_extract(system_settings.value_json,'$.revision')=?`,
      key, JSON.stringify(next), expected, key, expected, expected),
    stmt(c.env.DB, `INSERT INTO owner_audit_logs
      SELECT ?,?,'teacher_plan_update','teacher_plan',?,?,? WHERE changes()=1`,
      id(), principal.userId, planId, JSON.stringify({ reason, before, after: next }), now()),
  ]);
  if (result[0].meta.changes !== 1) fail("Tarif o‘zgargan. Sahifani yangilang", 409);
  return c.json({ ok: true, plan: { ...before, ...next } });
});

billingOwner.get("/overview", async (c) => {
  await rate(c, "owner-business-overview", 30, 60, c.get("principal").userId);
  const days = Number(c.req.query("days") || "30");
  if (![7,30,90].includes(days)) fail("Davr 7, 30 yoki 90 kun bo‘lishi kerak",422);
  return c.json(await financeOverview(c.env.DB,days,now()));
});

billingTeacher.get("/content-overview", async (c) => {
  const principal = c.get("principal");
  await rate(c,"teacher-content-overview",30,60,principal.userId);
  const days = Number(c.req.query("days") || "30");
  if (![7,30,90].includes(days)) fail("Davr 7, 30 yoki 90 kun bo‘lishi kerak",422);
  if (!principal.tenantId) fail("Workspace topilmadi",403);
  return c.json(await teacherContentOverview(c.env.DB,principal.tenantId,days,now()));
});

billingOwner.get("/orders", async (c) => {
  try {
    const orders = await rows(
      c.env.DB,
      `SELECT o.*, t.name AS tenant_name, u.display_name AS teacher_name,
              tp.plan AS current_plan, tp.expires_at AS current_expires_at
       FROM billing_orders o
       JOIN tenants t ON t.id = o.tenant_id
       LEFT JOIN users u ON u.id = o.user_id
       LEFT JOIN tenant_plans tp ON tp.tenant_id = o.tenant_id
       ORDER BY CASE WHEN o.status='pending' THEN 0 ELSE 1 END, o.created_at DESC
       LIMIT 100`,
    );
    const activePlans = await rows(
      c.env.DB,
      `SELECT tp.*, t.name AS tenant_name
       FROM tenant_plans tp
       JOIN tenants t ON t.id = tp.tenant_id
       WHERE tp.plan != 'free'
       ORDER BY tp.expires_at DESC LIMIT 100`,
    );
    const contentOrders = await rows(c.env.DB,`SELECT * FROM (
      SELECT o.id,'book' kind,b.title label,o.unique_amount,o.status,o.created_at,o.expires_at FROM library_book_orders o JOIN library_books b ON b.id=o.book_id WHERE o.status='pending'
      UNION ALL SELECT o.id,'test',o.card_slug,o.unique_amount,o.status,o.created_at,o.expires_at FROM test_card_orders o WHERE o.status='pending'
      UNION ALL SELECT o.id,'learner',o.plan,o.unique_amount,o.status,o.created_at,o.expires_at FROM learner_billing_orders o WHERE o.status='pending'
      ) ORDER BY created_at DESC LIMIT 100`);
    return c.json({ orders, active_plans: activePlans, content_orders:contentOrders });
  } catch {
    return c.json({ orders: [], active_plans: [] });
  }
});

const paymentSchema=z.object({transaction_id:z.string().trim().min(8).max(200),occurred_at:z.number().int().positive(),amount:z.number().int().positive().max(100000000)}).strict();

billingOwner.post("/orders/:id/approve", async (c) => {
  const orderId = c.req.param("id");
  const ord = await first(c.env.DB, "SELECT * FROM billing_orders WHERE id=?", orderId);
  if (!ord) fail("Buyurtma topilmadi", 404);
  if (ord.status === "paid") return c.json({ ok: true, already_paid: true });

  if (ord.status !== "pending") fail("Buyurtma faol emas", 409);
  const d=await body(c,paymentSchema);
  if (Number(ord.unique_amount)!==d.amount || d.occurred_at>now()) fail("Tranzaksiya mos emas",409);
  const settled = await settleOrder(c.env.DB,"billing_orders",orderId,{transactionId:d.transaction_id,occurredAt:d.occurred_at,amount:d.amount,manual:true});
  if (!settled) {
    const current = await first(c.env.DB,"SELECT status FROM billing_orders WHERE id=?",orderId);
    if (current?.status === "paid") return c.json({ok:true,already_paid:true});
    fail("Buyurtma holati o‘zgargan",409);
  }
  await audit(c,"billing_approve","billing_order",orderId,"To‘lov tasdiqlandi");
  const plan = await getEffectivePlan(c.env.DB,ord.tenant_id);
  return c.json({ok:true,expires_at:plan.expires_at});
});

billingOwner.post("/orders/:id/reject", async (c) => {
  const orderId = c.req.param("id");
  const rejected = await stmt(
    c.env.DB,
    "UPDATE billing_orders SET status='rejected' WHERE id=? AND status='pending'",
    orderId,
  ).run();
  if (rejected.meta.changes!==1) fail("Buyurtma faol emas",409);
  await audit(c, "billing_reject", "billing_order", orderId, "To‘lov rad etildi");
  return c.json({ ok: true });
});

billingOwner.post("/grant", async (c) => {
  const d = await body(
    c,
    z.object({
      tenant_id: z.string().min(3).max(80),
      plan: z.enum(["free", "pro", "center"]),
      days: z.number().int().min(0).max(3650),
      note: z.string().max(200).default("Owner bergan"),
    }).strict(),
  );
  const exp = await activateTenantPlan(c.env.DB, d.tenant_id, d.plan, d.days, d.note);
  await audit(c, "billing_grant", "tenant", d.tenant_id, `${d.plan} (${d.days} kun): ${d.note}`);
  return c.json({ ok: true, expires_at: exp });
});

// Manual reconciliation only after the operator verifies the bank transaction independently.
billingOwner.post("/reconcile/:kind/:id", async c => {
  const kind = c.req.param("kind");
  const table = kind === "book" ? "library_book_orders" : kind === "test" ? "test_card_orders" : kind === "learner" ? "learner_billing_orders" : null;
  if (!table) fail("Buyurtma turi noto‘g‘ri",404);
  const orderId=c.req.param("id");
  const d=await body(c,paymentSchema);
  // Manual reconciliation also uses the same bank event ledger; no amount-only confirmation.
  const order=await first(c.env.DB,`SELECT id,unique_amount,status FROM ${table} WHERE id=?`,orderId);
  if (!order) fail("Buyurtma topilmadi",404);
  if (Number(order.unique_amount)!==d.amount || d.occurred_at>now()) fail("Tranzaksiya mos emas",409);
  const settled=await settleOrder(c.env.DB,table,orderId,{transactionId:d.transaction_id,occurredAt:d.occurred_at,amount:d.amount,manual:true});
  if (!settled) fail("Tranzaksiya yoki buyurtma holatini tekshiring",409);
  await audit(c,"billing_reconcile",table,orderId,"Bank tranzaksiyasi tasdiqlandi");
  return c.json({ok:true});
});

// ============================================================================
// AUTO-WEBHOOK (/api/v2/billing/auto-webhook) — called by Telegram Userbot / SMS
// ============================================================================
billingWebhook.post("/auto-webhook", async (c) => {
  const secret = String(c.env.BILLING_WEBHOOK_SECRET || "").trim();
  const got = String(c.req.header("x-webhook-secret") || "").trim();
  if (!secret || !await equal(got,secret)) fail("Webhook kaliti noto‘g‘ri",403);
  const d = await body(c,z.object({
    amount:z.number().int().min(1).max(100000000),
    source:z.string().max(80).default("telegram_bot"),
    raw_text:z.string().max(500).default(""),
    transaction_id:z.string().trim().min(8).max(200).optional(),
    occurred_at:z.number().int().positive().optional(),
  }).strict());
  if (!d.transaction_id || !d.occurred_at) return c.json({ok:false,matched:false,manual_review:true,message:"Bank tranzaksiya ID va vaqti zarur"},409);
  const ts=now();
  if (d.occurred_at>ts || d.occurred_at<ts-1800) fail("Tranzaksiya vaqti mos emas",409);
  return c.json(await matchPayment(c.env.DB,{transactionId:d.transaction_id,occurredAt:d.occurred_at,amount:d.amount}));
});

// Teacher redeems a Product Key from Owner (/api/v2/teacher/billing/redeem-key)
billingTeacher.post("/redeem-key", async (c) => {
  const p = c.get("principal");
  const d = await body(
    c,
    z.object({ code: z.string().trim().min(4).max(40) }).strict(),
  );
  await rate(c,"billing-redeem",10,60,p.userId);
  const cleanCode = d.code.toUpperCase().replace(/\s+/g, "");
  const keyRow = await first(
    c.env.DB,
    "SELECT * FROM billing_keys WHERE UPPER(code)=?",
    cleanCode,
  );
  if (!keyRow) fail("Bunday Product Key topilmadi", 404);
  if (Number(keyRow.used_count || 0) >= Number(keyRow.max_uses || 1)) {
    fail("Bu Product Key limiti tugagan", 400);
  }

  const nextExp = await redeemProductKey(c.env.DB,p.tenantId!,keyRow.id);
  await audit(c, "billing_redeem_key", "billing_key", keyRow.id, `${keyRow.plan} (${keyRow.days} kun)`);
  return c.json({ ok: true, plan: keyRow.plan, days: keyRow.days, expires_at: nextExp });
});

// Owner creates, lists, and deletes Product Keys (/api/v2/owner/billing/keys)
billingOwner.get("/keys", async (c) => {
  try {
    const items = await rows(
      c.env.DB,
      "SELECT * FROM billing_keys ORDER BY created_at DESC LIMIT 100",
    );
    return c.json({ items });
  } catch {
    return c.json({ items: [] });
  }
});

billingOwner.post("/keys", async (c) => {
  const d = await body(
    c,
    z.object({
      plan: z.enum(["pro", "center"]),
      days: z.number().int().min(1).max(3650).default(30),
      max_uses: z.number().int().min(1).max(500).default(1),
      note: z.string().max(120).default(""),
    }).strict(),
  );
  const prefix = d.plan === "center" ? "CTR" : "PRO";
  const rand = id().replace(/[^A-Za-z0-9]/g, "").slice(0, 8).toUpperCase();
  const code = `${prefix}-${d.days}D-${rand}`;
  const keyId = "key_" + id().slice(0, 12);
  await stmt(
    c.env.DB,
    `INSERT INTO billing_keys (id, code, plan, days, max_uses, used_count, note, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    keyId,
    code,
    d.plan,
    d.days,
    d.max_uses,
    d.note,
    now(),
  ).run();
  return c.json({ ok: true, id: keyId, code });
});

billingOwner.delete("/keys/:id", async (c) => {
  await stmt(c.env.DB, "DELETE FROM billing_keys WHERE id=?", c.req.param("id")).run();
  return c.json({ ok: true });
});
