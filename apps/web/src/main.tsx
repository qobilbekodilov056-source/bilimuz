import { teacherFeatureAllowed } from "../../../packages/shared/teacher-plans";
if (typeof window !== "undefined" && window.location.protocol === "http:" && window.location.hostname === "bilimuz.dpdns.org") {
  window.location.replace("https://" + window.location.host + window.location.pathname + window.location.search + window.location.hash);
}
import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  NavLink,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowRight,
  BarChart3,
  Bell,
  BookMarked,
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  CreditCard,
  FolderOpen,
  Grid2X2,
  LifeBuoy,
  Lock,
  LogOut,
  Menu,
  MessageCircle,
  Search,
  Settings,
  ShieldCheck,
  Store,
  Users,
  X,
  Zap,
} from "lucide-react";
import { api } from "./api";
import { Busy, ErrorBox, ToastProvider, useData } from "./ui";
const AuthPage = lazy(() => import("./pages-auth").then(m => ({ default: m.AuthPage })));
const TokenPage = lazy(() => import("./pages-auth").then(m => ({ default: m.TokenPage })));
const Dashboard = lazy(() => import("./pages-teacher").then(m => ({ default: m.Dashboard })));
const Questions = lazy(() => import("./pages-teacher").then(m => ({ default: m.Questions })));
const TeacherTextbooks = lazy(() => import("./private-textbooks").then(m => ({ default: m.TeacherTextbooks })));
const GroupsStudents = lazy(() => import("./pages-teacher").then(m => ({ default: m.GroupsStudents })));
const Cards = lazy(() => import("./pages-teacher").then(m => ({ default: m.Cards })));
const Analytics = lazy(() => import("./pages-teacher").then(m => ({ default: m.Analytics })));
const ImportPage = lazy(() => import("./pages-teacher").then(m => ({ default: m.ImportPage })));
const StorePage = lazy(() => import("./pages-teacher").then(m => ({ default: m.StorePage })));
const SupportPage = lazy(() => import("./pages-teacher").then(m => ({ default: m.SupportPage })));
const SettingsPage = lazy(() => import("./pages-teacher").then(m => ({ default: m.SettingsPage })));
const JournalPage = lazy(() => import("./pages-teacher").then(m => ({ default: m.JournalPage })));
const ExamPage = lazy(() => import("./pages-exam").then(m => ({ default: m.ExamPage })));
const PracticeCatalog = lazy(() => import("./pages-exam").then(m => ({ default: m.PracticeCatalog })));
const PracticeExam = lazy(() => import("./pages-exam").then(m => ({ default: m.PracticeExam })));
const LibraryCatalog = lazy(() => import("./pages-library").then(m => ({ default: m.LibraryCatalog })));
const LibraryBookReader = lazy(() => import("./pages-library").then(m => ({ default: m.LibraryBookReader })));
const LibraryStudio = lazy(() => import("./pages-library").then(m => ({ default: m.LibraryStudio })));
const GamesCatalogPage = lazy(() => import("./pages-games").then(m => ({ default: m.GamesCatalogPage })));
const GamePlayPage = lazy(() => import("./pages-games").then(m => ({ default: m.GamePlayPage })));
const StudentAssignmentsPage = lazy(() => import("./pages-assignments").then(m => ({ default: m.StudentAssignmentsPage })));
const TeacherAssignmentsPage = lazy(() => import("./pages-assignments").then(m => ({ default: m.TeacherAssignmentsPage })));
const StudentCabinetPage = lazy(() => import("./pages-student-hub").then(m => ({ default: m.StudentCabinetPage })));
const LearnerCabinetPage = lazy(() => import("./pages-learner").then(m => ({ default: m.LearnerCabinetPage })));
import { LandingPage } from "./pages-landing";
const ChatPage = lazy(() => import("./pages-chat").then(m => ({ default: m.ChatPage })));
const StandalonePricingPage = lazy(() => import("./pages-pricing").then(m => ({ default: m.StandalonePricingPage })));
const TeacherParentCenter = lazy(() => import("./teacher-parent-center").then(m => ({ default: m.TeacherParentCenter })));
const ParentPortal = lazy(() => import("./pages-parent").then(m => ({ default: m.ParentPortal })));
const OwnerPage = lazy(() => import("./pages-owner").then(m => ({ default: m.OwnerPage })));
import { AccountContext, ConfigContext, DEFAULT_FLAGS, DEFAULT_PLAN_STATE, PlanContext, useConfig, usePlan, type PlanState } from "./app-context";
import "./style.css";


