import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowRight,
  Award,
  BarChart3,
  BookOpen,
  ClipboardList,
  Coins,
  FileText,
  GraduationCap,
  Menu,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useConfig } from "./app-context";
import { DynamicLandingShowcase } from "./pages-landing-dynamic";

const ACADEMY_TELEGRAM = "https://t.me/BILIMUZ_DPDNS_ORG";

function TelegramIcon({ size = 24 }: { size?: number }) {
  return (
    <svg aria-hidden="true" focusable="false" width={size} height={size} viewBox="0 0 24 24" style={{ flexShrink: 0 }}>
      <circle cx="12" cy="12" r="12" fill="#229ED9"/>
      <path fill="#fff" d="M18.2 6.8 15.9 18c-.17.79-.63.98-1.28.61l-3.54-2.61-1.71 1.65c-.19.19-.35.35-.72.35l.25-3.6 6.55-5.92c.29-.25-.06-.39-.44-.14L6.91 13.45l-3.49-1.09c-.76-.24-.78-.76.16-1.12l13.65-5.27c.63-.23 1.19.15.97.83Z"/>
    </svg>
  );
}

function AcademyTelegramCard() {
  return (
    <a href={ACADEMY_TELEGRAM} target="_blank" rel="noopener noreferrer"
      aria-label="BilimUZ Academy — Telegram guruhiga qo‘shilish (yangi oynada)"
      className="lp-academy-telegram" style={{ display:"flex", flexDirection:"row", flexWrap:"wrap", alignItems:"center", gap:14, margin:"0 0 20px", padding:"14px", background:"#f2faff", border:"1px solid #b9dff2", borderRadius:18, minWidth:0, textDecoration:"none" }}>
      <TelegramIcon size={48} />
      <div style={{ flex:"1 1 190px", minWidth:0 }}>
        <span style={{ display:"inline-flex", alignItems:"center", gap:5, fontWeight:700, fontSize:11, color:"#075985", letterSpacing:".04em" }}><Users size={14} aria-hidden="true"/> O‘QUVCHILAR HAMJAMIYATI</span>
        <h3 style={{ margin:"4px 0", color:"#122d40", fontSize:17, lineHeight:1.3 }}>BilimUZ Academy</h3>
        <p style={{ margin:0, color:"#40566a", fontSize:13.5, lineHeight:1.55 }}>Darslar, savollar va e’lonlar uchun Telegram guruhimizga qo‘shiling.</p>
      </div>
      <span style={{ display:"inline-flex", alignItems:"center", justifyContent:"center", gap:8, background:"#096b9e", color:"#fff", borderRadius:999, padding:"11px 16px", fontWeight:700, fontSize:13, flexShrink:0, maxWidth:"100%", boxSizing:"border-box" }}>
        Guruhga qo‘shilish <ArrowRight size={16} aria-hidden="true"/>
      </span>
    </a>
  );
}

function LandingBrand() {
  return (
    <Link to="/" className="lp-brand">
      <img src="/logo.png" alt="Bilim UZ" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} />
      <div>
        <strong>Bilim <span>UZ</span></strong>
        <small>O‘QITISH. BAHOLASH. RIVOJLANISH.</small>
      </div>
    </Link>
  );
}

