import { Hono } from "hono";
import { z } from "zod";
import { questionSchema } from "../../packages/shared/schema";
import type { AppEnv, Ctx, Row } from "./types";
import { authenticate, csrf } from "./auth";
import { body, digest, fail, first, id, json, now, rate, rows, settings, stmt, token } from "./core";

const TUG_URL = "https://qobilbekodilov056-source.github.io/tug_arena/";
export const gameSdk = new Hono<AppEnv>();
const key = z.string().regex(/^[A-Za-z0-9_-]{1,120}$/);
const credential = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const filter = z.object({ subject:z.string().trim().max(100).default(""), topic:z.string().trim().max(120).default(""), difficulty:z.enum(["easy","medium","hard","expert","mixed"]).default("mixed") });
const setup = filter.extend({count:z.number().int().min(1).max(50),seconds:z.number().int().min(5).max(120),max_players:z.number().int().min(1).max(50)}).strict();
const pathPattern = /^\/api\/v2\/game-sdk\/[A-Za-z0-9_-]{1,120}\/(?:join|rooms\/[A-Za-z0-9_-]{1,120}\/(?:catalog|configure|start|round|next|answer|result))$/;
export const externalGamePath = (path:string) => pathPattern.test(path);
function gameURL(raw: string, appOrigin: string) {
  try { const u = new URL(raw); if (u.protocol !== "https:" || u.username || u.password || u.hash || u.origin === new URL(appOrigin).origin) return null; return u; }
  catch { return null; }
}
async function registered(c:Ctx) {
  if ((await settings(c.env)).games_enabled === false) fail("O‘yinlar vaqtincha yopiq",403);
  const gid=key.parse(c.req.param("gameId"));
  const g=await first(c.env.DB,"SELECT id,url,title FROM games WHERE id=? AND active=1",gid);
  if (!g) fail("O‘yin topilmadi",404);
  const url=gameURL(String(g.url),c.env.APP_ORIGIN);
  if (!url) fail("SDK uchun alohida HTTPS manzil kerak",422);
  return {g,url};
}
// Only explicitly registered external origins receive CORS. No cookie credentials.
gameSdk.use("/:gameId/*",async(c,next)=>{
  if (!externalGamePath(c.req.path)) { await next(); return; }
  const {url}=await registered(c);
  if (c.req.header("origin")!==url.origin) fail("O‘yin manbasi tasdiqlanmadi",403);
  c.header("Access-Control-Allow-Origin",url.origin);
  c.header("Vary","Origin");
  if (c.req.method === "OPTIONS") {
    if (!["GET","POST"].includes(c.req.header("access-control-request-method")||"")) fail("So‘rov turi noto‘g‘ri",403);
    c.header("Access-Control-Allow-Methods","GET, POST, OPTIONS");
    c.header("Access-Control-Allow-Headers","Authorization, Content-Type");
    c.header("Access-Control-Max-Age","300");
    return c.body(null,204);
  }
  await next();
});
// Launch is first-party only, authenticated and CSRF-protected. No student code in external URLs.
gameSdk.post("/:gameId/launch",async c=>{
  const p=await authenticate(c); await csrf(c);
  const {g,url}=await registered(c);
  const u=await first(c.env.DB,"SELECT account_type FROM users WHERE id=?",p.userId);
  if (p.scope!=="owner" && (u?.account_type==="learner" || !p.tenantId)) fail("Faqat o‘qituvchi o‘yin ochadi",403);
  await rate(c,"sdk-launch",10,600,p.userId);
  const tug = url.href === TUG_URL;
  if (tug && !c.env.GAME_ROOMS) fail("TUG ARENA tayyor emas",503);
  const raw=token(), code=token(9), rid=id(), ts=now();
  await stmt(c.env.DB,"DELETE FROM game_sessions WHERE id IN (SELECT id FROM game_sessions WHERE expires_at<=? LIMIT 100)",ts).run();
  await stmt(c.env.DB,`INSERT INTO game_sessions(id,game_id,game_url,host_session_hash,host_token_hash,join_code_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)`,rid,g.id,g.url,p.sessionHash,await digest(raw),await digest(code),ts,ts+(tug ? 300 : 7200)).run();
  if (tug) {
    url.hash = new URLSearchParams({ launch: raw }).toString();
    return c.json({launch_url:url.href,expires_at:ts+300},201);
  }
  url.hash=new URLSearchParams({bilimuz_api:new URL(c.env.APP_ORIGIN).origin,bilimuz_game:String(g.id),bilimuz_room:rid,bilimuz_host:raw,bilimuz_join:code}).toString();
  return c.json({launch_url:url.href,expires_at:ts+7200},201);
});
// Student credentials remain first-party. Only this exact registered TUG game is allowed.
const studentCode = z.string().trim().min(1).max(40).transform(value=>value.toUpperCase().replace(/[\s-]+/g,""));
const studentCodeSQL = "UPPER(REPLACE(REPLACE(s.student_code,'-',''),' ',''))";
gameSdk.post("/:gameId/student-launch",async c=>{
  await rate(c,"tug-student-launch-ip",20,60);
  const {g,url}=await registered(c);
  if (url.href!==TUG_URL) fail("Bu o‘yinda Student Host mavjud emas",403);
  if (!c.env.GAME_ROOMS) fail("TUG ARENA tayyor emas",503);
  await tugCatalogGame(c);
  const d=await body(c,z.object({student_code:studentCode}).strict());
  if (!d.student_code) fail("O‘quvchi kodi noto‘g‘ri",401);
  const matches=await rows(c.env.DB,`SELECT s.id,s.tenant_id FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE ${studentCodeSQL}=? AND s.status='active' AND t.status='active' LIMIT 2`,d.student_code);
  if(matches.length!==1) fail("O‘quvchi kodi noto‘g‘ri",401);
  const st=matches[0];
  await rate(c,"tug-student-launch",3,600,String(st.id));
  const raw=token(), rid=id(), ts=now();
  const result=await c.env.DB.batch([
    stmt(c.env.DB,"DELETE FROM student_game_grants WHERE id IN (SELECT id FROM student_game_grants WHERE expires_at<=? LIMIT 100)",ts),
    stmt(c.env.DB,"DELETE FROM student_game_grants WHERE student_id=? AND state='lobby'",st.id),
    stmt(c.env.DB,`INSERT INTO student_game_grants(id,game_id,game_url,student_id,tenant_id,student_code_hash,host_token_hash,created_at,expires_at)
      SELECT ?,?,?,s.id,s.tenant_id,?,?,?,? FROM students s JOIN tenants t ON t.id=s.tenant_id
      WHERE s.id=? AND s.tenant_id=? AND s.status='active' AND t.status='active' AND ${studentCodeSQL}=?
      AND (SELECT COUNT(*) FROM student_game_grants WHERE student_id=s.id AND state='ready' AND expires_at>?)<2`,
      rid,g.id,g.url,await digest(rid+":"+d.student_code),await digest(raw),ts,ts+300,st.id,st.tenant_id,d.student_code,ts),
  ]);
  if(result[2].meta.changes!==1) fail("Faol xonalar limiti yoki o‘quvchi ruxsati o‘zgargan",409);
  url.hash=new URLSearchParams({launch:raw}).toString();
  return c.json({launch_url:url.href,expires_at:ts+300},201);
});
async function room(c:Ctx, rid:string) {
  const {g,url}=await registered(c);
  if (url.href===TUG_URL) fail("TUG ARENA alohida xona API ishlatadi",404);
  const r = await activeGameGrant(c.env.DB, rid, String(g.id), String(g.url));
  if (!r) fail("O‘yin sessiyasi topilmadi yoki tugagan",404);
  return r;
}
async function access(c:Ctx,hostOnly=false) {
  const rid=key.parse(c.req.param("room"));
  const r=await room(c,rid);
  const header=c.req.header("authorization")||"";
  const raw=credential.safeParse(header.startsWith("Bearer ")?header.slice(7):"");
  if (!raw.success) fail("O‘yin sessiyasiga kiring",401);
  const h=await digest(raw.data);
  const host=h===r.host_token_hash;
  const player=host?null:await first(c.env.DB,"SELECT id,name FROM game_players WHERE session_id=? AND token_hash=?",rid,h);
  if ((!host && !player) || (hostOnly && !host)) fail("O‘yin ruxsati yo‘q",403);
  await rate(c,"sdk-room",150,60,h);
  return {r,host,player};
}
// Only rights-verified, immutable, approved public snapshots. Private teacher banks are not exposed to external games.
const bank = `SELECT i.id, s.content_json, s.attribution, q.category, json_extract(s.content_json,'$.topic') AS topic, q.level FROM store_items i JOIN store_submissions s ON s.id=i.submission_id JOIN questions q ON q.id=s.question_id AND q.tenant_id=s.tenant_id JOIN tenants t ON t.id=s.tenant_id JOIN question_versions v ON v.question_id=s.question_id AND v.tenant_id=s.tenant_id AND v.version=s.source_version WHERE i.status='approved' AND s.moderation_status='approved' AND t.status='active' AND q.archived=0 AND ((s.consent_source='official' AND s.tenant_id='tenant_bilimuz_official') OR (s.consent_source='teacher_explicit' AND s.tenant_id!='tenant_bilimuz_official')) AND LENGTH(TRIM(s.consent_actor_id))>0 AND s.consent_at>0 AND s.license='CC-BY-4.0' AND s.reviewer_id IS NOT NULL AND s.content_json=v.content_json AND i.fingerprint=s.fingerprint AND json_valid(s.content_json) AND json_valid(i.public_content_json) AND json_extract(i.public_content_json,'$.question')=json(s.content_json) AND json_extract(i.public_content_json,'$.source_version')=s.source_version AND json_extract(i.public_content_json,'$.license')=s.license AND (s.consent_source!='official' OR (s.tenant_id='tenant_bilimuz_official' AND s.source_version=q.content_version AND s.content_json=q.content_json AND q.fingerprint=s.fingerprint))`;
const filtered = `SELECT * FROM (${bank}) AS eligible WHERE (?='' OR json_extract(content_json,'$.category')=?) AND (?='' OR topic=?) AND (?='mixed' OR json_extract(content_json,'$.level')=?)`;
const args=(d:z.infer<typeof filter>)=>[d.subject,d.subject,d.topic,d.topic,d.difficulty,d.difficulty];
gameSdk.get("/:gameId/rooms/:room/catalog",async c=>{
  await access(c,true);
  const d=filter.parse(c.req.query());
  const items=await rows(c.env.DB,`SELECT json_extract(content_json,'$.category') subject,COALESCE(topic,'') topic,json_extract(content_json,'$.level') difficulty,COUNT(*) count FROM (${filtered}) GROUP BY 1,2,3 ORDER BY 1,2,3`,...args(d));
  return c.json({items,total:items.reduce((sum,item)=>sum+Number(item.count),0)});
});
gameSdk.post("/:gameId/rooms/:room/configure",async c=>{
  const {r}=await access(c,true); if (r.state!=="lobby") fail("O‘yin allaqachon sozlangan",409);
  const d=await body(c,setup);
  const matches=await rows(c.env.DB,`${filtered} ORDER BY RANDOM() LIMIT ?`,...args(d),d.count);
  const qs=matches.flatMap(m=>{const parsed=questionSchema.safeParse(JSON.parse(m.content_json)); return parsed.success?[{id:m.id,attribution:String(m.attribution||"Bilim UZ"),q:parsed.data}]:[];});
  if(qs.length!==d.count) fail("Tanlangan mavzuda yetarli yaroqli savol yo‘q",422);
  const nonce=id();
  const update=stmt(c.env.DB,"UPDATE game_sessions SET state='ready',config_nonce=?,question_count=?,seconds_per_question=?,max_players=? WHERE id=? AND state='lobby' AND expires_at>?",nonce,d.count,d.seconds,d.max_players,r.id,now());
  const writes=qs.map((m,i)=>stmt(c.env.DB,`INSERT INTO game_session_questions(session_id,position,source_id,attribution,question_json) SELECT id,?,?,?,? FROM game_sessions WHERE id=? AND config_nonce=? AND state='ready'`,i,m.id,m.attribution,json(m.q),r.id,nonce));
  const result=await c.env.DB.batch([update,...writes]);
  if(result[0].meta.changes!==1) fail("Parallel sozlash aniqlandi",409);
  return c.json({ok:true,count:d.count});
});
gameSdk.post("/:gameId/join",async c=>{
  await rate(c,"sdk-join",20,60);
  const {room_id,join_code,name}=await body(c,z.object({room_id:key,join_code:z.string().regex(/^[A-Za-z0-9_-]{12}$/),name:z.string().trim().min(2).max(40)}).strict());
  const r=await room(c,room_id);
  if(await digest(join_code)!==r.join_code_hash) fail("O‘yin kodi noto‘g‘ri",403);
  const pid=id(),raw=token();
  const res=await stmt(c.env.DB,`INSERT INTO game_players(id,session_id,token_hash,name,created_at) SELECT ?,id,?,?,? FROM game_sessions WHERE id=? AND state='ready' AND expires_at>? AND (SELECT COUNT(*) FROM game_players WHERE session_id=game_sessions.id)<max_players`,pid,await digest(raw),name,now(),r.id,now()).run();
  if(res.meta.changes!==1) fail("O‘yin hali tayyor emas, to‘lgan yoki boshlangan",409);
  return c.json({player_id:pid,token:raw},201);
});
gameSdk.post("/:gameId/rooms/:room/start",async c=>{
  const {r}=await access(c,true); const ts=now();
  const res=await stmt(c.env.DB,"UPDATE game_sessions SET state='running',round_started_at=? WHERE id=? AND state='ready' AND expires_at>? AND EXISTS(SELECT 1 FROM game_players WHERE session_id=game_sessions.id)",ts,r.id,ts).run();
  if(res.meta.changes!==1) fail("O‘yin tayyor emas yoki o‘yinchi yo‘q",409);
  return c.json({ok:true});
});
gameSdk.get("/:gameId/rooms/:room/round",async c=>{
  const {r}=await access(c); const playerCount=await first(c.env.DB,"SELECT COUNT(*) n FROM game_players WHERE session_id=?",r.id); const base={player_count:Number(playerCount?.n||0),state:r.state,position:r.round_index,count:r.question_count,deadline:r.round_started_at+r.seconds_per_question,server_time:now()};
  if(r.state!=="running") return c.json({...base,question:null});
  const m=await first(c.env.DB,"SELECT source_id,attribution,question_json FROM game_session_questions WHERE session_id=? AND position=?",r.id,r.round_index);
  if(!m) fail("Savol topilmadi",503);
  const q=questionSchema.parse(JSON.parse(m.question_json));
  return c.json({...base,question:{title:q.title,kind:q.kind,code:q.code,options:q.options,points:q.points,image_url:q.image_url,source_id:m.source_id,attribution:m.attribution,license:"CC-BY-4.0"}});
});
gameSdk.post("/:gameId/rooms/:room/answer",async c=>{
  const {r,player}=await access(c); if(!player) fail("Host javob bera olmaydi",403);
  const d=await body(c,z.object({position:z.number().int().min(0).max(49),selected:z.array(key).min(1).max(8)}).strict());
  if(r.state!=="running" || r.round_index!==d.position || now()>=r.round_started_at+r.seconds_per_question) fail("Savol yopilgan",409);
  const m=await first(c.env.DB,"SELECT question_json FROM game_session_questions WHERE session_id=? AND position=?",r.id,d.position);
  if(!m) fail("Savol topilmadi",404);
  const q=questionSchema.parse(JSON.parse(m.question_json));
  const sel=new Set(d.selected); if(sel.size!==d.selected.length || d.selected.some(x=>!q.options.some(o=>o.id===x)) || (q.kind!=="multiple" && sel.size!==1)) fail("Javob noto‘g‘ri formatda",422);
  const score=sel.size===q.correct.length && q.correct.every(x=>sel.has(x))?q.points:0;
  const ts=now();
  const res=await stmt(c.env.DB,`INSERT INTO game_answers(session_id,player_id,position,selected_json,score,created_at) SELECT id,?,?,?,?,? FROM game_sessions WHERE id=? AND state='running' AND round_index=? AND expires_at>? AND round_started_at+seconds_per_question>? ON CONFLICT(session_id,player_id,position) DO NOTHING`,player.id,d.position,json(d.selected),score,ts,r.id,d.position,ts,ts).run();
  if(res.meta.changes!==1) fail("Javob oldin yuborilgan yoki savol yopilgan",409);
  return c.json({accepted:true},201);
});
gameSdk.post("/:gameId/rooms/:room/next",async c=>{
  const {r}=await access(c,true); const ts=now();
  const res=await stmt(c.env.DB,`UPDATE game_sessions SET state=CASE WHEN round_index+1>=question_count THEN 'finished' ELSE 'running' END, round_index=CASE WHEN round_index+1>=question_count THEN round_index ELSE round_index+1 END,round_started_at=? WHERE id=? AND state='running' AND round_index=? AND expires_at>? AND round_started_at+seconds_per_question<=?`,ts,r.id,r.round_index,ts,ts).run();
  if(res.meta.changes!==1) fail("Savol vaqti tugamagan yoki parallel so‘rov",409);
  return c.json({ok:true});
});
gameSdk.get("/:gameId/rooms/:room/result",async c=>{
  const {r}=await access(c); if(r.state!=="finished") fail("O‘yin tugamagan",409);
  const players=await rows(c.env.DB,`SELECT p.id,p.name,COALESCE(SUM(a.score),0) score,COUNT(a.position) answered FROM game_players p LEFT JOIN game_answers a ON a.session_id=p.session_id AND a.player_id=p.id WHERE p.session_id=? GROUP BY p.id,p.name ORDER BY score DESC,p.id`,r.id);
  return c.json({players,count:r.question_count});
});