function ProGate({ title, desc, children }: { title: string; desc: string; children: any }) {
  const { plan, loading } = usePlan();
  if (loading || teacherFeatureAllowed(plan.id, "studio_tools")) return children;
  return (
    <div className="pro-gate-card">
      <div className="pro-gate-icon">
        <Lock size={28} />
      </div>
      <span className="pro-gate-eyebrow">USTOZ PRO FUNKSIYASI</span>
      <h1>{title} qulflangan</h1>
      <p>{desc}</p>
      <div className="pro-gate-compare">
        <div>
          <small>Joriy tarifingiz</small>
          <strong>{plan.name}</strong>
        </div>
        <div>
          <small>Talab etiladi</small>
          <strong style={{ color: "#0c8066" }}>Ustoz Pro / Ultra</strong>
        </div>
      </div>
      <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
        <Link to="/pricing" className="btn primary">
          <Zap size={15} /> Ustoz Pro ga o‘tish
        </Link>
        <Link to="/studio" className="btn secondary">
          Boshqaruvga qaytish
        </Link>
      </div>
    </div>
  );
}

function FeatureGate({ enabled, title, children }: { enabled: boolean; title: string; children: any }) {
  if (enabled) return children;
  return (
    <div className="policy-page" style={{ textAlign: "center", padding: "64px 20px" }}>
      <h1>{title} vaqtincha yopiq</h1>
      <p className="muted">Ushbu bo‘lim platforma administratori tomonidan vaqtincha o‘chirib qo‘yilgan.</p>
      <Link to="/" className="btn primary" style={{ marginTop: 14, display: "inline-flex" }}>
        Bosh sahifaga qaytish
      </Link>
    </div>
  );
}

