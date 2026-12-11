import { digest, fail, first, id, now, rows, stmt } from "./core";
import type { Row } from "./types";

export const ORDER_TABLES = ["billing_orders", "library_book_orders", "test_card_orders", "learner_billing_orders"] as const;
export type OrderTable = typeof ORDER_TABLES[number];
const amountMatches = ORDER_TABLES.map(t => `SELECT id FROM ${t} WHERE status='pending' AND unique_amount=? AND expires_at>=?`).join(" UNION ALL ");
const activeAmounts = ORDER_TABLES.map(t => `SELECT unique_amount FROM ${t} WHERE status='pending' AND expires_at>=?`).join(" UNION ALL ");
export async function availableAmount(db: D1Database, base: number, ts: number) {
  if (!Number.isSafeInteger(base) || base <= 0) fail("To‘lov summasi noto‘g‘ri", 400);
  const used = new Set((await rows(db, activeAmounts, ...ORDER_TABLES.map(() => ts))).map(r => Number(r.unique_amount)));
  const start = crypto.getRandomValues(new Uint32Array(1))[0] % 880;
  for (let i = 0; i < 880; i++) {
    const n = base + 101 + (start + i) % 880;
    if (!used.has(n)) return n;
  }
  fail("Bo‘sh to‘lov summasi qolmadi. Keyinroq urinib ko‘ring", 409);
}

// SQL and table are internal constants, never request parameters. D1 batch is atomic.
export async function insertOrder(db: D1Database, table: OrderTable, orderId: string,
  sql: string, args: unknown[], amount: number, ts: number, promo?: Row) {
  const guards: string[] = [];
  const params: unknown[] = [];
  if (amount > 0) {
    guards.push(`NOT EXISTS (${amountMatches})`);
    params.push(...ORDER_TABLES.flatMap(() => [amount, ts]));
  } else if (amount !== 0 || !promo) fail("To‘lov summasi noto‘g‘ri", 400);
  if (promo) {
    guards.push(`EXISTS(SELECT 1 FROM content_promo_codes WHERE id=? AND code=? AND status='active'
      AND used_count<max_uses AND (expires_at=0 OR expires_at>=?) AND target_type=? AND target_id=?
      AND discount_percent=? AND discount_uzs=?)`);
    params.push(promo.id, promo.code, ts, promo.target_type, promo.target_id, promo.discount_percent, promo.discount_uzs);
  }
  const select = sql.replace(/\bVALUES\s*\(([\s\S]+)\)\s*$/i, "SELECT $1");
  if (select === sql) throw Error("Invalid order insert template");
  const statements = [stmt(db, `${select} WHERE ${guards.join(" AND ")}`, ...args, ...params)];
  if (promo) statements.push(stmt(db, `UPDATE content_promo_codes SET used_count=used_count+1
    WHERE id=? AND EXISTS(SELECT 1 FROM ${table} WHERE id=?)`, promo.id, orderId));
  const result = await db.batch(statements);
  if (result[0].meta.changes !== 1) fail("Buyurtma yoki promokod band. Qayta urinib ko‘ring", 409);
}

// Preserve same-plan permanent subscriptions and serialize all extensions in SQL.
export function planUpsert(table: "tenant_plans" | "learner_plans", ownerColumn: "tenant_id" | "user_id", select: string) {
  return `INSERT INTO ${table}(${ownerColumn},plan,expires_at,note,updated_at) ${select}
    ON CONFLICT(${ownerColumn}) DO UPDATE SET
    plan=excluded.plan,
    expires_at=CASE WHEN ${table}.plan=excluded.plan AND ${table}.expires_at=0 THEN 0
      WHEN ${table}.plan=excluded.plan AND ${table}.expires_at>excluded.updated_at
        THEN ${table}.expires_at+excluded.expires_at-excluded.updated_at ELSE excluded.expires_at END,
    note=excluded.note,updated_at=excluded.updated_at`;
}