export async function activeGameGrant(db:D1Database,rid:string,gameId:string,url:string) {
  return first(db,`SELECT r.*,s.tenant_id,s.user_id FROM game_sessions r JOIN sessions s ON s.id_hash=r.host_session_hash JOIN users u ON u.id=s.user_id LEFT JOIN tenants t ON t.id=s.tenant_id LEFT JOIN tenant_memberships m ON m.tenant_id=s.tenant_id AND m.user_id=s.user_id WHERE r.id=? AND r.game_id=? AND r.game_url=? AND r.expires_at>? AND s.expires_at>? AND s.revoked_at IS NULL AND u.status='active' AND (u.email_verified=1 OR u.telegram_sub IS NOT NULL) AND ((s.scope='owner' AND u.role='platform_owner' AND s.mfa_verified=1) OR (s.scope='teacher' AND u.role='teacher' AND COALESCE(u.account_type,'')!='learner' AND t.status='active' AND m.status='active'))`,rid,gameId,url,now(),now());
}

// Only TUG uses this union; the general Game SDK stays teacher/owner-only.
export async function activeTugGrant(db:D1Database,rid:string,gameId:string,url:string): Promise<(Row & {student_host:boolean}) | null> {
  if(url!==TUG_URL) return null;
  const game=await first(db,"SELECT id FROM games WHERE id=? AND url=? AND active=1",gameId,url);
  if(!game) return null;
  const teacher=await activeGameGrant(db,rid,gameId,url);
  if(teacher) return {...teacher, student_host:false};
  const grant=await first(db,`SELECT r.*,s.id AS user_id,${studentCodeSQL} AS current_code FROM student_game_grants r JOIN students s ON s.id=r.student_id AND s.tenant_id=r.tenant_id JOIN tenants t ON t.id=s.tenant_id WHERE r.id=? AND r.game_id=? AND r.game_url=? AND r.expires_at>? AND s.status='active' AND t.status='active' AND (SELECT COUNT(*) FROM students s2 JOIN tenants t2 ON t2.id=s2.tenant_id WHERE s2.status='active' AND t2.status='active' AND UPPER(REPLACE(REPLACE(s2.student_code,'-',''),' ',''))=${studentCodeSQL})=1`,rid,gameId,url,now());
  if(!grant || await digest(rid+":"+grant.current_code)!==grant.student_code_hash) return null;
  return {...grant,student_host:true};
}

