import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Globe,
  KeyRound,
  Lock,
  MessageCircle,
  Pin,
  Reply,
  Send,
  ShieldAlert,
  Smile,
  Trash2,
  UserCheck,
  VolumeX,
  X,
} from "lucide-react";
import { Busy, ErrorBox, useToast, SmartBackLink } from "./ui";
import { api } from "./api";
import { createChatPolling } from "./chat-polling";
import "./team-battle.css";

type ChatRoomMeta = {
  id: string;
  title: string;
  subtitle: string;
  type: "public" | "group";
  canModerate: boolean;
  channel?: "group" | "announcements" | "parents" | "teacher_direct";
};

type ChatUser = {
  id: string;
  name: string;
  role: "student" | "teacher" | "owner" | "guest" | "parent";
  code?: string;
  badge: string;
};

type ChatMessage = {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  senderBadge?: string;
  verified?: boolean;
  battleId?: string;
  battleStatus?: {status:string;capacity:number;count:number};
  text: string;
  ts: number;
  replyTo?: {
    id: string;
    senderName: string;
    text: string;
  } | null;
};

type RoomState = {
  messages: Record<string, Omit<ChatMessage, "id">>;
  pin: { id: string; senderName: string; text: string; ts: number } | null;
  mutes: Record<string, number>;
};

const EMPTY_ROOM: RoomState = { messages: {}, pin: null, mutes: {} };
const QUICK_EMOJIS = ["👍", "🔥", "🎉", "👏", "😂", "❤️", "🤔", "💡", "✅", "📚", "🎯", "🏆"];
const NAME_COLORS = [
  "#0c8066",
  "#1d4ed8",
  "#7c3aed",
  "#b45309",
  "#be123c",
  "#0f766e",
  "#4338ca",
  "#9a3412",
];

function colorFor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return NAME_COLORS[h % NAME_COLORS.length];
}

function initials(name: string): string {
  const parts = String(name || "?").trim().split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "?";
}

function fmtTime(ts: number): string {
  if (!ts) return "";
  return new Intl.DateTimeFormat("uz-UZ", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(ts));
}

function fmtDay(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const key = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  if (key(d) === key(now)) return "Bugun";
  const yest = new Date(now.getTime() - 86400000);
  if (key(d) === key(yest)) return "Kecha";
  return new Intl.DateTimeFormat("uz-UZ", {
    day: "numeric",
    month: "long",
  }).format(d);
}

