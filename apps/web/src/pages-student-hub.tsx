import { GamingRanking, RankEmblem } from "./lesson-ranking";
import {rankProgress} from "./ranked-presentation";
import { StudentTextbooks } from "./private-textbooks";
import { StudentAcademyTelegram, StudentPrivateLoginCode } from "./student-academy-telegram";
import { ACADEMY_LINK_PATH, academyLinkMode, cabinetEntryPath } from "./academy-link-flow";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  Coins,
  Flame,
  Lock,
  Target,
  Gamepad2,
  Home,
  LogOut,
  MessageCircle,
  ShoppingBag,
  Trophy,
  Swords,
  Upload,
  ExternalLink,
  Maximize2,
  Play,
  Search,
  Bell,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api, ApiError } from "./api";
import { Challenge } from "./pages-auth";
import { ChatPage } from "./pages-chat";
import { StudentDuelPanel } from "./student-duel-panel";
import { TeamBattlePanel } from "./team-battle-panel";
import { useStudentNoticeSound } from "./student-notice-sound";
import { StudentProfileAvatar,StudentPhotoDialog } from "./student-profile-photo";
import "./student-workspace.css";
import { Busy, Empty, ErrorBox, Field, Modal, Pill, useData, useToast, SmartBackLink } from "./ui";
import { openCertificatePrint } from "./cert-pdf";
import {
  SHOP_CATALOG,
  RARITY_META,
  WEEKLY_REWARDS,
  avatarDisplay,
  titleDisplay,
  type ShopSlot,
} from "./shop-catalog";

const ATT_LABEL: Record<string, { text: string; tone: "green" | "amber" | "red" | "blue" }> = {
  present: { text: "Keldi (+)", tone: "green" },
  late: { text: "Kechikdi (K)", tone: "amber" },
  absent: { text: "Kelmadi (—)", tone: "red" },
  excused: { text: "Sababli (S)", tone: "blue" },
};

const KIND_META: Record<string, { label: string; tone: "blue" | "green" | "amber" | "neutral" }> = {
  text: { label: "Matn / Kod", tone: "blue" },
  link: { label: "Havola (Link)", tone: "neutral" },
  image: { label: "Rasm / Skrinshot", tone: "green" },
  file: { label: "Hujjat / Fayl", tone: "amber" },
  test: { label: "Test vazifasi", tone: "green" },
};

function fmtDateTime(ts: number | null | undefined) {
  if (!ts) return "Muddatsiz";
  return new Intl.DateTimeFormat("uz-UZ", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ts * 1000));
}

function fmtBytes(n: number) {
  if (!n) return "";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return Math.round(n / 1024) + " KB";
  return (n / (1024 * 1024)).toFixed(2) + " MB";
}

