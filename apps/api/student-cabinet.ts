import { Hono } from "hono";
import { z } from "zod";
import { SignJWT, jwtVerify } from "jose";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv, Ctx } from "./types";
import { body, digest, fail, now, rate, rows, first, settings, turnstile, unb64 } from "./core";
import { guardStudentLookup, invalidStudentLookup } from "./student-security";
import { chatReady, firebase } from "./chat-firebase";
import { hasTeacherFeature } from "./plan-engine";
import { photoVersion,readPhoto,uploadPhoto,deletePhoto } from "./student-photo";
import { studentLessonRanking } from "./lesson-points";
import {issueTugRewardTicket} from "./game-rewards";

export const studentCabinetRoutes = new Hono<AppEnv>();
export const STUDENT_CABINET_TTL = 7200;
const COOKIE = "bilimuz_student_cabinet";
const normalize = (v: string) => v.trim().toUpperCase().replace(/[\s-]+/g, "");
const cookieOptions = (c: Ctx) => ({ httpOnly: true, secure: c.env.ENVIRONMENT !== "development", sameSite: "Strict" as const, path: "/api/v2" });
async function key(c: Ctx) {
  if (!c.env.PASSWORD_PEPPER) fail("O‘quvchi sessiyasi sozlanmagan", 503);
  return new TextEncoder().encode(await digest("bilimuz-student-cabinet-v1:" + c.env.PASSWORD_PEPPER));
}
async function find(c: Ctx, code: string) {
  const result = await rows(c.env.DB, "SELECT s.id,s.tenant_id,s.group_id,s.student_code FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE UPPER(REPLACE(REPLACE(s.student_code,'-',''),' ',''))=? AND s.status='active' AND t.status='active' LIMIT 2",code);
  return result.length === 1 ? result[0] : null;
}
export async function cabinetSession(c: Ctx) {
  const cookie = getCookie(c, COOKIE);
  if (!cookie) return null;
  let p;
  try { p = (await jwtVerify(cookie,await key(c),{ algorithms:["HS256"],issuer:"bilimuz-student-cabinet",audience:"bilimuz-student-cabinet",requiredClaims:["exp","iat","sub"] })).payload; }
  catch { return null; }
  if (typeof p.sub !== "string" || typeof p.tenant !== "string" || typeof p.codeHash !== "string" || typeof p.exp !== "number" || typeof p.iat !== "number" || p.exp <= now() || p.exp-p.iat !== STUDENT_CABINET_TTL) return null;
  const st = await first(c.env.DB,"SELECT s.id,s.tenant_id,s.group_id,s.student_code FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE s.id=? AND s.tenant_id=? AND s.status='active' AND t.status='active'",p.sub,p.tenant);
  if (!st || await digest(normalize(st.student_code)) !== p.codeHash) return null;
  // A later duplicate code must invalidate this session, not widen identity.
  const unique = await find(c, normalize(st.student_code));
  if (!unique || unique.id !== st.id || unique.tenant_id !== st.tenant_id) return null;
  return {student:st, expires_at:p.exp};
}
studentCabinetRoutes.post("/login",async c=>{
  await rate(c,"student-cabinet-login",30,60);
  const d=await body(c,z.object({code:z.string().max(64),turnstile_token:z.string().max(2048).optional()}).strict());
  await guardStudentLookup(c);
  const code=normalize(d.code);
  const legacy=/^[A-Z0-9]{6}$/.test(code);
  if (!legacy && !/^[A-F0-9]{32}$/.test(code)) {
    await invalidStudentLookup(c); fail("O‘quvchi kodi tasdiqlanmadi",401);
  }
  // Existing short codes are retained. Require a verified human challenge
  // before looking them up; never enable them as standalone education credentials.
  if (legacy) {
    if (!d.turnstile_token) fail("Xavfsizlik tekshiruvidan o‘ting",401);
    await turnstile(c,d.turnstile_token,"student-cabinet");
  }
  // Short aliases are only resolved at the challenged cabinet login boundary.
  const matches=legacy?await rows(c.env.DB,`SELECT s.id,s.tenant_id,s.group_id,s.student_code FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE UPPER(REPLACE(REPLACE(s.student_code,'-',''),' ',''))=? AND s.status='active' AND t.status='active'
    UNION ALL SELECT s.id,s.tenant_id,s.group_id,s.student_code FROM student_login_codes l JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=s.tenant_id WHERE l.code=? AND s.status='active' AND t.status='active' LIMIT 2`,code,code):[];
  const st=legacy?(matches.length===1?matches[0]:null):await find(c,code);
  if (!st) { await invalidStudentLookup(c); fail("O‘quvchi kodi tasdiqlanmadi",401); }
  const ts=now(), exp=ts+STUDENT_CABINET_TTL;
  const canonical=normalize(String(st.student_code));
  const jwt=await new SignJWT({tenant:st.tenant_id,codeHash:await digest(canonical)}).setProtectedHeader({alg:"HS256"}).setIssuer("bilimuz-student-cabinet").setAudience("bilimuz-student-cabinet").setSubject(st.id).setIssuedAt(ts).setExpirationTime(exp).sign(await key(c));
  setCookie(c,COOKIE,jwt,{...cookieOptions(c),maxAge:STUDENT_CABINET_TTL});
  return c.json({student_id:st.id,code:canonical,expires_at:exp});
});
studentCabinetRoutes.get("/session",async c=>{
  const s=await cabinetSession(c);
  if (!s) fail("O‘quvchi sessiyasi tugagan",401);
  return c.json({student_id:s.student.id,code:normalize(s.student.student_code),expires_at:s.expires_at,photo_version:await photoVersion(c,{id:String(s.student.id),tenant_id:String(s.student.tenant_id)}),photo_shared:!!(await first(c.env.DB,"SELECT share_group FROM student_profile_photos WHERE tenant_id=? AND student_id=? AND share_group=1",s.student.tenant_id,s.student.id))});
});
// A login code is a credential, not a leaderboard identifier. Only the verified
// current student can reveal their own short login alias on explicit request.
studentCabinetRoutes.get("/my-login-code",async c=>{
  c.header("Cache-Control","private, no-store");
  const s=await cabinetSession(c);
  if(!s) fail("O‘quvchi sessiyasi tugagan",401);
  const r=await first(c.env.DB,"SELECT code FROM student_login_codes WHERE tenant_id=? AND student_id=?",s.student.tenant_id,s.student.id);
  const alias=String(r?.code||"");
  return c.json({login_code:/^[A-Z0-9]{6}$/.test(alias)?alias:null});
});
studentCabinetRoutes.post("/logout",c=>{
  deleteCookie(c,COOKIE,cookieOptions(c));
  return c.json({ok:true});
});
studentCabinetRoutes.get("/notifications",async c=>{
  const s=await cabinetSession(c);
  if (!s) fail("O‘quvchi sessiyasi tugagan",401);
  const st=s.student, since=now()-7*86400;
  await rate(c,"student-cabinet-notifications",12,60,st.id);
  const assignments=await rows(c.env.DB,"SELECT id,title,created_at,updated_at FROM assignments WHERE tenant_id=? AND status='active' AND (group_id IS NULL OR group_id=?) AND (target_student_id IS NULL OR target_student_id=?) AND created_at>=? ORDER BY created_at DESC LIMIT 30",st.tenant_id,st.group_id,st.id,since);
  const grades=await rows(c.env.DB,"SELECT sub.id,sub.status,sub.graded_at,a.title FROM assignment_submissions sub JOIN assignments a ON a.id=sub.assignment_id AND a.tenant_id=sub.tenant_id WHERE sub.tenant_id=? AND sub.student_id=? AND sub.status IN ('graded','returned') AND sub.graded_at>=? AND a.status!='archived' AND (a.group_id IS NULL OR a.group_id=?) AND (a.target_student_id IS NULL OR a.target_student_id=?) ORDER BY sub.graded_at DESC LIMIT 30",st.tenant_id,st.id,since,st.group_id,st.id);
  const events:{id:string;kind:string;title:string;detail:string;ts:number}[]=[
    ...assignments.map(a=>({id:"assignment:"+a.id,kind:"assignment",title:"Yangi vazifa",detail:String(a.title),ts:Number(a.created_at)})),
    ...grades.map(g=>({id:"grade:"+g.id+":"+g.graded_at,kind:"grade",title:g.status==="returned"?"Vazifa qaytarildi":"Vazifa baholandi",detail:String(g.title),ts:Number(g.graded_at)}))
  ];
  const points=await rows(c.env.DB,"SELECT id,points,topic,reason,created_at,revoked_at FROM lesson_points WHERE tenant_id=? AND student_id=? AND (created_at>=? OR revoked_at>=?) ORDER BY COALESCE(revoked_at,created_at) DESC LIMIT 30",st.tenant_id,st.id,since,since);
  for(const p of points)events.push({id:"lesson:"+p.id+(p.revoked_at?":revoked":""),kind:"lesson",title:p.revoked_at?"XP o‘zgarishi bekor qilindi":(p.points>0?"+":"")+p.points+" XP",detail:String(p.reason||p.topic||"Darsdagi faollik"),ts:Number(p.revoked_at||p.created_at)});
  const awards=await rows(c.env.DB,"SELECT r.season_id,r.reward,se.title,se.finalized_at FROM lesson_season_results r JOIN lesson_seasons se ON se.tenant_id=r.tenant_id AND se.id=r.season_id WHERE r.tenant_id=? AND r.student_id=? AND r.reward!='' AND se.finalized_at>=? LIMIT 20",st.tenant_id,st.id,since);
  for(const a of awards)events.push({id:"lesson-award:"+a.season_id,kind:"lesson",title:"Reyting yutug‘i",detail:String(a.title)+" · "+String(a.reward),ts:Number(a.finalized_at)});
  const testPrizes=await rows(c.env.DB,"SELECT card_id,card_title,percent,approved_at FROM tuition_prizes WHERE tenant_id=? AND student_id=? AND approved_at>=? AND status IN ('pending','applied') ORDER BY approved_at DESC LIMIT 20",st.tenant_id,st.id,since);
  for(const p of testPrizes)events.push({id:"test-prize:"+p.card_id,kind:"lesson",title:"Test yutug‘i tasdiqlandi",detail:String(p.card_title)+" · "+p.percent+"% chegirma",ts:Number(p.approved_at)});
  const lessonCoins=await rows(c.env.DB,"SELECT id,coins,topic,reason,created_at,revoked_at FROM lesson_coin_awards WHERE tenant_id=? AND student_id=? AND (created_at>=? OR revoked_at>=?) ORDER BY COALESCE(revoked_at,created_at) DESC LIMIT 30",st.tenant_id,st.id,since,since);
  for(const p of lessonCoins)events.push({id:"lesson-coin:"+p.id+(p.revoked_at?":revoked":""),kind:"lesson",title:p.revoked_at?"Coin mukofoti bekor qilindi":"+"+p.coins+" Coin",detail:String(p.reason||p.topic||"Darsdagi faollik"),ts:Number(p.revoked_at||p.created_at)});
  const duelAwards=await rows(c.env.DB,"SELECT match_id,xp,coins,created_at FROM duel_reward_ledger WHERE tenant_id=? AND student_id=? AND created_at>=? AND (xp>0 OR coins>0) ORDER BY created_at DESC LIMIT 20",st.tenant_id,st.id,since);
  for(const p of duelAwards)events.push({id:"duel-reward:"+p.match_id,kind:"lesson",title:"Duel mukofoti",detail:"+"+p.xp+" XP · +"+p.coins+" Coin",ts:Number(p.created_at)});
  const teamAwards=await rows(c.env.DB,"SELECT b.id,b.title,m.reward_xp,m.reward_coins,b.completed_ms FROM team_battle_members m JOIN team_battles b ON b.tenant_id=m.tenant_id AND b.id=m.battle_id WHERE m.tenant_id=? AND m.student_id=? AND b.status='completed' AND b.completed_ms>=? AND (m.reward_xp>0 OR m.reward_coins>0) ORDER BY b.completed_ms DESC LIMIT 20",st.tenant_id,st.id,since*1000);
  for(const p of teamAwards)events.push({id:"team-battle-reward:"+p.id,kind:"lesson",title:"Jamoaviy jang mukofoti",detail:String(p.title)+" · +"+p.reward_xp+" XP · +"+p.reward_coins+" Coin",ts:Math.floor(Number(p.completed_ms)/1000)});
  const gameAwards=await rows(c.env.DB,"SELECT match_id,correct,xp,coins,created_at FROM game_reward_ledger WHERE tenant_id=? AND student_id=? AND created_at>=? AND (xp>0 OR coins>0) ORDER BY created_at DESC LIMIT 20",st.tenant_id,st.id,since);
  for(const p of gameAwards)events.push({id:"game-reward:"+p.match_id,kind:"lesson",title:"O‘yin mukofoti",detail:"TUG Arena · "+p.correct+" to‘g‘ri · +"+p.xp+" XP · +"+p.coins+" Coin",ts:Number(p.created_at)});
  const duels=st.group_id ? await rows(c.env.DB,`SELECT d.id,d.subject,d.topic,d.status,d.created_ms,d.completed_ms,d.challenger_id,CASE WHEN d.left_id=? THEN r.name ELSE l.name END opponent_name FROM student_duels d JOIN students l ON l.tenant_id=d.tenant_id AND l.id=d.left_id JOIN students r ON r.tenant_id=d.tenant_id AND r.id=d.right_id WHERE d.tenant_id=? AND (d.group_id=? OR d.stage_key LIKE 'friendly:%') AND (d.left_id=? OR d.right_id=?) AND ((d.status='invited' AND d.challenger_id!=? AND d.expires_ms>?) OR (d.status IN ('ready','running') AND d.expires_ms>?) OR (d.status='completed' AND d.completed_ms>=?)) ORDER BY d.created_ms DESC LIMIT 20`,st.id,st.tenant_id,st.group_id,st.id,st.id,st.id,Date.now(),Date.now(),since*1000) : [];
  for(const d of duels){
    events.push({id:"duel:"+d.id+":"+d.status,kind:"duel",title:d.status==="invited"?"Duel taklifi":d.status==="completed"?"Duel yakunlandi":d.status==="ready"?"Duelga tayyorlaning":"Duel boshlandi",detail:String(d.opponent_name)+" · "+String(d.topic||d.subject),ts:Math.floor(Number(d.completed_ms||d.created_ms)/1000)});
  }
  const invites=st.group_id?await rows(c.env.DB,`SELECT b.id,b.title,b.team_size,i.created_ms FROM team_battle_invites i JOIN team_battles b ON b.tenant_id=i.tenant_id AND b.id=i.battle_id WHERE i.tenant_id=? AND i.student_id=? AND i.declined_ms IS NULL AND b.status='lobby' AND b.expires_ms>? AND (b.group_id IS NULL OR b.group_id=?) AND NOT EXISTS(SELECT 1 FROM team_battle_members m WHERE m.tenant_id=i.tenant_id AND m.battle_id=i.battle_id AND m.student_id=i.student_id) ORDER BY i.created_ms DESC LIMIT 20`,st.tenant_id,st.id,Date.now(),st.group_id):[];
  for(const i of invites)events.push({id:"team-battle-invite:"+i.id,kind:"team-battle",title:"Jamoaviy jang taklifi",detail:String(i.title)+" · "+i.team_size+"v"+i.team_size,ts:Math.floor(Number(i.created_ms)/1000)});
  let chat_available=false;
  try {
    if (st.group_id && chatReady(c.env,await settings(c.env)) && await hasTeacherFeature(c.env.DB,st.tenant_id,"group_chat")) {
      const room="grp_"+(await digest("bilimuz_chat_room_v1:"+st.tenant_id+":"+st.group_id)).slice(0,16);
      const raw=await firebase(c.env,["rooms",room,"messages"],"GET",undefined,{orderBy:'"$key"',limitToLast:"20"});
      chat_available=true;
      for (const [id,value] of Object.entries(raw && typeof raw==="object" ? raw : {})) {
        const v=value as {senderId?:unknown;ts?:unknown}|null;
        if (!v || !/^[A-Za-z0-9_-]{1,120}$/.test(id) || typeof v.senderId!=="string" || v.senderId==="stu_"+st.id || typeof v.ts!=="number" || !Number.isFinite(v.ts) || v.ts<since*1000 || v.ts>Date.now()+60000) continue;
        events.push({id:"chat:"+id,kind:"chat",title:"Guruh chatida yangi xabar",detail:"Xabarni ko‘rish uchun guruh chatini oching.",ts:Math.floor(v.ts/1000)});
      }
    }
  } catch { /* Chat outage must not hide homework and grade events. */ }
  return c.json({items:events.sort((a,b)=>b.ts-a.ts).slice(0,60),chat_available,expires_at:s.expires_at});
});