const tugOrigin = new URL(TUG_URL).origin;
const tugRoomCode = z.string().regex(/^[A-HJ-NP-Z2-9]{8}$/);
const tugFields = new Map([
  ["subjects", "GET"], ["topics", "GET"], ["questions/count", "GET"],
  ["session/create", "POST"], ["session/join", "POST"], ["session/state", "GET"],
  ["session/question", "GET"], ["session/answer", "POST"], ["session/control", "POST"],
  ["session/result", "GET"],
]);
const tugBase = "/api/v2/games/";
export const tugExternalPost = (path:string) =>
  path.startsWith(tugBase) && tugFields.get(path.slice(tugBase.length)) === "POST";
export const tugArena = new Hono<AppEnv>();

const tugRules = setup.pick({subject:true,topic:true,difficulty:true}).extend({
  subject:z.string().trim().min(1).max(100), count:z.number().int().min(5).max(100),
  questionSeconds:z.number().int().min(5).max(120), teamSize:z.number().int().min(1).max(20),
  matchSeconds:z.number().int().min(30).max(1800), winMode:z.enum(["time","threshold"]),
  threshold:z.number().int().min(10).max(100), blueName:z.string().trim().min(1).max(32),
  redName:z.string().trim().min(1).max(32),
}).strict();

async function tugCatalogGame(c:Ctx) {
  if ((await settings(c.env)).games_enabled === false) fail("O‘yinlar vaqtincha yopiq",403);
  const games = await rows(c.env.DB,"SELECT id FROM games WHERE url=? AND active=1 LIMIT 2",TUG_URL);
  if (games.length !== 1) fail("Owner katalogida bitta faol TUG ARENA kerak",403);
  return games[0];
}

