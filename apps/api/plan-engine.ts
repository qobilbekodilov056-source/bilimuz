import { first, rows } from "./core";
import { normalizeDisabledFeatures, teacherFeatureAllowed, type TeacherFeature, type TeacherPlan, type TeacherPlanId } from "../../packages/shared/teacher-plans";

type RawPlan = Omit<TeacherPlan, "disabled_features"> & { disabled_json: string | null };
const disabledColumn = `CASE WHEN json_valid(s.value_json) THEN json_extract(s.value_json,'$.disabled_features') ELSE NULL END AS disabled_json`;
const settingsJoin = `LEFT JOIN system_settings s ON s.key='teacher_plan:'||c.id`;
function decodePlan(row: RawPlan): TeacherPlan {
  const { disabled_json, ...plan } = row;
  let disabled: unknown = [];
  try { disabled = JSON.parse(disabled_json || "[]"); } catch { /* old or malformed override */ }
  return { ...plan, disabled_features: normalizeDisabledFeatures(plan.id, disabled) };
}

export async function getTeacherPlans(db: D1Database): Promise<TeacherPlan[]> {
  const plans = await rows<RawPlan>(db, `SELECT c.*, ${disabledColumn} FROM teacher_plan_catalog c ${settingsJoin} ORDER BY CASE c.id WHEN 'free' THEN 0 WHEN 'pro' THEN 1 ELSE 2 END`);
  if (plans.length !== 3) throw new Error("Invalid teacher plan catalogue");
  return plans.map(decodePlan);
}

export async function getTeacherPlan(db: D1Database, plan: TeacherPlanId): Promise<TeacherPlan> {
  const row = await first<RawPlan>(db, `SELECT c.*, ${disabledColumn} FROM teacher_plan_catalog c ${settingsJoin} WHERE c.id=?`, plan);
  if (!row) throw new Error("Unknown teacher plan");
  return decodePlan(row);
}

type EffectivePlan = TeacherPlan & { expires_at: number; note: string; source: "free" | "subscription" | "trial" };

// Stable keyed identity marker; never store the raw email or Telegram subject in the trial ledger.
// Keep the deployment's PASSWORD_PEPPER stable (or migrate markers securely before rotation).
export async function trialIdentityHash(pepper: string, provider: "email" | "telegram", subject: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(pepper), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode("bilimuz-trial-v1:" + provider + ":" + (provider === "email" ? subject.trim().toLowerCase() : subject)));
  return Array.from(new Uint8Array(signature), b => b.toString(16).padStart(2, "0")).join("");
}

export async function getEffectivePlan(db: D1Database, tenantId: string): Promise<EffectivePlan> {
  const row = await first<RawPlan & Pick<EffectivePlan, "expires_at" | "note" | "source">>(db, `SELECT c.*, e.expires_at, e.note, e.source, ${disabledColumn}
    FROM tenant_effective_limits e JOIN teacher_plan_catalog c ON c.id=e.plan ${settingsJoin}
    WHERE e.tenant_id=?`, tenantId);
  if (row) {
    const { expires_at, note, source, ...catalog } = row;
    return { ...decodePlan(catalog), expires_at, note, source };
  }
  return { ...await getTeacherPlan(db, "free"), expires_at: 0, note: "", source: "free" };
}

export async function hasTeacherFeature(db: D1Database, tenantId: string, feature: TeacherFeature): Promise<boolean> {
  const plan = await getEffectivePlan(db, tenantId);
  return teacherFeatureAllowed(plan.id, feature, plan.disabled_features);
}
