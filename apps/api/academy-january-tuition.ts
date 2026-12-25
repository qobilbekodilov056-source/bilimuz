import type {Bindings} from "./types";
import {stmt} from "./core";
const ACADEMY_TENANT="ef2e64d5-735f-4953-815e-f54c41c1c137";
// One-time authorized carry of December individual tariffs only. January
// collection starts at zero, existing January invoices always win.
export async function seedAcademyJanuaryTuition(env:Bindings,at=Date.now()){
 const local=new Date(at+5*3600000).toISOString().slice(0,10);
 if(env.ACADEMY_TENANT_ID!==ACADEMY_TENANT||local.slice(0,7)!=="2027-01")return 0;
 const ts=Math.floor(at/1000);
 const result=await stmt(env.DB,`INSERT INTO parent_tuition(id,tenant_id,student_id,billing_month,due_date,amount_uzs,discount_uzs,discount_reason,paid_uzs,exempt,exemption_reason,updated_by,created_at,updated_at)
 SELECT lower(hex(randomblob(16))),d.tenant_id,d.student_id,'2027-01','2027-01-'||substr(d.due_date,9,2),d.amount_uzs,d.discount_uzs,d.discount_reason,0,d.exempt,d.exemption_reason,t.owner_user_id,?,?
 FROM parent_tuition d JOIN students s ON s.tenant_id=d.tenant_id AND s.id=d.student_id JOIN tenants t ON t.id=d.tenant_id JOIN tenant_memberships m ON m.tenant_id=t.id AND m.user_id=t.owner_user_id
 WHERE d.tenant_id=? AND d.billing_month='2026-12' AND s.status='active' AND t.status='active' AND m.role='tenant_owner' AND m.status='active' AND (d.amount_uzs>0 OR d.exempt=1)
 AND NOT EXISTS(SELECT 1 FROM parent_tuition j WHERE j.tenant_id=d.tenant_id AND j.student_id=d.student_id AND j.billing_month='2027-01')
 ON CONFLICT(tenant_id,student_id,billing_month) DO NOTHING`,ts,ts,ACADEMY_TENANT).run();
 return result.meta.changes;
}

// Temporary confirmation payloads can contain names/amounts; are not the
// financial ledger. Keep receipts, role audit, and bank records immutable.
export async function cleanupAcademyFinanceIntents(env:Bindings,at=Date.now()){
 if(env.ACADEMY_TENANT_ID!==ACADEMY_TENANT)return 0;
 const result=await stmt(env.DB,"DELETE FROM academy_finance_intents WHERE tenant_id=? AND expires_at<?",ACADEMY_TENANT,Math.floor(at/1000)-7*86400).run();
 return result.meta.changes;
}