async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1600;
      let w = img.width;
      let h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w >= h) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        } else {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(file);
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob(
        (blob) => {
          if (!blob || blob.size >= file.size) return resolve(file);
          resolve(new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" }));
        },
        "image/jpeg",
        0.8,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

interface StudentBadge {
  id: string;
  icon: string;
  title: string;
  desc: string;
  unlocked: boolean;
}

function computeBadges(pData: any, hwSum: any, lb: any): StudentBadge[] {
  const tests: any[] = pData?.tests?.items || [];
  const has100 = tests.some((t) => Number(t.percentage) >= 100);
  const testsCount = tests.length;
  const avgTest = Number(pData?.tests?.avg_percent ?? 0);
  const attPct = Number(pData?.attendance?.percent ?? 0);
  const attTotal =
    Number(pData?.attendance?.present || 0) +
    Number(pData?.attendance?.late || 0) +
    Number(pData?.attendance?.absent || 0) +
    Number(pData?.attendance?.excused || 0);
  const hwDone = Number(hwSum?.submitted || 0);
  const rank = Number(lb?.my_rank || 0);
  const xp = Number(lb?.me?.xp || 0);

  return [
    { id: "sniper", icon: "🎯", title: "100% Snayper", desc: "Biror testda 100% natija olish", unlocked: has100 },
    { id: "streak5", icon: "🔥", title: "Faol sinovchi", desc: "Kamida 5 ta test topshirish", unlocked: testsCount >= 5 },
    { id: "excel", icon: "⭐", title: "A’lochi", desc: "O‘rtacha test natijasi 85%+", unlocked: testsCount >= 1 && avgTest >= 85 },
    { id: "hw3", icon: "📚", title: "Vazifa ustasi", desc: "Kamida 3 ta vazifa topshirish", unlocked: hwDone >= 3 },
    { id: "att90", icon: "✅", title: "Intizomli", desc: "Davomat 90%+ (kamida 3 dars)", unlocked: attTotal >= 3 && attPct >= 90 },
    { id: "leader", icon: "🏆", title: "Guruh lideri", desc: "Yagona Oliy daraja — hal qilingan 1-o‘rin", unlocked: lb?.me?.champion === true && xp > 0 },
    { id: "top3", icon: "🥉", title: "Top-3 ishtirokchi", desc: "Guruh reytingida Top-3 ga kirish", unlocked: rank > 0 && Number(lb?.my_rank_end ?? rank) <= 3 && xp > 0 },
    { id: "xp500", icon: "💎", title: "Bilimdon (500+ XP)", desc: "500 va undan yuqori XP to‘plash", unlocked: xp >= 500 },
  ];
}

function ActivitySparkline({ tests, avg }: { tests: any[]; avg: number | null }) {
  if (!tests.length) return <p className="muted">Hozircha test natijalari yo‘q.</p>;
  const pts = tests.slice(0, 6).reverse().map((t) => Math.max(0, Math.min(100, Number(t.percentage || 0))));
  const w = 240;
  const h = 76;
  const step = pts.length > 1 ? w / (pts.length - 1) : w;
  const coords = pts.map((v, i) => [Math.round(i * step), Math.round(h - (v / 100) * (h - 14) - 6)]);
  const lineD = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x},${y}`).join(" ");
  const areaD = `${lineD} L${w},${h} L0,${h} Z`;
  const peakIdx = pts.reduce((best, v, i, arr) => (v >= arr[best] ? i : best), 0);
  const [px, py] = coords[peakIdx] || [120, 24];
  const labelVal = avg !== null && avg !== undefined ? `${avg}%` : `${pts[peakIdx]}%`;

  return (
    <div className="mg-spark-wrap">
      <div className="mg-spark-bubble" style={{ left: `${Math.min(82, Math.max(14, (px / w) * 100))}%` }}>
        {labelVal}
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="mg-spark-svg" preserveAspectRatio="none">
        <defs>
          <linearGradient id="mgAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.48" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={areaD} fill="url(#mgAreaGrad)" />
        <path d={lineD} fill="none" stroke="#60a5fa" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={px} cy={py} r="4.5" fill="#ffffff" stroke="#3b82f6" strokeWidth="2.5" />
      </svg>
    </div>
  );
}

type NavTab = "textbooks" | "dashboard" | "hw" | "tests" | "attendance" | "rating" | "shop" | "games" | "chat" | "duel";

const SESSION_KEY = "bilimuz_student_session";
type CabinetSession = { student_id: string; code: string; expires_at: number; photo_version?:string|null;photo_shared?:boolean };
type StudentNotice = { id: string; kind: string; title: string; detail: string; ts: number };
function storeStudentSession(session: CabinetSession) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ code: session.code, exp: session.expires_at * 1000 }));
    localStorage.setItem("bilimuz_student_code", session.code);
  } catch { /* Legacy test and textbook integration is best-effort. */ }
}
function clearStudentSession() {
  try {
    for (const key of [SESSION_KEY,"bilimuz_student_code","bilimuz_chat_code"]) localStorage.removeItem(key);
  } catch { /* Browser storage may be unavailable. */ }
}
function readNoticeIds(studentId: string): string[] {
  try { const values = JSON.parse(localStorage.getItem("bilimuz_notice_read:" + studentId) || "[]"); return Array.isArray(values) ? values.filter((v:unknown):v is string=>typeof v==="string").slice(0,200) : []; }
  catch { return []; }
}

export function StudentCabinetPage() {
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const [searchParams]=useSearchParams();
  const linkingAcademy=academyLinkMode(searchParams);
  const requestedBattle=searchParams.get("battle")||"";
  const validBattle=/^[A-Za-z0-9_-]{1,120}$/.test(requestedBattle)?requestedBattle:"";
  const toast = useToast();
  const [session,setSession] = useState<CabinetSession|null>(null);
  const [photoOpen,setPhotoOpen]=useState(false);
  const sound=useStudentNoticeSound(session?.student_id??null);
  const [checkingSession,setCheckingSession] = useState(true);
  const [loginBusy,setLoginBusy] = useState(false);
  const [inputCode,setInputCode] = useState(code);
  const cfg=useData<{turnstile_site_key:string}>("/api/v2/config");
  const [challenge,setChallenge]=useState("");
  const [challengeVersion,setChallengeVersion]=useState(0);
  const needsChallenge=/^[A-Z0-9]{6}$/.test(inputCode.trim().toUpperCase().replace(/[\s-]+/g,""));
  useEffect(()=>{setChallenge("");},[needsChallenge]);
  const [notices,setNotices] = useState<StudentNotice[]>([]);
  const [readIds,setReadIds] = useState<string[]>([]);
  const [noticeOpen,setNoticeOpen] = useState(false);
  const [noticeError,setNoticeError] = useState(false);
  const [chatAvailable,setChatAvailable] = useState(false);
  const [clock,setClock] = useState(Date.now());
  const unread = notices.filter(n=>!readIds.includes(n.id)).length;
  useEffect(()=>{
    const controller = new AbortController();
    api<CabinetSession>("/api/v2/student-cabinet/session",{signal:controller.signal}).then(value=>{
      if (controller.signal.aborted) return;
      if (value.expires_at*1000<=Date.now()) { clearStudentSession(); return; }
      storeStudentSession(value);setSession(value);setReadIds(readNoticeIds(value.student_id));setInputCode("");
      if (code) navigate(linkingAcademy?ACADEMY_LINK_PATH:"/student"+(validBattle?"?battle="+encodeURIComponent(validBattle):""),{replace:true});
    }).catch(e=>{if (!controller.signal.aborted) {clearStudentSession();if (!(e instanceof ApiError && e.status===401)) toast("Sessiyani tekshirib bo‘lmadi. Qayta kiring.");}})
      .finally(()=>{if(!controller.signal.aborted)setCheckingSession(false);});
    return ()=>controller.abort();
  }, [navigate]); // A URL code is only a prefill, never an automatic new session.
  useEffect(()=>{
    if (!session) return;
    let stopped=false;
    let request: AbortController|null=null;
    const expire=()=>{clearStudentSession();setSession(null);setNotices([]);setNoticeOpen(false);setInputCode("");setActiveHw(null);setShowCodeModal(false);toast("2 soatlik sessiya tugadi. Qayta kiring.");navigate(linkingAcademy?ACADEMY_LINK_PATH:"/student",{replace:true});};
    const tick=()=>{const time=Date.now();setClock(time);if(time>=session.expires_at*1000){stopped=true;request?.abort();expire();}};
    async function poll(){
      if(stopped||request||linkingAcademy)return;
      const controller=new AbortController();request=controller;
      try{
        const d=await api<{items:StudentNotice[];chat_available:boolean}>("/api/v2/student-cabinet/notifications",{signal:controller.signal});
        if(!stopped){sound.onNotices(session!.student_id,d.items);setNotices(d.items);setChatAvailable(d.chat_available);setNoticeError(false);}
      }catch(e){if(!stopped){if(e instanceof ApiError&&e.status===401){stopped=true;expire();}else setNoticeError(true);}}
      finally{request=null;}
    }
    tick();void poll();
    const timer=window.setInterval(tick,1000);
    const polling=window.setInterval(()=>void poll(),30000);
    const visible=()=>{if(document.visibilityState==="visible"){tick();void poll();}};
    document.addEventListener("visibilitychange",visible);
    return ()=>{stopped=true;request?.abort();clearInterval(timer);clearInterval(polling);document.removeEventListener("visibilitychange",visible);};
  },[session,navigate,toast,sound.onNotices,linkingAcademy]);
  function markNotices(ids:string[]){
    const next=Array.from(new Set([...ids,...readIds])).slice(0,200);
    setReadIds(next);
    if(session)try{localStorage.setItem("bilimuz_notice_read:"+session.student_id,JSON.stringify(next));}catch{/* local preference */}
  }
  const secondsLeft=session?Math.max(0,Math.ceil((session.expires_at*1000-clock)/1000)):0;
  const sessionClock=String(Math.floor(secondsLeft/3600)).padStart(2,"0")+":"+String(Math.floor(secondsLeft%3600/60)).padStart(2,"0")+":"+String(secondsLeft%60).padStart(2,"0");
  const [tab, setTab] = useState<NavTab>(searchParams.get("tab")==="hw"?"hw":"dashboard");
  const [duelOpponent,setDuelOpponent]=useState("");
  const [duelId,setDuelId]=useState("");
  const [arenaMode,setArenaMode]=useState<"duel"|"team">("duel");
  const [teamBattleId,setTeamBattleId]=useState(validBattle);
  useEffect(()=>{if(validBattle){setTeamBattleId(validBattle);setArenaMode("team");setTab("duel");}},[validBattle]);
  const [activeGame, setActiveGame] = useState<any>(null);
  useEffect(() => {
    if (typeof window !== "undefined" && window.location.hash === "#daily-quests") {
      setTab("dashboard");
      setTimeout(() => {
        document.getElementById("daily-quests")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 250);
    }
  }, [code]);
  const [shopCat, setShopCat] = useState<ShopSlot>("banner");
  const [shopBusy, setShopBusy] = useState<string>("");
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [activeHw, setActiveHw] = useState<any>(null);

  const activeCode = session?.code || "";
  const hwData = useData(
    activeCode
      ? `/api/v2/public/assignments/student/${encodeURIComponent(activeCode)}`
      : "/api/v2/public/assignments/student/__empty__",
    !linkingAcademy,
  );
  const parentData = useData(
    activeCode
      ? `/api/v2/public/parent/${encodeURIComponent(activeCode)}?from=${encodeURIComponent(fromDate)}&to=${encodeURIComponent(toDate)}`
      : "/api/v2/public/parent/__empty__",
    !linkingAcademy,
  );
  const lbData = useData(
    activeCode
      ? `/api/v2/public/assignments/leaderboard/${encodeURIComponent(activeCode)}`
      : "/api/v2/public/assignments/leaderboard/__empty__",
    !linkingAcademy,
  );
  const shopData = useData(
    activeCode
      ? `/api/v2/public/assignments/shop/${encodeURIComponent(activeCode)}`
      : "/api/v2/public/assignments/shop/__empty__",
    !linkingAcademy,
  );

  const noticeSignature=notices.filter(n=>n.kind!=="chat").map(n=>n.id).join("|");
  const previousNoticeSignature=useRef("");
  useEffect(()=>{
    if(!session || !noticeSignature || noticeSignature===previousNoticeSignature.current)return;
    previousNoticeSignature.current=noticeSignature;
    hwData.reload();parentData.reload();lbData.reload();shopData.reload();
  },[noticeSignature,session]);
  async function onLookup(e: FormEvent) {
    e.preventDefault();
    if(loginBusy)return;
    const cleaned=inputCode.trim().toUpperCase().replace(/[\s-]+/g,"");
    if(!cleaned)return;
    if(needsChallenge&&!challenge){toast("Xavfsizlik tekshiruvidan o‘ting.");return;}
    setLoginBusy(true);
    try{
      const result=await api<CabinetSession>("/api/v2/student-cabinet/login",{method:"POST",data:{code:cleaned,...(needsChallenge?{turnstile_token:challenge}:{})}});
      clearStudentSession();storeStudentSession(result);
      // Remount all data hooks when changing identity; no stale prior student data.
      window.location.replace(cabinetEntryPath(searchParams,validBattle));
    }catch(e){toast(e instanceof Error?e.message:"Kirishda xatolik");setChallenge("");setChallengeVersion(v=>v+1);setLoginBusy(false);}
  }
  async function logout(){
    if(loginBusy)return;
    setLoginBusy(true);
    try{await api("/api/v2/student-cabinet/logout",{method:"POST",data:{}});clearStudentSession();window.location.replace("/student");}
    catch(e){toast(e instanceof Error?e.message:"Chiqishda xatolik");setLoginBusy(false);}
  }

  function setThisMonth() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    setFromDate(`${y}-${m}-01`);
    setToDate(now.toISOString().slice(0, 10));
  }

  const st = hwData.data?.student || parentData.data?.student;
  const hwItems: any[] = hwData.data?.items || [];
  const openedAssignment=useRef("");
  useEffect(()=>{const id=searchParams.get("assignment");if(!session||!id||openedAssignment.current===id||tab!=="hw")return;const found=hwData.data?.items?.find((a:any)=>a.id===id);if(found){openedAssignment.current=id;setActiveHw(found);}},[session,tab,searchParams,hwData.data]);
  const hwSum = hwData.data?.summary;
  const rawParent = parentData.data;
  const pData = rawParent && Array.isArray(rawParent.tests) && Array.isArray(rawParent.attendance) ? {
    ...rawParent,
    tests: {items:rawParent.tests.map((t:any)=>({...t,card_title:t.title,card_category:t.category})),avg_percent:rawParent.summary?.avg_percent??null},
    attendance: {items:rawParent.attendance,percent:rawParent.summary?.attendance_percent??null,present:rawParent.summary?.present_count||0,late:rawParent.summary?.late_count||0,absent:rawParent.summary?.absent_count||0,excused:rawParent.summary?.excused_count||0},
  } : rawParent;
  const lb = lbData.data;
  const shop = shopData.data;
  const badges = st ? computeBadges(pData, hwSum, lb) : [];
  const unlockedCount = badges.filter((b) => b.unlocked).length;
  const loadingAny = activeCode && hwData.loading && parentData.loading;

  const equipped = shop?.equipped || { banner: "default_navy", frame: "none", avatar: "initials", title: "" };
  const ownedList: string[] = shop?.owned || [];
  const customItems: any[] = shop?.custom_items || lb?.custom_items || [];
  const customMap: Record<string, any> = {};
  for (const ci of customItems) customMap[ci.id] = ci;
  const allCatalog = [
    ...SHOP_CATALOG,
    ...customItems.map((ci: any) => ({
      id: ci.id,
      slot: ci.slot as ShopSlot,
      name: ci.name,
      price: Number(ci.price || 0),
      rarity: (ci.rarity || "rare") as any,
      imageUrl: ci.image_url || "",
      titleText: ci.title_text || "",
      desc: ci.description || "Maxsus Bilim UZ packi",
    })),
  ];
  const coinBalance = Number(shop?.balance ?? 0);
  const myXp = Number(lb?.me?.xp ?? shop?.xp ?? 0);
  const profileRank=rankProgress(myXp);
  const profileBanner=customMap[equipped.banner]?.image_url||"";
  const profileFrame=customMap[equipped.frame]?.image_url||"";
  const profileAvatar=customMap[equipped.avatar]?.image_url||"";
  const profileTitle=customMap[equipped.title]?.title_text||titleDisplay(equipped.title||"");
  const myLevel = Math.floor(myXp / 100) + 1;
  const levelPct = Math.min(100, myXp % 100);
  const todayLabel = new Intl.DateTimeFormat("uz-UZ", { day: "numeric", month: "short" }).format(new Date());

  async function handleBuy(itemId: string) {
    if (!activeCode || shopBusy) return;
    setShopBusy(itemId);
    try {
      await api(`/api/v2/public/assignments/shop/${encodeURIComponent(activeCode)}/buy`, {
        method: "POST",
        data: { item_id: itemId },
      });
      toast("Buyum sotib olindi va profilga taqildi!");
      shopData.reload();
      lbData.reload();
    } catch (e: any) {
      toast(e?.message || "Sotib olishda xatolik");
    } finally {
      setShopBusy("");
    }
  }

  async function handleEquip(slot: ShopSlot, itemId: string) {
    if (!activeCode || shopBusy) return;
    setShopBusy(itemId || "clear_" + slot);
    try {
      await api(`/api/v2/public/assignments/shop/${encodeURIComponent(activeCode)}/equip`, {
        method: "POST",
        data: { slot, item_id: itemId },
      });
      toast("Profil ko‘rinishi yangilandi!");
      shopData.reload();
      lbData.reload();
    } catch (e: any) {
      toast(e?.message || "Yangilashda xatolik");
    } finally {
      setShopBusy("");
    }
  }

  async function handleCheckin() {
    if (!activeCode || shopBusy) return;
    setShopBusy("checkin");
    try {
      const res = await api(`/api/v2/public/assignments/shop/${encodeURIComponent(activeCode)}/checkin`, {
        method: "POST",
        data: {},
      });
      toast(`+${res.reward} Bilim Coin olindi! (${res.streak_days}-kun ketma-ket)`);
      shopData.reload();
    } catch (e: any) {
      toast(e?.message || "Sovg‘ani olishda xatolik");
    } finally {
      setShopBusy("");
    }
  }

  async function handleClaimQuest(questId: string) {
    if (!activeCode || shopBusy) return;
    setShopBusy(questId);
    try {
      const res = await api(`/api/v2/public/assignments/shop/${encodeURIComponent(activeCode)}/quest-claim`, {
        method: "POST",
        data: { quest_id: questId },
      });
      toast(`Quest bajarildi! +${res.reward} Bilim Coin qo‘shildi!`);
      shopData.reload();
    } catch (e: any) {
      toast(e?.message || "Quest mukofotini olishda xatolik");
    } finally {
      setShopBusy("");
    }
  }

  const lookupError = activeCode && (hwData.error || parentData.error);

  // Entry screen when no student code is active yet
  if (checkingSession) return <div className="student-workspace mg-backdrop"><Busy /></div>;
  if (!activeCode) {
    return (
      <div className="student-workspace mg-backdrop">
        <div className="mg-login-card">
          <SmartBackLink className="mg-back-pill" />
          <div className="mg-brand-hero">
            <span className="mg-logo-orb">B</span>
            <div>
              <small>BILIM UZ · TA’LIM PLATFORMASI</small>
              <h1>{linkingAcademy?"Telegramni ulash":"O‘quvchi kabineti"}</h1>
            </div>
          </div>
          <p className="mg-muted">
            {linkingAcademy?"Telegramdagi savollarda XP olish uchun o‘qituvchingiz bergan shaxsiy kod bilan bir marta kiring.":"O‘qituvchingiz bergan shaxsiy xavfsiz kod bilan kiring. Kabinetingiz 2 soat davomida faol bo‘ladi."}
          </p>
          <form onSubmit={onLookup} className="mg-login-form">
            <input
              value={inputCode}
              onChange={(e) => setInputCode(e.target.value)}
              placeholder="O‘quvchi kodi"
              required
              maxLength={40}
            />
            {needsChallenge && <><p className="muted">Mavjud kodingiz saqlanadi. Kirish uchun xavfsizlik tekshiruvidan o‘ting.</p>{cfg.data?.turnstile_site_key ? <Challenge siteKey={cfg.data.turnstile_site_key} action="student-cabinet" version={challengeVersion} onToken={setChallenge}/> : <p className="muted" role="status">Xavfsizlik tekshiruvi yuklanmoqda. Agar ochilmasa, sahifani yangilang.</p>}</>}
            <button className="mg-glow-btn" disabled={loginBusy || (needsChallenge&&!challenge)}>
              {loginBusy ? "Kirilmoqda…" : linkingAcademy?"Davom etish":"Kabinetga kirish"} <ArrowRight size={16} />
            </button>
          </form>
          <p className="muted">Kod esdan chiqdimi? O‘qituvchingizdan uni shaxsiy tartibda so‘rang. Guruhdan so‘ramang.</p>
        </div>
      </div>
    );
  }

  // Direct mobile pairing screen: do not render or fetch the full cabinet.
  if(linkingAcademy){
    return <div className="student-workspace mg-backdrop"><main className="mg-login-card">
      <Link to="/student" className="mg-back-pill">Kabinetga qaytish</Link>
      <StudentAcademyTelegram dedicated />
      <StudentPrivateLoginCode />
    </main></div>;
  }

  const navItems: Array<{ id: NavTab; label: string; Icon: any; badge?: number }> = [
    { id: "dashboard", label: "Umumiy ko‘rinish", Icon: Home },
    { id: "textbooks", label: "Darsliklarim", Icon: BookOpen },
    { id: "hw", label: "Vazifalarim", Icon: ClipboardList, badge: hwItems.length },
    { id: "tests", label: "Natijalarim", Icon: Award, badge: pData?.tests?.items?.length || 0 },
    { id: "attendance", label: "Davomatim", Icon: CalendarDays },
    { id: "rating", label: "Reyting", Icon: Trophy },
    { id: "duel", label: "Bilim Duel", Icon: Swords, badge:notices.filter(n=>(n.kind==="duel"||n.kind==="team-battle")&&!readIds.includes(n.id)).length },
    { id: "shop", label: "Do‘kon", Icon: ShoppingBag },
    { id: "chat", label: "Guruh chati", Icon: MessageCircle, badge: notices.filter(n=>n.kind==="chat"&&!readIds.includes(n.id)).length },
  ];

  return (
    <div className="student-workspace mg-backdrop">
      <div className="mg-shell">
        {/* LEFT ORB SIDEBAR (exact G.Take style) */}
        <aside className="mg-sidebar">
          <Link to="/" className="mg-brand">
            <span className="mg-brand-icon">
              <BookOpen size={17} />
            </span>
            <strong>BILIM.UZ</strong>
          </Link>

          <nav className="mg-nav">
            {navItems.map(({ id, label, Icon, badge }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  className={active ? "mg-nav-item is-active" : "mg-nav-item"}
                  onClick={() => {if(id==="duel"){setDuelOpponent("");setDuelId("");setTeamBattleId("");setArenaMode("duel");} if(id==="rating")lbData.reload();setTab(id);}}
                >
                  <span className="mg-nav-orb">
                    <Icon size={17} />
                  </span>
                  <span className="mg-nav-label">{label}</span>
                  {badge !== undefined && badge > 0 && (
                    <span className="mg-nav-count">{badge}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="mg-sidebar-foot">
            <Link to="/library" className="mg-nav-item">
              <span className="mg-nav-orb">
                <BookOpen size={16} />
              </span>
              <span className="mg-nav-label">Kutubxona</span>
            </Link>
            <button
              type="button"
              className={"mg-nav-item" + (tab === "games" ? " is-active" : "")}
              onClick={() => {
                setTab("games");
                setActiveGame(null);
              }}
            >
              <span className="mg-nav-orb">
                <Gamepad2 size={16} />
              </span>
              <span className="mg-nav-label">O‘yinlar</span>
            </button>
            <button
              type="button"
              className="mg-nav-item"
              onClick={() => setShowCodeModal(true)}
            >
              <span className="mg-nav-orb">
                <LogOut size={16} />
              </span>
              <span className="mg-nav-label">Kod almashtirish</span>
            </button>
          </div>
        </aside>

        {/* MAIN WORKSPACE */}
        <div className="mg-body">
          {/* TOP BAR */}
          <header className="mg-topbar">
            <div className="mg-breadcrumb">
              <Link to="/">Bosh sahifa</Link>
              <span>/</span>
              <strong>Kabinet</strong>
              <span>/</span>
              <span className="mg-date-pill"><CalendarDays size={13} /> {todayLabel}</span>
            </div>

            <div className="mg-topbar-right">
              <span className="student-session-clock" title="Sessiya tugashiga qolgan vaqt"><Clock size={14}/> {sessionClock}</span>
              <button type="button" className="student-sound-button" aria-label={sound.enabled?"Bildirishnoma ovozini o‘chirish":"Bildirishnoma ovozini yoqish"} aria-pressed={sound.enabled} title={sound.enabled?(sound.ready?"Ovoz yoqilgan":"Ovoz uchun sahifada bir marta bosing"):"Ovoz o‘chirilgan"} onClick={()=>void sound.toggle()}>{sound.enabled?<Volume2 size={18}/>:<VolumeX size={18}/>}</button>
              <button type="button" className="student-notice-button" aria-label={unread ? `${unread} ta o‘qilmagan bildirishnoma` : "Bildirishnomalar"} aria-expanded={noticeOpen} onClick={()=>setNoticeOpen(true)}><Bell size={19}/>{unread>0&&<span>{unread>99?"99+":unread}</span>}</button>
              {lb?.top10?.length > 0 && (
                <button
                  type="button"
                  className="mg-peers-pill"
                  onClick={() => setTab("rating")}
                  title="Guruh reytingi"
                >
                  <div className="mg-peers-stack">
                    {lb.top10.slice(0, 3).map((p: any) => (
                      <span key={p.id} className="mg-peer-dot">
                        {avatarDisplay(p.cosmetics?.avatar || "initials", p.name)}
                      </span>
                    ))}
                  </div>
                  <span>Top-{lb.top10.length}</span>
                </button>
              )}

              <button
                type="button"
                className="mg-coin-top"
                onClick={() => setTab("shop")}
              >
                <Coins size={14} /> {coinBalance}
              </button>

              {st && (
                <button
                  type="button"
                  className="mg-user-top"
                  onClick={() => setPhotoOpen(true)}
                  title="Profil rasmini o‘zgartirish"
                  aria-label="Profil rasmini o‘zgartirish"
                >
                  <span className={"arena-top-avatar frame-"+equipped.frame}><StudentProfileAvatar studentId={session!.student_id} version={session?.photo_version??null} fallback={profileAvatar?<img src={profileAvatar} alt=""/>:avatarDisplay(equipped.avatar||"initials",st.name)}/>{profileFrame&&<img className="arena-frame-overlay" src={profileFrame} alt=""/>}</span>
                </button>
              )}
            </div>
          </header>

          {tab === "duel" ? (
            <main className="student-duel-workspace"><div className="battle-mode-switch"><button className={"btn "+(arenaMode==="duel"?"primary":"secondary")} onClick={()=>setArenaMode("duel")}>1v1 Duel</button><button className={"btn "+(arenaMode==="team"?"primary":"secondary")} onClick={()=>setArenaMode("team")}>Team Battle</button></div>{arenaMode==="team"?<TeamBattlePanel studentId={session?.student_id||""} initialId={teamBattleId} onRewards={()=>{lbData.reload();shopData.reload();}}/>:<StudentDuelPanel key={session?.student_id+":"+duelOpponent+":"+duelId} studentId={session?.student_id||""} initialOpponent={duelOpponent} initialDuel={duelId} onRankChange={()=>{lbData.reload();shopData.reload();}}/>}</main>
          ) : tab === "chat" ? (
            <main className="student-chat-workspace" aria-label="Kabinetdagi guruh chati">
              <ChatPage key={session?.student_id} cabinetMode onBattleJoin={id=>{setTeamBattleId(id);setArenaMode("team");setTab("duel");}} />
            </main>
          ) : loadingAny ? (
            <div style={{ padding: 40 }}><Busy /></div>
          ) : lookupError && !st ? (
            <div style={{ padding: 24 }}>
              <ErrorBox error={lookupError} retry={() => { hwData.reload(); parentData.reload(); lbData.reload(); }} />
            </div>
          ) : st ? (
            <div className={"mg-grid"+(tab==="rating"?" is-ranked":"")}>
              {/* CENTER COLUMN */}
              <main className="mg-center">
                {/* GREETING HERO */}
                <div className="mg-hero-head">
                  <div>
                    <h1 className="mg-gradient-title">Salom, {st.name.split(" ")[0]}!</h1>
                    <p className="mg-hero-sub">
                      {st.group_name || "Umumiy"} · O‘quvchi
                      {pData?.student?.center_name ? ` · ${pData.student.center_name}` : ""}
                    </p>
                  </div>
                </div>

                {/* VIEW 1: DASHBOARD (Featured Blue Glow Card + Equipped Banner + Badges + Recent HW) */}
                {tab === "dashboard" && (
                  <div className="mg-stack">
                    {/* Equipped Banner & Gamer Identity Featured Glow Card */}
                    <section className="mg-card student-overview">
                      <div className={"arena-profile-banner banner-"+(profileBanner?"default_navy":equipped.banner)}>
                        {profileBanner&&<img src={profileBanner} alt="" className="arena-banner-image"/>}
                        <span className="arena-banner-pattern" aria-hidden="true"/>
                        <div className="arena-banner-label"><BookOpen size={19}/> BILIM.UZ <small>STUDENT ARENA</small></div>
                        <button type="button" className="arena-banner-button" onClick={()=>{setShopCat("banner");setTab("shop");}}><ShoppingBag size={15}/> Banner tanlash</button>
                      </div>
                      <div className="student-overview-head arena-identity">
                        <button type="button" className="student-photo-trigger arena-profile-avatar" aria-label="Profil rasmini yuklash" onClick={()=>setPhotoOpen(true)}>
                          <span className={"arena-profile-ring frame-"+equipped.frame}><StudentProfileAvatar studentId={session!.student_id} version={session?.photo_version??null} large fallback={profileAvatar?<img src={profileAvatar} alt=""/>:avatarDisplay(equipped.avatar||"initials",st.name)}/>{profileFrame&&<img className="arena-frame-overlay" src={profileFrame} alt=""/>}</span>
                          <span className="arena-avatar-edit" aria-hidden="true"><Upload size={15}/></span>
                        </button>
                        <div className="arena-identity-copy"><h2>{st.name}</h2><p className="muted">{st.group_name || "Umumiy"} · {pData?.student?.center_name || "Bilim UZ"}</p>{profileTitle&&<small className="arena-profile-title">{profileTitle}</small>}<button className="btn secondary tiny" type="button" onClick={()=>setPhotoOpen(true)}><Upload size={14}/> Avatar yuklash</button></div>
                        <button className="arena-profile-rank" type="button" onClick={()=>{lbData.reload();setTab("rating");}} aria-label="Joriy rank va reyting">
                          <RankEmblem xp={myXp}/><span><small>JORIY RANK</small><strong>{profileRank.label}</strong><small>{profileRank.nextLabel?profileRank.remaining+" XP qoldi":"Eng yuqori daraja"}</small></span><ArrowRight size={16}/>
                        </button>
                      </div>
                      <div className="student-stats">
                        <div><small>Test natijasi</small><strong>{pData?.tests?.avg_percent ?? "—"}%</strong></div>
                        <div><small>Vazifalar</small><strong>{hwSum ? hwSum.submitted+"/"+hwSum.total : "0/0"}</strong></div>
                        <div><small>Davomat</small><strong>{pData?.attendance?.percent ?? "—"}%</strong></div>
                        <div><small>Guruhdagi o‘rin</small><strong>{lb?.my_rank ? "#"+lb.my_rank+(lb.my_rank_end>lb.my_rank?"–"+lb.my_rank_end:"") : "—"}</strong></div>
                      </div>
                      <div className="student-progress-meta"><span>{myXp} XP · {myLevel}-daraja</span><span>{coinBalance} Bilim Coin</span></div>
                      <div className="student-progress-track" role="progressbar" aria-label="Keyingi darajaga progress" aria-valuenow={levelPct} aria-valuemin={0} aria-valuemax={100}><span style={{width:levelPct+"%"}}/></div>
                    </section>

                    <StudentAcademyTelegram />
                    <StudentPrivateLoginCode />

                    {/* Badges Glass Card */}
                    <div className="mg-card">
                      <div className="mg-card-top-row" style={{ marginBottom: 12 }}>
                        <strong style={{ color: "var(--ink)", fontSize: 15 }}>Yutuqlar</strong>
                        <span className="mg-mini-badge">{unlockedCount} / {badges.length} ochilgan</span>
                      </div>
                      <div className="mg-badges-grid">
                        {badges.map((b) => (
                          <div key={b.id} className={"mg-badge-item" + (b.unlocked ? " is-unlocked" : "")} title={b.desc}>
                            <span className="mg-badge-ico">{b.unlocked ? <CheckCircle2 size={18}/> : <Lock size={16}/>}</span>
                            <div>
                              <strong>{b.title}</strong>
                              <small>{b.desc}</small>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Recent Homework Preview Card */}
                    <div className="mg-card">
                      <div className="mg-card-top-row" style={{ marginBottom: 10 }}>
                        <strong style={{ color: "var(--ink)", fontSize: 15 }}>Faol vazifalar</strong>
                        <button type="button" className="mg-link-btn" onClick={() => setTab("hw")}>
                          Barchasi ({hwItems.length}) →
                        </button>
                      </div>
                      {!hwItems.length ? (
                        <p className="mg-muted" style={{ margin: 0 }}>Hozircha faol uyga vazifalar yo‘q.</p>
                      ) : (
                        <div className="mg-hw-mini-list">
                          {hwItems.slice(0, 3).map((a: any) => (
                            <div key={a.id} className="mg-hw-mini-row">
                              <div>
                                <strong>{a.title}</strong>
                                <small style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Clock size={13} color="#64748b" /> {fmtDateTime(a.due_at)} · Maks: {a.max_score} ball</small>
                              </div>
                              <button
                                type="button"
                                className="mg-small-btn"
                                onClick={() => setActiveHw(a)}
                              >
                                {a.submission ? "Ko‘rish" : "Topshirish"}
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* VIEW 2: VAZIFALARIM */}
                {tab === "textbooks" && <StudentTextbooks key={activeCode} code={activeCode} />}
                {tab === "hw" && (
                  hwData.loading ? <Busy /> : !hwItems.length ? (
                    <div className="mg-card"><Empty title="Hozircha vazifalar yo‘q" text="O‘qituvchingiz yangi vazifa berganda shu yerda chiqadi." /></div>
                  ) : (
                    <div className="mg-stack">
                      {hwItems.map((a: any) => {
                        const km = KIND_META[a.kind] || KIND_META.text;
                        const sub = a.submission;
                        const overdue = a.due_at && a.due_at < Date.now() / 1000 && !sub;
                        return (
                          <div className={"mg-card" + (!sub && a.status === "active" ? " mg-card-glow-subtle" : "")} key={a.id}>
                            <div className="mg-card-top-row">
                              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                <span className="mg-soft-tag">{km.label}</span>
                                {sub ? (
                                  <span className="mg-mini-badge is-green">
                                    {sub.status === "graded" ? `Baholandi: ${sub.score}/${a.max_score}` : sub.status === "returned" ? "Qaytarildi" : "Topshirildi ✓"}
                                  </span>
                                ) : overdue ? (
                                  <span className="mg-mini-badge is-red">Muddati o‘tgan</span>
                                ) : (
                                  <span className="mg-mini-badge">Kutilmoqda</span>
                                )}
                              </div>
                              <small className="mg-muted">Maks: {a.max_score} ball</small>
                            </div>
                            <h3 style={{ margin: "10px 0 6px", color: "var(--ink)" }}>{a.title}</h3>
                            {a.description && <div className="mg-card-desc hw-instructions">{a.description}</div>}
                            <div className="mg-card-foot-row">
                              <small className="mg-muted"><Clock size={13} /> {fmtDateTime(a.due_at)}</small>
                              <div style={{ display: "flex", gap: 8 }}>
                                {a.kind === "test" && a.linked_card_slug && (
                                  <Link to={"/t/" + encodeURIComponent(a.linked_card_slug)} className="mg-small-btn is-primary">
                                    Testga o‘tish <ArrowRight size={13} />
                                  </Link>
                                )}
                                {a.kind !== "test" && a.status === "active" && sub?.status !== "graded" && (!a.due_at || a.due_at > Date.now() / 1000) && (
                                  <button type="button" className="mg-small-btn is-primary" onClick={() => setActiveHw(a)}>
                                    <Upload size={13} /> {sub ? "Yangilash" : "Topshirish"}
                                  </button>
                                )}
                              </div>
                            </div>
                            {sub?.feedback && (
                              <div className="mg-feedback-box">
                                <strong>O‘qituvchi izohi:</strong> {sub.feedback}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )
                )}

                {/* VIEW 3: TEST NATIJALARIM + QR PDF CERTIFICATE */}
                {tab === "tests" && (
                  parentData.loading ? <Busy /> : (
                    <div className="mg-card">
                      <div className="mg-card-top-row" style={{ marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
                        <strong style={{ color: "var(--ink)", fontSize: 16 }}>Test natijalarim</strong>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                          <input type="date" className="mg-date-input" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
                          <input type="date" className="mg-date-input" value={toDate} onChange={(e) => setToDate(e.target.value)} />
                          <button type="button" className="mg-small-btn" onClick={setThisMonth}>Shu oy</button>
                          {(fromDate || toDate) && (
                            <button type="button" className="mg-small-btn" onClick={() => { setFromDate(""); setToDate(""); }}>Tozalash</button>
                          )}
                        </div>
                      </div>
                      {!pData?.tests?.items?.length ? (
                        <Empty title="Test natijalari hali yo‘q" text="Test topshirganingizdan so‘ng barcha natijalaringiz shu yerda chiqadi." />
                      ) : (
                        <div className="table-scroll">
                          <table className="mg-table">
                            <thead>
                              <tr>
                                <th>Test nomi</th>
                                <th>Sana</th>
                                <th>Ball</th>
                                <th>Natija</th>
                                <th>Sertifikat</th>
                              </tr>
                            </thead>
                            <tbody>
                              {pData.tests.items.map((t: any, idx: number) => (
                                <tr key={idx}>
                                  <td><strong>{t.card_title}</strong></td>
                                  <td>{new Date(t.submitted_at * 1000).toLocaleDateString("uz-UZ")}</td>
                                  <td>{t.score} / {t.max_score}</td>
                                  <td>
                                    <Pill tone={t.passed ? "green" : t.percentage >= 50 ? "amber" : "red"}>
                                      {t.percentage}%
                                    </Pill>
                                  </td>
                                  <td>
                                    <button
                                      type="button"
                                      className="mg-small-btn is-primary"
                                      onClick={() =>
                                        openCertificatePrint({
                                          studentName: pData?.student?.name || st.name || "O‘quvchi",
                                          groupName: pData?.student?.group_name || st.group_name || "",
                                          tenantName: pData?.student?.center_name || pData?.student?.tenant_name || "",
                                          testTitle: t.card_title || "Onlayn test",
                                          category: t.card_category || "",
                                          percentage: Number(t.percentage || 0),
                                          score: Number(t.score || 0),
                                          maxScore: Number(t.max_score || 0),
                                          passed: !!t.passed,
                                          reward: t.reward || "",
                                          dateText: new Date(Number(t.submitted_at || Date.now() / 1000) * 1000).toLocaleDateString("uz-UZ"),
                                          certCode: "BUZ-" + String(t.id || "01").replace(/[^a-z0-9]/gi, "").slice(0, 12).toUpperCase(),
                                        })
                                      }
                                    >
                                      <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Award size={14} color="#0c8066" /> PDF</span>
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )
                )}

                {/* VIEW 4: DAVOMATIM */}
                {tab === "attendance" && (
                  parentData.loading ? <Busy /> : (
                    <div className="mg-card">
                      <div className="mg-card-top-row" style={{ marginBottom: 14 }}>
                        <strong style={{ color: "var(--ink)", fontSize: 16 }}>Davomat tarixi</strong>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <span className="mg-mini-badge is-green">Keldi: {pData?.attendance?.present || 0}</span>
                          <span className="mg-mini-badge">Kechikdi: {pData?.attendance?.late || 0}</span>
                          <span className="mg-mini-badge is-red">Kelmadi: {pData?.attendance?.absent || 0}</span>
                        </div>
                      </div>
                      {!pData?.attendance?.items?.length ? (
                        <Empty title="Davomat yozuvlari yo‘q" text="O‘qituvchi kurs jurnalida davomat belgilaganda shu yerda chiqadi." />
                      ) : (
                        <div className="mg-att-grid">
                          {pData.attendance.items.map((a: any, i: number) => {
                            const m = ATT_LABEL[a.status] || { text: a.status, tone: "blue" as const };
                            return (
                              <div className="mg-att-item" key={i}>
                                <strong>{a.lesson_date}</strong>
                                <Pill tone={m.tone}>{m.text}</Pill>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )
                )}

                {/* VIEW 5: GURUH REYTINGI (TOP-10) */}
                {tab === "rating" && (
                  <GamingRanking key={session!.student_id} studentId={session!.student_id} photoVersion={session?.photo_version??null} xpRows={lb?.top10||[]} onPhoto={()=>setPhotoOpen(true)} onDuel={id=>{setDuelId("");setDuelOpponent(id);setArenaMode("duel");setTab("duel");}}>
                  {lbData.loading ? <Busy /> : !lb?.top10?.length ? (
                    <div className="mg-card"><Empty title="Reyting hali shakllanmagan" text="Testlar va vazifalar bajarilgani sari Top-10 reyting shu yerda chiqadi." /></div>
                  ) : (
                    <div className="mg-card">
                      <div className="mg-card-top-row" style={{ marginBottom: 14 }}>
                        <div>
                          <strong style={{ color: "var(--ink)", fontSize: 16 }}>{lb.group_name} — Top-10 reyting</strong>
                          <small className="mg-muted" style={{ display: "block" }}>Yagona o‘rinlar · XP va qo‘shimcha mezonlar</small>
                        </div>
                      </div>
                      <div className="duel-rank-info"><Trophy size={19}/><span>{lb.champion_id?"Oliy daraja: yagona 1-o‘rin egasi.":"Oliy daraja: natija hali hal qilinmagan yoki XP to‘planmagan."}{lb.xp_to_next_rank>0&&<small>Keyingi XP bosqichigacha: {lb.xp_to_next_rank} XP</small>}</span></div>
                      <div className="table-scroll">
                        <table className="mg-table">
                          <thead>
                            <tr>
                              <th>O‘rin</th>
                              <th>O‘quvchi</th>
                              <th>Test</th>
                              <th>Vazifa</th>
                              <th>XP</th>
                            </tr>
                          </thead>
                          <tbody>
                            {lb.top10.map((r: any) => {
                              const medal = r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : r.rank === 3 ? "🥉" : `#${r.rank}`;
                              const canDuel=!r.is_me&&!!lb.me?.stage_key&&r.stage_key===lb.me.stage_key&&!lb.me?.played_ids?.includes(r.id);
                              return (
                                <tr key={r.id} className={r.is_me ? "mg-row-me" : ""}>
                                  <td><strong>{medal}</strong></td>
                                  <td>
                                    <div className="student-name-cell">
                                      <span className={`mini-avatar-ring frame-${r.cosmetics?.frame || "none"}`}>
                                        <span className="mini-avatar-core">
                                          {avatarDisplay(r.cosmetics?.avatar || "initials", r.name)}
                                        </span>
                                      </span>
                                      <div>
                                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                                          <strong>{r.name}</strong>
                                          {r.cosmetics?.title && (
                                            <span className="mini-title-pill">{titleDisplay(r.cosmetics.title)}</span>
                                          )}
                                          {r.is_me && <span className="mg-mini-badge is-green">Siz</span>}
                                          {r.champion && <span className="duel-champion"><Trophy size={12}/> Oliy daraja</span>}
                                          {r.duel_pending && <span className="duel-status">Duel mumkin</span>}
                                          {canDuel&&<button type="button" className="btn secondary tiny" onClick={()=>{setDuelId("");setDuelOpponent(r.id);setArenaMode("duel");setTab("duel");}}><Swords size={14}/> Duel</button>}
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                  <td>{r.avg_test !== null ? `${r.avg_test}%` : "—"}</td>
                                  <td>{r.hw_done} ta</td>
                                  <td><strong style={{ color: "#60a5fa" }}>{r.xp} XP</strong></td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                  </GamingRanking>
                )}

                {/* VIEW 6: BILIM DO‘KONI */}
                {tab === "shop" && (
                  <div className="mg-card">
                    <div className="shop-header">
                      <div>
                        <h2 style={{ margin: 0, color: "var(--ink)", fontSize: 18 }}>Bilim Do‘koni</h2>
                        <p className="mg-muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
                          Bilim Coinlaringizga banner, ramka, avatar va unvonlar sotib oling!
                        </p>
                        <button type="button" className="btn secondary tiny" style={{marginTop:8}} onClick={()=>setPhotoOpen(true)}>Shaxsiy avatar yuklash</button>
                      </div>
                      <div className="shop-wallet-box">
                        <small>Balansingiz</small>
                        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Coins size={16} /> {coinBalance} Coin</strong>
                      </div>
                    </div>

                    <div className="shop-cat-tabs">
                      {([
                        ["banner", "Bannerlar"],
                        ["frame", "✨ Ramkalar"],
                        ["avatar", "Avatarlar"],
                        ["title", "🏷 Unvonlar"],
                      ] as [ShopSlot, string][]).map(([slot, label]) => (
                        <button
                          key={slot}
                          type="button"
                          className={shopCat === slot ? "shop-cat-btn is-active" : "shop-cat-btn"}
                          onClick={() => setShopCat(slot)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="shop-grid">
                      {allCatalog.filter((item: any) => item.slot === shopCat).map((item: any) => {
                        const isOwned = item.price === 0 || ownedList.includes(item.id);
                        const isEquipped = (equipped[item.slot] || "") === item.id;
                        const canAfford = coinBalance >= item.price;
                        const rm = RARITY_META[item.rarity as keyof typeof RARITY_META] || RARITY_META.rare;
                        const busyThis = shopBusy === item.id || shopBusy === "clear_" + item.slot;
                        return (
                          <div key={item.id || "empty"} className={"shop-item-card" + (isEquipped ? " is-equipped" : "")}>
                            <div className="shop-item-preview">
                              {item.slot === "banner" && (item.imageUrl ? <img src={item.imageUrl} alt={item.name} className="shop-prev-banner" style={{ objectFit: "cover" }} /> : <div className={`shop-prev-banner banner-${item.id}`} />)}
                              {item.slot === "frame" && (
                                <div className={`gamer-avatar-ring ${item.imageUrl ? "" : "frame-" + item.id}`} style={{ width: 62, height: 62, position: "relative" }}>
                                  <div className="gamer-avatar-core" style={{ fontSize: 20 }}>
                                    {avatarDisplay(equipped.avatar || "initials", st.name)}
                                  </div>
                                  {item.imageUrl && <img src={item.imageUrl} alt="" className="custom-frame-overlay" />}
                                </div>
                              )}
                              {item.slot === "avatar" && (
                                <div className="gamer-avatar-ring frame-none" style={{ width: 62, height: 62 }}>
                                  <div className="gamer-avatar-core" style={{ fontSize: 24, overflow: "hidden" }}>
                                    {item.imageUrl ? <img src={item.imageUrl} alt={item.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : (item.id === "initials" ? avatarDisplay("initials", st.name) : item.emoji)}
                                  </div>
                                </div>
                              )}
                              {item.slot === "title" && (
                                <span className="gamer-title-badge" style={{ fontSize: 13, padding: "6px 12px" }}>
                                  {item.titleText || "Unvonsiz"}
                                </span>
                              )}
                            </div>

                            <div className="shop-item-meta">
                              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                                <strong>{item.name}</strong>
                                <span className="shop-rarity-tag" style={{ color: rm.color, borderColor: rm.color + "55" }}>
                                  {rm.label}
                                </span>
                              </div>
                              <small>{item.desc}</small>
                            </div>

                            <div className="shop-item-foot">
                              {isEquipped ? (
                                <button type="button" className="shop-btn is-done" disabled>✓ Taqilgan</button>
                              ) : isOwned ? (
                                <button type="button" className="shop-btn is-equip" disabled={busyThis} onClick={() => handleEquip(item.slot, item.id)}>
                                  {busyThis ? "Saqlanmoqda…" : "Taqish"}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className={canAfford ? "shop-btn is-buy" : "shop-btn is-locked"}
                                  disabled={!canAfford || busyThis}
                                  onClick={() => handleBuy(item.id)}
                                >
                                  {busyThis ? "…" : canAfford ? <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Coins size={13} /> {item.price} — Olish</span> : <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}><Lock size={13} /> {item.price} Coin</span>}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {tab === "games" && (
                  <StudentInlineGamesArena
                    studentCode={activeCode}
                    activeGame={activeGame}
                    setActiveGame={setActiveGame}
                    onGameStart={() => {
                      if (activeCode) {
                        api(`/api/v2/public/assignments/shop/${encodeURIComponent(activeCode)}/quest-visit`, {
                          method: "POST",
                          data: { quest_id: "q_game" },
                        }).catch(() => {});
                      }
                    }}
                  />
                )}
              </main>

              {/* RIGHT WIDGET RAIL (matching Today note + My files + Activity) */}
              <aside className="mg-right">
                {/* 1. BRIGHT LUMINOUS TOP CARD: 7-Day Weekly Streak */}
                {shop && (
                  <div className="mg-widget mg-widget-luminous">
                    <div className="mg-widget-head">
                      <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Flame size={15} /> Kunlik sovg‘a</strong>
                      <span className="mg-luminous-pill">{shop.streak_days || 0} kun</span>
                    </div>
                    <p className="mg-luminous-desc">
                      Har kuni faol bo‘ling. 7-kuni <strong>+30 Coin</strong> mukofot oling.
                    </p>
                    <div className="mg-days-mini">
                      {WEEKLY_REWARDS.map((amt, i) => {
                        const d = i + 1;
                        const streakMod = shop.streak_days > 0 ? ((shop.streak_days - 1) % 7) + 1 : 0;
                        const past = shop.checked_in_today ? d <= streakMod : d <= (shop.streak_days % 7);
                        const cur = !shop.checked_in_today && d === (shop.streak_days % 7) + 1;
                        return (
                          <span key={d} className={"mg-day-dot" + (past ? " is-past" : "") + (cur ? " is-cur" : "")} title={`${d}-kun: +${amt} Coin`}>
                            {past ? "✓" : `+${amt}`}
                          </span>
                        );
                      })}
                    </div>
                    <div className="mg-widget-foot">
                      <small style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>7-kun: <Coins size={12} color="#d97706" /> 30</small>
                      <button
                        type="button"
                        className="mg-luminous-btn"
                        disabled={shop.checked_in_today || shopBusy === "checkin"}
                        onClick={handleCheckin}
                      >
                        {shop.checked_in_today
                          ? "✓ Bugun olindi"
                          : shopBusy === "checkin"
                            ? "…"
                            : `Olish (+${shop.next_reward} Coin)`}
                      </button>
                    </div>
                  </div>
                )}

                {/* 2. MIDDLE DARK GLASS CARD: Daily Personalized Quests */}
                {shop?.daily_quests?.length > 0 && (
                  <div id="daily-quests" className="mg-widget">
                    <div className="mg-widget-head">
                      <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Target size={15} /> Kunlik maqsadlar</strong>
                      <small className="mg-muted">{shop.subject_label || "Umumiy"}</small>
                    </div>
                    <div className="mg-quest-stack">
                      {shop.daily_quests.map((q: any) => (
                        <div key={q.id} className={"mg-quest-item" + (q.claimed ? " is-done" : "")}>
                          <div className="mg-quest-top">
                            <span>{q.icon}</span>
                            <strong>{q.title}</strong>
                          </div>
                          <div className="mg-quest-bot">
                            {q.id === "q_game" ? (
                              <button
                                type="button"
                                className="mg-quest-go"
                                style={{ background: "none", border: 0, padding: 0, cursor: "pointer" }}
                                onClick={() => {
                                  if (activeCode) {
                                    api(`/api/v2/public/assignments/shop/${encodeURIComponent(activeCode)}/quest-visit`, { method: "POST", data: { quest_id: "q_game" } }).catch(() => {});
                                  }
                                  setTab("games");
                                  setActiveGame(null);
                                }}
                              >
                                {q.link_label} ↗
                              </button>
                            ) : (
                              <Link to={q.link + (q.link.includes("?") ? "&" : "?") + "from=quest&code=" + encodeURIComponent(activeCode)} className="mg-quest-go" onClick={() => { if (activeCode && q.id === "q_book") { api(`/api/v2/public/assignments/shop/${encodeURIComponent(activeCode)}/quest-visit`, { method: "POST", data: { quest_id: "q_book" } }).catch(() => {}); } }}>{q.link_label} ↗</Link>
                            )}
                            {q.claimed ? (
                              <span className="mg-quest-ok" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><CheckCircle2 size={13} color="#059669" /> +{q.reward} <Coins size={12} color="#d97706" /></span>
                            ) : (
                              <button
                                type="button"
                                className="mg-quest-claim"
                                disabled={shopBusy === q.id}
                                onClick={() => handleClaimQuest(q.id)}
                              >
                                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>+{q.reward} <Coins size={12} color="#d97706" /></span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* 3. BOTTOM DARK GLASS CARD: Activity Area Sparkline Chart */}
                <div className="mg-widget">
                  <div className="mg-widget-head">
                    <div>
                      <strong>Faollik</strong>
                      <small className="mg-muted" style={{ display: "block" }}>
                        {(pData?.tests?.items?.length || 0) + (hwSum?.submitted || 0)} ta bajarilgan ish
                      </small>
                    </div>
                    <button type="button" className="mg-report-pill" onClick={() => setTab("tests")}>
                      Natijalar <span className="mg-report-arrow">↗</span>
                    </button>
                  </div>
                  <ActivitySparkline tests={pData?.tests?.items || []} avg={pData?.tests?.avg_percent ?? null} />
                </div>
              </aside>
            </div>
          ) : null}
        </div>
      </div>

      {session&&notices.filter(n=>n.kind==="team-battle"&&!readIds.includes(n.id)).slice(0,1).map(n=><aside key={n.id} role="status" className="battle-incoming-notice"><strong>{n.title}</strong><span>{n.detail}</span><div className="battle-actions"><button className="btn primary" onClick={()=>{markNotices([n.id]);setTeamBattleId(n.id.split(":")[1]||"");setArenaMode("team");setTab("duel");}}>Qabul qilish</button><button className="btn secondary" onClick={async()=>{try{await api("/api/v2/team-battles/"+encodeURIComponent(n.id.split(":")[1]||"")+"/decline-invite",{method:"POST",data:{}});markNotices([n.id]);}catch(e){toast(e instanceof Error?e.message:"Taklifni rad etib bo‘lmadi");}}}>Rad etish</button></div></aside>)}
      {noticeOpen && <Modal title="Bildirishnomalar" close={()=>setNoticeOpen(false)} className="student-notice-modal">
        <div className="student-notice-tools"><span className="muted">{unread} ta o‘qilmagan · 7 kunlik tarix</span><button type="button" className="btn secondary tiny" onClick={()=>markNotices(notices.map(n=>n.id))}>Barchasini o‘qilgan qilish</button></div>
        <div className="student-sound-settings"><span>{sound.enabled?(sound.ready?"Ovoz yoqilgan":"Ovoz yoqilgan · brauzer ruxsati uchun sinov tugmasini bosing."):"Ovoz o‘chirilgan"}</span><button type="button" className="btn secondary tiny" disabled={!sound.enabled} onClick={()=>void sound.preview()}><Volume2 size={14}/> Ovozni sinash</button></div>
        {noticeError && <p className="muted" role="status">Yangilashda xatolik. Aloqa tiklanganda qayta uriniladi.</p>}
        {!chatAvailable && <p className="muted">Guruh chati bildirishnomalari hozir mavjud emas.</p>}
        {notices.length===0 ? <Empty title="Yangi bildirishnomalar yo‘q" text="Vazifa, baho va guruh xabarlari shu yerda ko‘rinadi."/> : <div className="student-notice-list">{notices.map(n=><button key={n.id} type="button" className={"student-notice-row"+(!readIds.includes(n.id)?" is-unread":"")} onClick={()=>{markNotices([n.id]);setNoticeOpen(false);if(n.kind==="chat")setTab("chat");else if(n.kind==="team-battle"){setTeamBattleId(n.id.split(":")[1]||"");setArenaMode("team");setTab("duel");}else if(n.kind==="duel"){setDuelOpponent("");setDuelId(n.id.split(":")[1]||"");setArenaMode("duel");setTab("duel");}else if(n.kind==="lesson")setTab("rating");else setTab("hw");}}>
          {n.kind==="chat"?<MessageCircle size={19}/>:(n.kind==="duel"||n.kind==="team-battle")?<Swords size={19}/>:n.kind==="grade"?<CheckCircle2 size={19}/>:<ClipboardList size={19}/>}<span><strong>{n.title}</strong><small>{n.detail}</small><small>{fmtDateTime(n.ts)}</small></span>{!readIds.includes(n.id)&&<span className="student-notice-dot" aria-label="O‘qilmagan"/>}</button>)}</div>}
      </Modal>}
      {photoOpen&&session&&<StudentPhotoDialog key={session.student_id} studentId={session.student_id} version={session.photo_version??null} shared={session.photo_shared??false} close={()=>setPhotoOpen(false)} onChange={(version,shared)=>setSession(current=>current?{...current,photo_version:version,photo_shared:shared}:current)}/> }
      {/* Code Switcher Modal */}
      {showCodeModal && (
        <Modal title="Boshqa o‘quvchi profiliga kirish" close={() => {setShowCodeModal(false);setChallenge("");setChallengeVersion(v=>v+1);}}>
          <form onSubmit={onLookup} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <Field label="O‘quvchi kodi">
              <input
                value={inputCode}
                onChange={(e) => setInputCode(e.target.value)}
                placeholder="Mavjud o‘quvchi kodi"
                required
                maxLength={40}
              />
            </Field>
            {needsChallenge && <>{cfg.data?.turnstile_site_key ? <Challenge siteKey={cfg.data.turnstile_site_key} action="student-cabinet" version={challengeVersion} onToken={setChallenge}/> : <p className="muted">Xavfsizlik tekshiruvi yuklanmoqda.</p>}</>}
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn primary" style={{ flex: 1 }} disabled={loginBusy || (needsChallenge&&!challenge)}>Kabinetga kirish</button>
              <button
                type="button"
                className="btn secondary"
                disabled={loginBusy}
                onClick={()=>void logout()}
              >
                Profildan chiqish
              </button>
            </div>
          </form>
        </Modal>
      )}

      {activeHw && st && (
        <HubSubmitModal
          code={st.student_code}
          assignment={activeHw}
          close={() => setActiveHw(null)}
          onSubmitted={() => {
            setActiveHw(null);
            hwData.reload();
            lbData.reload();
            shopData.reload();
            toast("Vazifa muvaffaqiyatli topshirildi!");
          }}
        />
      )}
    </div>
  );
}

function HubSubmitModal({
  code,
  assignment,
  close,
  onSubmitted,
}: {
  code: string;
  assignment: any;
  close: () => void;
  onSubmitted: () => void;
}) {
  const existing = assignment.submission;
  const [contentText, setContentText] = useState(existing?.answer_text || "");
  const [contentUrl, setContentUrl] = useState(existing?.answer_link || "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<any>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      let fileInfo = { file_key: existing?.file_key || "", file_name: existing?.file_name || "", file_size: existing?.file_size || 0 };
      if (file) {
        const prepared = assignment.kind === "image" ? await compressImage(file) : file;
        const fd = new FormData();
        fd.set("file", prepared);
        fileInfo = await api(`/api/v2/public/assignments/student/${encodeURIComponent(code)}/upload`, { method: "POST", form: fd });
      }
      await api(`/api/v2/public/assignments/student/${encodeURIComponent(code)}/${encodeURIComponent(assignment.id)}/submit`, {
        method: "POST", data: { answer_text: contentText, answer_link: contentUrl, file_key: fileInfo.file_key, file_name: fileInfo.file_name, file_size: fileInfo.file_size },
      });
      onSubmitted();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={assignment.title} close={close}>
      {assignment.description && <div className="hw-instructions hw-instructions-panel">{assignment.description}</div>}
      {!!error && <ErrorBox error={error} />}
      <form onSubmit={onSubmit}>
        {(assignment.kind === "text" || assignment.kind === "test") && (
          <Field label="Javobingiz (matn yoki kod)">
            <textarea rows={6} value={contentText} onChange={(e) => setContentText(e.target.value)} required={assignment.kind === "text"} maxLength={10000} placeholder="Javobingizni shu yerga yozing…" />
          </Field>
        )}
        {assignment.kind === "link" && (
          <>
            <Field label="Havola (GitHub, Figma, Google Docs va h.k.)">
              <input type="url" value={contentUrl} onChange={(e) => setContentUrl(e.target.value)} required placeholder="https://..." />
            </Field>
            <Field label="Izoh (ixtiyoriy)">
              <textarea rows={3} value={contentText} onChange={(e) => setContentText(e.target.value)} maxLength={2000} />
            </Field>
          </>
        )}
        {(assignment.kind === "image" || assignment.kind === "file") && (
          <>
            <Field label={assignment.kind === "image" ? "Rasm / Skrinshot tanlang (avtomatik siqiladi)" : "Fayl tanlang (maks. 5 MB)"}>
              <input
                type="file"
                accept={assignment.kind === "image" ? "image/*" : ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.zip,image/*"}
                onChange={(e) => setFile(e.target.files?.[0] || null)}
                required={!existing?.file_key}
              />
              {file && <small className="muted">{file.name} ({fmtBytes(file.size)})</small>}
            </Field>
            <Field label="Izoh (ixtiyoriy)">
              <textarea rows={3} value={contentText} onChange={(e) => setContentText(e.target.value)} maxLength={2000} />
            </Field>
          </>
        )}
        <button className="btn primary full" disabled={busy}>
          <CheckCircle2 size={16} /> {busy ? "Yuklanmoqda…" : existing ? "Javobni yangilash" : "Vazifani topshirish"}
        </button>
      </form>
    </Modal>
  );
}

const GAME_MODES = [
  ["", "Barchasi"],
  ["duel", "1 vs 1 Duel"],
  ["team", "Jamoaviy"],
  ["multiplayer", "Multiplayer"],
  ["solo", "Yakka o‘yin"],
] as const;

function buildArenaGameUrl(raw: string, studentCode?: string): string {
  try {
    const u = new URL(raw, window.location.origin);
    const isSameHost =
      u.origin === window.location.origin || u.hostname.endsWith("bilimuz.dpdns.org");
    if (isSameHost) {
      if (!u.searchParams.has("embed")) u.searchParams.set("embed", "1");
      if (studentCode && !u.searchParams.has("student_code")) {
        u.searchParams.set("student_code", studentCode);
      }
    } else if (u.hostname.endsWith(".vercel.app") && !u.searchParams.has("embed")) {
      u.searchParams.set("embed", "1");
    }
    return u.toString();
  } catch {
    return raw;
  }
}

function StudentInlineGamesArena({
  studentCode,
  activeGame,
  setActiveGame,
  onGameStart,
}: {
  studentCode: string;
  activeGame: any;
  setActiveGame: (g: any) => void;
  onGameStart: () => void;
}) {
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState("");
  const stageRef = useRef<HTMLDivElement>(null);
  const [hostBusy, setHostBusy] = useState(false);
  const toast = useToast();
  const tugUrl = "https://qobilbekodilov056-source.github.io/tug_arena/";
  async function launchHost(g: any) {
    if (hostBusy || g.url !== tugUrl) return;
    const tab = window.open("about:blank", "_blank");
    if (!tab) { toast("Brauzer yangi oynani blokladi"); return; }
    tab.opener = null;
    setHostBusy(true);
    try {
      const result = await api<{launch_url: string}>(
        `/api/v2/game-sdk/${encodeURIComponent(g.id)}/student-launch`,
        { method: "POST", data: { student_code: studentCode } },
      );
      const url = new URL(result.launch_url);
      if (url.origin + url.pathname !== tugUrl || url.search || !/^#launch=[A-Za-z0-9_-]{43}$/.test(url.hash)) throw new Error("Host manzili noto‘g‘ri");
      tab.location.replace(url.href);
    } catch (error) {
      tab.close();
      toast(error instanceof Error ? error.message : "Host yaratilmadi");
    } finally { setHostBusy(false); }
  }


  const gamesRes = useData(
    `/api/v2/games?q=${encodeURIComponent(search)}&mode=${encodeURIComponent(mode)}&student_code=${encodeURIComponent(studentCode)}`,
  );
  const items: any[] = gamesRes.data?.items || [];

  async function launchGame(g: any) {
    if(g.url===tugUrl){
      if(hostBusy)return;
      const tab=window.open("about:blank","_blank");
      if(!tab){toast("Brauzer yangi oynani blokladi");return;}
      tab.opener=null;setHostBusy(true);
      try{const r=await api<{ticket:string}>("/api/v2/student-cabinet/tug-ticket",{method:"POST",data:{}});const url=new URL(tugUrl);url.hash=new URLSearchParams({reward_ticket:r.ticket}).toString();tab.location.replace(url.href);onGameStart();}
      catch(e){tab.close();toast(e instanceof Error?e.message:"O‘yin ochilmadi");}finally{setHostBusy(false);}
      return;
    }
    fetch(
      `/api/v2/games/${encodeURIComponent(g.id)}/play?student_code=${encodeURIComponent(studentCode)}`,
      { method: "POST" },
    ).catch(() => {});
    onGameStart();
    if (g.open_mode === "newtab") {
      window.open(g.url, "_blank", "noopener,noreferrer");
      return;
    }
    setActiveGame(g);
  }

  function toggleFullscreen() {
    const el = stageRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  }

  if (activeGame) {
    const finalUrl = buildArenaGameUrl(activeGame.url, studentCode);
    return (
      <div className="mg-game-stage" ref={stageRef}>
        <div className="mg-game-stage-bar">
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <button
              type="button"
              className="mg-game-btn-ghost"
              onClick={() => setActiveGame(null)}
            >
              <ArrowLeft size={15} /> O‘yinlar
            </button>
            <strong className="mg-game-stage-title">{activeGame.title}</strong>
            <span className="mg-game-mode-pill">{activeGame.category || "Arena"}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button type="button" className="mg-game-btn-ghost" onClick={toggleFullscreen}>
              <Maximize2 size={14} /> To‘liq ekran
            </button>
            <a
              href={activeGame.url}
              target="_blank"
              rel="noreferrer"
              className="mg-game-btn-ghost"
              title="Alohida oynada ochish"
            >
              <ExternalLink size={14} />
            </a>
          </div>
        </div>
        <iframe
          className="mg-game-iframe"
          src={finalUrl}
          title={activeGame.title}
          allow="fullscreen; autoplay; gamepad; microphone"
          allowFullScreen
        />
      </div>
    );
  }

  return (
    <div className="mg-games-wrap">
      <div className="mg-games-hero">
        <div className="mg-games-hero-top">
          <div>
            <span className="mg-games-eyebrow">
              <Gamepad2 size={14} /> O‘YINLAR ARENASI
            </span>
            <h2 className="mg-games-title">Bilim bellashuvi va interaktiv o‘yinlar</h2>
            <p className="mg-games-sub">
              O‘yinni tanlang — u shu kabinetning o‘zida ochiladi va kunlik quest uchun bonus Coin beradi.
            </p>
          </div>
          <div className="mg-games-search">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="O‘yin qidirish…"
            />
          </div>
        </div>
        <div className="mg-games-modes">
          {GAME_MODES.map(([v, label]) => (
            <button
              key={v}
              type="button"
              className={"mg-game-filter" + (mode === v ? " is-active" : "")}
              onClick={() => setMode(v)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {gamesRes.loading ? (
        <Busy />
      ) : gamesRes.error ? (
        <ErrorBox error={gamesRes.error} retry={gamesRes.reload} />
      ) : !items.length ? (
        <div className="mg-game-empty">
          <Gamepad2 size={32} color="#60a5fa" />
          <strong>Hozircha o‘yinlar qo‘shilmagan</strong>
          <p>Tez orada yangi ta’limiy o‘yinlar va 1 vs 1 duellar shu yerda paydo bo‘ladi.</p>
        </div>
      ) : (
        <div className="mg-games-grid">
          {items.map((g: any, idx: number) => {
            const palettes = [
              "linear-gradient(135deg, #1e3a8a 0%, #7c3aed 100%)",
              "linear-gradient(135deg, #065f46 0%, #0284c7 100%)",
              "linear-gradient(135deg, #7c2d12 0%, #d97706 100%)",
              "linear-gradient(135deg, #312e81 0%, #db2777 100%)",
            ];
            const bg = palettes[idx % palettes.length];
            const modeLabel = GAME_MODES.find(([k]) => k === g.mode)?.[1] || g.mode || "O‘yin";
            return (
              <article className="mg-game-card" key={g.id}>
                <div
                  className="mg-game-cover"
                  style={
                    g.cover_url
                      ? { backgroundImage: `linear-gradient(180deg, rgba(13,21,38,0.15), rgba(13,21,38,0.85)), url(${g.cover_url})`, backgroundSize: "cover", backgroundPosition: "center" }
                      : { background: bg }
                  }
                >
                  <span className="mg-game-mode-pill">{modeLabel}</span>
                  {!g.cover_url && <Gamepad2 size={34} color="rgba(255,255,255,0.85)" />}
                </div>
                <div className="mg-game-body">
                  <div className="mg-game-meta">
                    <span>{g.category || "Viktorina"}</span>
                    <span>{Number(g.plays_count || 0)} marta o‘ynalgan</span>
                  </div>
                  <h3>{g.title}</h3>
                  {g.description && <p>{g.description}</p>}
                  <button
                    type="button"
                    className="mg-game-play-btn"
                    onClick={() => launchGame(g)}
                  >
                    <Play size={15} fill="currentColor" /> O‘ynash
                  </button>
                  {g.url === tugUrl && (
                    <button type="button" className="mg-game-play-btn"
                      disabled={hostBusy} onClick={() => void launchHost(g)}>
                      {hostBusy ? "Host ochilmoqda..." : "Host yaratish"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