const nav = [
  ["", "Boshqaruv", Grid2X2],
  ["questions", "Savollar bazasi", BookOpen],
  ["imports", "Import markazi", ArrowDownToLine],
  ["cards", "Test kartalari", ClipboardList],
  ["groups", "Guruhlar", FolderOpen],
  ["students", "O‘quvchilar", Users],
  ["textbooks", "Darsliklar", BookOpen],
  ["journal", "Kurs jurnali", CalendarDays],
  ["assignments", "Vazifalar", ClipboardList],
  ["chat", "Guruhlar chati", MessageCircle],
  ["parents", "Ota-onalar", Users],
  ["library", "Kutubxona", BookMarked],
  ["analytics", "Analitika", BarChart3],
  ["store", "Savollar do‘koni", Store],
] as const;
function Brand({ inverse = false }: { inverse?: boolean }) {
  return (
    <Link className={"brand " + (inverse ? "inverse" : "")} to="/">
      <img className="brand-logo" src="/logo.png" alt="Bilim UZ" />
      <span>
        Bilim <b>UZ</b>
        <small>O‘QITISH. BAHOLASH. RIVOJLANISH.</small>
      </span>
    </Link>
  );
}
function StudioShell() {
  const account = useData("/api/v2/auth/me");
  const [planState, setPlanState] = useState<PlanState>(DEFAULT_PLAN_STATE);
  const planInfo = planState.plan;
  const isConfirmedTeacher =
    !account.loading &&
    !account.error &&
    account.data?.user?.scope === "teacher" &&
    account.data?.user?.account_type !== "learner";
  useEffect(() => {
    if (!isConfirmedTeacher) return;
    fetch("/api/v2/teacher/billing/status", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.plan) {
          setPlanState({
            plan: d.plan,
            usage: d.usage || DEFAULT_PLAN_STATE.usage,
            loading: false,
          });
        } else {
          setPlanState((p) => ({ ...p, loading: false }));
        }
      })
      .catch(() => setPlanState((p) => ({ ...p, loading: false })));
  }, [isConfirmedTeacher]);
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false),
    [search, setSearch] = useState("");
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menuClose = useRef<HTMLButtonElement>(null);
  const [mobile, setMobile] = useState(() => window.matchMedia("(max-width: 760px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const update = () => { setMobile(query.matches); if (!query.matches) setOpen(false); };
    query.addEventListener("change", update);
    update();
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => { setOpen(false); }, [location.pathname]);
  useEffect(() => {
    if (!open || !mobile) return;
    menuClose.current?.focus();
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = old;
      requestAnimationFrame(() => menuTrigger.current?.focus());
    };
  }, [open, mobile]);
  if (account.loading) return <Busy />;
  if (account.error) {
    if ((account.error as any).status === 401)
      return <Navigate to="/login" replace />;
    return <ErrorBox error={account.error} retry={account.reload} />;
  }
  if (account.data?.user.scope !== "teacher")
    return <Navigate to="/owner" replace />;
  if (account.data?.user?.account_type === "learner")
    return <Navigate to="/learner" replace />;
  const current = nav.find(
    (x) => location.pathname === "/studio" + (x[0] ? "/" + x[0] : ""),
  );
  const title =
    current?.[1] ||
    (location.pathname.endsWith("support") ? "Bilim UZ Support" : "Sozlamalar");
  async function logout() {
    await api("/api/v2/auth/logout", { method: "POST", data: {} });
    navigate("/login");
  }
  return (
    <AccountContext.Provider
      value={{ ...account.data, reload: account.reload }}
    >
      <a className="skip-link" href="#main-content" inert={mobile && open}>
        Asosiy mazmunga o‘tish
      </a>
      <div
        className={"drawer-backdrop " + (open ? "visible" : "")}
        onClick={() => setOpen(false)}
      />
      <aside
        className={"dock " + (open ? "open" : "")}
        id="studio-navigation"
        aria-label="Asosiy navigatsiya"
        role={mobile && open ? "dialog" : undefined}
        aria-modal={mobile && open ? true : undefined}
        inert={mobile && !open}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === "Escape") {
            setOpen(false);
            return;
          }
          if (e.key === "Tab") {
            const items = Array.from(
              e.currentTarget.querySelectorAll<HTMLElement>(
                "a[href],button:not([disabled])",
              ),
            ).filter((item) => item.getClientRects().length > 0);
            const first = items[0],
              last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault();
              last?.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault();
              first?.focus();
            }
          }
        }}
      >
        <div className="dock-brand">
          <Brand inverse />
          <button
            className="icon-btn mobile-only"
            aria-label="Menyuni yopish"
            ref={menuClose}
            onClick={() => setOpen(false)}
          >
            <X />
          </button>
        </div>
        <Link
          className="support-cta"
          to="/studio/support"
          onClick={() => setOpen(false)}
        >
          <LifeBuoy size={18} />
          <span>
            Bilim UZ Support<small>Yordam doim yoningizda</small>
          </span>
          <ChevronRight size={15} />
        </Link>
        <div className="nav-caption">ISH MAYDONI</div>
        <nav>
          {nav.map(([path, label, Icon]) => (
            <NavLink
              key={path}
              to={"/studio" + (path ? "/" + path : "")}
              end={!path}
              onClick={() => setOpen(false)}
            >
              <Icon size={19} />
              <span>{label}</span>
              {path === "imports" && <small>UZ</small>}
            </NavLink>
          ))}
        </nav>
        <div className="dock-bottom">
          {account.data?.user?.is_admin && (
            <NavLink to="/owner" className="dock-link" style={{ background: "#eef2ff", color: "#4338ca", fontWeight: 700, marginBottom: 6 }}>
              <ShieldCheck size={17} color="#4338ca" /> Admin paneli
            </NavLink>
          )}
          <NavLink to="/pricing" className="dock-plan-btn">
          <CreditCard size={16} />
          <span className="dock-plan-copy">
            <strong>{planInfo && planInfo.id !== "free" ? planInfo.name + (planInfo.source === "trial" ? " Trial" : "") : "Tarifni yangilash"}</strong>
            {planInfo?.expires_at ? <small>{new Date(planInfo.expires_at * 1000).toLocaleDateString("uz-UZ")}</small> : null}
          </span>
          <span className={"dock-plan-badge is-" + (planInfo?.id || "free")}>
            {planInfo?.id === "center" ? "ULTRA" : (planInfo?.id || "free").toUpperCase()}
          </span>
        </NavLink>
        <NavLink to="/studio/settings" onClick={() => setOpen(false)}>
            <Settings size={19} />
            Sozlamalar
          </NavLink>
          <button onClick={() => void logout()}>
            <LogOut size={19} />
            Chiqish
          </button>
          <div className="dock-profile">
            <span className="avatar">{account.data.user.display_name[0]}</span>
            <span>
              <strong>{account.data.user.display_name}</strong>
              <small>Shaxsiy workspace</small>
            </span>
            <ShieldCheck size={17} />
          </div>
        </div>
      </aside>
      <div className="studio" inert={mobile && open}>
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon-btn mobile-only"
              aria-label="Menyuni ochish"
              ref={menuTrigger}
              aria-controls="studio-navigation"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <Menu />
            </button>
            <span>Workspace</span>
            <ChevronRight size={14} />
            <strong>{title}</strong>
          </div>
          <div className="header-tools">
            <form
              className="global-search"
              onSubmit={(e) => {
                e.preventDefault();
                navigate("/studio/questions?q=" + encodeURIComponent(search));
              }}
            >
              <Search size={17} />
              <input
                aria-label="Savollarni qidirish"
                placeholder="Savol qidirish…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <kbd>↵</kbd>
            </form>
            <Link
              to="/studio/support"
              className="icon-btn"
              aria-label="Murojaatlar va javoblar"
            >
              <Bell size={20} />
            </Link>
            <Link to="/studio/settings" className="workspace-selector">
              <span className="avatar mini">
                {account.data.user.display_name[0]}
              </span>
              <span>{account.data.tenant.name}</span>
              <ChevronDown size={14} />
            </Link>
          </div>
        </header>
        <main id="main-content" className="main-content">
          <MaintenanceBanner />
          <PlanContext.Provider value={planState}><Suspense fallback={<Busy />}><Outlet /></Suspense></PlanContext.Provider>
        </main>
        <footer className="app-footer">
          <span>Bilim UZ · Powered by SysOne</span>
          <span>
            <ShieldCheck size={13} />
            Ma’lumotlaringiz shaxsiy workspace ichida
          </span>
          <Link to="/privacy">Maxfiylik</Link>
        </footer>
      </div>
    </AccountContext.Provider>
  );
}
function MaintenanceBanner() {
  const config = useData("/api/v2/config");
  return config.data?.maintenance ? (
    <div className="notice" role="status">
      {config.data.maintenance}
    </div>
  ) : null;
}
// Retained legacy landing implementation; the active route uses LandingPage.
function _Home() {
  const [slug, setSlug] = useState("");
  const cfg = useConfig();
  const [entryMode, setEntryMode] = useState<"test" | "hw" | "parent">("test");
  const me = useData("/api/v2/auth/me");
  const loggedUser = me.data?.user;
  const cabinetPath = loggedUser?.scope === "owner" ? "/owner" : "/studio";
  const navigate = useNavigate();
  return (
    <div className="public-page">
      <header className="public-header">
        <Brand />
        <nav>
          {cfg.parent_enabled && <Link to="/parent">Ota-ona kabineti</Link>}
          <Link to="/student">O‘quvchi kabineti</Link>
          {cfg.assignments_enabled && <Link to="/vazifalar">Vazifalar</Link>}
          {cfg.chat_enabled && <Link to="/chat">Chat</Link>}
          {cfg.library_enabled && <Link to="/library">Kutubxona</Link>}
          {cfg.store_enabled && <Link to="/store">Savollar do‘koni</Link>}
          {loggedUser ? (
            <Link className="btn primary" to={cabinetPath}>
              Kabinetim <ArrowRight size={16} />
            </Link>
          ) : (
            <Link className="btn secondary" to="/login">
              Kirish <ArrowRight size={16} />
            </Link>
          )}
        </nav>
      </header>
      <main className="landing">
        <div className="landing-copy">
          <span className="landing-label">
            <span />
            O‘QITUVCHILAR UCHUN SHAXSIY PLATFORMA
          </span>
          <h1>
            Bilimni baholang.
            <br />
            <em>Imkoniyatni oching.</em>
          </h1>
          <p>
            Savollaringiz, guruhlaringiz va natijalaringiz — barchasi o‘zingizga
            tegishli, bitta tartibli ish maydonida.
          </p>
          <div className="actions">
            {loggedUser ? (
              <Link to={cabinetPath} className="btn primary">
                Kabinetga o‘tish <ArrowRight size={18} />
              </Link>
            ) : (
              <Link to="/register" className="btn primary">
                Workspace yaratish <ArrowRight size={18} />
              </Link>
            )}
            {cfg.practice_enabled && (
              <Link to="/practice" className="btn secondary">
                Ochiq testlar
              </Link>
            )}
            {cfg.library_enabled && (
              <Link to="/library" className="btn secondary">
                Kutubxona
              </Link>
            )}
            {cfg.games_enabled && (
              <Link to="/games" className="btn secondary">
                O‘yinlar
              </Link>
            )}
            {cfg.store_enabled && (
              <Link to="/store" className="btn secondary">
                Savollarni ko‘rish
              </Link>
            )}

          </div>
          {cfg.apk_enabled && !/BilimUZApp/i.test(navigator.userAgent) && (
          <a
            href="/api/v2/app/bilimuz.apk"
            download="BilimUZ.apk"
            className="apk-download-card"
          >
            <span className="apk-icon-wrap" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor">
                <path d="M17.523 15.341a.85.85 0 1 1 0-1.7.85.85 0 0 1 0 1.7m-11.046 0a.85.85 0 1 1 0-1.7.85.85 0 0 1 0 1.7m11.405-6.02 1.9-3.29a.4.4 0 0 0-.146-.546.4.4 0 0 0-.546.146l-1.924 3.332A11.77 11.77 0 0 0 12 7.82a11.77 11.77 0 0 0-5.266 1.143L4.81 5.631a.4.4 0 0 0-.546-.146.4.4 0 0 0-.146.546l1.9 3.29C2.735 11.095.5 14.374.5 18.25h23c0-3.876-2.235-7.155-5.618-8.929" />
              </svg>
            </span>
            <span className="apk-card-copy">
              <small>RASMIY ANDROID ILOVA · BEPUL</small>
              <strong>Bilim UZ mobil ilovasini yuklab olish</strong>
              <span>Android uchun APK · ~2.2 MB · 1 bosishda o‘rnatish</span>
            </span>
            <span className="apk-card-cta">
              <ArrowDownToLine size={16} />
              Yuklab olish
            </span>
          </a>
          )}
          <div className="landing-features">
            <span>
              <ShieldCheck />
              Shaxsiy savollar bazasi
            </span>
            <span>
              <ArrowDownToLine />
              O‘zbekcha Excel import
            </span>
            <span>
              <BarChart3 />
              Aniq test natijalari
            </span>
          </div>
        </div>
        <div className="join-card">
          <div className="join-icon">
            <ClipboardList size={30} />
          </div>
          <span className="eyebrow">O‘QUVCHI UCHUN</span>
          <h2>Testga tayyormisiz?</h2>
          <p>O‘qituvchingiz bergan test kodini kiriting.</p>
          <div className="tabs-bar" style={{ marginBottom: 12 }}>
            <button
              type="button"
              className={entryMode === "test" ? "btn primary tiny" : "btn secondary tiny"}
              onClick={() => {
                setEntryMode("test");
                setSlug("");
              }}
            >
              Testga kirish
            </button>
            <button
              type="button"
              className={entryMode === "hw" ? "btn primary tiny" : "btn secondary tiny"}
              onClick={() => {
                setEntryMode("hw");
                setSlug("");
              }}
            >
              O‘quvchi kabineti
            </button>
            <button
              type="button"
              className={entryMode === "parent" ? "btn primary tiny" : "btn secondary tiny"}
              onClick={() => {
                setEntryMode("parent");
                setSlug("");
              }}
            >
              Ota-ona / Natija
            </button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (entryMode === "parent" || entryMode === "hw") {
                const cleaned = slug.trim().toUpperCase().replace(/[\s-]+/g, "");
                navigate((entryMode === "hw" ? "/student/" : "/parent/") + encodeURIComponent(cleaned));
              } else {
                const m = /^([A-Za-z]{2})[\s-]?(\d{5})$/.exec(slug.trim());
                navigate("/t/" + encodeURIComponent(m ? `${m[1].toUpperCase()}-${m[2]}` : slug.trim()));
              }
            }}
          >
            <label className="field">
              <span>{entryMode === "test" ? "Test kodi" : "O‘quvchi kodi"}</span>
              <input
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder={entryMode === "test" ? "Masalan: KP-48291" : "Masalan: K48291"}
                required
                maxLength={80}
              />
            </label>
            <button className="btn primary full">
              {entryMode === "parent" ? "Natijalarni ko‘rish" : entryMode === "hw" ? "Kabinetga kirish" : "Testga kirish"}{" "}
              <ArrowRight size={18} />
            </button>
          </form>
          <small>
            {entryMode === "parent"
              ? "Farzandingiz davomati, test natijalari va yutuqlari ro‘yxatdan o‘tishsiz ko‘rinadi."
              : "Test muddati va qoidalari kirishda ko‘rsatiladi."}
          </small>
        </div>
      </main>
      <footer className="public-footer">
        <Brand />
        <Link to="/privacy">Maxfiylik va foydalanish qoidalari</Link>
        <span className="powered-by">Powered by <strong>SysOne</strong></span>
        <Link to="/owner/login">Owner kirishi</Link>
      </footer>
    </div>
  );
}
function Privacy() {
  return (
    <div className="policy-page">
      <Brand />
      <h1>Maxfiylik va foydalanish qoidalari</h1>
      <p>
        O‘qituvchining savollari, guruhlari, o‘quvchilari va natijalari uning
        shaxsiy workspace doirasida saqlanadi. Ular boshqa o‘qituvchilarga
        berilmaydi.
      </p>
      <h2>Qanday ma’lumot olinadi?</h2>
      <p>
        Ism, email va ish joyi. Telegram orqali faqat rozilik bo‘lsa
        tasdiqlangan telefon olinadi. O‘quvchidan test uchun ism yoki o‘qituvchi
        bergan kod, javoblar va taxminiy faol vaqt olinadi.
      </p>
      <h2>Natijalar va ochiq savollar</h2>
      <p>
        Natijalar o‘qituvchi siyosatiga binoan ko‘rsatiladi. Ochiq reytingda ism
        qisqartiriladi. Savol faqat muallif roziligi va Owner tasdiqlashidan
        so‘ng CC BY 4.0 litsenziyasi bilan do‘konda chiqadi. Do‘kondagi javoblar
        ommaga ochiq bo‘ladi.
      </p>
      <h2>Saqlash va o‘chirish</h2>
      <p>
        Natijalar odatda 365 kun saqlanadi; platforma sozlamasi 30–730 kun.
        Shifrlangan backup 7 kungacha qolishi mumkin. Sozlamalarda ma’lumot
        eksporti va hisobni o‘chirish mavjud. Voyaga yetmagan o‘quvchi
        ma’lumotini kiritishda o‘qituvchi zarur rozilik va huquqiy asosni
        ta’minlaydi.
      </p>
      <h2>Xavfsizlik va yordam</h2>
      <p>
        Sessiya uchun zarur cookie ishlatiladi. Spamni oldini olish uchun
        Cloudflare Turnstile, kirish uchun Telegram va xatlar uchun tasdiqlangan
        email xizmati qo‘llanadi. Yordam uchun ilovadagi Bilim UZ Supportdan
        foydalaning. Hech qanday reklama kuzatuvchisi qo‘llanmaydi.
      </p>
      <Link className="btn secondary" to="/">
        Bosh sahifa
      </Link>
    </div>
  );
}
class RouteErrorBoundary extends React.Component<{ children: React.ReactNode; route: string }, { failed: boolean; route: string }> {
  state = { failed: false, route: this.props.route };
  static getDerivedStateFromError() { return { failed: true }; }
  static getDerivedStateFromProps(props: { route: string }, state: { route: string }) {
    return props.route !== state.route ? { failed: false, route: props.route } : null;
  }
  render() {
    if (this.state.failed) return <main className="policy-page"><h1>Sahifani yuklab bo‘lmadi</h1><p>Ulanishni tekshirib, sahifani qayta yuklang.</p><button className="btn primary" onClick={() => window.location.reload()}>Qayta yuklash</button> <Link className="btn secondary" to="/">Bosh sahifa</Link></main>;
    return this.props.children;
  }
}
function RouteBoundary({children}: {children: React.ReactNode}) {
  const location = useLocation();
  return <RouteErrorBoundary route={location.pathname}>{children}</RouteErrorBoundary>;
}
function App() {
  const [cfg, setCfg] = useState(DEFAULT_FLAGS);
  useEffect(() => {
    fetch("/api/v2/config")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setCfg({ ...DEFAULT_FLAGS, ...d });
      })
      .catch(() => {});
  }, []);
  return (
    <ToastProvider>
      <ConfigContext.Provider value={cfg}><BrowserRouter>
        <RouteBoundary><Suspense fallback={<Busy />}><Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/forgot-password" element={<AuthPage mode="forgot" />} />
          <Route path="/owner/login" element={<AuthPage mode="owner" />} />
          <Route path="/verify-email" element={<TokenPage mode="verify" />} />
          <Route path="/reset-password" element={<TokenPage mode="reset" />} />
          <Route path="/t/:slug" element={<ExamPage />} />
          <Route path="/practice" element={<FeatureGate enabled={cfg.practice_enabled} title="Ochiq testlar"><PracticeCatalog /></FeatureGate>} />
          <Route path="/practice/:slug" element={<FeatureGate enabled={cfg.practice_enabled} title="Ochiq testlar"><PracticeExam /></FeatureGate>} />
          <Route path="/library" element={<FeatureGate enabled={cfg.library_enabled} title="Kutubxona"><LibraryCatalog /></FeatureGate>} />
          <Route path="/library/:id" element={<FeatureGate enabled={cfg.library_enabled} title="Kutubxona"><LibraryBookReader /></FeatureGate>} />
          <Route path="/games" element={<FeatureGate enabled={cfg.games_enabled} title="O‘yinlar markazi"><GamesCatalogPage /></FeatureGate>} />
          <Route path="/games/:id" element={<FeatureGate enabled={cfg.games_enabled} title="O‘yinlar markazi"><GamePlayPage /></FeatureGate>} />
          <Route path="/chat" element={<FeatureGate enabled={cfg.chat_enabled} title="Jonli Chat"><ChatPage /></FeatureGate>} />
          <Route path="/chat/:code" element={<FeatureGate enabled={cfg.chat_enabled} title="Jonli Chat"><ChatPage /></FeatureGate>} />
          <Route path="/parent" element={<FeatureGate enabled={cfg.parent_enabled} title="Ota-ona kabineti"><ParentPortal /></FeatureGate>} />
          <Route path="/parent/:code" element={<FeatureGate enabled={cfg.parent_enabled} title="Ota-ona kabineti"><ParentPortal /></FeatureGate>} />
          <Route path="/vazifalar" element={<FeatureGate enabled={cfg.assignments_enabled} title="Vazifalar"><StudentAssignmentsPage /></FeatureGate>} />
          <Route path="/pricing" element={<StandalonePricingPage />} />
          <Route path="/learner/*" element={<LearnerCabinetPage />} />
          <Route path="/student" element={<StudentCabinetPage />} />
          <Route path="/student/:code" element={<StudentCabinetPage />} />
          <Route path="/vazifalar/:code" element={<FeatureGate enabled={cfg.assignments_enabled} title="Vazifalar"><StudentAssignmentsPage /></FeatureGate>} />
          <Route path="/store" element={<FeatureGate enabled={cfg.store_enabled} title="Savollar do‘koni"><StorePage publicView /></FeatureGate>} />
          <Route path="/studio" element={<StudioShell />}>
            <Route index element={<Dashboard />} />
            <Route path="questions" element={<Questions />} />
            <Route path="imports" element={<ProGate title="Import markazi (Excel / CSV)" desc="Yuzlab savollarni Excel va CSV fayllardan 1 bosishda yuklash Ustoz Pro tarifida ochiladi."><ImportPage /></ProGate>} />
            <Route path="groups" element={<GroupsStudents />} />
            <Route path="students" element={<GroupsStudents students />} />
            <Route path="textbooks" element={<TeacherTextbooks />} />
            <Route path="journal" element={<ProGate title="Kurs jurnali" desc="Guruhlar davomati, bilim foizlari jadvali va CSV eksport Ustoz Pro tarifida ochiladi."><JournalPage /></ProGate>} />
            <Route path="assignments" element={<ProGate title="Uyga vazifalar" desc="O‘quvchilarga rasm, fayl va testli uyga vazifalar berish hamda baholash Ustoz Pro tarifida ochiladi."><TeacherAssignmentsPage /></ProGate>} />
            <Route path="chat" element={<FeatureGate enabled={cfg.chat_enabled} title="Jonli Chat"><ProGate title="Guruhlar chati" desc="Har bir sinfingiz uchun yopiq jonli guruh chati va moderatsiya Ustoz Pro tarifida ochiladi."><ChatPage studioMode /></ProGate></FeatureGate>} />
            <Route path="parents" element={<FeatureGate enabled={cfg.parent_enabled} title="Ota-onalar"><TeacherParentCenter /></FeatureGate>} />
            <Route path="library" element={<ProGate title="Raqamli kutubxona studiosi" desc="Word (.docx) va PDF kitoblarni nashr etish hamda guruhlarga ulashish Ustoz Pro tarifida ochiladi."><LibraryStudio /></ProGate>} />
            <Route path="cards" element={<Cards />} />
            <Route path="analytics" element={<Analytics />} />
            <Route path="store" element={<StorePage />} />
            <Route path="support" element={<SupportPage />} />
            <Route path="billing" element={<Navigate to="/pricing" replace />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
          <Route path="/owner/*" element={<OwnerPage />} />
          <Route path="/admin/*" element={<Navigate to="/studio" replace />} />
          <Route
            path="*"
            element={
              <div className="policy-page">
                <h1>Sahifa topilmadi</h1>
                <Link to="/">Bosh sahifaga qaytish</Link>
              </div>
            }
          />
        </Routes></Suspense></RouteBoundary>
      </BrowserRouter></ConfigContext.Provider>
    </ToastProvider>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