export function LandingPage() {
  const cfg = useConfig();
  const navigate = useNavigate();
  const [slug, setSlug] = useState("");
  const [footerSlug, setFooterSlug] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [cabinetPath, setCabinetPath] = useState("/studio");
  useEffect(() => {
    fetch("/api/v2/auth/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: any) => {
        const u = d?.user;
        if (!u) return;
        setCabinetPath(u.scope === "owner" ? "/owner" : u.account_type === "learner" ? "/learner" : "/studio");
      })
      .catch(() => {});
  }, []);
  const [spotRole, setSpotRole] = useState<"teacher" | "student" | "parent">("teacher");

  function goToTest(raw: string) {
    const cleaned = raw.trim();
    if (!cleaned) return;
    const m = /^([A-Za-z]{2})[\s-]?(\d{5})$/.exec(cleaned);
    navigate("/t/" + encodeURIComponent(m ? `${m[1].toUpperCase()}-${m[2]}` : cleaned));
  }

  function onHeroSubmit(e: FormEvent) {
    e.preventDefault();
    goToTest(slug);
  }

  function onFooterSubmit(e: FormEvent) {
    e.preventDefault();
    goToTest(footerSlug);
  }

  const spotlightData = {
    teacher: {
      badge: "O‘QITUVCHILAR UCHUN",
      title: "Dars va baholash jarayonini 10 baravar tezlashtiring.",
      text: "Excel va Word fayllardan 1 bosishda test hamda kitob yuklang, 1–4 variantli oflayn A4 PDF chiqaring, kurs jurnalini yuriting va har bir o‘quvchining o‘sishini aniq tahlil qiling.",
      cta: "O‘qituvchi kabinetiga o‘tish",
      to: "/studio",
      stats: [
        ["1 bosishda", "Excel import & A4 PDF"],
        ["Anti-Cheat", "Adolatli nazorat tizimi"],
        ["QR Sertifikat", "Avtomatik PDF guvohnoma"],
      ],
    },
    student: {
      badge: "O‘QUVCHILAR UCHUN",
      title: "O‘qishni qiziqarli musobaqa va o‘yinga aylantiring.",
      text: "Shaxsiy kodingiz bilan kiring: kunlik questlar bajaring, test va vazifalardan Bilim Coin to‘plang, profilingizga banner va ramkalar sotib oling hamda guruh reytingida yetakchi bo‘ling.",
      cta: "O‘quvchi kabinetiga kirish",
      to: "/student",
      stats: [
        ["Bilim Coin", "Banner, ramka va avatarlar"],
        ["Kunlik Quest", "Har kuni yangi topshiriq"],
        ["Top-10 Reyting", "Guruh va sinf bellashuvi"],
      ],
    },
    parent: {
      badge: "OTA-ONALAR UCHUN",
      title: "Farzandingiz natijasi va davomatini istalgan payt kuzating.",
      text: "Ro‘yxatdan o‘tishsiz, faqat o‘quvchi kodi orqali darsga qatnashish, uyga vazifalar, test ballari hamda rasmiy QR-kodli sertifikatlarni bir oynada ko‘rib boring.",
      cta: "Ota-ona kabinetini ochish",
      to: "/parent",
      stats: [
        ["Shaffof davomat", "Har bir dars tarixi"],
        ["Test tahlili", "Aniq foiz va ballar"],
        ["1 bosishda PDF", "Sertifikatni yuklab olish"],
      ],
    },
  }[spotRole];

  return (
    <div className="lp-wrap lp-3screen">
      {/* 1. Navigation + education tools and role spotlight */}
      <div className="lp-screen lp-screen-2" style={{paddingTop:0}}>
        <div className="lp-screen-inner">
        {/* 1. CLEAN TOP DOCK NAVIGATION */}
        <header className="lp-header">
          <LandingBrand />

          <nav className="lp-nav">
            <Link to="/student">O‘quvchi kabineti</Link>
            {cfg.parent_enabled && <Link to="/parent">Ota-ona</Link>}
            {cfg.assignments_enabled && <Link to="/vazifalar">Vazifalar</Link>}
            {cfg.chat_enabled && <Link to="/chat">Chat</Link>}
            {cfg.library_enabled && <Link to="/library">Kutubxona</Link>}
            {cfg.store_enabled && <Link to="/store">Savollar do‘koni</Link>}
          </nav>

          <div className="lp-header-right">
            <Link to="/pricing" className="lp-pill-outline sm lp-upgrade-link" style={{ borderColor: "#0c8066", color: "#0c8066" }}>
              <Zap size={14} color="#0c8066" /> Upgrade
            </Link>
            <Link to={cabinetPath} className="lp-pill-cta">
              Kabinetim <ArrowRight size={15} />
            </Link>
            <button
              type="button"
              className="lp-burger"
              aria-label="Menyu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              {menuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </header>

        {menuOpen && (
          <nav className="lp-mobile-nav" aria-label="Mobil navigatsiya">
            <Link to="/student" onClick={() => setMenuOpen(false)}>O‘quvchi kabineti</Link>
            {cfg.parent_enabled && <Link to="/parent" onClick={() => setMenuOpen(false)}>Ota-ona kabineti</Link>}
            {cfg.assignments_enabled && <Link to="/vazifalar" onClick={() => setMenuOpen(false)}>Vazifalar</Link>}
            {cfg.chat_enabled && <Link to="/chat" onClick={() => setMenuOpen(false)}>Jonli chat</Link>}
            {cfg.library_enabled && <Link to="/library" onClick={() => setMenuOpen(false)}>Kutubxona</Link>}
            {cfg.store_enabled && <Link to="/store" onClick={() => setMenuOpen(false)}>Savollar do‘koni</Link>}
            <Link to="/pricing" onClick={() => setMenuOpen(false)}><Zap size={15} /> Upgrade</Link>
            <Link to={cabinetPath} className="lp-pill-cta" onClick={() => setMenuOpen(false)}>
              Kabinetim <ArrowRight size={15} />
            </Link>
          </nav>
        )}

          <div className="lp-section-head">
            <span className="lp-eyebrow"><span className="lp-eyebrow-dot" /> IMKONIYATLAR</span>
            <h1>Barcha ta’lim vositalari — bir joyda</h1>
          </div>
        {/* 3. BENTO SHOWCASE ROW (2 Large White Cards + 8-Tile Dynamic Mosaic) */}
        <section className="lp-bento-row">
          <div className="lp-bento-card">
            <span className="lp-bento-ico"><GraduationCap size={20} /></span>
            <h3>O‘qituvchi Studiosi</h3>
            <p>
              Shaxsiy savollar bazasi, Excel’dan tayyor import, 1–4 variantli oflayn A4 test
              varaqasi, elektron jurnal va avtomatik analitika.
            </p>
            <Link to="/studio" className="lp-pill-outline sm">
              Studioni ochish
            </Link>
          </div>

          <div className="lp-bento-card">
            <span className="lp-bento-ico"><Coins size={20} /></span>
            <h3>O‘quvchi Profili &amp; Do‘kon</h3>
            <p>
              Test va vazifalardan Bilim Coin yig‘ing, kunlik questlarni bajaring, banner va
              ramkalar sotib oling hamda Top-10 reytingda bellashing.
            </p>
            <Link to="/student" className="lp-pill-outline sm">
              Profilga kirish
            </Link>
          </div>

          <div className="lp-mosaic">
            <Link to="/practice" className="lp-tile is-navy">
              <ShieldCheck size={20} />
              <strong>Anti-Cheat</strong>
              <small>Adolatli imtihon</small>
            </Link>
            <Link to="/studio" className="lp-tile is-slate">
              <FileText size={20} />
              <strong>A4 PDF</strong>
              <small>1–4 variant + kalit</small>
            </Link>
            <Link to="/parent" className="lp-tile is-light">
              <Award size={20} />
              <strong>QR Sertifikat</strong>
              <small>Rasmiy tekshiruv</small>
            </Link>
            <Link to="/student" className="lp-tile is-light">
              <Coins size={20} />
              <strong>Bilim Coin</strong>
              <small>Do‘kon &amp; Quest</small>
            </Link>
            <Link to={cfg.library_enabled ? "/library" : "/"} className="lp-tile is-soft">
              <BookOpen size={20} />
              <strong>Kutubxona</strong>
              <small>Word &amp; PDF kitob</small>
            </Link>
            <Link to={cfg.chat_enabled ? "/chat" : "/"} className="lp-tile is-light">
              <MessageCircle size={20} />
              <strong>Jonli Chat</strong>
              <small>Sinf guruhlari</small>
            </Link>
            <Link to="/studio" className="lp-tile is-mint">
              <BarChart3 size={20} />
              <strong>Kurs jurnali</strong>
              <small>Davomat &amp; Baho</small>
            </Link>
            <Link to="/practice" className="lp-tile is-cosmic">
              <Sparkles size={20} />
              <strong>Ochiq testlar</strong>
              <small>IELTS, DTM &amp; Sinovlar</small>
            </Link>
          </div>
        </section>

        <AcademyTelegramCard />

        {/* 4. SPLIT SPOTLIGHT + ANDROID APK SECTION */}
        <section className="lp-spotlight-row">
          <div className="lp-spot-visual">
            <div className="lp-spot-dark">
              <span className="lp-spot-eyebrow">{spotlightData.badge}</span>
              <h3>Bilim UZ bilan ta’lim yangi bosqichda</h3>
              <div className="lp-spot-stats">
                {spotlightData.stats.map(([k, v]) => (
                  <div key={k}>
                    <strong>{k}</strong>
                    <small>{v}</small>
                  </div>
                ))}
              </div>
              <Link to={spotlightData.to} className="lp-spot-pill">
                {spotlightData.cta} →
              </Link>
            </div>

            {cfg.apk_enabled && !/BilimUZApp/i.test(navigator.userAgent) ? (
              <a
                href="/api/v2/app/bilimuz.apk"
                download="BilimUZ.apk"
                className="lp-spot-apk"
              >
                <span className="lp-apk-badge">ANDROID ILOVA · BEPUL</span>
                <div className="lp-apk-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="36" height="36" fill="currentColor">
                    <path d="M17.523 15.341a.85.85 0 1 1 0-1.7.85.85 0 0 1 0 1.7m-11.046 0a.85.85 0 1 1 0-1.7.85.85 0 0 1 0 1.7m11.405-6.02 1.9-3.29a.4.4 0 0 0-.146-.546.4.4 0 0 0-.546.146l-1.924 3.332A11.77 11.77 0 0 0 12 7.82a11.77 11.77 0 0 0-5.266 1.143L4.81 5.631a.4.4 0 0 0-.546-.146.4.4 0 0 0-.146.546l1.9 3.29C2.735 11.095.5 14.374.5 18.25h23c0-3.876-2.235-7.155-5.618-8.929" />
                  </svg>
                </div>
                <strong>Bilim UZ APK</strong>
                <small>~2.2 MB · 1 bosishda o‘rnatish</small>
                <span className="lp-apk-btn">
                  <ArrowDownToLine size={15} /> Yuklab olish
                </span>
              </a>
            ) : (
              <div className="lp-spot-apk is-static">
                <span className="lp-apk-badge">HAR QANDAY QURILMADA</span>
                <Users size={34} style={{ color: "#162d3d" }} />
                <strong>Telefon &amp; Kompyuter</strong>
                <small>O‘qituvchi, o‘quvchi va ota-onalar uchun moslashuvchan tizim</small>
              </div>
            )}
          </div>

          <div className="lp-spot-copy">
            <div className="lp-parent-download" id="parent-app">
              <span className="lp-apk-badge">OTA-ONALAR UCHUN · ANDROID</span>
              <h3>BilimUZ Parent</h3>
              <p>Farzandingizning test natijalari, davomat, reyting, uy vazifalari va oylik to‘lovlarini kuzating.</p>
              {cfg.parent_apk_enabled ? <a className="lp-apk-btn" href="/api/v2/app/bilimuz-parent.apk" download="BilimUZ-Parent.apk"><ArrowDownToLine size={15}/> Android uchun yuklab olish (APK)</a> : <span className="lp-parent-pending">Yuklab olish nashri hali faollashtirilmagan</span>}
              <small style={{display:"block",marginTop:8}}>Android 7.0+ · Bepul · Rasmiy BilimUZ ilovasi</small>
            </div>
            <h2>{spotlightData.title}</h2>
            <p>{spotlightData.text}</p>
            <div className="lp-role-pills">
              <button
                type="button"
                className={spotRole === "teacher" ? "lp-role-btn is-active" : "lp-role-btn"}
                onClick={() => setSpotRole("teacher")}
              >
                O‘qituvchi
              </button>
              <button
                type="button"
                className={spotRole === "student" ? "lp-role-btn is-active" : "lp-role-btn"}
                onClick={() => setSpotRole("student")}
              >
                O‘quvchi
              </button>
              <button
                type="button"
                className={spotRole === "parent" ? "lp-role-btn is-active" : "lp-role-btn"}
                onClick={() => setSpotRole("parent")}
              >
                Ota-ona
              </button>
            </div>
          </div>
        </section>

        </div>
      </div>

      {/* 2. Test access and original editorial hero */}
      <div className="lp-screen lp-screen-1" id="test-access">
        <div className="lp-screen-inner">
        {/* 2. EDITORIAL SPLIT HERO */}
        <section className="lp-hero">
          <div className="lp-hero-left">
            <span className="lp-eyebrow">
              <span className="lp-eyebrow-dot" /> ZAMONAVIY TA’LIM EKOTIZIMI · BILIM UZ
            </span>
            <h2 className="lp-hero-title">
              Bilimni baholang.
              <br />
              <span>Imkoniyatni oching.</span>
            </h2>
            <p className="lp-hero-desc">
              Onlayn va oflayn testlar, kurs jurnali, raqamli kutubxona, jonli sinf chati va
              o‘quvchilarning interaktiv profili — barchasi bitta tezkor va tartibli platformada.
            </p>
            <div className="lp-hero-actions">
              <Link to="/studio" className="lp-pill-cta lg">
                Bepul boshlash <ArrowRight size={16} />
              </Link>
              {cfg.practice_enabled && (
                <Link to="/practice" className="lp-pill-outline lg">
                  Ochiq testlar
                </Link>
              )}
            </div>

            <a className="lp-parent-hero-link" href={cfg.parent_apk_enabled?"/api/v2/app/bilimuz-parent.apk":"#parent-app"} download={cfg.parent_apk_enabled?"BilimUZ-Parent.apk":undefined}><ArrowDownToLine size={17}/> BilimUZ Parent — ota-onalar ilovasi</a>
            <div className="lp-trust-strip">
              <span><ShieldCheck size={15} /> Anti-cheat nazorat</span>
              <span><FileText size={15} /> Excel &amp; Word import</span>
              <span><Award size={15} /> QR-kodli PDF sertifikat</span>
            </div>
          </div>

          {/* RIGHT HERO: CLEAN TEST-CODE-ONLY CARD WITH FLOATING ORBS */}
          <div className="lp-hero-right">
            <div className="lp-hero-aura" aria-hidden="true" />
            <span className="lp-float-orb orb-1" aria-hidden="true"><Sparkles size={15} /></span>
            <span className="lp-float-orb orb-2" aria-hidden="true"><ShieldCheck size={15} /></span>
            <span className="lp-float-chip chip-1" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Award size={15} color="#d97706" /> QR Sertifikat</span>
            <span className="lp-float-chip chip-2" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Zap size={13} color="#d97706" /> Tezkor tahlil</span>

            <div className="lp-test-card">
              <div className="lp-test-card-head">
                <span className="lp-test-icon">
                  <ClipboardList size={24} />
                </span>
                <div>
                  <small>IMTIHONGA KIRISH</small>
                  <h2>Testga tayyormisiz?</h2>
                </div>
              </div>
              <p className="lp-test-sub">
                O‘qituvchingiz bergan test kodini kiriting va sinovni boshlang.
              </p>
              <form onSubmit={onHeroSubmit} className="lp-test-form">
                <label>
                  <span>Test kodi</span>
                  <input
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="Masalan: KP-48291"
                    required
                    maxLength={80}
                  />
                </label>
                <button type="submit" className="lp-pill-cta full">
                  Testga kirish <ArrowRight size={16} />
                </button>
              </form>
              <small className="lp-test-foot">
                Test muddati, vaqt chegarasi va qoidalari kirishda ko‘rsatiladi.
              </small>
            </div>
          </div>
        </section>

        </div>
      </div>

      <DynamicLandingShowcase />

      {/* ==================== 3-SAHIFA: YAKUNIY CTA + FOOTER ==================== */}
      <div className="lp-screen lp-screen-3">
        <div className="lp-screen-inner">
          <div className="lp-final-cta">
            <span className="lp-eyebrow" style={{ color: "#7ce0bc" }}>
              <span className="lp-eyebrow-dot" style={{ background: "#7ce0bc" }} /> BEPUL BOSHLANG
            </span>
            <h2>Sinfingizni bugunoq raqamli bosqichga olib chiqing</h2>
            <p>
              Ro‘yxatdan o‘tish 1 daqiqa oladi. O‘qituvchi studiosi, o‘quvchi kabineti, jonli chat va QR-kodli sertifikatlar — barchasi tayyor.
            </p>
            <div className="lp-hero-actions" style={{ justifyContent: "center" }}>
              <Link to="/studio" className="lp-spot-pill" style={{ padding: "12px 26px", fontSize: 14 }}>
                O‘qituvchi sifatida kirish →
              </Link>
              <Link to="/student" className="lp-pill-outline lg" style={{ background: "transparent", color: "#fff", borderColor: "rgba(255,255,255,0.3)" }}>
                O‘quvchi kabineti
              </Link>
            </div>
            <div style={{ marginTop: 28, paddingTop: 18, borderTop: "1px solid rgba(255,255,255,0.12)" }}>
              <span className="lp-partners-label" style={{ display: "block", marginBottom: 10 }}>PLATFORMANI QO‘LLAB-QUVVATLOVCHI HAMKORLAR</span>
              <div className="lp-partners-list" style={{ justifyContent: "center" }}>
                <span><strong>SysOne</strong> Studio</span>
                <span><strong>Kelajak</strong> Dasturchilari</span>
                <span><strong>Bilim UZ</strong> Hamjamiyati</span>
                <span><strong>Cloudflare</strong> Edge</span>
                <span><strong>Firebase</strong> Realtime</span>
                <span><strong>O‘zbekiston</strong> Ustozlari</span>
              </div>
            </div>
          </div>
        {/* 5. ROUNDED MULTI-COLUMN FOOTER (Matching Reference Layout) */}
        <footer className="lp-footer-card">
          <div className="lp-footer-grid">
            <div className="lp-footer-col">
              <LandingBrand />
              <p className="lp-footer-about">
                Maktablar, o‘quv markazlari va mustaqil ustozlar uchun zamonaviy baholash,
                raqamli kutubxona va o‘quvchi motivatsiyasi platformasi.
              </p>
            </div>

            <div className="lp-footer-col">
              <h4>Platforma</h4>
              {cfg.practice_enabled && <Link to="/practice">Ochiq mashq testlari</Link>}
              {cfg.library_enabled && <Link to="/library">Raqamli kutubxona</Link>}
              {cfg.store_enabled && <Link to="/store">Savollar do‘koni</Link>}
              {cfg.chat_enabled && <Link to="/chat">Jonli guruh chati</Link>}
            </div>

            <div className="lp-footer-col">
              <h4>Kabinetlar</h4>
              <Link to="/studio">O‘qituvchi studiosi</Link>
              <Link to="/student">O‘quvchi kabineti</Link>
              {cfg.parent_enabled && <Link to="/parent">Ota-ona kabineti</Link>}
              <a href={cfg.parent_apk_enabled?"/api/v2/app/bilimuz-parent.apk":"#parent-app"} download={cfg.parent_apk_enabled?"BilimUZ-Parent.apk":undefined}>BilimUZ Parent (Android)</a>
              {cfg.assignments_enabled && <Link to="/vazifalar">Uyga vazifalar</Link>}
              <a href={ACADEMY_TELEGRAM} target="_blank" rel="noopener noreferrer" style={{display:"inline-flex",alignItems:"center",gap:7}}><TelegramIcon size={20} /> BilimUZ Academy Telegram</a>
            </div>

            <div className="lp-footer-col">
              <h4>Tezkor testga kirish</h4>
              <form onSubmit={onFooterSubmit} className="lp-footer-form">
                <input
                  value={footerSlug}
                  onChange={(e) => setFooterSlug(e.target.value)}
                  placeholder="Test kodi (KP-48291)"
                  maxLength={80}
                />
                <div className="lp-footer-form-row">
                  <Link to={cabinetPath} className="lp-pill-outline sm">Kirish</Link>
                  <button type="submit" className="lp-pill-cta sm">Boshlash</button>
                </div>
              </form>
            </div>
          </div>

          <div className="lp-footer-bottom">
            <div className="lp-footer-legal">
              <Link to="/privacy">Maxfiylik va foydalanish qoidalari</Link>
              <span>·</span>
              <span>Powered by <strong>SysOne</strong></span>
            </div>
            <Link to="/owner/login" className="lp-owner-link">Owner kirishi</Link>
          </div>
        </footer>
        </div>
      </div>
    </div>
  );
}