async function photoOwner(c:Ctx){
  const s=await cabinetSession(c);
  if(!s)fail("O‘quvchi sessiyasi tugagan",401);
  if(s.student.id!==c.req.param("id"))fail("Profil rasmi topilmadi",404);
  return {id:String(s.student.id),tenant_id:String(s.student.tenant_id)};
}
studentCabinetRoutes.get("/photo/:id",async c=>readPhoto(c,await photoOwner(c)));
studentCabinetRoutes.post("/photo/:id",async c=>uploadPhoto(c,await photoOwner(c)));
studentCabinetRoutes.delete("/photo/:id",async c=>deletePhoto(c,await photoOwner(c)));

studentCabinetRoutes.get("/lesson-points",async c=>{
 const s=await cabinetSession(c);if(!s)fail("O‘quvchi sessiyasi tugagan",401);
 await rate(c,"student-lesson-ranking",12,60,s.student.id);
 return studentLessonRanking(c,{id:String(s.student.id),tenant_id:String(s.student.tenant_id),group_id:s.student.group_id==null?null:String(s.student.group_id)});
});
studentCabinetRoutes.get("/group-photo/:id",async c=>{
 const s=await cabinetSession(c);if(!s)fail("O‘quvchi sessiyasi tugagan",401);
 await rate(c,"student-group-photo",240,60,s.student.id);
 if(!s.student.group_id)fail("Profil rasmi topilmadi",404);
 const photo=await first(c.env.DB,`SELECT p.image_b64 FROM student_profile_photos p JOIN students st ON st.id=p.student_id AND st.tenant_id=p.tenant_id WHERE p.tenant_id=? AND p.student_id=? AND st.group_id=? AND st.status='active' AND p.share_group=1`,s.student.tenant_id,c.req.param("id"),s.student.group_id);
 if(!photo)fail("Profil rasmi topilmadi",404);
 c.header("Content-Type","image/webp");c.header("Cache-Control","private, no-store");c.header("Cross-Origin-Resource-Policy","same-origin");
 return c.body(new Uint8Array(unb64(photo.image_b64)));
});

studentCabinetRoutes.put("/photo/:id",async c=>{const st=await photoOwner(c);await rate(c,"student-photo-write",6,600,st.id);const d=await body(c,z.object({share_group:z.boolean()}).strict());const r=await first(c.env.DB,"UPDATE student_profile_photos SET share_group=? WHERE tenant_id=? AND student_id=? RETURNING version",d.share_group?1:0,st.tenant_id,st.id);if(!r)fail("Profil rasmi topilmadi",404);return c.json({version:r.version,shared:d.share_group});});

studentCabinetRoutes.post("/tug-ticket",async c=>{
 const s=await cabinetSession(c);if(!s)fail("O‘quvchi sessiyasi tugagan",401);
 await rate(c,"tug-reward-ticket",10,60,s.student.id);
 if((await settings(c.env)).games_enabled===false)fail("O‘yinlar vaqtincha yopiq",403);
 return c.json({ticket:await issueTugRewardTicket(c,{id:String(s.student.id),tenant_id:String(s.student.tenant_id),student_code:String(s.student.student_code)})});
});
