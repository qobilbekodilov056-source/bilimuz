import { first, rows } from "./core";
import { ORDER_TABLES } from "./billing-integrity";

// All identifiers are fixed internal constants. No customer identity or transaction IDs leave these aggregates.
export async function financeOverview(db: D1Database, days: number, ts: number) {
  const since = ts - days * 86400;
  const orders = await rows(db, ORDER_TABLES.map(table => `SELECT '${table}' AS kind,
    COUNT(CASE WHEN status='paid' AND paid_at BETWEEN ? AND ? THEN 1 END) AS paid_count,
    COALESCE(SUM(CASE WHEN status='paid' AND paid_at BETWEEN ? AND ? THEN unique_amount ELSE 0 END),0) AS paid_amount,
    COUNT(CASE WHEN status='paid' AND paid_at BETWEEN ? AND ? AND unique_amount=0 THEN 1 END) AS free_count,
    COUNT(CASE WHEN status='pending' AND expires_at>=? THEN 1 END) AS pending_count,
    COALESCE(SUM(CASE WHEN status='pending' AND expires_at>=? THEN unique_amount ELSE 0 END),0) AS pending_amount,
    COUNT(CASE WHEN created_at BETWEEN ? AND ? AND (status='expired' OR (status='pending' AND expires_at<?)) THEN 1 END) AS expired_count,
    COUNT(CASE WHEN created_at BETWEEN ? AND ? AND status='rejected' THEN 1 END) AS rejected_count
    FROM ${table}`).join(" UNION ALL "), ...ORDER_TABLES.flatMap(() => [since,ts,since,ts,since,ts,ts,ts,since,ts,ts,since,ts]));
  // Existing settlement records survive independent of some deleted order rows. Report separately,
  // not as extra revenue. A settled_at period is not the bank's own transaction date.
  const settlement = await rows(db, `WITH events AS (
    SELECT CASE WHEN json_valid(value_json) THEN value_json ELSE '{}' END AS j FROM system_settings WHERE key LIKE 'billing-payment:%'
  ) SELECT json_extract(j,'$.table') kind,COUNT(*) AS event_count,COALESCE(SUM(json_extract(j,'$.amount')),0) AS event_amount
    FROM events WHERE json_extract(j,'$.table') IN ('billing_orders','library_book_orders','test_card_orders','learner_billing_orders')
    AND json_type(j,'$.amount')='integer' AND json_extract(j,'$.amount')>0
    AND json_type(j,'$.settled_at')='integer' AND json_extract(j,'$.settled_at') BETWEEN ? AND ? GROUP BY kind`,since,ts);
  const workspaces = await rows(db, `SELECT e.plan,e.source,COUNT(*) total FROM tenant_effective_limits e JOIN tenants t ON t.id=e.tenant_id
    WHERE t.status='active' AND t.id<>'tenant_bilimuz_official' GROUP BY e.plan,e.source ORDER BY e.plan,e.source`);
  const promos = await first(db, `SELECT COUNT(*) total,COALESCE(SUM(used_count),0) used,
    COUNT(CASE WHEN status='active' AND used_count<max_uses AND (expires_at=0 OR expires_at>=?) THEN 1 END) usable FROM content_promo_codes`,ts);
  return {days,since,as_of:ts,orders,settlement,workspaces,promos};
}

export async function teacherContentOverview(db: D1Database, tenantId: string, days: number, ts: number) {
  const since=ts-days*86400;
  const submissions=await rows(db,`SELECT moderation_status AS status,COUNT(*) total FROM store_submissions WHERE tenant_id=? GROUP BY moderation_status ORDER BY moderation_status`,tenantId);
  const tests=await first(db,`SELECT COUNT(*) total,COUNT(CASE WHEN status='active' AND market_status='approved' AND published_version>0 AND group_id IS NULL AND CASE WHEN json_valid(settings_json) THEN json_extract(settings_json,'$.access_mode')='open' ELSE 0 END THEN 1 END) published FROM cards WHERE tenant_id=?`,tenantId);
  const books=await first(db,`SELECT COUNT(*) total,COUNT(CASE WHEN published=1 AND moderation_status='approved' THEN 1 END) published FROM library_books WHERE tenant_id=?`,tenantId);
  const purchases=await rows(db,`SELECT 'test' kind,COUNT(*) paid_count,COALESCE(SUM(o.unique_amount),0) paid_amount FROM test_card_orders o JOIN cards c ON c.id=o.card_id WHERE c.tenant_id=? AND o.status='paid' AND o.paid_at BETWEEN ? AND ?
    UNION ALL SELECT 'book' kind,COUNT(*) paid_count,COALESCE(SUM(o.unique_amount),0) paid_amount FROM library_book_orders o JOIN library_books b ON b.id=o.book_id WHERE b.tenant_id=? AND o.status='paid' AND o.paid_at BETWEEN ? AND ?`,tenantId,since,ts,tenantId,since,ts);
  return {days,since,as_of:ts,submissions,tests,books,purchases};
}
