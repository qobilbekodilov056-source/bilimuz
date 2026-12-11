import type { Ctx, Principal } from "./types";
import { authenticate } from "./auth";
import { canReadPaidContent } from "./content-access";
import { educationStudent, hasEducationGrant } from "./student-education";
import { fail, first, rows } from "./core";

const IMAGES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
export async function serveMedia(c: Ctx) {
  let key: string;
  try { key = decodeURIComponent(c.req.path.replace(/^\/api\/v2\/media\//, "")); }
  catch { return fail("Fayl topilmadi", 404); }
  if (!key || key.includes("..") || key.includes("\\") || /[\x00-\x1f\x7f]/.test(key)) fail("Fayl topilmadi", 404);
  const prefix = key.split("/")[0];
  if (!["qimg", "cosmetics", "hw", "libpdf", "receipts"].includes(prefix)) fail("Fayl topilmadi", 404);
  if (prefix === "hw" || prefix === "libpdf" || prefix === "receipts") {
    let p: Principal | null = null;
    if (prefix === "libpdf") { try { p = await authenticate(c); } catch { /* student grant may apply */ } }
    else p = await authenticate(c);
    const student = prefix === "libpdf" ? await educationStudent(c) : null;
    if (!p && !student) fail("Hisobingizga kiring",401);
    let allowed = false;
    if (prefix === "hw") {
      const match = await first(c.env.DB,
        "SELECT id FROM assignment_submissions WHERE file_key=? AND tenant_id=? LIMIT 1", key, p!.tenantId);
      allowed = p!.scope === "owner" || Boolean(match && key.startsWith(`hw/${p!.tenantId}/`));
    } else if (prefix === "receipts") {
      const order = await first(c.env.DB,"SELECT tenant_id FROM billing_orders WHERE receipt_key=?",key);
      if (order) {
        allowed = p!.scope === "owner" || order.tenant_id === p!.tenantId;
        if (!allowed) {
          const admin = await first(c.env.DB,"SELECT permissions_json FROM platform_admins WHERE user_id=?",p!.userId);
          try {
            const perms = JSON.parse(admin?.permissions_json || "[]");
            const valid = ["moderation","store","library","support","billing","games","shop","reports","teachers"];
            allowed = Array.isArray(perms) && perms.length <= 12 && perms.every(x => valid.includes(x)) && perms.includes("billing");
          } catch { allowed = false; }
        }
      }
    } else {
      const books = await rows(c.env.DB,`SELECT b.*, t.status tenant_status FROM library_books b JOIN tenants t ON t.id=b.tenant_id WHERE b.pdf_key=?`,key);
      for (const book of books) {
        const published = book.published === 1 && book.moderation_status === "approved" && book.tenant_status === "active";
        const accountAccess = p && (p.scope === "owner" || book.tenant_id === p.tenantId || (published && await canReadPaidContent(c.env,p,"book",book)));
        const access = accountAccess || (student && published && (Number(book.price_uzs || 0) <= 0 || await hasEducationGrant(c.env,"book",book)));
        if (access) {
          allowed = true; break;
        }
      }
    }
    if (!allowed) fail("Fayl topilmadi", 404);
  }
  const obj = await c.env.FILES.get(key);
  if (!obj) fail("Fayl topilmadi", 404);
  const mime = obj.httpMetadata?.contentType || "application/octet-stream";
  const image = IMAGES.has(mime);
  if (["qimg","cosmetics","receipts"].includes(prefix) && !image) fail("Rasm topilmadi", 404);
  const headers = new Headers({
    "Content-Type": prefix === "libpdf" ? "application/pdf" : image ? mime : "application/octet-stream",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (prefix === "hw" && !image) headers.set("Content-Disposition", "attachment");
  return new Response(obj.body,{headers});
}