export async function redeemProductKey(db: D1Database, tenantId: string, keyId: string) {
  const ts = now();
  const guard = "id=? AND used_count<max_uses AND days BETWEEN 1 AND 3650";
  const result = await db.batch([
    stmt(db, planUpsert("tenant_plans", "tenant_id", `SELECT ?,plan,?+days*86400,'Product Key',? FROM billing_keys WHERE ${guard}`), tenantId, ts, ts, keyId),
    stmt(db, `UPDATE billing_keys SET used_count=used_count+1 WHERE ${guard}`, keyId),
  ]);
  if (result[1].meta.changes !== 1) fail("Product Key limiti tugagan", 409);
  return Number((await first(db,"SELECT expires_at FROM tenant_plans WHERE tenant_id=?",tenantId))?.expires_at);
}

type Payment = { transactionId: string; occurredAt: number; amount: number; manual?: boolean };
export async function settleOrder(db: D1Database, table: OrderTable, orderId: string, payment: Payment) {
  const ts = now();
  if (!payment || !payment.transactionId.trim() || !Number.isSafeInteger(payment.amount) || payment.amount<=0 || !Number.isSafeInteger(payment.occurredAt) || payment.occurredAt<=0 || payment.occurredAt>ts) fail("Bank tranzaksiyasi noto‘g‘ri",409);
  const eventKey = "billing-payment:" + await digest(payment.transactionId.trim());
  // The reserved settings namespace is backed up with system_settings; never contains raw bank text.
  const note = "Bank: " + eventKey.slice(-64) + ":" + id();
  const isPlan = table === "billing_orders" || table === "learner_billing_orders";
  const guard = `id=? AND status='pending'${isPlan ? " AND months BETWEEN 1 AND 12" : ""}` +
    ` AND unique_amount=? AND created_at<=? AND expires_at>=? AND NOT EXISTS(SELECT 1 FROM system_settings WHERE key=?)` + (payment.manual ? "" : ` AND expires_at>=? AND (SELECT COUNT(*) FROM (${amountMatches}))=1`);
  const params = [orderId,payment.amount,payment.occurredAt,payment.occurredAt,eventKey,...(payment.manual ? [] : [ts,...ORDER_TABLES.flatMap(() => [payment.amount,ts])])];
  const statements: D1PreparedStatement[] = [];
  if (isPlan) {
    const ownerColumn = table === "billing_orders" ? "tenant_id" : "user_id";
    const plans = table === "billing_orders" ? "tenant_plans" : "learner_plans";
    statements.push(stmt(db,planUpsert(plans,ownerColumn,`SELECT ${ownerColumn},plan,?+months*30*86400,?,? FROM ${table} WHERE ${guard}`),ts,note,ts,...params));
  }
  const updateIndex = statements.length;
  statements.push(stmt(db,`UPDATE ${table} SET status='paid',paid_at=?,tx_note=? WHERE ${guard}`,ts,note,...params));
  statements.push(stmt(db,`INSERT INTO system_settings(key,value_json)
    SELECT ?,? WHERE EXISTS(SELECT 1 FROM ${table} WHERE id=? AND status='paid' AND tx_note=?)`,
    eventKey,JSON.stringify({table,order_id:orderId,amount:payment.amount,occurred_at:payment.occurredAt,settled_at:ts}),orderId,note));
  const result = await db.batch(statements);
  return result[updateIndex].meta.changes === 1;
}

export async function matchPayment(db: D1Database, payment: Payment) {
  const ts = now();
  const eventKey = "billing-payment:" + await digest(payment.transactionId.trim());
  if (await first(db,"SELECT key FROM system_settings WHERE key=?",eventKey)) return {ok:true,matched:false,duplicate:true};
  const matches = await rows(db,ORDER_TABLES.map(t => `SELECT '${t}' AS kind,id FROM ${t} WHERE status='pending' AND unique_amount=? AND expires_at>=?`).join(" UNION ALL "),...ORDER_TABLES.flatMap(() => [payment.amount,ts]));
  if (matches.length !== 1) return {ok:false,matched:false,ambiguous:matches.length>1};
  const table = matches[0].kind as OrderTable;
  const orderId = String(matches[0].id);
  const settled = await settleOrder(db,table,orderId,payment);
  return {ok:settled,matched:settled,order_id:settled?orderId:undefined,type:settled?({billing_orders:"teacher_plan",learner_billing_orders:"learner_plan",library_book_orders:"book_order",test_card_orders:"test_order"}[table]):undefined};
}
