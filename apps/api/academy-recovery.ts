import type { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Ctx } from "./types";
import { body, digest, fail, first, now, rows, stmt, token } from "./core";

// Explicitly scoped to the Academy tenant and verified owner; a changed
// tenant/group owner requires reconfiguration, not implicit authorization.
const TENANT="ef2e64d5-735f-4953-815e-f54c41c1c137";
const OWNER="8762959789";
const telegram=z.string().regex(/^[1-9][0-9]{0,18}$/);
const update=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const requestId=z.string().regex(/^[A-Za-z0-9_-]{22}$/);
const normal=(x:string)=>x.normalize("NFKC").replace(/[‘’ʻʼ`]/g,"'").trim().replace(/\s+/g," ").toLocaleLowerCase("uz");
const generic={status:"received"};
const ttl=900;
function enabled(c:Ctx){c.header("Cache-Control","private, no-store");if(c.env.ACADEMY_TENANT_ID!==TENANT)fail("Recovery sozlanmagan",503);return TENANT;}
const nameHash=(c:Ctx,value:string)=>digest(TENANT+":"+c.env.ACADEMY_BRIDGE_SECRET+":"+value);
async function activeRoster(c:Ctx,t:string){return rows(c.env.DB,"SELECT s.id,s.name FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE s.tenant_id=? AND s.status='active' AND t.status='active' ORDER BY s.id LIMIT 201",t);}
async function claimAudit(c:Ctx,t:string,event:string,caller:string,actor?:string,request?:string){
 const r=await stmt(c.env.DB,"INSERT OR IGNORE INTO academy_recovery_audit(tenant_id,event_id,caller_telegram_id,actor_telegram_id,request_id,created_at,outcome) VALUES(?,?,?,?,?,?,'received')",t,event,caller,actor??null,request??null,now()).run();return !!r.meta.changes;
}
const outcome=(c:Ctx,t:string,event:string,result:string,student:string|null=null,request:string|null=null)=>stmt(c.env.DB,"UPDATE academy_recovery_audit SET outcome=?,matched_student_id=?,request_id=COALESCE(?,request_id),completed_at=? WHERE tenant_id=? AND event_id=?",result,student,request,now(),t,event).run();
// Match the cabinet's global legacy-code lookup: a usable code must resolve
// to exactly one active row across BOTH canonical and alias tables. Prefer an
// existing alias; do not create or rewrite credentials during recovery.
const normalizedCode=(a:string)=>`UPPER(REPLACE(REPLACE(${a}.student_code,'-',''),' ',''))`;
const recoveryCodes=`SELECT candidate.tenant_id,candidate.id,candidate.code FROM (
 SELECT s.tenant_id,s.id,COALESCE(l.code,s.student_code) AS code
 FROM students s JOIN tenants t ON t.id=s.tenant_id
 LEFT JOIN student_login_codes l ON l.tenant_id=s.tenant_id AND l.student_id=s.id
 WHERE s.status='active' AND t.status='active'
 AND (SELECT COUNT(*) FROM students x JOIN tenants xt ON xt.id=x.tenant_id
 WHERE x.status='active' AND xt.status='active' AND ${normalizedCode("x")}=${normalizedCode("s")})=1
) candidate WHERE candidate.code GLOB '[A-Z][0-9][0-9][0-9][0-9][0-9]'
 AND ((SELECT COUNT(*) FROM students x JOIN tenants xt ON xt.id=x.tenant_id
 WHERE x.status='active' AND xt.status='active' AND ${normalizedCode("x")}=candidate.code)
 + (SELECT COUNT(*) FROM student_login_codes l JOIN students x ON x.tenant_id=l.tenant_id AND x.id=l.student_id
 JOIN tenants xt ON xt.id=x.tenant_id WHERE x.status='active' AND xt.status='active' AND l.code=candidate.code))=1`;
const eligibleCode=`SELECT code FROM (${recoveryCodes}) rc WHERE rc.tenant_id=? AND rc.id=?`;
async function shortCode(c:Ctx,t:string,student:string,tg:string){
 const s=await first(c.env.DB,`${eligibleCode} AND EXISTS(SELECT 1 FROM academy_telegram_links a WHERE a.tenant_id=rc.tenant_id AND a.student_id=rc.id AND a.telegram_id=?)`,t,student,tg);
 return /^[A-Z][0-9]{5}$/.test(String(s?.code||""))?String(s!.code):null;
}
export function mountAcademyRecovery(router:Hono<AppEnv>){
 router.post("/recover/request",async c=>{
  const t=enabled(c),v=await body(c,z.object({telegram_id:telegram,update_id:update,full_name:z.string().max(256),member:z.boolean()}).strict()),event="request:"+v.update_id;
  if(!await claimAudit(c,t,event,v.telegram_id))return c.json(generic);
  if(await first(c.env.DB,"SELECT 1 ok FROM academy_finance_staff WHERE tenant_id=? AND telegram_id=? AND status='active'",t,v.telegram_id)){await outcome(c,t,event,"finance_only");return c.json(generic);}
  const ts=now(), recent=await first(c.env.DB,"SELECT COUNT(*) n FROM (SELECT 1 FROM academy_recovery_audit WHERE tenant_id=? AND caller_telegram_id=? AND event_id LIKE 'request:%' AND created_at>=? LIMIT 4)",t,v.telegram_id,ts-1800);
  const total=await first(c.env.DB,"SELECT COUNT(*) n FROM (SELECT 1 FROM academy_recovery_audit WHERE tenant_id=? AND event_id LIKE 'request:%' AND created_at>=? LIMIT 61)",t,ts-3600);
  if(Number(recent?.n)>3||Number(total?.n)>60){await outcome(c,t,event,"rate_limited");return c.json(generic);}
  const supplied=normal(v.full_name);
  if(!v.member||supplied.length>128||/[\u0000-\u001f\u007f]/.test(supplied)){
   await outcome(c,t,event,v.member?"invalid_name":"not_member");return c.json(generic);
  }
  const bound=await first(c.env.DB,"SELECT s.id,s.name FROM academy_telegram_links l JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=s.tenant_id WHERE l.tenant_id=? AND l.telegram_id=? AND s.status='active' AND t.status='active'",t,v.telegram_id);
  if(bound){
   if(supplied&&normal(String(bound.name))!==supplied){await outcome(c,t,event,"linked_name_mismatch",String(bound.id));return c.json(generic);}
   const code=await shortCode(c,t,String(bound.id),v.telegram_id);
   if(!code){await outcome(c,t,event,"no_alias",String(bound.id));return c.json(generic);}
   await outcome(c,t,event,"released_linked",String(bound.id));
   return c.json({status:"released",login_code:code,delivery_event:event});
  }
  // Empty name is allowed only for a previously verified linked Telegram member.
  if(supplied.length<3||supplied.split(" ").length<2){await outcome(c,t,event,"invalid_name");return c.json(generic);}
  const roster=await activeRoster(c,t),matches=roster.filter(s=>normal(String(s.name))===supplied);
  if(roster.length>200||matches.length!==1){await outcome(c,t,event,roster.length>200?"roster_limit":matches.length?"ambiguous":"unmatched");return c.json(generic);}
  const candidate=String(matches[0].id);
  const existing=await first(c.env.DB,"SELECT 1 ok FROM academy_telegram_links WHERE tenant_id=? AND student_id=?",t,candidate);
  if(existing){await outcome(c,t,event,"bound_to_other");return c.json(generic);}
  const rid=token(16);
  const [_,insert]=await c.env.DB.batch([
   stmt(c.env.DB,"UPDATE academy_recovery_requests SET status='expired' WHERE tenant_id=? AND (candidate_student_id=? OR caller_telegram_id=?) AND status='pending' AND expires_at<?",t,candidate,v.telegram_id,ts),
   stmt(c.env.DB,`INSERT OR IGNORE INTO academy_recovery_requests(tenant_id,request_id,caller_telegram_id,candidate_student_id,name_hash,created_at,expires_at,status) SELECT ?,?,?,?,?,?,?,'pending' WHERE EXISTS(${eligibleCode}) AND NOT EXISTS(SELECT 1 FROM academy_telegram_links WHERE tenant_id=? AND (student_id=? OR telegram_id=?)) AND NOT EXISTS(SELECT 1 FROM academy_recovery_requests WHERE tenant_id=? AND caller_telegram_id=? AND candidate_student_id<>? AND status='approved')`,t,rid,v.telegram_id,candidate,await nameHash(c,supplied),ts,ts+ttl,t,candidate,t,candidate,v.telegram_id,t,v.telegram_id,candidate)
  ]);
  if(!insert.meta.changes){await outcome(c,t,event,"pending_or_unavailable");return c.json(generic);}
  await outcome(c,t,event,"pending_review",null,rid);
  // This internal field is only consumed by the bot's exact owner DM. The
  // requesting student always receives the identical generic acknowledgement.
  return c.json({...generic,review_request:{request_id:rid,caller_telegram_id:v.telegram_id,expires_at:ts+ttl}});
 });
 router.post("/recover/review",async c=>{
  const t=enabled(c),v=await body(c,z.object({actor_telegram_id:telegram,caller_telegram_id:telegram,update_id:update,request_id:requestId,decision:z.enum(["approve","deny"]),member:z.boolean()}).strict()),event="review:"+v.update_id;
  if(!await claimAudit(c,t,event,v.caller_telegram_id,v.actor_telegram_id,v.request_id))return c.json(generic);
  const reviewCount=await first(c.env.DB,"SELECT COUNT(*) n FROM (SELECT 1 FROM academy_recovery_audit WHERE tenant_id=? AND actor_telegram_id=? AND event_id LIKE 'review:%' AND created_at>=? LIMIT 31)",t,v.actor_telegram_id,now()-1800);
  if(Number(reviewCount?.n)>(v.actor_telegram_id===OWNER?30:3)){await outcome(c,t,event,"rate_limited_reviewer");return c.json(generic);}
  if(v.actor_telegram_id!==OWNER){await outcome(c,t,event,"unauthorized_reviewer");return c.json(generic);}
  const request=await first(c.env.DB,"SELECT * FROM academy_recovery_requests WHERE tenant_id=? AND request_id=? AND caller_telegram_id=?",t,v.request_id,v.caller_telegram_id);
  if(!request||request.status!=="pending"){await outcome(c,t,event,"unavailable_or_replayed");return c.json(generic);}
  const ts=now();
  if(Number(request.expires_at)<ts){await stmt(c.env.DB,"UPDATE academy_recovery_requests SET status='expired' WHERE tenant_id=? AND request_id=? AND status='pending'",t,v.request_id).run();await outcome(c,t,event,"expired");return c.json(generic);}
  if(v.decision==="deny"||!v.member){
   const r=await stmt(c.env.DB,"UPDATE academy_recovery_requests SET status='denied',reviewed_by=?,reviewed_at=? WHERE tenant_id=? AND request_id=? AND caller_telegram_id=? AND status='pending'",OWNER,ts,t,v.request_id,v.caller_telegram_id).run();
   await outcome(c,t,event,r.meta.changes?"denied":"unavailable_or_replayed");return c.json(generic);
  }
  const roster=await activeRoster(c,t);const matched=[];
  for(const row of roster){if(await nameHash(c,normal(String(row.name)))===request.name_hash)matched.push(row);}
  const sid=String(request.candidate_student_id);
  if(roster.length>200||matched.length!==1||String(matched[0].id)!==sid){await outcome(c,t,event,"identity_changed_or_ambiguous");return c.json(generic);}
  // Atomic approval + secret lookup with current link/alias/state rechecks.
  const [approved,lookup]=await c.env.DB.batch([
   stmt(c.env.DB,`UPDATE academy_recovery_requests SET status='approved',reviewed_by=?,reviewed_at=? WHERE tenant_id=? AND request_id=? AND caller_telegram_id=? AND candidate_student_id=? AND status='pending' AND expires_at>=? AND EXISTS(SELECT 1 FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE s.tenant_id=? AND s.id=? AND s.name=? AND s.status='active' AND t.status='active') AND EXISTS(${eligibleCode}) AND NOT EXISTS(SELECT 1 FROM academy_telegram_links WHERE tenant_id=? AND (student_id=? OR telegram_id=?)) AND NOT EXISTS(SELECT 1 FROM academy_recovery_requests WHERE tenant_id=? AND caller_telegram_id=? AND candidate_student_id<>? AND status='approved')`,OWNER,ts,t,v.request_id,v.caller_telegram_id,sid,ts,t,sid,String(matched[0].name),t,sid,t,sid,v.caller_telegram_id,t,v.caller_telegram_id,sid),
   stmt(c.env.DB,`${eligibleCode} AND NOT EXISTS(SELECT 1 FROM academy_telegram_links WHERE tenant_id=? AND (student_id=? OR telegram_id=?))`,t,sid,t,sid,v.caller_telegram_id)
  ]);
  const code=String((lookup.results[0] as {code?:string}|undefined)?.code||"");
  if(!approved.meta.changes||!(/^[A-Z][0-9]{5}$/.test(code))){await outcome(c,t,event,"unavailable_or_replayed");return c.json(generic);}
  await outcome(c,t,event,"released_approved",sid,v.request_id);
  return c.json({status:"released",login_code:code,caller_telegram_id:v.caller_telegram_id,delivery_event:event});
 });
 router.post("/recover/delivery",async c=>{
  const t=enabled(c),v=await body(c,z.object({delivery_event:z.string().regex(/^(request|review):[0-9]{1,18}$/),telegram_id:telegram,delivered:z.boolean()}).strict());
  const ts=now();
  // Bind only on an authenticated, one-time successful delivery for this
  // exact approved request/caller; never resurrect a replay or replace a link.
  const [linked, recorded]=await c.env.DB.batch([
   stmt(c.env.DB,`INSERT OR IGNORE INTO academy_telegram_links(tenant_id,student_id,telegram_id,linked_at)
    SELECT r.tenant_id,r.candidate_student_id,r.caller_telegram_id,?
    FROM academy_recovery_audit a JOIN academy_recovery_requests r
      ON r.tenant_id=a.tenant_id AND r.request_id=a.request_id AND r.candidate_student_id=a.matched_student_id AND r.caller_telegram_id=a.caller_telegram_id
    JOIN students s ON s.tenant_id=r.tenant_id AND s.id=r.candidate_student_id
    JOIN tenants t ON t.id=s.tenant_id
    WHERE ?=1 AND a.tenant_id=? AND a.event_id=? AND a.caller_telegram_id=?
      AND a.outcome='released_approved' AND a.actor_telegram_id=? AND r.reviewed_by=? AND r.status='approved'
      AND r.reviewed_at IS NOT NULL AND r.reviewed_at<=r.expires_at AND r.expires_at>=?
      AND s.status='active' AND t.status='active'
      AND EXISTS(SELECT 1 FROM (${recoveryCodes}) rc WHERE rc.tenant_id=r.tenant_id AND rc.id=r.candidate_student_id)
      AND NOT EXISTS(SELECT 1 FROM academy_telegram_links x WHERE x.tenant_id=r.tenant_id AND (x.student_id=r.candidate_student_id OR x.telegram_id=r.caller_telegram_id))`,ts,v.delivered?1:0,t,v.delivery_event,v.telegram_id,OWNER,OWNER,ts),
   stmt(c.env.DB,"UPDATE academy_recovery_audit SET outcome=outcome||?,completed_at=? WHERE tenant_id=? AND event_id=? AND caller_telegram_id=? AND outcome IN ('released_linked','released_approved')",v.delivered?"_delivered":"_delivery_failed",ts,t,v.delivery_event,v.telegram_id)
  ]);
  return c.json({ok:!!recorded.meta.changes,linked:!!linked.meta.changes});
 });
 router.post("/recover/audit",async c=>{
  const t=enabled(c),v=await body(c,z.object({actor_telegram_id:telegram}).strict());if(v.actor_telegram_id!==OWNER)fail("Ruxsat yo‘q",403);
  const items=await rows(c.env.DB,"SELECT caller_telegram_id,matched_student_id,actor_telegram_id,request_id,created_at,completed_at,outcome FROM academy_recovery_audit WHERE tenant_id=? ORDER BY created_at DESC,event_id DESC LIMIT 20",t);
  return c.json({items});
 });
}
