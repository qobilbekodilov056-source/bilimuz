import { useState, type FormEvent } from "react";
import {
  Link,
  NavLink,
  Navigate,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  Activity,
  Archive,
  Check,
  ClipboardCheck,
  BookOpen,
  CreditCard,
  LifeBuoy,
  LogOut,
  Settings,
  ShieldCheck,
  Gamepad2,
  ShoppingBag,
  Trash2,
  Upload,
  Users, Bot, KeyRound, Database,
  Gift,
  Pencil,
  Plus,
  Search,
  UserCog,
} from "lucide-react";
import { api } from "./api";
import { CONFIGURABLE_TEACHER_FEATURES, TEACHER_FEATURE_LABELS, teacherFeatureAllowed, type TeacherPlan } from "../../../packages/shared/teacher-plans";
import { OwnerFinanceOverview } from "./business-overview";
import { OwnerGamesPage } from "./pages-games";
import { OwnerLibraryManager } from "./pages-owner-library";
import {
  Busy,
  Empty,
  ErrorBox,
  Field,
  Modal,
  PageTitle,
  Pill,
  useData,
  useToast,
} from "./ui";
const base = "/api/v2/owner";
const sections = [
  ["", "Umumiy ko‘rinish", Activity, "overview"],
  ["teachers", "O‘qituvchilar & Referral", Users, "teachers"],
  ["store-bank", "Umumiy savollar bazasi", Database, "store"],
  ["moderation", "Moderatsiya navbati", ClipboardCheck, "moderation"],
  ["games", "O‘yinlar", Gamepad2, "games"],
  ["shop", "Do‘kon / Packlar", ShoppingBag, "shop"],
  ["library", "Kutubxona & Sotuv", BookOpen, "library"],
  ["billing", "To‘lovlar", CreditCard, "billing"],
  ["reports", "Kontent shikoyatlari", ShieldCheck, "reports"],
  ["support", "Support inbox", LifeBuoy, "support"],
  ["admins", "Adminlar", UserCog, "__super__"],
  ["operations", "Operatsiyalar", Archive, "__super__"],
  ["settings", "Sozlamalar", Settings, "__super__"],
] as const;
export function OwnerPage() {
  const user = useData("/api/v2/auth/me");
  const location = useLocation(),
    navigate = useNavigate();
  const section = location.pathname.split("/")[2] || "";
  const [error, setError] = useState<unknown>(null);
  if (user.loading) return <Busy />;
  const u = user.data?.user;
  const isSuperOwner = u?.scope === "owner";
  const isAdmin = !!u?.is_admin;
  const adminPerms: string[] = Array.isArray(u?.admin_permissions) ? u.admin_permissions : [];
  if (user.error || (!isSuperOwner && !isAdmin))
    return <Navigate to="/owner/login" replace />;
  const visibleSections = sections.filter(([, , , perm]) => {
    if (isSuperOwner) return true;
    if (perm === "overview") return true;
    if (perm === "__super__") return false;
    return adminPerms.includes(perm);
  });
  async function logout() {
    try {
      await api("/api/v2/auth/logout", { method: "POST", data: {} });
      navigate("/owner/login");
    } catch (e) {
      setError(e);
    }
  }
  return (
    <div className="owner-layout">
      <aside className="owner-dock">
        <Link to="/" className="owner-logo">
          <img className="brand-logo" src="/logo.png" alt="Bilim UZ" />
          Bilim UZ <b>Owner OS</b>
        </Link>
        <Pill tone="green">{isSuperOwner ? "Asosiy Owner (MFA)" : "Tayinlangan Admin"}</Pill>
        <nav>
          {visibleSections.map(([path, label, Icon]) => (
            <NavLink
              key={path}
              end={!path}
              to={"/owner" + (path ? "/" + path : "")}
            >
              <Icon size={18} />
              {label}
            </NavLink>
          ))}
        </nav>
        <button className="btn secondary" onClick={() => void logout()}>
          <LogOut size={16} />
          Chiqish
        </button>
      </aside>
      <main className="owner-main">
        {!!error && <ErrorBox error={error} />}{" "}
        {section === "" ? (
          <OwnerOverview />
        ) : section === "teachers" ? (
          <OwnerTeachers />
        ) : section === "store-bank" ? (
          <OwnerStoreBank />
        ) : section === "admins" && isSuperOwner ? (
          <OwnerAdmins />
        ) : section === "moderation" ? (
          <Moderation />
        ) : section === "games" ? (
          <OwnerGamesPage />
        ) : section === "shop" ? (
          <OwnerShopPacks />
        ) : section === "library" ? (
          <OwnerLibraryManager />
        ) : section === "billing" ? (
          <OwnerBillingPage />
        ) : section === "reports" ? (
          <OwnerReports />
        ) : section === "support" ? (
          <OwnerSupport />
        ) : section === "operations" ? (
          <OwnerOperations />
        ) : section === "settings" ? (
          <OwnerSettings />
        ) : (
          <Navigate to="/owner" replace />
        )}
      </main>
    </div>
  );
}
function OwnerOverview() {
  const r = useData(base + "/overview");
  if (r.loading) return <Busy />;
  if (r.error) return <ErrorBox error={r.error} retry={r.reload} />;
  return (
    <>
      <PageTitle
        eyebrow="PLATFORMA NAZORATI"
        title="Owner OS"
        description="Operatsion ko‘rsatkichlar. O‘quvchilarning shaxsiy natijalari bu yerda ochilmaydi."
      />
      <div className="metrics">
        {[
          ["tenants", "Workspacelar"],
          ["teachers", "Faol o‘qituvchilar"],
          ["questions", "Savollar"],
          ["attempts", "Test urinishlari"],
        ].map(([k, t]) => (
          <div className="metric" key={k}>
            <span>{t}</span>
            <strong>{r.data.stats[k]}</strong>
          </div>
        ))}
      </div>
      <div className="dashboard-grid">
        <section className="panel">
          <h2>E’tibor talab qilmoqda</h2>
          <div className="stat-line">
            <Link to="/owner/moderation">Moderatsiya kutilmoqda</Link>
            <b>{r.data.stats.pending}</b>
          </div>
          <div className="stat-line">
            <Link to="/owner/support">Ochiq murojaatlar</Link>
            <b>{r.data.stats.support_open}</b>
          </div>
          <div className="stat-line">
            <span>Jami kartalar</span>
            <b>{r.data.stats.cards}</b>
          </div>
        </section>
        <section className="panel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Server resurslari va qolgan joy</h2>
            <button type="button" className="btn secondary tiny" onClick={() => r.reload()}>
              Yangilash
            </button>
          </div>

          {(() => {
            const fmtSize = (b: number) => {
              if (b >= 1024 * 1024 * 1024) return (b / 1024 / 1024 / 1024).toFixed(2) + " GB";
              if (b >= 1024 * 1024) return (b / 1024 / 1024).toFixed(2) + " MB";
              if (b >= 1024) return (b / 1024).toFixed(1) + " KB";
              return b + " B";
            };
            const d1 = r.data.resources?.d1 || {
              used_bytes: r.data.health.storage_bytes,
              limit_bytes: 500 * 1024 * 1024,
              free_bytes: Math.max(0, 500 * 1024 * 1024 - r.data.health.storage_bytes),
              percent: Number(((r.data.health.storage_bytes / (500 * 1024 * 1024)) * 100).toFixed(2)),
            };
            const r2 = r.data.resources?.r2 || {
              used_bytes: 0,
              limit_bytes: 10 * 1024 * 1024 * 1024,
              free_bytes: 10 * 1024 * 1024 * 1024,
              percent: 0,
              files_count: 0,
              breakdown: {},
            };
            const barColor = (pct: number) => (pct >= 85 ? "#dc2626" : pct >= 70 ? "#d97706" : "#0c8066");
            const labels: Array<[string, string]> = [
              ["apk", "Android APK"],
              ["cosmetics", "Do‘kon packlari"],
              ["libpdf", "Kutubxona PDF"],
              ["hw", "Vazifa fayllari"],
              ["qimg", "Savol rasmlari"],
              ["backups", "Backuplar"],
            ];
            return (
              <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ padding: 12, borderRadius: 12, background: "#f8fafc", border: "1px solid var(--line)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <strong>D1 Ma’lumotlar bazasi (500 MB)</strong>
                    <Pill tone={d1.percent >= 85 ? "red" : d1.percent >= 70 ? "amber" : "green"}>{d1.percent}% band</Pill>
                  </div>
                  <div style={{ height: 8, borderRadius: 999, background: "#e2e8f0", overflow: "hidden", marginBottom: 8 }}>
                    <div style={{ height: "100%", width: Math.max(1, Math.min(100, d1.percent)) + "%", background: barColor(d1.percent), borderRadius: 999 }} />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
                    <span>Band: <b>{fmtSize(d1.used_bytes)}</b></span>
                    <span style={{ color: "#0c8066" }}>Bo‘sh qolgan: <b>{fmtSize(d1.free_bytes)}</b></span>
                  </div>
                </div>

                <div style={{ padding: 12, borderRadius: 12, background: "#f8fafc", border: "1px solid var(--line)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <strong>R2 Fayl xotirasi (10 GB · {r2.files_count} ta fayl)</strong>
                    <Pill tone={r2.percent >= 85 ? "red" : r2.percent >= 70 ? "amber" : "green"}>{r2.percent}% band</Pill>
                  </div>
                  <div style={{ height: 8, borderRadius: 999, background: "#e2e8f0", overflow: "hidden", marginBottom: 8 }}>
                    <div style={{ height: "100%", width: Math.max(1, Math.min(100, r2.percent)) + "%", background: barColor(r2.percent), borderRadius: 999 }} />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 10 }}>
                    <span>Band: <b>{fmtSize(r2.used_bytes)}</b></span>
                    <span style={{ color: "#0c8066" }}>Bo‘sh qolgan: <b>{fmtSize(r2.free_bytes)}</b></span>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(145px, 1fr))", gap: 6 }}>
                    {labels.map(([k, title]) => {
                      const b = r2.breakdown?.[k] || { bytes: 0, count: 0 };
                      return (
                        <div key={k} style={{ padding: "6px 8px", borderRadius: 8, background: "#fff", border: "1px solid var(--line)", fontSize: 11.5 }}>
                          <span className="muted" style={{ display: "block" }}>{title}</span>
                          <strong>{fmtSize(b.bytes)}</strong> <small className="muted">({b.count})</small>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="stat-line">
                  <span>Oxirgi backup</span>
                  <b>
                    {r.data.health.last_backup
                      ? new Date(r.data.health.last_backup.created_at * 1000).toLocaleString()
                      : "Hali yaratilmagan"}
                  </b>
                </div>
                <small className="muted">{r.data.usage_notice}</small>
              </div>
            );
          })()}
        </section>
      </div>
    </>
  );
}
function OwnerTeachers() {
  const refData = useData(base + "/referrals");
  const r = useData(base + "/teachers?limit=100"),
    [item, setItem] = useState<any>(null),
    [reason, setReason] = useState(""),
    [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(base + "/teachers/" + item.id + "/status", {
        method: "POST",
        data: {
          status: item.status === "active" ? "blocked" : "active",
          reason,
        },
      });
      setItem(null);
      r.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        title="O‘qituvchi workspacelari & Referral"
        description="Bloklash barcha teacher sessiyalarini bekor qiladi va testga kirishni yopadi."
      />
      {refData.data && (
        <div className="panel" style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
            <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Gift size={16} color="#059669" /> Referral dasturi statistikasi
            </strong>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Pill tone="green">Tasdiqlangan: {refData.data.rewarded_count || 0}</Pill>
              <Pill tone="amber">Kutilmoqda: {refData.data.pending_count || 0}</Pill>
              <Pill tone="neutral">Jami berilgan: +{refData.data.total_days || 0} kun Pro</Pill>
            </div>
          </div>
          {refData.data.items?.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 190, overflowY: "auto" }}>
              {refData.data.items.slice(0, 10).map((rf: any) => (
                <div key={rf.id} style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13, padding: "6px 10px", background: "#f8fafc", borderRadius: 8 }}>
                  <span>
                    <strong>{rf.referrer_name || rf.referrer_email || rf.ref_code}</strong> → {rf.referred_email || "—"}
                  </span>
                  <Pill tone={rf.status === "rewarded" ? "green" : "amber"}>
                    {rf.status === "rewarded" ? `+${rf.reward_days} kun` : "Email tasdiqlanmagan"}
                  </Pill>
                </div>
              ))}
            </div>
          ) : (
            <small className="muted">Hali referral orqali ro‘yxatdan o‘tganlar yo‘q.</small>
          )}
        </div>
      )}
      <div className="panel">
        {r.loading ? (
          <Busy />
        ) : r.error ? (
          <ErrorBox error={r.error} />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Workspace</th>
                  <th>O‘qituvchi</th>
                  <th>Holat</th>
                  <th>Amal</th>
                </tr>
              </thead>
              <tbody>
                {r.data.items.map((t: any) => (
                  <tr key={t.id}>
                    <td>{t.name}</td>
                    <td>
                      {t.display_name}
                      <small>{t.email || "Telegram"}</small>
                    </td>
                    <td>
                      <Pill tone={t.status === "active" ? "green" : "red"}>
                        {t.status}
                      </Pill>
                    </td>
                    <td>
                      <button
                        className="btn secondary tiny"
                        onClick={() => {
                          setItem(t);
                          setReason("");
                          setError(null);
                        }}
                      >
                        {t.status === "active" ? "Bloklash" : "Faollashtirish"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {item && (
        <Modal
          title="Workspace holatini o‘zgartirish"
          close={() => setItem(null)}
        >
          {!!error && <ErrorBox error={error} />}
          <form onSubmit={save}>
            <Field label="Asos (audit logga yoziladi)">
              <textarea
                minLength={10}
                maxLength={1000}
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </Field>
            <button className="btn primary" disabled={busy}>
              Tasdiqlash
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
function Moderation() {
  const [status, setStatus] = useState("pending"),
    [item, setItem] = useState<any>(null),
    [decision, setDecision] = useState("approved"),
    [reason, setReason] = useState(""),
    [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false),
    [qSearch, setQSearch] = useState(""),
    [authorFilter, setAuthorFilter] = useState(""),
    [catFilter, setCatFilter] = useState(""),
    [levelFilter, setLevelFilter] = useState(""),
    [hideDuplicates, setHideDuplicates] = useState(false),
    [selectedIds, setSelectedIds] = useState<string[]>([]);
  const r = useData(base + "/moderation?status=" + status + "&limit=200");
  const mc = useData(base + "/market-cards?status=" + status);
  const lb = useData(base + "/library-books?status=" + status);
  async function reviewLibraryBook(bookId: string, decision: "approved" | "rejected") {
    setBusy(true);
    try {
      await api(base + "/library-books/" + bookId, { method: "POST", data: { decision } });
      lb.reload();
      toast(decision === "approved" ? "Kitob ochiq kutubxonaga chiqarildi" : "Kitob rad etildi");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const toast = useToast();
  async function reviewMarketCard(cardId: string, decision: "approved" | "rejected") {
    setBusy(true);
    try {
      await api(base + "/market-cards/" + cardId, { method: "POST", data: { decision } });
      mc.reload();
      toast(decision === "approved" ? "Kartochka marketga chiqarildi" : "Kartochka rad etildi");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(base + "/moderation/" + item.id, {
        method: "POST",
        data: { decision, reason },
      });
      setItem(null);
      r.reload();
      toast("Moderatsiya qarori auditga yozildi");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const allSubs: any[] = r.data?.items || [];
  const authorOf = (s: any) => (s.tenant_name || s.attribution || "Noma’lum muallif").trim();
  const authors = Array.from(new Set(allSubs.map(authorOf))).sort();
  const categories = Array.from(new Set(allSubs.map((s) => s.content?.category || "Umumiy"))).sort();
  const filteredSubs = allSubs.filter((s) => {
    if (authorFilter && authorOf(s) !== authorFilter) return false;
    if (catFilter && (s.content?.category || "Umumiy") !== catFilter) return false;
    if (levelFilter && (s.content?.level || "") !== levelFilter) return false;
    if (hideDuplicates && s.duplicate_count > 0) return false;
    if (qSearch.trim()) {
      const needle = qSearch.trim().toLowerCase();
      const hay = `${s.content?.title || ""} ${s.content?.category || ""} ${s.content?.topic || ""} ${authorOf(s)}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
  const filteredIds = filteredSubs.map((s) => s.id);
  const allFilteredSelected =
    filteredIds.length > 0 && filteredIds.every((id) => selectedIds.includes(id));

  function toggleOne(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }
  function toggleAllFiltered() {
    if (allFilteredSelected) {
      setSelectedIds((prev) => prev.filter((id) => !filteredIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  }
  async function bulkReview(bulkDecision: "approved" | "rejected") {
    const targetIds = selectedIds.filter((id) => filteredIds.includes(id));
    if (!targetIds.length) return;
    const label = bulkDecision === "approved" ? "ommaga nashr qilish" : "rad etish";
    if (!confirm(`Tanlangan ${targetIds.length} ta savolni ${label}ni tasdiqlaysizmi?`)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api(base + "/moderation/bulk", {
        method: "POST",
        data: { ids: targetIds, decision: bulkDecision },
      });
      setSelectedIds([]);
      r.reload();
      toast(
        bulkDecision === "approved"
          ? `${res.processed} ta savol nashr qilindi`
          : `${res.processed} ta savol rad etildi`,
      );
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  const activeSelectedCount = selectedIds.filter((id) => filteredIds.includes(id)).length;
  return (
    <>
      <PageTitle
        title="Store moderatsiyasi"
        description="O‘qituvchilar yuklagan yangi savollar, test kartalari va kitoblar avtomatik shu yerga tushadi. Tasdiqlasangiz umumiy baza va marketga chiqadi."
      />
      <div className="tabs">
        {[
          ["pending", "Kutilmoqda"],
          ["approved", "Tasdiqlangan"],
          ["rejected", "Rad etilgan"],
          ["changes_requested", "Tahrir kerak"],
          ["revoked", "Qaytarilgan"],
        ].map(([v, t]) => (
          <button
            key={v}
            className={status === v ? "active" : ""}
            onClick={() => { setStatus(v); setSelectedIds([]); }}
          >
            {t}
          </button>
        ))}
      </div>
      {!!error && <ErrorBox error={error} />}
      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-title">
          <h2>Test kartochkalari marketi ({mc.data?.items?.length || 0})</h2>
        </div>
        {mc.loading ? (
          <Busy />
        ) : !mc.data?.items?.length ? (
          <p className="muted" style={{ margin: 0 }}>Ushbu holatda test kartochkalari yo‘q.</p>
        ) : (
          <div className="moderation-list">
            {mc.data.items.map((c: any) => (
              <article className="panel" key={c.id} style={{ padding: 14 }}>
                <div className="panel-title">
                  <div>
                    <strong>{c.title}</strong>
                    <small className="muted" style={{ display: "block" }}>
                      {c.tenant_name} · {c.category || "Umumiy"} · {c.question_count} savol · {c.slug}
                    </small>
                  </div>
                  <div className="actions">
                    {c.market_status !== "approved" && (
                      <button
                        type="button"
                        className="btn primary tiny"
                        disabled={busy}
                        onClick={() => void reviewMarketCard(c.id, "approved")}
                      >
                        Tasdiqlash
                      </button>
                    )}
                    {c.market_status !== "rejected" && (
                      <button
                        type="button"
                        className="btn danger tiny"
                        disabled={busy}
                        onClick={() => void reviewMarketCard(c.id, "rejected")}
                      >
                        Rad etish
                      </button>
                    )}
                  </div>
                </div>
                {c.description && <p className="muted" style={{ margin: "6px 0 0" }}>{c.description}</p>}
              </article>
            ))}
          </div>
        )}
      </section>
      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-title">
          <h2>Kutubxona kitoblari moderatsiyasi ({lb.data?.items?.length || 0})</h2>
        </div>
        {lb.loading ? (
          <Busy />
        ) : !lb.data?.items?.length ? (
          <p className="muted" style={{ margin: 0 }}>Ushbu holatda kutubxona kitoblari yo‘q.</p>
        ) : (
          <div className="moderation-list">
            {lb.data.items.map((b: any) => (
              <article className="panel" key={b.id} style={{ padding: 14 }}>
                <div className="panel-title">
                  <div>
                    <strong>{b.title}</strong>
                    <small className="muted" style={{ display: "block" }}>
                      {b.tenant_name} · {b.subject} · {b.chapter_count} ta bob
                    </small>
                  </div>
                  <div className="actions">
                    {b.moderation_status !== "approved" && (
                      <button
                        type="button"
                        className="btn primary tiny"
                        disabled={busy}
                        onClick={() => void reviewLibraryBook(b.id, "approved")}
                      >
                        Tasdiqlash
                      </button>
                    )}
                    {b.moderation_status !== "rejected" && (
                      <button
                        type="button"
                        className="btn danger tiny"
                        disabled={busy}
                        onClick={() => void reviewLibraryBook(b.id, "rejected")}
                      >
                        Rad etish
                      </button>
                    )}
                  </div>
                </div>
                {b.summary && <p className="muted" style={{ margin: "6px 0 0" }}>{b.summary}</p>}
              </article>
            ))}
          </div>
        )}
      </section>
      <div className="panel">
        <div className="panel-title" style={{ marginBottom: 12 }}>
          <h2>Savollar do‘koni moderatsiyasi ({filteredSubs.length} / {allSubs.length})</h2>
        </div>
        {!r.loading && !r.error && allSubs.length > 0 && (
          <>
            <div className="mod-filter-bar">
              <input
                type="search"
                value={qSearch}
                onChange={(e) => setQSearch(e.target.value)}
                placeholder="Savol, mavzu yoki muallif qidirish…"
              />
              <select value={authorFilter} onChange={(e) => setAuthorFilter(e.target.value)}>
                <option value="">Barcha mualliflar ({authors.length})</option>
                {authors.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
              <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                <option value="">Barcha fanlar ({categories.length})</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select value={levelFilter} onChange={(e) => setLevelFilter(e.target.value)}>
                <option value="">Barcha darajalar</option>
                <option value="easy">Oson</option>
                <option value="medium">O‘rtacha</option>
                <option value="hard">Qiyin</option>
                <option value="expert">Ekspert</option>
              </select>
              <label className="mod-check-inline">
                <input
                  type="checkbox"
                  checked={hideDuplicates}
                  onChange={(e) => setHideDuplicates(e.target.checked)}
                />
                <span>Dublikatlarni yashirish</span>
              </label>
            </div>

            <div className="mod-bulk-bar">
              <label className="mod-check-inline">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={toggleAllFiltered}
                />
                <strong>Barchasini belgilash ({filteredSubs.length})</strong>
              </label>
              <div className="actions">
                {status !== "approved" && (
                  <button
                    type="button"
                    className="btn primary tiny"
                    disabled={busy || activeSelectedCount === 0}
                    onClick={() => void bulkReview("approved")}
                  >
                    Tanlanganlarni nashr qilish ({activeSelectedCount})
                  </button>
                )}
                {status !== "rejected" && (
                  <button
                    type="button"
                    className="btn danger tiny"
                    disabled={busy || activeSelectedCount === 0}
                    onClick={() => void bulkReview("rejected")}
                  >
                    Rad etish ({activeSelectedCount})
                  </button>
                )}
              </div>
            </div>
          </>
        )}

        {r.loading ? (
          <Busy />
        ) : r.error ? (
          <ErrorBox error={r.error} retry={r.reload} />
        ) : !filteredSubs.length ? (
          <Empty
            title={allSubs.length ? "Filtr bo‘yicha savol topilmadi" : "Navbat bo‘sh"}
            text={allSubs.length ? "Filtrlarni tozalab qayta urinib ko‘ring." : "Ushbu holatda takliflar yo‘q."}
          />
        ) : (
          filteredSubs.map((s: any) => {
            const checked = selectedIds.includes(s.id);
            const lvlMap: Record<string, string> = {
              easy: "Oson",
              medium: "O‘rtacha",
              hard: "Qiyin",
              expert: "Ekspert",
            };
            return (
              <article className={"moderation-row" + (checked ? " is-selected" : "")} key={s.id}>
                <div className="mod-row-left">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleOne(s.id)}
                    aria-label="Savolni belgilash"
                  />
                  <div>
                    <h3>{s.content.title}</h3>
                    <p>
                      <strong>{authorOf(s)}</strong> · {s.content.category}
                      {s.content.topic ? ` · ${s.content.topic}` : ""} ·{" "}
                      {lvlMap[s.content.level] || s.content.level} · v{s.source_version}
                    </p>
                    {s.duplicate_count > 0 && (
                      <Pill tone="amber">
                        O‘xshash nashr mavjud: {s.duplicate_count}
                      </Pill>
                    )}
                  </div>
                </div>
                <button
                  className="btn secondary tiny"
                  onClick={() => {
                    setItem(s);
                    setReason("");
                    setError(null);
                  }}
                >
                  Tekshirish
                </button>
              </article>
            );
          })
        )}
      </div>
      {item && (
        <Modal title="Savolni tekshirish va qaror" close={() => setItem(null)}>
          <h3>{item.content.title}</h3>
          {item.content.code && <pre>{item.content.code}</pre>}
          {item.content.options.map((o: any) => (
            <p key={o.id}>
              {o.id}. {o.text}{" "}
              {item.content.correct.includes(o.id) && <Check size={15} />}
            </p>
          ))}
          <p>Izoh: {item.content.explanation || "—"}</p>
          <p>
            Muallif: {item.attribution || "Ko‘rsatilmagan"}. Rozilik:{" "}
            {new Date(item.consent_at * 1000).toLocaleString()}.
          </p>
          {!!error && <ErrorBox error={error} />}
          <form onSubmit={save}>
            <Field label="Qaror">
              <select
                value={decision}
                onChange={(e) => setDecision(e.target.value)}
              >
                <option value="approved">Ommaga chiqarish</option>
                <option value="rejected">Rad etish</option>
                <option value="changes_requested">Tahrir so‘rash</option>
                <option value="revoked">Nashrni qaytarib olish</option>
              </select>
            </Field>
            <Field label="Sifat, mualliflik, spam va javob tekshiruvi bo‘yicha asos">
              <textarea
                minLength={10}
                maxLength={2000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
              />
            </Field>
            <button className="btn primary" disabled={busy}>
              Qarorni saqlash
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
function OwnerReports() {
  const r = useData(base + "/reports"),
    [error, setError] = useState<unknown>(null);
  async function resolve(id: string) {
    try {
      await api(base + "/reports/" + id + "/resolve", {
        method: "POST",
        data: { reason: "Kontent shikoyati tekshirildi va ko‘rib chiqildi." },
      });
      r.reload();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <>
      <PageTitle title="Kontent shikoyatlari" />
      {!!error && <ErrorBox error={error} />}
      <div className="panel">
        {r.loading ? (
          <Busy />
        ) : r.error ? (
          <ErrorBox error={r.error} />
        ) : !r.data.items.length ? (
          <Empty
            title="Shikoyatlar yo‘q"
            text="Ochiq savollar yuzasidan murojaatlar bu yerda chiqadi."
          />
        ) : (
          r.data.items.map((x: any) => (
            <article className="ticket" key={x.id}>
              <Pill>{x.status}</Pill>
              <p>{x.reason}</p>
              <Link to="/owner/moderation">Moderatsiyani ochish</Link>
              {x.status === "open" && (
                <button
                  className="btn secondary tiny"
                  onClick={() => void resolve(x.id)}
                >
                  Ko‘rib chiqildi
                </button>
              )}
            </article>
          ))
        )}
      </div>
    </>
  );
}
function OwnerSupport() {
  const r = useData(base + "/support"),
    [item, setItem] = useState<any>(null),
    [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false);
  async function reply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      await api(base + "/support/" + item.id + "/reply", {
        method: "POST",
        data: Object.fromEntries(new FormData(e.currentTarget)),
      });
      setItem(null);
      r.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        title="Support inbox"
        description="Teacher yuborgan murojaatlarga javob bering."
      />
      <div className="panel">
        {r.loading ? (
          <Busy />
        ) : r.error ? (
          <ErrorBox error={r.error} />
        ) : !r.data.items.length ? (
          <Empty
            title="Murojaatlar yo‘q"
            text="Yangi murojaatlar shu yerda ko‘rinadi."
          />
        ) : (
          r.data.items.map((t: any) => (
            <article className="ticket" key={t.id}>
              <Pill>{t.status}</Pill>
              <h3>{t.subject}</h3>
              <p>{t.message}</p>
              {t.reply && <p className="ticket-reply">{t.reply}</p>}
              <button
                className="btn secondary tiny"
                onClick={() => {
                  setItem(t);
                  setError(null);
                }}
              >
                Javob berish
              </button>
            </article>
          ))
        )}
      </div>
      {item && (
        <Modal title="Murojaatga javob" close={() => setItem(null)}>
          {!!error && <ErrorBox error={error} />}
          <form onSubmit={reply}>
            <Field label="Javob">
              <textarea
                name="reply"
                defaultValue={item.reply}
                minLength={3}
                maxLength={4000}
                required
              />
            </Field>
            <Field label="Holat">
              <select name="status">
                <option value="resolved">Hal qilindi</option>
                <option value="open">Ochiq</option>
              </select>
            </Field>
            <button className="btn primary" disabled={busy}>
              Javobni saqlash
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
function OwnerOperations() {
  const readiness = useData(base + "/readiness"),
    backups = useData(base + "/backups"),
    audit = useData(base + "/audit"),
    sessions = useData(base + "/sessions");
  const [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false);
  async function backup() {
    setBusy(true);
    try {
      await api(base + "/backups", {
        method: "POST",
        data: { reason: "Owner tomonidan qo‘lda shifrlangan backup yaratish." },
      });
      backups.reload();
      audit.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  async function revoke(id: string) {
    try {
      await api(base + "/sessions/" + id, { method: "DELETE" });
      sessions.reload();
    } catch (e) {
      setError(e);
    }
  }
  return (
    <>
      <PageTitle
        title="Platforma operatsiyalari"
        description="Release holati, shifrlangan nusxalar va audit."
      />
      {!!error && <ErrorBox error={error} />}
      <section className="panel">
        <h2>Xizmatlar tayyorgarligi</h2>
        {readiness.loading ? (
          <Busy />
        ) : readiness.error ? (
          <ErrorBox error={readiness.error} />
        ) : (
          Object.entries(readiness.data).map(([k, v]) => (
            <div className="stat-line" key={k}>
              <span>{k.replaceAll("_", " ")}</span>
              {typeof v === "boolean" ? (
                <Pill tone={v ? "green" : "amber"}>
                  {v ? "Sozlangan" : "Yopiq / sozlanmagan"}
                </Pill>
              ) : (
                <b>{String(v)}</b>
              )}
            </div>
          ))
        )}
      </section>
      <section className="panel owner-section">
        <div className="panel-title">
          <h2>Shifrlangan backuplar</h2>
          <button
            className="btn primary tiny"
            disabled={busy}
            onClick={() => void backup()}
          >
            Backup yaratish
          </button>
        </div>
        {backups.error ? (
          <ErrorBox error={backups.error} />
        ) : backups.loading ? (
          <Busy />
        ) : !backups.data.items.length ? (
          <p>Backup hali yaratilmagan.</p>
        ) : (
          backups.data.items.map((b: any) => (
            <div className="stat-line" key={b.id}>
              <span>{new Date(b.created_at * 1000).toLocaleString()}</span>
              <code>{b.sha256.slice(0, 16)}…</code>
            </div>
          ))
        )}
        <p className="muted">
          Restore ishlab turgan bazaga web orqali yozilmaydi. Ajratilgan bazada
          runbook bo‘yicha tekshiriladi.
        </p>
      </section>
      <section className="panel owner-section">
        <h2>Owner sessiyalari</h2>
        {sessions.data?.items.map((s: any) => (
          <div className="stat-line" key={s.id_hash}>
            <span>
              {new Date(s.created_at * 1000).toLocaleString()} ·{" "}
              {s.revoked_at ? "Bekor qilingan" : "Faol"}
            </span>
            <button
              className="btn secondary tiny"
              disabled={!!s.revoked_at}
              onClick={() => void revoke(s.id_hash)}
            >
              Bekor qilish
            </button>
          </div>
        ))}
      </section>
      <section className="panel owner-section">
        <h2>Audit log</h2>
        {audit.loading ? (
          <Busy />
        ) : audit.error ? (
          <ErrorBox error={audit.error} />
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Amal</th>
                  <th>Asos</th>
                  <th>Vaqt</th>
                </tr>
              </thead>
              <tbody>
                {audit.data.items.map((a: any) => (
                  <tr key={a.id}>
                    <td>
                      {a.action}
                      <small>{a.target_type}</small>
                    </td>
                    <td>{a.reason}</td>
                    <td>{new Date(a.timestamp * 1000).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
function OwnerSettings() {
  const r = useData(base + "/settings");
  return (
    <>
      <PageTitle
        title="Platforma sozlamalari"
        description="Faqat tasdiqlangan aloqa manzillarini kiriting."
      />
      {r.loading ? (
        <Busy />
      ) : r.error ? (
        <ErrorBox error={r.error} />
      ) : (
        <OwnerSettingsForm initial={r.data} />
      )}
    </>
  );
}
function OwnerSettingsForm({ initial }: { initial: any }) {
  const [error, setError] = useState<unknown>(null),
    [busy, setBusy] = useState(false);
  const toast = useToast();
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const f = Object.fromEntries(new FormData(e.currentTarget));
      await api(base + "/settings", {
        method: "PUT",
        data: {
          support_email: f.support_email,
          support_telegram: f.support_telegram,
          maintenance: f.maintenance,
          retention_days: Number(f.retention_days),
          store_enabled: f.store_enabled === "on",
          games_enabled: f.games_enabled === "on",
          library_enabled: f.library_enabled === "on",
          assignments_enabled: f.assignments_enabled === "on",
          journal_enabled: f.journal_enabled === "on",
          parent_enabled: f.parent_enabled === "on",
          practice_enabled: f.practice_enabled === "on",
          apk_enabled: f.apk_enabled === "on",
          chat_enabled: f.chat_enabled === "on",
          firebase_db_url: String(f.firebase_db_url || "").trim().replace(/\/+$/, ""),
          billing_card_number: String(f.billing_card_number || "").trim(),
          billing_card_holder: String(f.billing_card_holder || "").trim(),
          tg_bot_username: String(f.tg_bot_username || "").trim().replace(/^@/, ""),
          reason: f.reason,
        },
      });
      toast("Sozlamalar yangilandi");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      {!!error && <ErrorBox error={error} />}
      <form onSubmit={save}>
        <Field label="Support email">
          <input
            type="email"
            name="support_email"
            defaultValue={initial.support_email}
          />
        </Field>
        <Field label="Tasdiqlangan Telegram Support havolasi">
          <input
            name="support_telegram"
            type="url"
            placeholder="https://t.me/…"
            defaultValue={initial.support_telegram}
          />
        </Field>
        <Field label="Texnik ishlar xabari">
          <textarea
            name="maintenance"
            defaultValue={initial.maintenance}
            maxLength={500}
          />
        </Field>
        <Field label="Natijalar saqlanishi (kun)">
          <input
            name="retention_days"
            type="number"
            min={30}
            max={730}
            defaultValue={initial.retention_days}
          />
        </Field>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
          <Field label="To‘lov kartasi (Uzcard / Humo)">
            <input name="billing_card_number" placeholder="8600 0000 0000 0000" defaultValue={initial.billing_card_number || ""} maxLength={40} />
          </Field>
          <Field label="Karta egasi (F.I.Sh)">
            <input name="billing_card_holder" placeholder="QOBILBEK ODILOV" defaultValue={initial.billing_card_holder || ""} maxLength={80} />
          </Field>
        </div>
        <Field label="Ota-ona xabarnoma Telegram bot username (ixtiyoriy)">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input name="tg_bot_username" placeholder="BilimUZNotifyBot (@ siz)" defaultValue={initial.tg_bot_username || ""} maxLength={80} style={{ flex: 1 }} />
            <button
              type="button"
              className="btn secondary tiny"
              onClick={async () => {
                try {
                  const res = await api("/api/v2/owner/tgbot/set-webhook", { method: "POST", data: {} });
                  toast("Telegram webhook ulandi: " + res.webhook_url);
                } catch (e: any) {
                  toast(e?.message || "Webhook ulashda xato");
                }
              }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Bot size={15} color="#0284c7" /> Webhookni ulash</span>
            </button>
          </div>
        </Field>
        <Field label="Firebase Realtime Database URL (Jonli Chat uchun)">
          <input
            name="firebase_db_url"
            type="url"
            placeholder="https://sizning-loyiha-default-rtdb.europe-west1.firebasedatabase.app"
            defaultValue={initial.firebase_db_url || ""}
            maxLength={300}
          />
          <small className="muted" style={{ display: "block", marginTop: 4 }}>
            Firebase URL serverdagi FIREBASE_DATABASE_URL bilan bir xil bo‘lishi kerak. Gateway va Firebase Security Rules tasdiqlanmaguncha chat o‘chiq qoladi.
          </small>
        </Field>
        <div style={{ margin: "18px 0 14px" }}>
          <strong style={{ display: "block", marginBottom: 8 }}>
            Platforma bo‘limlarini boshqarish (Yoqish / Yashirish)
          </strong>
          <small className="muted" style={{ display: "block", marginBottom: 10 }}>
            O‘chirilgan bo‘limlar foydalanuvchilar, o‘qituvchilar menyusi va bosh sahifadan avtomatik yashiriladi.
          </small>
          <div className="feature-flags-grid">
            {[
              ["games_enabled", "O‘yinlar markazi (/games)"],
              ["chat_enabled", "💬 Jonli Chat (Guruhlar + Umumiy chat)"],
              ["library_enabled", "Raqamli kutubxona (/library)"],
              ["assignments_enabled", "Vazifalar (/vazifalar va Studio)"],
              ["journal_enabled", "📊 Kurs jurnali (Studio)"],
              ["store_enabled", "Umumiy savollar bazasi va Market"],
              ["practice_enabled", "Ochiq mashq testlari"],
              ["parent_enabled", "Ota-ona kabineti (/parent)"],
              ["apk_enabled", "📱 Android APK yuklab olish kartasi"],
            ].map(([key, label]) => (
              <label className="flag-toggle" key={key}>
                <input
                  type="checkbox"
                  name={key}
                  defaultChecked={initial[key] !== false}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
        <Field label="O‘zgarish asosi (audit uchun)">
          <textarea
            name="reason"
            minLength={5}
            maxLength={1000}
            defaultValue="Platforma funksiyalari sozlamalari yangilandi"
            required
          />
        </Field>
        <button className="btn primary" disabled={busy}>
          Sozlamalarni saqlash
        </button>
      </form>
    </section>
  );
}

function OwnerShopPacks() {
  const toast = useToast();
  const list = useData("/api/v2/owner/shop-items");
  const [slot, setSlot] = useState<"banner" | "frame" | "avatar" | "title">("banner");
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [price, setPrice] = useState("150");
  const [rarity, setRarity] = useState("epic");
  const [titleText, setTitleText] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<any>(null);

  async function onUpload(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.set("slot", slot);
      fd.set("name", name.trim());
      fd.set("description", desc.trim());
      fd.set("price", price);
      fd.set("rarity", rarity);
      fd.set("title_text", titleText.trim());
      fd.set("image_url", imageUrl.trim());
      if (file) fd.set("file", file);
      await api("/api/v2/owner/shop-items", { method: "POST", form: fd });
      toast("Yangi kosmetik pack do‘konga qo‘shildi!");
      setName("");
      setDesc("");
      setTitleText("");
      setImageUrl("");
      setFile(null);
      list.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function onDelete(id: string) {
    if (!confirm("Ushbu pack do‘kondan o‘chirilsinmi?")) return;
    try {
      await api("/api/v2/owner/shop-items/" + encodeURIComponent(id), { method: "DELETE" });
      toast("Pack o‘chirildi");
      list.reload();
    } catch (err) {
      setError(err);
    }
  }

  const items: any[] = list.data?.items || [];

  return (
    <section className="panel">
      <div className="panel-title">
        <div>
          <h2 style={{ margin: 0 }}>Bilim Do‘koni — Kosmetik Packlar</h2>
          <small className="muted">
            Discord / Steam uslubidagi banner, shaffof PNG ramka, avatar yoki unvon yuklang (PNG/WebP/GIF, maks 2 MB).
          </small>
        </div>
      </div>

      {!!error && <ErrorBox error={error} />}

      <form onSubmit={onUpload} style={{ display: "grid", gap: 12, marginTop: 14, marginBottom: 24 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
          <Field label="Pack turi">
            <select value={slot} onChange={(e) => setSlot(e.target.value as any)}>
              <option value="banner">Banner (16:5 keng rasm)</option>
              <option value="frame">Avatar ramkasi (1:1 shaffof PNG)</option>
              <option value="avatar">Avatar (1:1 kvadrat rasm)</option>
              <option value="title">Unvon (matnli badge)</option>
            </select>
          </Field>
          <Field label="Nomi">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Cyber Dragon Banner" required maxLength={80} />
          </Field>
          <Field label="Narxi (Bilim Coin)">
            <input type="number" min={0} max={100000} value={price} onChange={(e) => setPrice(e.target.value)} required />
          </Field>
          <Field label="Darajasi (Rarity)">
            <select value={rarity} onChange={(e) => setRarity(e.target.value)}>
              <option value="common">Oddiy</option>
              <option value="rare">Noyob</option>
              <option value="epic">Epik</option>
              <option value="legendary">Afsonaviy</option>
            </select>
          </Field>
        </div>

        <Field label="Qisqa tavsif">
          <input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="O‘quvchilar uchun qisqa ta’rif…" maxLength={200} />
        </Field>

        {slot === "title" ? (
          <Field label="Unvon matni">
            <input value={titleText} onChange={(e) => setTitleText(e.target.value)} placeholder="Masalan: Kiber Chempion" required maxLength={60} />
          </Field>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
            <Field label="Rasm faylini yuklash (PNG / WebP / GIF)">
              <input type="file" accept="image/png,image/webp,image/gif,image/jpeg,image/svg+xml" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </Field>
            <Field label="Yoki tashqi rasm havolasi (ixtiyoriy)">
              <input type="url" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} placeholder="https://..." />
            </Field>
          </div>
        )}

        <div>
          <button className="btn primary" disabled={busy}>
            <Upload size={15} /> {busy ? "Yuklanmoqda…" : "Do‘konga qo‘shish"}
          </button>
        </div>
      </form>

      <h3 style={{ margin: "0 0 12px" }}>Yuklangan packlar ({items.length})</h3>
      {list.loading ? (
        <Busy />
      ) : !items.length ? (
        <Empty title="Hali maxsus packlar yuklanmagan" text="Yuqoridagi forma orqali birinchi banner, ramka yoki avatarni qo‘shing." />
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 12 }}>
          {items.map((it: any) => (
            <div key={it.id} className="panel" style={{ padding: 12, display: "flex", flexDirection: "column", gap: 8 }}>
              {it.image_url && (
                <div style={{ height: 90, borderRadius: 10, overflow: "hidden", background: "#0f172a", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <img src={it.image_url} alt={it.name} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: it.slot === "banner" ? "cover" : "contain", width: it.slot === "banner" ? "100%" : "auto", height: it.slot === "banner" ? "100%" : "auto" }} />
                </div>
              )}
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <strong>{it.name}</strong>
                <Pill tone="neutral">{it.slot}</Pill>
              </div>
              <small className="muted">{it.price} Coin · {it.rarity}</small>
              <button type="button" className="btn secondary tiny" onClick={() => onDelete(it.id)}>
                <Trash2 size={13} /> O‘chirish
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function OwnerPlanCatalog() {
  const result = useData<{ plans: TeacherPlan[]; can_edit: boolean }>(base + "/billing/plans");
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  async function save(e: FormEvent<HTMLFormElement>, plan: TeacherPlan) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const data = {
      revision: plan.revision,
      price: plan.id === "free" ? 0 : Number(form.get("price")),
      max_groups: Number(form.get("max_groups")),
      max_students: Number(form.get("max_students")),
      max_questions: Number(form.get("max_questions")),
      reason: String(form.get("reason") || ""),
      disabled_features: CONFIGURABLE_TEACHER_FEATURES.filter(f => teacherFeatureAllowed(plan.id,f) && !form.has("feature:"+f)),
    };
    if (!window.confirm("Yangi limit va ruxsatlar mavjud workspacelarga ham qo‘llanadi. Eski buyurtma summalari va ma’lumotlar saqlanadi. Tasdiqlaysizmi?")) return;
    setBusy(true); setError(null);
    try {
      await api(base + "/billing/plans/" + plan.id, { method: "PUT", data });
      toast("Tarif saqlandi");
      result.reload();
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }
  return <section className="panel" style={{ margin: "14px 0" }}>
    <h3>Tariflar katalogi</h3>
    <p className="muted">Narx yangi buyurtmalar uchun; limitlar barcha tegishli workspacelarga darhol tatbiq etiladi. Eski ma’lumotlar o‘chirilmaydi.</p>
    {result.loading ? <Busy /> : result.error ? <ErrorBox error={result.error} retry={result.reload} /> : <>
      {!!error && <ErrorBox error={error} retry={() => { setError(null); result.reload(); }} />}
      {result.data?.plans.map(plan => <form key={plan.id + plan.revision} onSubmit={e => void save(e, plan)} style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
        <h4>{plan.name}</h4>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 8 }}>
          <Field label="Oylik narx (so‘m)"><input name="price" type="number" min={plan.id === "free" ? 0 : 1000} max={10000000} step={1} defaultValue={plan.price} disabled={busy || !result.data?.can_edit || plan.id === "free"} required /></Field>
          <Field label="Guruhlar"><input name="max_groups" type="number" min={1} max={1000} defaultValue={plan.max_groups} disabled={busy || !result.data?.can_edit} required /></Field>
          <Field label="Faol o‘quvchilar"><input name="max_students" type="number" min={1} max={50000} defaultValue={plan.max_students} disabled={busy || !result.data?.can_edit} required /></Field>
          <Field label="Savollar"><input name="max_questions" type="number" min={1} max={250000} defaultValue={plan.max_questions} disabled={busy || !result.data?.can_edit} required /></Field>
        </div>
        {CONFIGURABLE_TEACHER_FEATURES.some(f=>teacherFeatureAllowed(plan.id,f)) && <fieldset style={{margin:"12px 0",border:"1px solid var(--line)",padding:12}}>
          <legend>Tarif imkoniyatlari</legend><p className="muted">Belgini olib tashlash yangi kirishlarni cheklaydi, ma’lumotlar saqlanadi. Tahlil o‘chsa, bilim xaritasi va individual vazifa ham yopiladi. Bilim xaritasi o‘chsa, individual vazifa ham yopiladi.</p>
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(230px,1fr))",gap:8}}>{CONFIGURABLE_TEACHER_FEATURES.filter(f=>teacherFeatureAllowed(plan.id,f)).map(f=><label key={f} style={{display:"flex",gap:8,alignItems:"center"}}><input style={{width:"auto"}} name={"feature:"+f} type="checkbox" defaultChecked={!plan.disabled_features?.includes(f)} disabled={busy||!result.data?.can_edit}/>{TEACHER_FEATURE_LABELS[f]}</label>)}</div>
        </fieldset>}
        {result.data?.can_edit && <><Field label="O‘zgarish sababi"><input name="reason" minLength={3} maxLength={300} required disabled={busy} /></Field><button className="btn primary tiny" disabled={busy}>Tarifni saqlash</button></>}
      </form>)}
    </>}
  </section>;
}

function OwnerBillingPage() {
  const toast = useToast();
  const data = useData("/api/v2/owner/billing/orders");
  const keysData = useData("/api/v2/owner/billing/keys");
  const teachers = useData("/api/v2/owner/teachers?limit=100");
  const [keyPlan, setKeyPlan] = useState<"pro" | "center">("pro");
  const [keyDays, setKeyDays] = useState("30");
  const [keyUses, setKeyUses] = useState("1");
  const [keyNote, setKeyNote] = useState("");
  const [grantTenant, setGrantTenant] = useState("");
  const [grantPlan, setGrantPlan] = useState<"pro" | "center" | "free">("pro");
  const [grantDays, setGrantDays] = useState("30");
  const [busy, setBusy] = useState(false);

  async function approve(id: string, expectedAmount: number, kind?: string) {
    const transaction = window.prompt("Bankdan tekshirilgan haqiqiy tranzaksiya ID (kamida 8 belgi):");
    if (!transaction || transaction.trim().length < 8) return;
    const amount = window.prompt("Bankda tushgan aniq summa (so‘m):", String(expectedAmount));
    if (amount === null || Number(amount) !== expectedAmount) { toast("Summa mos emas"); return; }
    const time = window.prompt("Bank tranzaksiya vaqti (ISO format, masalan 2026-11-27T09:30:00+05:00):");
    const occurredAt = Math.floor(Date.parse(time || "") / 1000);
    if (!Number.isFinite(occurredAt) || !time || !/(Z|[+-]\d{2}:\d{2})$/.test(time)) { toast("Vaqt yoki vaqt zonasi noto‘g‘ri"); return; }
    setBusy(true);
    try {
      const path = kind ? "/reconcile/" + encodeURIComponent(kind) + "/" + encodeURIComponent(id) : "/orders/" + encodeURIComponent(id) + "/approve";
      await api("/api/v2/owner/billing" + path, { method: "POST", data: {transaction_id:transaction.trim(),amount:Number(amount),occurred_at:occurredAt} });
      toast("To‘lov tasdiqlandi!");
      data.reload();
    } catch (e: any) { toast(e?.message || "Xatolik"); }
    finally { setBusy(false); }
  }

  async function reject(id: string) {
    setBusy(true);
    try {
      await api("/api/v2/owner/billing/orders/" + encodeURIComponent(id) + "/reject", { method: "POST", data: {} });
      toast("Buyurtma rad etildi");
      data.reload();
    } catch (e: any) {
      toast(e?.message || "Xatolik");
    } finally {
      setBusy(false);
    }
  }

  async function grant(e: FormEvent) {
    e.preventDefault();
    if (!grantTenant) return;
    setBusy(true);
    try {
      await api("/api/v2/owner/billing/grant", {
        method: "POST",
        data: { tenant_id: grantTenant, plan: grantPlan, days: Number(grantDays || 30), note: "Owner bergan" },
      });
      toast("Tarif qo‘lda belgilandi!");
      data.reload();
    } catch (e: any) {
      toast(e?.message || "Xatolik");
    } finally {
      setBusy(false);
    }
  }

  async function createKey(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api("/api/v2/owner/billing/keys", {
        method: "POST",
        data: { plan: keyPlan, days: Number(keyDays || 30), max_uses: Number(keyUses || 1), note: keyNote },
      });
      await navigator.clipboard?.writeText(res.code).catch(() => {});
      toast("Product Key yaratildi va nusxalandi: " + res.code);
      setKeyNote("");
      keysData.reload();
    } catch (e: any) {
      toast(e?.message || "Xatolik");
    } finally {
      setBusy(false);
    }
  }

  async function deleteKey(id: string) {
    await api("/api/v2/owner/billing/keys/" + encodeURIComponent(id), { method: "DELETE" });
    toast("Kalit o‘chirildi");
    keysData.reload();
  }

  const orders: any[] = data.data?.orders || [];
  const pKeys: any[] = keysData.data?.items || [];
  return (
    <section className="panel">
      <div className="panel-title">
        <div>
          <h2 style={{ margin: 0 }}>To‘lovlar va Tariflar boshqaruvi</h2>
          <small className="muted">
            Avtomatik Telegram bot orqali tasdiqlangan yoki chek yuklangan buyurtmalar. Karta raqamini «Sozlamalar» da kiriting.
          </small>
        </div>
      </div>

      <OwnerFinanceOverview />
      <OwnerPlanCatalog />

      <form onSubmit={grant} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", padding: 12, borderRadius: 12, background: "#f8fafc", border: "1px solid var(--line)", margin: "14px 0 18px" }}>
        <Field label="Workspace (O‘qituvchi)">
          <select value={grantTenant} onChange={(e) => setGrantTenant(e.target.value)} required>
            <option value="">Tanlang…</option>
            {(teachers.data?.items || []).map((t: any) => (
              <option key={t.id} value={t.id}>{t.name} ({t.display_name})</option>
            ))}
          </select>
        </Field>
        <Field label="Tarif">
          <select value={grantPlan} onChange={(e) => setGrantPlan(e.target.value as any)}>
            <option value="pro">Ustoz Pro</option>
            <option value="center">Ultra</option>
            <option value="free">Start (Bepul)</option>
          </select>
        </Field>
        <Field label="Kun">
          <input type="number" min={0} max={3650} value={grantDays} onChange={(e) => setGrantDays(e.target.value)} style={{ width: 90 }} />
        </Field>
        <button className="btn primary tiny" disabled={busy}>Qo‘lda yoqish</button>
      </form>

      {/* Product Key Generator */}
      <div style={{ padding: 14, borderRadius: 12, background: "#f8fafc", border: "1px solid var(--line)", marginBottom: 18 }}>
        <strong style={{ display: "inline-flex", alignItems: "center", gap: 6, marginBottom: 8 }}><KeyRound size={15} color="#d97706" /> Product Key yaratish (Tarif kaliti)</strong>
        <form onSubmit={createKey} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginBottom: 12 }}>
          <Field label="Tarif">
            <select value={keyPlan} onChange={(e) => setKeyPlan(e.target.value as any)}>
              <option value="pro">Ustoz Pro</option>
              <option value="center">Ultra</option>
            </select>
          </Field>
          <Field label="Muddat (kun)">
            <input type="number" min={1} max={3650} value={keyDays} onChange={(e) => setKeyDays(e.target.value)} style={{ width: 90 }} />
          </Field>
          <Field label="Ishlatish soni">
            <input type="number" min={1} max={500} value={keyUses} onChange={(e) => setKeyUses(e.target.value)} style={{ width: 90 }} />
          </Field>
          <Field label="Izoh (ixtiyoriy)">
            <input value={keyNote} onChange={(e) => setKeyNote(e.target.value)} placeholder="Masalan: Akmal ustozga" maxLength={120} />
          </Field>
          <button className="btn primary tiny" disabled={busy}>+ Kalit yaratish</button>
        </form>
        {pKeys.length > 0 && (
          <div style={{ display: "grid", gap: 6 }}>
            {pKeys.map((k: any) => (
              <div key={k.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", padding: "8px 10px", background: "#fff", borderRadius: 8, border: "1px solid var(--line)", fontSize: 13 }}>
                <div>
                  <strong style={{ letterSpacing: 0.6 }}>{k.code}</strong>{" "}
                  <small className="muted">· {(k.plan === "center" ? "ULTRA" : k.plan.toUpperCase())} · {k.days} kun · {k.used_count}/{k.max_uses} ishlatildi {k.note ? "· " + k.note : ""}</small>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button type="button" className="btn secondary tiny" onClick={() => { navigator.clipboard.writeText(k.code); toast("Kalit nusxalandi"); }}>Nusxa</button>
                  <button type="button" className="btn secondary tiny" onClick={() => deleteKey(k.id)}>O‘chirish</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {(data.data?.content_orders || []).length > 0 && <div className="table-scroll" style={{marginBottom:18}}>
        <h3>Kitob, test va o‘quvchi tariflari — bank tekshiruvi</h3>
        <table><thead><tr><th>Buyurtma</th><th>Summa</th><th>Amal</th></tr></thead><tbody>
          {(data.data?.content_orders || []).map((o: any) => <tr key={o.kind+":"+o.id}>
            <td>{o.kind} · {o.label}<small className="muted" style={{display:"block"}}>{o.id}</small></td>
            <td>{Number(o.unique_amount).toLocaleString("ru-RU")} so‘m</td>
            <td><button className="btn primary tiny" disabled={busy} onClick={() => approve(o.id,Number(o.unique_amount),o.kind)}>Tasdiqlash</button></td>
          </tr>)}
        </tbody></table>
      </div>}
      {data.loading ? <Busy /> : !orders.length ? (
        <Empty title="Hali to‘lov buyurtmalari yo‘q" text="O‘qituvchilar tarif tanlaganda shu yerda chiqadi." />
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>O‘qituvchi</th>
                <th>Tarif</th>
                <th>Aniq summa</th>
                <th>Chek / Izoh</th>
                <th>Holat</th>
                <th>Amal</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o: any) => (
                <tr key={o.id}>
                  <td><strong>{o.tenant_name}</strong><small className="muted" style={{ display: "block" }}>{o.teacher_name}</small></td>
                  <td>{(o.plan === "center" ? "ULTRA" : o.plan.toUpperCase())} ({o.months} oy)</td>
                  <td><strong>{Number(o.unique_amount).toLocaleString("ru-RU")} so‘m</strong></td>
                  <td>
                    {o.receipt_key && (
                      <a href={"/api/v2/media/" + o.receipt_key} target="_blank" rel="noreferrer" className="btn secondary tiny">
                        Chekni ko‘rish
                      </a>
                    )}
                    {o.tx_note && <small className="muted" style={{ display: "block", marginTop: 4 }}>{o.tx_note}</small>}
                  </td>
                  <td>
                    <Pill tone={o.status === "paid" ? "green" : o.status === "rejected" ? "red" : "amber"}>
                      {o.status === "paid" ? "To‘landi" : o.status === "rejected" ? "Rad etildi" : "Kutilmoqda"}
                    </Pill>
                  </td>
                  <td>
                    {o.status === "pending" && (
                      <div style={{ display: "flex", gap: 6 }}>
                        <button type="button" className="btn primary tiny" disabled={busy} onClick={() => approve(o.id,Number(o.unique_amount))}>Tasdiqlash</button>
                        <button type="button" className="btn secondary tiny" disabled={busy} onClick={() => reject(o.id)}>Rad</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const ADMIN_PERM_OPTIONS = [
  ["moderation", "Moderatsiya navbati"],
  ["store", "Umumiy savollar bazasi"],
  ["library", "Kutubxona & Pullik testlar"],
  ["teachers", "O‘qituvchilar & Referral"],
  ["billing", "To‘lovlar & Kalitlar"],
  ["games", "O‘yinlar"],
  ["shop", "Do‘kon / Packlar"],
  ["reports", "Shikoyatlar"],
  ["support", "Support inbox"],
] as const;

function OwnerAdmins() {
  const data = useData(base + "/admins");
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [perms, setPerms] = useState<string[]>(["moderation", "store", "library", "support"]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);

  function togglePerm(k: string) {
    setPerms((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
  }

  async function assign(e: FormEvent) {
    e.preventDefault();
    if (!perms.length) {
      setErr(new Error("Kamida bitta ruxsat tanlang"));
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await api(base + "/admins", {
        method: "POST",
        data: { email: email.trim(), permissions: perms, note: note.trim() },
      });
      toast("Admin tayinlandi!");
      setEmail("");
      setNote("");
      data.reload();
    } catch (e2) {
      setErr(e2);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(uid: string) {
    if (!confirm("Ushbu foydalanuvchidan admin huquqini olib tashlaysizmi?")) return;
    setBusy(true);
    try {
      await api(base + "/admins/" + encodeURIComponent(uid), { method: "DELETE" });
      toast("Admin huquqi bekor qilindi");
      data.reload();
    } catch (e2) {
      setErr(e2);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle
        title="Platforma adminlari"
        description="Asosiy Owner sifatida ishonchli xodimlarga kerakli bo‘limlar bo‘yicha admin ruxsatini berishingiz mumkin."
      />
      {!!err && <ErrorBox error={err} />}
      <section className="panel" style={{ marginBottom: 18 }}>
        <h3 style={{ marginTop: 0 }}>Yangi admin tayinlash / huquqini yangilash</h3>
        <form onSubmit={assign} className="form">
          <div className="row2">
            <Field label="Foydalanuvchi emaili (tizimda ro‘yxatdan o‘tgan)">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="xodim@gmail.com"
              />
            </Field>
            <Field label="Lavozim / Izoh">
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Masalan: Kontent moderator"
              />
            </Field>
          </div>
          <Field label="Ruxsat beriladigan bo‘limlar">
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {ADMIN_PERM_OPTIONS.map(([k, label]) => {
                const active = perms.includes(k);
                return (
                  <button
                    key={k}
                    type="button"
                    className={active ? "btn primary tiny" : "btn secondary tiny"}
                    onClick={() => togglePerm(k)}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </Field>
          <button className="btn primary" disabled={busy}>
            {busy ? "Saqlanmoqda…" : "Admin sifatida saqlash"}
          </button>
        </form>
      </section>

      <section className="panel">
        <h3 style={{ marginTop: 0 }}>Tayinlangan adminlar ({data.data?.items?.length || 0})</h3>
        {data.loading ? (
          <Busy />
        ) : !data.data?.items?.length ? (
          <Empty title="Hali admin tayinlanmagan" text="Yuqoridagi forma orqali xodim emailini kiriting." />
        ) : (
          <div className="moderation-list">
            {data.data.items.map((a: any) => (
              <article className="panel" key={a.user_id} style={{ padding: 14, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <strong>{a.display_name}</strong> <small className="muted">({a.email})</small>
                  {a.note && <small className="muted" style={{ display: "block" }}>{a.note}</small>}
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 6 }}>
                    {(a.permissions || []).map((pm: string) => (
                      <Pill key={pm} tone="green">
                        {ADMIN_PERM_OPTIONS.find(([k]) => k === pm)?.[1] || pm}
                      </Pill>
                    ))}
                  </div>
                </div>
                <button type="button" className="btn danger tiny" disabled={busy} onClick={() => void revoke(a.user_id)}>
                  <Trash2 size={14} /> Huquqni olish
                </button>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function OwnerStoreBank() {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [lvl, setLvl] = useState("");
  const [editing, setEditing] = useState<any>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importPreview, setImportPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const toast = useToast();

  const list = useData(
    base + `/store-items?q=${encodeURIComponent(q)}&category=${encodeURIComponent(cat)}&level=${encodeURIComponent(lvl)}`,
  );

  async function saveQuestion(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const correct = String(fd.get("correct") || "A");
    const payload = {
      title: String(fd.get("title") || "").trim(),
      category: String(fd.get("category") || "Umumiy").trim(),
      topic: String(fd.get("topic") || "").trim(),
      level: String(fd.get("level") || "medium"),
      kind: "single",
      code: "",
      image_url: "",
      explanation: String(fd.get("explanation") || "").trim(),
      points: 1,
      options: [
        { id: "A", text: String(fd.get("optA") || "").trim() },
        { id: "B", text: String(fd.get("optB") || "").trim() },
        { id: "C", text: String(fd.get("optC") || "").trim() },
        { id: "D", text: String(fd.get("optD") || "").trim() },
      ],
      correct: [correct],
    };
    setBusy(true);
    setErr(null);
    try {
      if (editing?.id) {
        if (!editing.editable) return;
        if (!confirm("Yangi versiyani CC BY 4.0 litsenziyasi bilan nashr qilish huquqingizni tasdiqlaysizmi?")) return;

        await api(base + "/store-items/" + encodeURIComponent(editing.id), {
          method: "PUT",
          data: {
            question: {
              ...payload,
              code: editing.question.code || "",
              image_url: editing.question.image_url || "",
              points: editing.question.points ?? 1,
            },
            publication_version: editing.publication_version,
            publication_rights: true,
            license: "CC-BY-4.0",
          },
        });
        toast("Savol yangilandi");
      } else {
        if (!confirm("Kontentni CC BY 4.0 litsenziyasi bilan nashr qilish huquqingiz borligini tasdiqlaysizmi?")) return;

        await api(base + "/store-items", {
          method: "POST",
          data: {
            question: payload,
            publication_rights: true,
            license: "CC-BY-4.0",
          },
        });
        toast("Savol umumiy bazaga qo‘shildi!");
      }
      setEditing(null);
      list.reload();
    } catch (e2) {
      setErr(e2);
    } finally {
      setBusy(false);
    }
  }

  async function runImport(mode: "preview" | "commit") {
    if (!importFile) return;
    setBusy(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append("file", importFile);
      fd.append("mode", mode);

      if (mode === "commit") {
        if (!confirm("Barcha import qilinayotgan savollarni CC BY 4.0 litsenziyasi bilan nashr qilish huquqingiz borligini tasdiqlaysizmi?")) return;

        fd.append("publication_rights", "true");
        fd.append("license", "CC-BY-4.0");
      }
      const res = await api<any>(base + "/store-items/import", {
        method: "POST",
        form: fd,
      });
      if (mode === "preview") {
        setImportPreview(res);
      } else {
        toast(`${res.inserted} ta savol umumiy bazaga yuklandi!${res.duplicate ? ` (${res.duplicate} ta takroriy o‘tkazib yuborildi)` : ""}`);
        setImportOpen(false);
        setImportFile(null);
        setImportPreview(null);
        list.reload();
      }
    } catch (e2) {
      setErr(e2);
    } finally {
      setBusy(false);
    }
  }

    async function remove(itemId: string) {
    if (!confirm("Ushbu savolni umumiy bazadan o‘chirasizmi?")) return;
    setBusy(true);
    try {
      await api(base + "/store-items/" + encodeURIComponent(itemId), { method: "DELETE" });
      toast("Savol o‘chirildi");
      list.reload();
    } catch (e2) {
      setErr(e2);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle
        title="Umumiy savollar bazasi"
        description="Tasdiqlangan barcha umumiy savollar. To‘g‘ridan-to‘g‘ri qo‘shing, tahrirlang yoki o‘chiring."
        actions={
          <div className="actions">
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setImportOpen(true);
                setImportFile(null);
                setImportPreview(null);
                setErr(null);
              }}
            >
              <Upload size={16} /> Excel / CSV Import
            </button>
            <button
              type="button"
              className="btn primary"
            onClick={() =>
              setEditing({
                question: {
                  title: "",
                  category: cat || "Matematika",
                  topic: "",
                  level: "medium",
                  explanation: "",
                  options: [
                    { id: "A", text: "" },
                    { id: "B", text: "" },
                    { id: "C", text: "" },
                    { id: "D", text: "" },
                  ],
                  correct: ["A"],
                },
              })
            }
          >
            <Plus size={16} /> Yangi savol qo‘shish
            </button>
          </div>
        }
      />
      {!!err && <ErrorBox error={err} />}
      <div className="panel" style={{ marginBottom: 14 }}>
        <div className="filters">
          <div className="search-input">
            <Search size={16} />
            <input
              placeholder="Savol matni bo‘yicha qidirish…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">Barcha fanlar</option>
            {(list.data?.categories || []).map((c: string) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select value={lvl} onChange={(e) => setLvl(e.target.value)}>
            <option value="">Barcha darajalar</option>
            <option value="easy">Oson</option>
            <option value="medium">O‘rta</option>
            <option value="hard">Qiyin</option>
          </select>
        </div>
      </div>

      {list.loading ? (
        <Busy />
      ) : list.error ? (
        <ErrorBox error={list.error} retry={list.reload} />
      ) : !list.data?.items?.length ? (
        <div className="panel"><Empty title="Savollar topilmadi" text="Filtrni tozalang yoki yangi savol qo‘shing." /></div>
      ) : (
        <div className="moderation-list">
          {list.data.items.map((it: any) => (
            <article className="panel" key={it.id} style={{ padding: 14 }}>
              <div className="panel-title">
                <div>
                  <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
                    <Pill tone="green">{it.category}</Pill>
                    <Pill tone="neutral">{it.level}</Pill>
                  </div>
                  <strong>{it.question?.title}</strong>
                  <small className="muted" style={{ display: "block", marginTop: 4 }}>
                    {(it.question?.options || []).map((o: any) => `${o.id}) ${o.text}`).join(" · ")} · Javob: {(it.question?.correct || []).join(",")}
                  </small>
                </div>
                <div className="actions">
                  <button type="button" className="btn secondary tiny" disabled={
                    !it.editable ||
                    it.question?.kind !== "single" ||
                    it.question?.options?.length !== 4 ||
                    !it.question.options.every(
                      (option: any, index: number) =>
                        option.id === ["A", "B", "C", "D"][index]
                    ) ||
                    it.question?.correct?.length !== 1
                  }
                  onClick={() => setEditing(it)}>
                    <Pencil size={13} /> Tahrir
                  </button>
                  <button type="button" className="btn danger tiny" disabled={busy} onClick={() => void remove(it.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {importOpen && (
        <Modal
          title="Umumiy bazaga Excel / CSV import"
          close={() => {
            setImportOpen(false);
            setImportPreview(null);
            setErr(null);
          }}
        >
          <div className="form">
            {!!err && <ErrorBox error={err} />}
            <p className="muted" style={{ marginTop: 0 }}>
              Bilim UZ Excel (.xlsx) yoki CSV shablonidagi savollarni yuklang. Avval <strong>Tekshirish</strong> orqali har bir savolni ko‘ring, so‘ng <strong>Umumiy bazaga yuklash</strong> tugmasini bosing.
            </p>
            <Field label="Excel (.xlsx) yoki CSV fayl">
              <input
                type="file"
                accept=".xlsx,.csv"
                onChange={(e) => {
                  setImportFile(e.target.files?.[0] || null);
                  setImportPreview(null);
                  setErr(null);
                }}
              />
            </Field>
            {importPreview?.summary && (
              <div className="panel" style={{ background: "#f8fafc", padding: 12 }}>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                  <Pill tone="neutral">Jami: {importPreview.summary.total}</Pill>
                  <Pill tone="green">Yaroqli: {importPreview.summary.valid}</Pill>
                  <Pill tone="amber">Takroriy: {importPreview.summary.duplicate}</Pill>
                  {importPreview.summary.invalid > 0 && (
                    <Pill tone="red">Xato: {importPreview.summary.invalid}</Pill>
                  )}
                </div>
                {Array.isArray(importPreview.rows) && importPreview.rows.length > 0 && (
                  <div style={{ maxHeight: 280, overflowY: "auto", border: "1px solid #e2e8f0", borderRadius: 10, background: "#fff" }}>
                    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
                      <thead>
                        <tr style={{ background: "#f1f5f9", textAlign: "left" }}>
                          <th style={{ padding: "7px 8px" }}>#</th>
                          <th style={{ padding: "7px 8px" }}>Savol matni</th>
                          <th style={{ padding: "7px 8px" }}>Fan / Daraja</th>
                          <th style={{ padding: "7px 8px" }}>Javob</th>
                          <th style={{ padding: "7px 8px" }}>Holat</th>
                        </tr>
                      </thead>
                      <tbody>
                        {importPreview.rows.map((r: any) => (
                          <tr key={r.row} style={{ borderTop: "1px solid #f1f5f9" }}>
                            <td style={{ padding: "6px 8px", color: "#64748b" }}>{r.row}</td>
                            <td style={{ padding: "6px 8px", maxWidth: 260 }}>
                              <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.title}>
                                {r.title || "—"}
                              </div>
                              {r.errors?.length > 0 && (
                                <small style={{ color: "#b91c1c", display: "block" }}>
                                  {r.errors.map((e: any) => `${e.column}: ${e.message}`).join("; ")}
                                </small>
                              )}
                            </td>
                            <td style={{ padding: "6px 8px" }}>
                              {r.category || "—"} · {r.level || "—"}
                            </td>
                            <td style={{ padding: "6px 8px", fontWeight: 700 }}>{r.correct || "—"}</td>
                            <td style={{ padding: "6px 8px" }}>
                              <Pill tone={r.status === "valid" ? "green" : r.status === "duplicate" ? "amber" : "red"}>
                                {r.status === "valid" ? "Yaroqli" : r.status === "duplicate" ? "Takroriy" : "Xato"}
                              </Pill>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
            <div className="actions">
              <button
                type="button"
                className="btn secondary"
                disabled={busy || !importFile}
                onClick={() => void runImport("preview")}
              >
                {busy ? "Tekshirilmoqda…" : "1. Tekshirish (Preview)"}
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || !importFile || !importPreview || !importPreview.summary?.valid}
                onClick={() => void runImport("commit")}
              >
                {busy ? "Yuklanmoqda…" : `2. Umumiy bazaga yuklash (${importPreview?.summary?.valid || 0})`}
              </button>
            </div>
          </div>
        </Modal>
      )}

            {editing && (
        <Modal title={editing.id ? "Savolni tahrirlash" : "Umumiy bazaga yangi savol"} close={() => setEditing(null)}>
          <form onSubmit={saveQuestion} className="form">
            <Field label="Savol matni">
              <textarea name="title" required rows={2} defaultValue={editing.question?.title || ""} />
            </Field>
            <div className="row2">
              <Field label="Fan / Pack">
                <input name="category" required defaultValue={editing.question?.category || ""} />
              </Field>
              <Field label="Daraja">
                <select name="level" defaultValue={editing.question?.level || "medium"}>
                  <option value="easy">Oson</option>
                  <option value="medium">O‘rta</option>
                  <option value="hard">Qiyin</option>
                </select>
              </Field>
            </div>
            <div className="row2">
              <Field label="A variant">
                <input name="optA" required defaultValue={editing.question?.options?.[0]?.text || ""} />
              </Field>
              <Field label="B variant">
                <input name="optB" required defaultValue={editing.question?.options?.[1]?.text || ""} />
              </Field>
            </div>
            <div className="row2">
              <Field label="C variant">
                <input name="optC" required defaultValue={editing.question?.options?.[2]?.text || ""} />
              </Field>
              <Field label="D variant">
                <input name="optD" required defaultValue={editing.question?.options?.[3]?.text || ""} />
              </Field>
            </div>
            <div className="row2">
              <Field label="To‘g‘ri javob">
                <select name="correct" defaultValue={editing.question?.correct?.[0] || "A"}>
                  <option value="A">A</option>
                  <option value="B">B</option>
                  <option value="C">C</option>
                  <option value="D">D</option>
                </select>
              </Field>
              <Field label="Mavzu (ixtiyoriy)">
                <input name="topic" defaultValue={editing.question?.topic || ""} />
              </Field>
            </div>
            <Field label="Izoh (ixtiyoriy)">
              <input name="explanation" defaultValue={editing.question?.explanation || ""} />
            </Field>
            <button className="btn primary full" disabled={busy}>
              {busy ? "Saqlanmoqda…" : "Saqlash"}
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
