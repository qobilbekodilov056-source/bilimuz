import { Hono } from "hono";
import { z } from "zod";
import { SignJWT, jwtVerify } from "jose";
import { getCookie, setCookie } from "hono/cookie";
import type { AppEnv, Ctx } from "./types";
import { body, digest, fail, first, id, rate, rows, settings, b64url } from "./core";
import { authenticate, csrf } from "./auth";
import { chatReady, firebase } from "./chat-firebase";
import { hasTeacherFeature } from "./plan-engine";
import { guardStudentLookup, invalidStudentLookup } from "./student-security";
import { cabinetSession } from "./student-cabinet";
import {teacherParentRooms} from "./parent-room-policy";
import type {ParentChannel} from "./parent-policy";
import {queueChatNotice} from "./parent-notifications";

export const chatRoutes = new Hono<AppEnv>();
export type ChatRoomMeta = { id: string; title: string; subtitle: string; type: "public" | "group"; canModerate: boolean; channel?: ParentChannel };
type ChatUser = { id: string; name: string; role: "student" | "guest" | "teacher" | "owner" | "parent"; badge: string; code?: string };
type Access = { me: ChatUser; rooms: ChatRoomMeta[] };
const PUBLIC: ChatRoomMeta = { id: "public_all", title: "Bilim UZ Umumiy Chat", subtitle: "Barcha o‘quvchi va o‘qituvchilar uchun ochiq guruh", type: "public", canModerate: false };
const COOKIE = "bilimuz_chat";
const keySchema = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);
const normalize = (raw: string) => raw.trim().toUpperCase().replace(/[\s-]+/g, "");
const secret = (c: Ctx) => new TextEncoder().encode(c.env.CHAT_SESSION_SECRET || "");
const groupRoomId = async (tenant: string, group: string) => "grp_" + (await digest(`bilimuz_chat_room_v1:${tenant}:${group}`)).slice(0,16);
const disabled = { enabled:false, gateway_url:"", firebase_db_url:"", rooms:[], me:null, guest_id:"", code_error:"" };
async function student(c: Ctx, code: string) {
  const matches = await rows(c.env.DB, `SELECT st.id,st.name,st.student_code,st.tenant_id,st.group_id,g.name group_name,t.name tenant_name FROM students st JOIN tenants t ON t.id=st.tenant_id LEFT JOIN groups g ON g.id=st.group_id AND g.tenant_id=st.tenant_id WHERE UPPER(REPLACE(REPLACE(st.student_code,'-',''),' ',''))=? AND st.status='active' AND t.status='active' LIMIT 2`,normalize(code));
  return matches.length === 1 ? matches[0] : null;
}
async function groupChatAllowed(c: Ctx, tenantId: string) {
  return hasTeacherFeature(c.env.DB, tenantId, "group_chat");
}
async function studentAccess(c: Ctx, st: NonNullable<Awaited<ReturnType<typeof student>>>): Promise<Access> {
  const rooms: ChatRoomMeta[] = [];
  if (st.group_id && st.group_name && await groupChatAllowed(c,st.tenant_id)) rooms.push({id:await groupRoomId(st.tenant_id,st.group_id),title:st.group_name,subtitle:`${st.tenant_name} · Yopiq sinf guruhi`,type:"group",canModerate:false});
  rooms.push({...PUBLIC});
  return {me:{id:"stu_"+st.id,name:st.name,role:"student",badge:st.group_name || "O‘quvchi",code:st.student_code},rooms};
}
async function studioAccess(c: Ctx, write = false): Promise<Access> {
  const p = await authenticate(c);
  if (write) await csrf(c);
  if (p.scope === "owner") return {me:{id:"owner_"+p.userId,name:p.name || "Administrator",role:"owner",badge:"Admin"},rooms:[{...PUBLIC,canModerate:true}]};
  const groups = await groupChatAllowed(c,p.tenantId!) ? await rows(c.env.DB,"SELECT id,name FROM groups WHERE tenant_id=? ORDER BY name",p.tenantId) : [];
  const rooms: ChatRoomMeta[] = [];
  for (const g of groups) rooms.push({id:await groupRoomId(p.tenantId!,g.id),title:g.name,subtitle:"Yopiq guruh",type:"group",canModerate:true});
  if(c.env.PARENT_APP_ENABLED==="true"&&await groupChatAllowed(c,p.tenantId!))rooms.push(...await teacherParentRooms(c.env,p.tenantId!));
  return {me:{id:"tch_"+p.userId,name:p.name || "O‘qituvchi",role:"teacher",badge:"O‘qituvchi"},rooms:[...rooms,{...PUBLIC}]};
}
async function claims(c: Ctx) {
  try { return (await jwtVerify(getCookie(c,COOKIE) || "",secret(c),{ algorithms:["HS256"],issuer:"bilimuz-chat",audience:"bilimuz-chat",requiredClaims:["exp","sub"] })).payload; }
  catch { return null; }
}
async function issue(c: Ctx, sub: string, role: "guest"|"student", codeHash?: string, cabinetExpires?: number) {
  const now = Math.floor(Date.now()/1000);
  const exp = cabinetExpires ?? (now + (role === "student" ? 7200 : 28800));
  const jwt = await new SignJWT({role,...(codeHash ? {codeHash} : {}),...(cabinetExpires ? {cabinet:true} : {})}).setProtectedHeader({alg:"HS256"}).setIssuer("bilimuz-chat").setAudience("bilimuz-chat").setSubject(sub).setIssuedAt(now).setExpirationTime(exp).sign(secret(c));
  setCookie(c,COOKIE,jwt,{httpOnly:true,secure:c.env.ENVIRONMENT!=="development",sameSite:"Strict",path:"/api/v2/chat",maxAge:Math.max(0,exp-now)});
}
async function publicAccess(c: Ctx): Promise<Access> {
  const p = await claims(c);
  if (!p || typeof p.sub !== "string") fail("Chatga qayta kiring",401);
  if (p.role === "guest" && /^gst_[a-f0-9-]{36}$/.test(p.sub)) return {me:{id:p.sub,name:"Mehmon",role:"guest",badge:"Mehmon"},rooms:[{...PUBLIC}]};
  if (p.role !== "student") fail("Chat sessiyasi yaroqsiz",401);
  if (p.cabinet === true) { const session=await cabinetSession(c); if (!session || session.student.id !== p.sub) fail("O‘quvchi sessiyasi tugagan",401); }
  const st = await first(c.env.DB,"SELECT student_code FROM students WHERE id=? AND status='active'",p.sub);
  if (!st || await digest(normalize(st.student_code)) !== p.codeHash) fail("Chatga qayta kiring",401);
  const match = await student(c,st.student_code);
  if (!match || match.id !== p.sub) fail("Chatga qayta kiring",401);
  return studentAccess(c,match);
}
// Legacy GET no longer accepts a student credential in the URL or discloses Firebase.
chatRoutes.get("/public-access", c => c.json(disabled));
chatRoutes.post("/public-access", async c => {
  await rate(c,"chat-access",30,60);
  if (!chatReady(c.env,await settings(c.env))) return c.json(disabled);
  const {code,guest,cabinet_only} = await body(c,z.object({code:z.string().max(64).default(""),guest:z.boolean().default(false),cabinet_only:z.boolean().default(false)}).strict());
  if (cabinet_only && (guest || code.trim())) fail("Kabinet rejimida faqat faol sessiya ishlatiladi",400);
  if (!guest) {
    const session=await cabinetSession(c);
    if (session && (!code.trim() || normalize(code)===normalize(session.student.student_code))) {
      const st=await student(c,session.student.student_code);
      if (st) {
        await issue(c,st.id,"student",await digest(normalize(st.student_code)),session.expires_at);
        const access=await studentAccess(c,st);
        return c.json({enabled:true,gateway_url:"/api/v2/chat",...access,code_error:"",guest_id:"",cabinet:true});
      }
    }
  }
  if (cabinet_only) fail("O‘quvchi sessiyasi tugagan",401);
  let code_error = "";
  if (code.trim()) {
    await guardStudentLookup(c);
    const st = await student(c,code);
    if (st) {
      await issue(c,st.id,"student",await digest(normalize(st.student_code)));
      return c.json({enabled:true,gateway_url:"/api/v2/chat",...(await studentAccess(c,st)),code_error:"",guest_id:""});
    }
    await invalidStudentLookup(c);
    code_error="Bunday faol o‘quvchi kodi topilmadi";
  }
  const prev = await claims(c);
  const gid = prev?.role === "guest" && typeof prev.sub === "string" && /^gst_[a-f0-9-]{36}$/.test(prev.sub) ? prev.sub : "gst_"+id();
  await issue(c,gid,"guest");
  return c.json({enabled:true,gateway_url:"/api/v2/chat",rooms:[{...PUBLIC}],me:null,guest_id:gid,code_error});
});
chatRoutes.get("/studio-access",async c => {
  if (!chatReady(c.env,await settings(c.env))) return c.json(disabled);
  const access = await studioAccess(c);
  await rate(c,"chat-studio-access",30,60,access.me.id);
  return c.json({enabled:true,gateway_url:"/api/v2/chat",...access});
});
async function authorize(c: Ctx, write = false) {
  if (!chatReady(c.env,await settings(c.env))) fail("Jonli chat vaqtincha o‘chirilgan",503);
  const access = c.req.header("x-chat-mode") === "studio" ? await studioAccess(c,write) : await publicAccess(c);
  if (c.req.header("x-chat-identity") !== access.me.id) fail("Chat sessiyasi o‘zgardi. Qayta kiring",401);
  const room = access.rooms.find(r=>r.id===c.req.param("room"));
  if (!room) fail("Chat guruhi topilmadi",404);
  await rate(c,write?"chat-write":"chat-read",write?25:20,60,access.me.id);
  if (write) await rate(c,"chat-write-ip",120,60);
  else await rate(c,"chat-read-ip",600,60);
  return {me:access.me,room,path:["rooms",room.id]};
}
const messageSchema = z.object({senderId:keySchema,senderName:z.string().max(160),senderRole:z.enum(["student","guest","teacher","owner","parent","legacy"]),senderBadge:z.string().max(160).optional().default(""),text:z.string().max(1000),battleId:keySchema.optional(),announcement:z.boolean().optional(),ts:z.number().int().nonnegative().max(8640000000000000),replyTo:z.object({id:keySchema,senderName:z.string().max(160),text:z.string().max(120)}).nullish().transform(v=>v||null)});
export type Message = z.infer<typeof messageSchema>;
let messageKey: { secret: string; key: CryptoKey } | undefined;
export async function proof(c: Ctx, room: string, mid: string, m: Message) {
  const raw = c.env.CHAT_SESSION_SECRET || "";
  const key = messageKey && messageKey.secret === raw ? messageKey.key : await crypto.subtle.importKey("raw",secret(c),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  messageKey = { secret:raw, key };
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(JSON.stringify(["message-v1",room,mid,m.senderId,m.senderName,m.senderRole,m.senderBadge,m.text,m.ts,m.replyTo ? [m.replyTo.id,m.replyTo.senderName,m.replyTo.text] : null,...(m.announcement===true?["teacher-announcement-v1"]:[]),...(m.battleId?["team-battle-invite-v1",m.battleId]:[])])))));
}
export async function readMessage(c: Ctx, room: string, mid: string, raw: unknown) {
  const parsed = messageSchema.safeParse(raw);
  if (!parsed.success) return null;
  const m = parsed.data;
  const verified = typeof (raw as {proof?:unknown}).proof === "string" && (raw as {proof:string}).proof === await proof(c,room,mid,m);
  // Old client-written messages remain visible, but are not trusted as staff messages.
  return verified ? {...m,verified:true} : {...m,senderRole:"legacy" as const,senderBadge:"",announcement:false,verified:false};
}
chatRoutes.get("/rooms/:room",async c=>{
  const {me,room,path}=await authorize(c);
  const [raw,pin,mute]=await Promise.all([
    firebase(c.env,[...path,"messages"],"GET",undefined,{orderBy:'"$key"',limitToLast:"200"}),
    firebase(c.env,[...path,"pin"]),firebase(c.env,[...path,"mutes",me.id]),
  ]);
  const messages: Record<string,unknown> = Object.create(null);
  const invites: {mid:string;id:string}[]=[];
  for (const [mid,value] of Object.entries(raw && typeof raw==="object" ? raw : {})) {
    if (!keySchema.safeParse(mid).success) continue;
    const m = await readMessage(c,room.id,mid,value);
    if (m) {messages[mid]=m;if(m.verified&&m.battleId)invites.push({mid,id:m.battleId});}
  }
  if(invites.length){
    const session=me.role==="student"?await cabinetSession(c):null;
    const tenant=me.role==="teacher"?c.get("principal")?.tenantId:session?.student.tenant_id;
    if(tenant){const ids=[...new Set(invites.map(i=>i.id))];const live=await rows(c.env.DB,`SELECT b.id,b.status,b.team_size,b.expires_ms,(SELECT COUNT(*) FROM team_battle_members m WHERE m.tenant_id=b.tenant_id AND m.battle_id=b.id) member_count FROM team_battles b WHERE b.tenant_id=? AND b.id IN (SELECT value FROM json_each(?)) AND (?=1 OR b.group_id IS NULL OR b.group_id=?)`,tenant,JSON.stringify(ids),me.role==="teacher"?1:0,session?.student.group_id??null);const index=new Map(live.map(b=>[b.id,b]));for(const inv of invites){const b=index.get(inv.id);if(b)messages[inv.mid]={...(messages[inv.mid] as Record<string,unknown>),battleStatus:{status:b.expires_ms<=Date.now()&&b.status==="lobby"?"cancelled":b.status,capacity:b.team_size*2,count:b.member_count}};}}
  }
  const p = z.object({id:keySchema,senderName:z.string().max(160),text:z.string().max(220),ts:z.number().int().nonnegative().max(8640000000000000)}).safeParse(pin);
  return c.json({messages,pin:p.success?p.data:null,mutes:{[me.id]:typeof mute==="number"?mute:0}});
});
chatRoutes.post("/rooms/:room/messages",async c=>{
  const {me,room,path}=await authorize(c,true);
  const d=await body(c,z.object({text:z.string().trim().min(1).max(1000),guestName:z.string().trim().max(40).optional(),replyId:keySchema.optional(),battleId:keySchema.optional(),announcement:z.boolean().optional()}).strict());
  if(d.announcement&&me.role!=="teacher")fail("Faqat o‘qituvchi e’lon yuborishi mumkin",403);
  if (me.role === "guest") { if (!d.guestName || d.guestName.length<2) fail("Mehmon ismini kiriting",422); me.name=d.guestName; }
  await rate(c,"chat-send",15,60,me.id);
  const mute=await firebase(c.env,[...path,"mutes",me.id]);
  if (typeof mute==="number" && mute>Date.now() && !room.canModerate) fail("Xabar yuborish vaqtincha cheklangan",403);
  let replyTo: Message["replyTo"]=null;
  if (d.replyId) {
    const m=await readMessage(c,room.id,d.replyId,await firebase(c.env,[...path,"messages",d.replyId]));
    if (!m) fail("Javob beriladigan xabar topilmadi",404);
    replyTo={id:d.replyId,senderName:m.senderName,text:m.text.slice(0,120)};
  }
  let battleText=d.text;
  if(d.battleId){
    if(!["teacher","student"].includes(me.role)||room.channel&&room.channel!=="group")fail("Bu chatga jang taklifi yuborilmaydi",403);
    const studentSession=me.role==="student"?await cabinetSession(c):null;
    const tenant=me.role==="teacher"?c.get("principal")?.tenantId:studentSession?.student.tenant_id;
    const actorId=me.role==="teacher"?c.get("principal")?.userId:studentSession?.student.id;
    if(!tenant||!actorId||me.role==="student"&&me.id!=="stu_"+actorId)fail("Kabinet sessiyasi kerak",401);
    const match=await first(c.env.DB,"SELECT title,team_size,group_id FROM team_battles WHERE tenant_id=? AND id=? AND host_kind=? AND host_id=? AND status='lobby' AND expires_ms>?",tenant,d.battleId,me.role,actorId,Date.now());
    if(!match)fail("Faol host taklifi topilmadi",404);
    if(match.group_id&&room.id!==await groupRoomId(tenant,match.group_id))fail("Turnir faqat tanlangan guruh chatiga yuboriladi",403);
    battleText=String(match.title)+" · "+match.team_size+"v"+match.team_size;
  }
  const ts=Date.now(), mid=String(ts).padStart(13,"0")+"_"+id();
  const m: Message={senderId:me.id,senderName:me.name.slice(0,160),senderRole:me.role,senderBadge:me.badge.slice(0,160),text:battleText,ts,replyTo,...(d.battleId?{battleId:d.battleId}:{}),...(me.role==="teacher"&&(room.channel==="announcements"||d.announcement)?{announcement:true}:{})};
  await firebase(c.env,[...path,"messages",mid],"PUT",{...m,proof:await proof(c,room.id,mid,m)});
  if(me.role==="teacher"&&room.type==="group"&&c.get("principal")?.tenantId){const tenant=c.get("principal").tenantId!;c.executionCtx.waitUntil(queueChatNotice(c.env,tenant,room.id,mid,m.announcement===true).catch(()=>console.warn("PARENT_CHAT_NOTICE_FAILED")));}
  return c.json({ok:true,id:mid},201);
});
chatRoutes.delete("/rooms/:room/messages/:message",async c=>{
  const {me,room,path}=await authorize(c,true);
  const mid=keySchema.parse(c.req.param("message"));
  const m=await readMessage(c,room.id,mid,await firebase(c.env,[...path,"messages",mid]));
  if (!m) fail("Xabar topilmadi",404);
  if (!room.canModerate && (!m.verified || m.senderId!==me.id)) fail("Ruxsat yo‘q",403);
  await firebase(c.env,[...path,"messages",mid],"DELETE");
  return c.json({ok:true});
});
chatRoutes.put("/rooms/:room/pin",async c=>{
  const {room,path}=await authorize(c,true);
  if (!room.canModerate) fail("Ruxsat yo‘q",403);
  const {id:mid}=await body(c,z.object({id:keySchema}).strict());
  const m=await readMessage(c,room.id,mid,await firebase(c.env,[...path,"messages",mid]));
  if (!m) fail("Xabar topilmadi",404);
  await firebase(c.env,[...path,"pin"],"PUT",{id:mid,senderName:m.senderName,text:m.text.slice(0,220),ts:m.ts});
  return c.json({ok:true});
});
chatRoutes.delete("/rooms/:room/pin",async c=>{
  const {room,path}=await authorize(c,true);
  if (!room.canModerate) fail("Ruxsat yo‘q",403);
  await firebase(c.env,[...path,"pin"],"DELETE");
  return c.json({ok:true});
});
chatRoutes.put("/rooms/:room/mutes/:sender",async c=>{
  const {room,path}=await authorize(c,true);
  if (!room.canModerate) fail("Ruxsat yo‘q",403);
  const sender=keySchema.parse(c.req.param("sender"));
  const d=await body(c,z.object({minutes:z.number().int().min(1).max(60)}).strict());
  if (!/^(stu_|gst_|par_)/.test(sender)) fail("Faqat o‘quvchi, ota-ona yoki mehmon cheklanishi mumkin",403);
  await firebase(c.env,[...path,"mutes",sender],"PUT",Date.now()+d.minutes*60000);
  return c.json({ok:true});
});
