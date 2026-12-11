import type { Bindings, Ctx, Principal, Row } from "./types";
import { digest, first, json, rows } from "./core";
import { guardStudentLookup, invalidStudentLookup } from "./student-security";
import { authenticate } from "./auth";
import { canReadPaidContent } from "./content-access";
import { cabinetSession } from "./student-cabinet";

export type EducationKind = "book" | "test";
export const educationKey = (kind: EducationKind, itemId: string) => `education_access:${kind}:${itemId}`;

// Student codes are the existing bearer credentials, not teacher/account sessions.
export async function educationStudent(c: Ctx): Promise<Row | null> {
  const raw = c.req.header("x-student-code");
  // A short code is never sufficient for these protected education APIs.
  // Only the server-verified cabinet session can authorize a legacy student.
  const session = await cabinetSession(c);
  if (session && (!raw || (raw.length<=64 && raw.trim().toUpperCase().replace(/[\s-]+/g,"") === String(session.student.student_code).trim().toUpperCase().replace(/[\s-]+/g,""))))
    return session.student;
  if (!raw) return null;
  await guardStudentLookup(c);
  if (raw.length > 64) { await invalidStudentLookup(c); return null; }
  const norm = raw.trim().toUpperCase().replace(/[\s-]+/g, "");
  if (!/^[A-F0-9]{32}$/.test(norm)) { await invalidStudentLookup(c); return null; }
  const matches = await rows(c.env.DB,
    `SELECT s.id,s.tenant_id,s.student_code FROM students s JOIN tenants t ON t.id=s.tenant_id
     WHERE UPPER(REPLACE(REPLACE(s.student_code,'-',''),' ',''))=? AND s.status='active' AND t.status='active' LIMIT 2`, norm);
  if (matches.length !== 1) { await invalidStudentLookup(c); return null; }
  return matches[0];
}

// Only official, published resources may receive an explicit education grant.
// For tests, every exact question snapshot must have verified official CC-BY evidence.
export async function educationRevision(env: Bindings, kind: EducationKind, item: Row): Promise<string | null> {
  const db = env.DB;
  if (item.tenant_id !== "tenant_bilimuz_official") return null;
  const tenant = await first(db, "SELECT id FROM tenants WHERE id=? AND status='active'", item.tenant_id);
  if (!tenant) return null;
  if (kind === "book") {
    if (Number(item.published) !== 1 || item.moderation_status !== "approved") return null;
    const pdf = item.pdf_key ? await env.FILES.head(item.pdf_key) : null;
    if (item.pdf_key && !pdf) return null;
    const chapters = await rows(db, "SELECT id,position,title,summary,content FROM library_chapters WHERE book_id=? ORDER BY position,id LIMIT 501", item.id);
    if (chapters.length > 500) return null;
    const hashes: string[] = [];
    for (const chapter of chapters) hashes.push(await digest(json(chapter)));
    return digest(json([item.id,item.title,item.author_name,item.subject,item.pdf_key || "",item.updated_at,pdf?.etag || "",hashes]));
  }
  if (item.status !== "active" || item.market_status !== "approved" || !item.published_version || item.group_id) return null;
  if (JSON.parse(item.settings_json).access_mode !== "open") return null;
  const evidence = await first(db, `SELECT COUNT(*) total, SUM(CASE WHEN EXISTS (
    SELECT 1 FROM store_items si JOIN store_submissions ss ON ss.id=si.submission_id
    WHERE si.status='approved' AND ss.tenant_id='tenant_bilimuz_official'
      AND ss.consent_source='official' AND ss.consent_at>0 AND LENGTH(TRIM(ss.consent_actor_id))>0
      AND ss.license='CC-BY-4.0' AND ss.attribution='Bilim UZ Rasmiy Bazasi' AND ss.moderation_status='approved' AND ss.reviewer_id IS NOT NULL
      AND ((ss.question_id=qv.question_id AND ss.source_version=qv.version) OR EXISTS (SELECT 1 FROM questions copied WHERE copied.tenant_id=qv.tenant_id AND copied.id=qv.question_id AND json_extract(copied.provenance_json,'$.store_item_id')=si.id))
      AND ss.content_json=qv.content_json AND si.fingerprint=ss.fingerprint
      AND json_extract(si.public_content_json,'$.license')='CC-BY-4.0'
      AND json_extract(si.public_content_json,'$.question')=json(ss.content_json)
      AND json_extract(si.public_content_json,'$.source_version')=ss.source_version
  ) THEN 1 ELSE 0 END) verified
  FROM card_questions cq JOIN question_versions qv ON qv.tenant_id=cq.tenant_id AND qv.id=cq.question_version_id
  WHERE cq.tenant_id=? AND cq.card_id=? AND cq.card_version=?`, item.tenant_id,item.id,item.published_version);
  if (!evidence || !Number(evidence.total) || Number(evidence.total)!==Number(evidence.verified)) return null;
  const versions = await rows(db, "SELECT position,question_version_id FROM card_questions WHERE tenant_id=? AND card_id=? AND card_version=? ORDER BY position",item.tenant_id,item.id,item.published_version);
  return digest(json([item.published_version,versions]));
}

export async function hasEducationGrant(env: Bindings, kind: EducationKind, item: Row): Promise<boolean> {
  const grant = await first(env.DB, "SELECT value_json FROM system_settings WHERE key=?", educationKey(kind,item.id));
  if (!grant) return false;
  const stored = JSON.parse(grant.value_json);
  if (stored.enabled !== true || typeof stored.revision !== "string") return false;
  const revision = await educationRevision(env,kind,item);
  return revision !== null && revision === stored.revision;
}

export async function educationRead(c: Ctx, kind: EducationKind, item: Row) {
  let principal: Principal | null = null;
  try { principal = await authenticate(c); } catch { /* Preserve existing anonymous access rules. */ }
  const free = Number(item.price_uzs || 0) <= 0;
  const testStudent = kind === "test" ? await educationStudent(c) : null;
  if (testStudent && (free || await hasEducationGrant(c.env,kind,item))) {
    return { student: testStudent, principal: null, unlocked: true, authenticated: true, via: free ? "student_free" : "student_education" };
  }
  // Existing purchased content or account subscriptions remain usable.
  if (principal && await canReadPaidContent(c.env,principal,kind,item)) {
    return { student: null, principal, unlocked: true, authenticated: true, via: free ? "free" : "purchase_or_subscription" };
  }
  const student = kind === "test" ? testStudent : await educationStudent(c);
  if (student) {
    const unlocked = free || await hasEducationGrant(c.env,kind,item);
    return { student, principal: null, unlocked, authenticated: true, via: unlocked ? (free ? "student_free" : "student_education") : "" };
  }
  return { student: null, principal, unlocked: false, authenticated: Boolean(principal), via: "" };
}