async function tugLaunchGrant(c:Ctx, bearer:string) {
  const game = await tugCatalogGame(c);
  const raw = credential.safeParse(bearer);
  if (!raw.success) fail("Bilim UZ orqali Host sifatida kiring",401);
  const hash=await digest(raw.data);
  const found = await first(c.env.DB,
    "SELECT id FROM game_sessions WHERE game_id=? AND game_url=? AND host_token_hash=? AND state='lobby' AND expires_at>? UNION ALL SELECT id FROM student_game_grants WHERE game_id=? AND game_url=? AND host_token_hash=? AND state='lobby' AND expires_at>? LIMIT 1",
    game.id,TUG_URL,hash,now(),game.id,TUG_URL,hash,now());
  const grant = found && await activeTugGrant(c.env.DB,found.id,game.id,TUG_URL);
  if (!grant) fail("Host ruxsati tugagan yoki ishlatilgan",401);
  await rate(c,"tug-host",100,60,String(grant.user_id));
  return grant;
}

tugArena.all("*", async (c,next) => {
  const path = c.req.path.slice(tugBase.length);
  const method = tugFields.get(path);
  if (!method) return next();
  if (c.req.header("origin") !== tugOrigin || c.req.header("cookie")) fail("O‘yin manbasi tasdiqlanmadi",403);
  c.header("Access-Control-Allow-Origin",tugOrigin);
  c.header("Vary","Origin");
  if (c.req.method === "OPTIONS") {
    if (c.req.header("access-control-request-method") !== method ||
        (c.req.header("access-control-request-headers") || "").split(",").some(h => !["","authorization","content-type"].includes(h.trim().toLowerCase()))) {
      fail("So‘rov turi tasdiqlanmadi",403);
    }
    c.header("Access-Control-Allow-Methods",method);
    c.header("Access-Control-Allow-Headers","Authorization, Content-Type");
    c.header("Access-Control-Max-Age","300");
    return c.body(null,204);
  }
  if (c.req.method !== method) return c.json({error:"So‘rov turi noto‘g‘ri"},405);
  const ns = c.env.GAME_ROOMS;
  if (!ns) fail("TUG ARENA tayyor emas",503);
  const authHeader = c.req.header("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  // Eligible rows are the same approved, rights-verified snapshots as the existing SDK.
  const eligible = `SELECT * FROM (${filtered}) WHERE json_extract(content_json,'$.kind') IN ('single','multiple','truefalse','code') AND COALESCE(json_extract(content_json,'$.image_url'),'')=''`;
  if (path === "subjects" || path === "topics" || path === "questions/count") {
    await tugLaunchGrant(c,bearer);
    const d = filter.parse(c.req.query());
    if (path === "questions/count") {
      const count = await first(c.env.DB,`SELECT COUNT(*) count FROM (${eligible})`,...args(d));
      return c.json({count:Number(count?.count || 0)});
    }
    const field = path === "subjects" ? "json_extract(content_json,'$.category')" : "topic";
    const items = await rows(c.env.DB,`SELECT DISTINCT ${field} label FROM (${eligible}) WHERE LENGTH(TRIM(${field}))>0 ORDER BY label`,...args(d));
    return c.json({items:items.map(row=>String(row.label))});
  }

  if (path === "session/create") {
    const grant = await tugLaunchGrant(c,bearer);
    const {rules} = await body(c,z.object({gameId:z.literal("tug-arena"),rules:tugRules}).strict());
    const source = await rows(c.env.DB,`${eligible} ORDER BY RANDOM() LIMIT ?`,...args(rules),rules.count);
    const questions = source.flatMap(row => {
      const q = questionSchema.safeParse(JSON.parse(row.content_json));
      return q.success ? [{...q.data,id:String(row.id),title:q.data.title + "\nManba: " + String(row.attribution || "Bilim UZ") + " · CC BY 4.0"}] : [];
    });
    if (questions.length !== rules.count) fail("Yetarli tasdiqlangan savol yo‘q",409);
    const consumed = await stmt(c.env.DB,
      grant.student_host
        ? "UPDATE student_game_grants SET state='ready',expires_at=? WHERE id=? AND state='lobby' AND expires_at>? AND (SELECT COUNT(*) FROM student_game_grants r WHERE r.student_id=student_game_grants.student_id AND r.state='ready' AND r.expires_at>unixepoch())<2"
        : "UPDATE game_sessions SET state='ready',expires_at=? WHERE id=? AND state='lobby' AND expires_at>?",
      now()+7200,grant.id,now()).run();
    if (consumed.meta.changes!==1) fail("Host kodi ishlatilgan",409);
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const code = Array.from(crypto.getRandomValues(new Uint8Array(8)),byte=>alphabet[byte & 31]).join("");
    return tugResponse(await ns.getByName(code).fetch("https://room/create",{method:"POST",body:JSON.stringify({
      code,rules,questions,grantId:grant.id,gameId:grant.game_id,
    })}));
  }

  const action = path.slice("session/".length);
  const input = method === "GET" ? {code:c.req.query("code")} :
    await body(c,z.object({code:tugRoomCode}).passthrough());
  const code = tugRoomCode.parse(input.code);
  if (action === "join") {
    await tugCatalogGame(c);
    await rate(c,"tug-join",60,60);
    await rate(c,"tug-room-join",65,60,code);
  } else if (!/^[0-9a-f-]{72}$/.test(bearer)) fail("Xona sessiyasi talab qilinadi",401);
  return tugResponse(await ns.getByName(code).fetch("https://room/"+action,{
    method:"POST",headers:{Authorization:"Bearer "+bearer},body:JSON.stringify(input),
  }));
});

function tugResponse(response:Response) {
  const headers=new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin",tugOrigin);
  headers.set("Vary","Origin");
  return new Response(response.body,{status:response.status,headers});
}