export function ChatPage({ studioMode = false, cabinetMode = false, parentMode = false,onBattleJoin }: { studioMode?: boolean; cabinetMode?: boolean; parentMode?: boolean; onBattleJoin?:(id:string)=>void }) {
  const { code: paramCode } = useParams();
  const toast = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<any>(null);
  const [dbUrl, setDbUrl] = useState("");
  const [rooms, setRooms] = useState<ChatRoomMeta[]>([]);
  const [parentFilter, setParentFilter] = useState<"direct" | "groups" | "legacy">("direct");
  const [roomSearch, setRoomSearch] = useState("");
  const [me, setMe] = useState<ChatUser | null>(null);
  const [activeRoomId, setActiveRoomId] = useState<string>("");
  const [mobileView, setMobileView] = useState<"list" | "room">("list");

  // Student code & guest nickname states
  const [codeInput, setCodeInput] = useState(() => {
    if (cabinetMode) return "";
    if (paramCode) return decodeURIComponent(paramCode).toUpperCase();
    try {
      return localStorage.getItem("bilimuz_chat_code") || "";
    } catch {
      return "";
    }
  });
  const [codeError, setCodeError] = useState("");
  const [guestName, setGuestName] = useState(() => {
    try {
      return localStorage.getItem("bilimuz_chat_guest_name") || "";
    } catch {
      return "";
    }
  });
  const [guestDraft, setGuestDraft] = useState("");

  // Live Firebase room state
  const [roomSnapshot, setRoomSnapshot] = useState<{ key: string; data: RoomState }>({key: "", data: EMPTY_ROOM});
  const [connStatus, setConnStatus] = useState<"connecting" | "live" | "error">("connecting");
  const [text, setText] = useState("");
  const [announcement,setAnnouncement]=useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [activeMsgMenu, setActiveMsgMenu] = useState<string | null>(null);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const followFeed = useRef(true);
  const refreshRoom = useRef<() => void>(() => {});
  const accessRequest = useRef<AbortController | null>(null);

  const [guestId, setGuestId] = useState("");
  const identity = me?.id || guestId;
  const chatHeaders = { "X-Chat-Mode": studioMode ? "studio" : "public", "X-Chat-Identity": identity };
  async function loadAccess(studentCode?: string, guest = false) {
    accessRequest.current?.abort();
    const request = new AbortController();
    accessRequest.current = request;
    const timeout = setTimeout(() => request.abort(), 15000);
    setLoading(true);
    setDbUrl("");
    setMe(null);
    setRooms([]);
    setGuestId("");
    setError(null);
    setCodeError("");
    try {
      // In studio mode (or if no code given, try studio session first silently)
      if (studioMode) {
        const sr = await fetch("/api/v2/chat/studio-access", { credentials: "include", signal: request.signal });
        if (sr.ok) {
          const d = await sr.json();
          if (accessRequest.current !== request) return;
          if (request.signal.aborted) throw new Error("Ulanish vaqti tugadi");
          setDbUrl(d.gateway_url === "/api/v2/chat" ? d.gateway_url : "");
          const available: ChatRoomMeta[] = (d.rooms || []).filter((r: ChatRoomMeta) => parentMode ? !!r.channel && r.channel !== "group" : !r.channel || r.channel === "group");
          setRooms(available);
          setMe(d.me || null);
          if (available.length) {
            setActiveRoomId((prev) => available.some(r => r.id === prev) ? prev : available[0].id);
          }
          setLoading(false);
          return;
        }
        if (studioMode) {
          throw new Error("O‘qituvchi sessiyasi topilmadi. Qayta kiring.");
        }
      }

      const d = await api("/api/v2/chat/public-access", {method:"POST",signal:request.signal,data:cabinetMode?{code:"",guest:false,cabinet_only:true}:{code:studentCode?.trim() || "",guest}});
      if (accessRequest.current !== request) return;
      if (request.signal.aborted) throw new Error("Ulanish vaqti tugadi");
      if(cabinetMode && d.enabled && (!d.cabinet || d.me?.role!=="student")) throw new Error("Kabinet sessiyasi tasdiqlanmadi. Qayta kiring.");
      setGuestId(d.guest_id || "");
      setDbUrl(d.gateway_url === "/api/v2/chat" ? d.gateway_url : "");
      setRooms(d.rooms || []);
      setCodeError(d.code_error || "");
      if (d.me) {
        setMe(d.me);
        try {
          if (d.cabinet) localStorage.removeItem("bilimuz_chat_code");
          else if (studentCode) localStorage.setItem("bilimuz_chat_code", studentCode.trim().toUpperCase());
        } catch { /* The current chat session works even if browser storage is unavailable. */ }
      } else {
        setMe(null);
        try { localStorage.removeItem("bilimuz_chat_code"); } catch { /* Storage removal is best-effort; access is controlled by the server. */ }
      }
      if (d.rooms?.length) {
        setActiveRoomId((prev) =>
          d.rooms.some((x: ChatRoomMeta) => x.id === prev) ? prev : d.rooms[0].id
        );
        if ((studentCode || d.cabinet) && d.rooms[0]?.type === "group") {
          setMobileView("room");
        }
      }
    } catch (e) {
      if (accessRequest.current === request) setError(request.signal.aborted ? new Error("Ulanish vaqti tugadi. Qayta urinib ko‘ring.") : e);
    } finally {
      clearTimeout(timeout);
      if (accessRequest.current === request) setLoading(false);
    }
  }

  useEffect(() => {
    void loadAccess(cabinetMode ? undefined : paramCode ? decodeURIComponent(paramCode) : codeInput || undefined);
    return () => { accessRequest.current?.abort(); accessRequest.current = null; };
  }, [paramCode, studioMode, cabinetMode, parentMode]);

  // Cooldown ticker
  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const visibleRooms = useMemo(() => rooms.filter(r => {
    if (!parentMode) return true;
    const channel = parentFilter === "direct" ? "teacher_direct" : parentFilter === "groups" ? "parents" : "announcements";
    return r.channel === channel && (r.title + " " + r.subtitle).toLocaleLowerCase("uz").includes(roomSearch.trim().toLocaleLowerCase("uz"));
  }), [rooms, parentMode, parentFilter, roomSearch]);
  const activeRoom = useMemo(
    () => visibleRooms.find((r) => r.id === activeRoomId) || visibleRooms[0] || null,
    [visibleRooms, activeRoomId]
  );

  const roomKey = JSON.stringify([dbUrl, activeRoom?.id, identity, studioMode]);
  const roomState = roomSnapshot.key === roomKey ? roomSnapshot.data : EMPTY_ROOM;
  // Poll through the authenticated gateway; never connect directly to Firebase.
  useEffect(() => {
    if (!dbUrl || !activeRoom?.id || !identity) return;
    setRoomSnapshot({key: roomKey, data: EMPTY_ROOM});
    setConnStatus("connecting");
    setReplyTo(null);
    setActiveMsgMenu(null);
    followFeed.current = true;
    const url = `${dbUrl}/rooms/${encodeURIComponent(activeRoom.id)}`;
    const headers = { "X-Chat-Mode": studioMode ? "studio" : "public", "X-Chat-Identity": identity };
    const polling = createChatPolling<RoomState>({
      intervalMs:12000,
      active: () => !document.hidden && navigator.onLine,
      read: signal => api<RoomState>(url, {headers, signal}),
      onData: data => { setRoomSnapshot({key: roomKey, data}); setConnStatus("live"); },
      // Clear on failures, including revoked access; never show a stale private room.
      onError: () => { setRoomSnapshot({key: roomKey, data: EMPTY_ROOM}); setConnStatus("error"); },
    });
    const sync = () => {
      if (!navigator.onLine) setConnStatus("error");
      polling.sync();
    };
    refreshRoom.current = polling.refresh;
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    sync();
    return () => {
      polling.stop();
      refreshRoom.current = () => {};
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, [dbUrl, activeRoom?.id, identity, studioMode, roomKey]);

  const messages: ChatMessage[] = useMemo(() => {
    return Object.entries(roomState.messages || {})
      .filter(([, v]) => v && typeof v === "object" && v.text)
      .map(([id, v]) => ({ id, ...(v as any) }))
      .sort((a, b) => (a.ts || 0) - (b.ts || 0));
  }, [roomState.messages]);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    const el = feedRef.current;
    if (!el) return;
    if (followFeed.current) el.scrollTop = el.scrollHeight;
  }, [messages, activeRoom?.id]);

  const effectiveUser: ChatUser | null = useMemo(() => {
    if (me) return me;
    if (guestId && guestName.trim()) {
      return {
        id: guestId,
        name: guestName.trim(),
        role: "guest",
        badge: "Mehmon",
      };
    }
    return null;
  }, [me, guestName, guestId]);

  const mutedUntil = effectiveUser ? Number(roomState.mutes?.[effectiveUser.id] || 0) : 0;
  const isMuted = mutedUntil > Date.now() && !activeRoom?.canModerate;

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!dbUrl || !activeRoom || !effectiveUser || sending || cooldown > 0 || isMuted) return;
    const body = text.trim();
    if (!body) return;
    setSending(true);
    try {
      await api(`${dbUrl}/rooms/${encodeURIComponent(activeRoom.id)}/messages`, {
        method:"POST",headers:chatHeaders,signal:AbortSignal.timeout(15000),
        data:{text:body.slice(0,1000), ...(studioMode&&effectiveUser.role==="teacher"&&announcement?{announcement:true}:{}), ...(effectiveUser.role === "guest" ? {guestName:effectiveUser.name} : {}), ...(replyTo ? {replyId:replyTo.id} : {})},
      });
      setText("");
      setAnnouncement(false);
      setReplyTo(null);
      setShowEmoji(false);
      setCooldown(3);
      followFeed.current = true;
      refreshRoom.current();
    } catch (err: any) {
      if (err?.name === "TimeoutError" || err?.name === "AbortError" || err instanceof TypeError) {
        toast("Xabar holati noma’lum. Qayta yuborishdan oldin chatni tekshiring.");
        refreshRoom.current();
      } else toast(err?.message || "Xatolik yuz berdi");
    } finally {
      setSending(false);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }

  async function deleteMessage(msgId: string) {
    if (!dbUrl || !activeRoom) return;
    try {
      await api(`${dbUrl}/rooms/${encodeURIComponent(activeRoom.id)}/messages/${encodeURIComponent(msgId)}`, {method:"DELETE",headers:chatHeaders});
      setActiveMsgMenu(null);
      refreshRoom.current();
      toast("Xabar o‘chirildi");
    } catch {
      toast("O‘chirishda xatolik");
    }
  }

  async function pinMessage(msg: ChatMessage | null) {
    if (!dbUrl || !activeRoom || !activeRoom.canModerate) return;
    try {
      await api(`${dbUrl}/rooms/${encodeURIComponent(activeRoom.id)}/pin`, {method:msg ? "PUT":"DELETE",headers:chatHeaders,...(msg ? {data:{id:msg.id}} : {})});
      setActiveMsgMenu(null);
      refreshRoom.current();
      toast(msg ? "Xabar tepaga qadaldi" : "Qadalgan xabar olindi");
    } catch {
      toast("Amalni bajarib bo‘lmadi");
    }
  }

  async function muteUser(senderId: string, senderName: string, minutes: number) {
    if (!dbUrl || !activeRoom || !activeRoom.canModerate) return;
    try {
      await api(`${dbUrl}/rooms/${encodeURIComponent(activeRoom.id)}/mutes/${encodeURIComponent(senderId)}`, {method:"PUT",headers:chatHeaders,data:{minutes}});
      setActiveMsgMenu(null);
      refreshRoom.current();
      toast(`${senderName} ${minutes} daqiqaga cheklandi`);
    } catch {
      toast("Cheklashda xatolik");
    }
  }

  function saveGuest(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = guestDraft.trim().slice(0, 40);
    if (cleaned.length < 2) return;
    setGuestName(cleaned);
    try {
      localStorage.setItem("bilimuz_chat_guest_name", cleaned);
    } catch { /* The display name remains in current React state. */ }
  }

  function logoutStudentCode() {
    setCodeInput("");
    try {
      localStorage.removeItem("bilimuz_chat_code");
    } catch { /* Continue with the server-side guest access request. */ }
    void loadAccess("",true);
  }

  if (loading) {
    return (
      <div className={studioMode || cabinetMode ? "" : "public-page-wrap"}>
        <Busy />
      </div>
    );
  }

  if (error) {
    return (
      <div className={studioMode || cabinetMode ? "" : "public-page-wrap"}>
        <ErrorBox error={error} retry={() => { void loadAccess(codeInput || undefined); }} />
      </div>
    );
  }

  if (!dbUrl) {
    return (
      <div className={studioMode || cabinetMode ? "panel" : "policy-page"} style={{ textAlign: "center", padding: "48px 20px" }}>
        <MessageCircle size={42} style={{ color: "#162d3d", marginBottom: 12 }} />
        <h2>Jonli Chat hali ulanmagan</h2>
        <p className="muted" style={{ maxWidth: 480, margin: "8px auto 18px" }}>
          Jonli chat xavfsiz server ulanishi va Firebase ruxsatlari tasdiqlangandan keyin ishga tushadi.
        </p>
        {!studioMode && !cabinetMode && (
          <SmartBackLink className="btn primary" />
        )}
      </div>
    );
  }

  return (
    <div className={cabinetMode ? "chat-page-cabinet" : studioMode ? "chat-page-studio" : "chat-page-public"}>
      {!studioMode && !cabinetMode && (
        <header className="chat-topbar">
          <SmartBackLink className="btn secondary tiny" />
          <div className="chat-topbar-title">
            <MessageCircle size={18} />
            <strong>Bilim UZ Jonli Chat</strong>
          </div>
          {me?.code ? (
            <Link to="/student" className="btn secondary tiny">
              Kabinetim
            </Link>
          ) : (
            <Link to="/studio" className="btn secondary tiny">
              O‘qituvchi
            </Link>
          )}
        </header>
      )}

      <div className={`chat-shell ${mobileView === "room" ? "show-room" : "show-list"}`}>
        {/* LEFT SIDEBAR: ROOMS + STUDENT CODE LOGIN */}
        <aside className="chat-sidebar">
          <div className="chat-sidebar-head">
            <h3>{parentMode ? "Suhbatlar" : "Guruhlar"}</h3>
            <span className="pill neutral">{visibleRooms.length} ta</span>
          </div>

          {!studioMode && !cabinetMode && (!me || me.role === "student") && (
            <div className="chat-code-box">
              {me?.role === "student" ? (
                <div className="chat-code-active">
                  <div>
                    <small className="muted">O‘quvchi kodi: {me.code}</small>
                    <strong>{me.name}</strong>
                  </div>
                  <button
                    type="button"
                    className="btn secondary tiny"
                    onClick={logoutStudentCode}
                    title="Boshqa kod bilan kirish"
                  >
                    Almashtirish
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (codeInput.trim()) loadAccess(codeInput.trim());
                  }}
                >
                  <label className="chat-code-label">
                    <KeyRound size={13} /> Yopiq guruhingizga kirish
                  </label>
                  <div className="chat-code-row">
                    <input
                      value={codeInput}
                      onChange={(e) => setCodeInput(e.target.value)}
                      placeholder="O‘quvchi kodi (K48291)"
                      maxLength={64}
                    />
                    <button type="submit" className="btn primary tiny">
                      Kirish
                    </button>
                  </div>
                  {codeError && <small className="chat-code-err">{codeError}</small>}
                </form>
              )}
            </div>
          )}

          {cabinetMode && me && <div className="chat-cabinet-identity"><strong>{me.name}</strong><small>{me.badge} · Kabinet sessiyasi</small></div>}
          {parentMode && <div className="pc-chat-filters"><input aria-label="Suhbat qidirish" placeholder="Suhbat qidirish…" value={roomSearch} onChange={e => setRoomSearch(e.target.value)} /><div className="pc-tabs">{([["direct","Shaxsiy"],["groups","Guruhlar"],["legacy","E’lonlar"]] as const).map(([k,label]) => <button type="button" key={k} aria-pressed={parentFilter===k} onClick={()=>{setParentFilter(k);setMobileView("list");}}>{label}</button>)}</div></div>}
          <div className="chat-room-list">
            {parentMode && !visibleRooms.length && <p className="pc-empty">Bu bo‘limda suhbat yo‘q.</p>}
            {visibleRooms.map((r) => {
              const active = activeRoom?.id === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  className={active ? "chat-room-item is-active" : "chat-room-item"}
                  onClick={() => {
                    setActiveRoomId(r.id);
                    setMobileView("room");
                  }}
                >
                  <span className={`chat-room-avatar ${r.type === "public" ? "is-public" : "is-group"}`}>
                    {r.type === "public" ? <Globe size={18} /> : <Lock size={17} />}
                  </span>
                  <span className="chat-room-meta">
                    <strong>{r.title}</strong>
                    <small>{r.subtitle}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </aside>

        {/* RIGHT PANE: ACTIVE CHAT ROOM */}
        <section className="chat-main">
          {activeRoom && (
            <>
              <div className="chat-room-header">
                <button
                  type="button"
                  className="chat-back-btn"
                  onClick={() => setMobileView("list")}
                  aria-label="Guruhlar ro‘yxati"
                >
                  <ArrowLeft size={18} />
                </button>
                <span className={`chat-room-avatar ${activeRoom.type === "public" ? "is-public" : "is-group"}`}>
                  {activeRoom.type === "public" ? <Globe size={18} /> : <Lock size={17} />}
                </span>
                <div className="chat-room-header-info">
                  <strong>{activeRoom.title}</strong>
                  <small>{activeRoom.subtitle}</small>
                </div>
                <span role="status" className={`chat-live-pill is-${connStatus}`}>
                  {connStatus === "live"
                    ? "● Jonli"
                    : connStatus === "connecting"
                      ? "○ Ulanmoqda"
                      : "● Qayta ulanmoqda"}
                </span>
              </div>

              {roomState.pin && (
                <div className="chat-pin-bar">
                  <Pin size={15} className="chat-pin-ico" />
                  <div className="chat-pin-copy">
                    <small>Qadalgan xabar · {roomState.pin.senderName}</small>
                    <span>{roomState.pin.text}</span>
                  </div>
                  {activeRoom.canModerate && (
                    <button
                      type="button"
                      className="chat-icon-btn"
                      onClick={() => pinMessage(null)}
                      title="Qadashni olib tashlash"
                    >
                      <X size={15} />
                    </button>
                  )}
                </div>
              )}

              <div className="chat-feed" ref={feedRef} onScroll={e => {
                const el = e.currentTarget;
                followFeed.current = el.scrollHeight - el.scrollTop - el.clientHeight < 100;
              }}>
                {messages.length === 0 ? (
                  <div className="chat-empty">
                    <MessageCircle size={32} />
                    <strong>{connStatus === "error" ? "Chat bilan aloqa uzildi" : connStatus === "connecting" ? "Xabarlar yuklanmoqda…" : "Hali xabarlar yo‘q"}</strong>
                    {connStatus === "error" ? <button type="button" className="btn secondary tiny" onClick={() => refreshRoom.current()}>Qayta urinish</button> : connStatus === "live" ? <small>Birinchi bo‘lib salom yo‘llang!</small> : null}
                  </div>
                ) : (
                  messages.map((m, idx) => {
                    const prev = idx > 0 ? messages[idx - 1] : null;
                    const showDay = !prev || fmtDay(prev.ts) !== fmtDay(m.ts);
                    const isMine = m.verified && effectiveUser && m.senderId === effectiveUser.id;
                    const canDelete = isMine || activeRoom.canModerate;
                    const menuOpen = activeMsgMenu === m.id;
                    return (
                      <React.Fragment key={m.id}>
                        {showDay && (
                          <div className="chat-day-sep">
                            <span>{fmtDay(m.ts)}</span>
                          </div>
                        )}
                        <div className={`chat-msg-row ${isMine ? "is-mine" : "is-other"}`}>
                          {!isMine && (
                            <span
                              className="chat-msg-avatar"
                              style={{ background: colorFor(m.senderId) }}
                            >
                              {initials(m.senderName)}
                            </span>
                          )}
                          <div
                            className={`chat-bubble ${isMine ? "is-mine" : "is-other"}`}
                            onClick={() => setActiveMsgMenu(menuOpen ? null : m.id)}
                          >
                            {!isMine && (
                              <div className="chat-bubble-author">
                                <strong style={{ color: colorFor(m.senderId) }}>
                                  {m.senderName}{m.verified === false ? " · eski xabar" : ""}
                                </strong>
                                {(m.senderRole === "teacher" || m.senderRole === "owner" || m.senderRole==="parent") && (
                                  <span className="chat-role-badge">
                                    {m.senderRole === "owner" ? "Admin" : m.senderRole==="parent"?"Ota-ona":"O‘qituvchi"}
                                  </span>
                                )}
                              </div>
                            )}
                            {m.replyTo && (
                              <div className="chat-reply-quote">
                                <strong>{m.replyTo.senderName}</strong>
                                <span>{m.replyTo.text}</span>
                              </div>
                            )}
                            <div className="chat-bubble-text">{m.verified&&m.battleId?<div className="battle-invite"><strong>TEAM BATTLE</strong><span>{m.text}</span>{m.battleStatus&&<><span>{m.battleStatus.count}/{m.battleStatus.capacity} · {m.battleStatus.status==="lobby"?"Lobby":m.battleStatus.status==="running"?"Jang boshlandi":m.battleStatus.status==="completed"?"Yakunlandi":"Bekor qilindi"}</span><progress value={m.battleStatus.count} max={m.battleStatus.capacity}/></>}{me?.role==="student"&&!studioMode&&!parentMode&&m.battleStatus?.status!=="cancelled"&&(onBattleJoin?<button type="button" className="btn primary" disabled={!m.battleStatus} onClick={()=>onBattleJoin(m.battleId!)}>{m.battleStatus?.status==="lobby"?(m.battleStatus.count>=m.battleStatus.capacity?"Lobby to‘lgan — ko‘rish":"Jangga qo‘shilish"):"Jangni ko‘rish"}</button>:<Link className="btn primary" to={"/student?battle="+encodeURIComponent(m.battleId!)}>{!m.battleStatus||m.battleStatus.status==="lobby"?"Jangga qo‘shilish":"Jangni ko‘rish"}</Link>)}</div>:m.text}</div>
                            <div className="chat-bubble-foot">
                              <span>{fmtTime(m.ts)}</span>
                            </div>

                            {menuOpen && (
                              <div
                                className="chat-msg-actions"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplyTo(m);
                                    setActiveMsgMenu(null);
                                    inputRef.current?.focus();
                                  }}
                                >
                                  <Reply size={13} /> Javob
                                </button>
                                {activeRoom.canModerate && (
                                  <button type="button" onClick={() => pinMessage(m)}>
                                    <Pin size={13} /> Qadash
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    className="is-danger"
                                    onClick={() => deleteMessage(m.id)}
                                  >
                                    <Trash2 size={13} /> O‘chirish
                                  </button>
                                )}
                                {activeRoom.canModerate &&
                                  !isMine &&
                                  m.senderRole !== "teacher" &&
                                  m.senderRole !== "owner" && (
                                    <button
                                      type="button"
                                      className="is-danger"
                                      onClick={() => muteUser(m.senderId, m.senderName, 10)}
                                    >
                                      <VolumeX size={13} /> 10 daq mute
                                    </button>
                                  )}
                              </div>
                            )}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
              </div>

              {/* BOTTOM COMPOSER */}
              {!effectiveUser ? (
                <form className="chat-guest-bar" onSubmit={saveGuest}>
                  <UserCheck size={17} />
                  <input
                    value={guestDraft}
                    onChange={(e) => setGuestDraft(e.target.value)}
                    placeholder="Umumiy chatda yozish uchun ismingizni kiriting..."
                    minLength={2}
                    maxLength={40}
                    required
                  />
                  <button type="submit" className="btn primary tiny">
                    Boshlash
                  </button>
                </form>
              ) : isMuted ? (
                <div className="chat-muted-bar">
                  <ShieldAlert size={16} />
                  <span>
                    Siz vaqtincha yozishdan cheklangansiz (
                    {Math.max(1, Math.ceil((mutedUntil - Date.now()) / 60000))} daqiqa qoldi).
                  </span>
                </div>
              ) : (
                <div className="chat-composer-wrap">
                  {replyTo && (
                    <div className="chat-reply-bar">
                      <Reply size={14} />
                      <div className="chat-reply-bar-copy">
                        <strong>{replyTo.senderName}</strong>
                        <span>{replyTo.text}</span>
                      </div>
                      <button
                        type="button"
                        className="chat-icon-btn"
                        onClick={() => setReplyTo(null)}
                      >
                        <X size={15} />
                      </button>
                    </div>
                  )}

                  {showEmoji && (
                    <div className="chat-emoji-pop">
                      {QUICK_EMOJIS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => {
                            setText((t) => t + em);
                            inputRef.current?.focus();
                          }}
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  )}

                  <form className="chat-composer" onSubmit={sendMessage}>
              {studioMode&&me?.role==="teacher"&&<label><input type="checkbox" checked={announcement} onChange={e=>setAnnouncement(e.target.checked)}/> E’lon</label>}
                    <button
                      type="button"
                      className="chat-icon-btn"
                      onClick={() => setShowEmoji((v) => !v)}
                      title="Emoji"
                    >
                      <Smile size={20} />
                    </button>
                    <input
                      ref={inputRef}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      aria-label="Xabar matni"
                      placeholder="Xabar yozing..."
                      maxLength={1000}
                      disabled={sending}
                    />
                    <button
                      type="submit"
                      className="chat-send-btn"
                      disabled={sending || cooldown > 0 || !text.trim()}
                      title={cooldown > 0 ? `${cooldown} soniya kuting` : "Yuborish"}
                    >
                      {cooldown > 0 ? cooldown : <Send size={18} />}
                    </button>
                  </form>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
