import type { Bindings, Principal, Row } from "./types";
import { first } from "./core";
import { getEffectiveLearnerPlan } from "./billing";
import { hasTeacherFeature } from "./plan-engine";

export async function canReadPaidContent(
  env: Bindings, p: Principal, kind: "book" | "test", item: Row,
): Promise<boolean> {
  if (p.scope === "owner" || (kind === "book" && p.tenantId && p.tenantId === item.tenant_id) || Number(item.price_uzs || 0) <= 0) return true;
  const lp = await getEffectiveLearnerPlan(env.DB, p.userId);
  if (lp.id === "learner_pro" || (kind === "book" && lp.id === "learner_books")) return true;
  if (p.tenantId && await hasTeacherFeature(env.DB, p.tenantId, "premium_content")) return true;
  const sql = kind === "book"
    ? "SELECT id FROM library_book_orders WHERE book_id=? AND user_id=? AND status='paid' LIMIT 1"
    : "SELECT id FROM test_card_orders WHERE card_id=? AND user_id=? AND status='paid' LIMIT 1";
  return Boolean(await first(env.DB, sql, item.id, p.userId));
}
