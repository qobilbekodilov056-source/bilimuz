import { Hono } from "hono";
import { z } from "zod";
import { SignJWT,jwtVerify } from "jose";
import { body,digest,fail,first,id,now,rate,rows,scoped,stmt,token,turnstile,unb64 } from "./core";
import type { AppEnv,Ctx } from "./types";
import { guardStudentLookup,invalidStudentLookup } from "./student-security";
import { normalizeParentPhone,parentNameMatches,PARENT_ACCESS_SECONDS,PARENT_REFRESH_EXPIRES_AT } from "./parent-policy";

import { listTuition,saveTuition,tuitionInput,tuitionMonth,tashkentDate,bulkTuitionInput,bulkSetTuition } from "./parent-tuition";
import { groupLadder } from "./student-ladder";
import {ruleInput,saveRule,listRules,receiveInput,receiveTuition,generateMonthlyTuition} from "./tuition-automation";
import {chatReady,firebase} from "./chat-firebase";
import {proof,readMessage,type Message} from "./chat";
import {channels,channelInput,modeInput,parentRooms} from "./parent-room-policy";
import {settings} from "./core";
import {parentInbox,queueChatNotice} from "./parent-notifications";

export const parentApp=new Hono<AppEnv>();
export const parentTeacher=new Hono<AppEnv>();
const ID=z.string().min(1).max(120);
const NAME=z.string().trim().min(2).max(120);
const PHONE=z.string().min(9).max(40);
const REFRESH=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const LOGIN_ERROR="O‘quvchi kodi yoki F.I.Sh. mos kelmadi";
const AUDIENCE="bilimuz-parent-app";
type Contact={id:string;tenant_id:string;student_id:string;phone_hash:string;phone_last4:string};
type Device={id:string;tenant_id:string;parent_id:string;generation:number;expires_at:number;display_name:string;phone_last4:string};

function secret(value:string|undefined){
  if(!value)fail("Ota-ona xizmati hali sozlanmagan",503);
  let bytes:Uint8Array;
  try{bytes=unb64(value);}catch{fail("Ota-ona xizmati hali sozlanmagan",503);}
  if(bytes.byteLength!==32)fail("Ota-ona xizmati hali sozlanmagan",503);
  return bytes;
}
const sessionKey=(c:Ctx)=>secret(c.env.PARENT_SESSION_HMAC_KEY);
// All mobile mutations use the existing first-party Origin / X-Requested-With gate.
// Parent authentication never accepts cookies or a raw student code.
parentApp.use("*",async(c,next)=>{
  if(c.env.PARENT_APP_ENABLED!=="true")fail("Ota-ona ilovasi hali ishga tushirilmagan",503);
  if(c.req.header("cookie"))fail("Mobil ota-ona sessiyasi talab qilinadi",403);
  c.header("Cache-Control","no-store");
  await next();
});
const normalizedCode=(v:string)=>v.trim().toUpperCase().replace(/[\s-]+/g,"");
const contactLive="pc.revoked_at IS NULL AND s.status='active' AND t.status='active'";
const activeLink="EXISTS(SELECT 1 FROM parent_student_links l JOIN parent_contacts pc ON pc.tenant_id=l.tenant_id AND pc.id=l.contact_id AND pc.student_id=l.student_id AND pc.phone_hash=l.phone_hash JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=l.tenant_id WHERE l.tenant_id=d.tenant_id AND l.parent_id=d.parent_id AND l.revoked_at IS NULL AND "+contactLive+")";
const deviceSelect="SELECT d.id,d.tenant_id,d.parent_id,d.generation,d.expires_at,p.display_name,p.phone_last4 FROM parent_devices d JOIN parent_accounts p ON p.tenant_id=d.tenant_id AND p.id=d.parent_id WHERE d.revoked_at IS NULL AND d.expires_at>? AND p.status='active' AND "+activeLink;

async function issue(c:Ctx,d:Device,refresh:string){
  const issued=now(),expires=Math.min(d.expires_at,issued+PARENT_ACCESS_SECONDS);
  const access=await new SignJWT({tenant:d.tenant_id,device:d.id,generation:d.generation})
    .setProtectedHeader({alg:"HS256"}).setIssuer(AUDIENCE).setAudience(AUDIENCE)
    .setSubject(d.parent_id).setIssuedAt(issued).setExpirationTime(expires).sign(sessionKey(c));
  return {access_token:access,refresh_token:refresh,device_id:d.id,expires_at:expires,refresh_expires_at:d.expires_at,
    parent:{id:d.parent_id,name:d.display_name,phone_last4:d.phone_last4}};
}
export async function parentSession(c:Ctx):Promise<Device>{
  const raw=c.req.header("authorization")||"";
  if(!raw.startsWith("Bearer ")||raw.length>2048)fail("Ota-ona sessiyasi tasdiqlanmadi",401);
  let p;
  try{p=(await jwtVerify(raw.slice(7),sessionKey(c),{algorithms:["HS256"],issuer:AUDIENCE,audience:AUDIENCE,requiredClaims:["sub","iat","exp"]})).payload;}
  catch{fail("Ota-ona sessiyasi tasdiqlanmadi",401);}
  if(typeof p.sub!=="string"||typeof p.tenant!=="string"||typeof p.device!=="string"||typeof p.generation!=="number")fail("Ota-ona sessiyasi tasdiqlanmadi",401);
  const d=await first<Device>(c.env.DB,deviceSelect+" AND d.id=? AND d.tenant_id=? AND d.parent_id=? AND d.generation=?",now(),p.device,p.tenant,p.sub,p.generation);
  if(!d)fail("Ota-ona sessiyasi tasdiqlanmadi",401);
  await rate(c,"parent-session",120,60,d.id);
  return d;
}
// Teacher routes are mounted inside the existing authenticated, owner-only write middleware.
parentTeacher.get("/overview",async c=>{
 const tenant=c.get("principal").tenantId;
 if(!tenant)fail("O‘qituvchi sessiyasi talab qilinadi",403);
 c.header("Cache-Control","no-store");
 const offset=z.coerce.number().int().min(0).max(1000000).parse(c.req.query("offset")||"0");
 const today=tashkentDate(),month=tuitionMonth.parse(c.req.query("month")||today.slice(0,7));
 const cte=`WITH roster AS (
 SELECT s.id,s.name,s.group_id,g.name group_name,
 (SELECT COUNT(DISTINCT l.parent_id) FROM parent_student_links l
 JOIN parent_contacts pc ON pc.tenant_id=l.tenant_id AND pc.id=l.contact_id AND pc.student_id=l.student_id AND pc.phone_hash=l.phone_hash
 JOIN parent_accounts p ON p.tenant_id=l.tenant_id AND p.id=l.parent_id
 WHERE l.tenant_id=s.tenant_id AND l.student_id=s.id AND l.revoked_at IS NULL AND pc.revoked_at IS NULL AND p.status='active') parent_count,
 COALESCE(pt.amount_uzs,0) amount_uzs,COALESCE(pt.discount_uzs,0) discount_uzs,COALESCE(pt.paid_uzs,0) paid_uzs,COALESCE(pt.exempt,0) exempt,COALESCE(pt.revision,0) revision,
 CASE WHEN pt.id IS NULL THEN 'unset' WHEN pt.exempt=1 THEN 'exempt'
 WHEN pt.amount_uzs-pt.discount_uzs-pt.paid_uzs<=0 THEN 'paid'
 WHEN pt.due_date<? THEN 'overdue' WHEN pt.paid_uzs>0 THEN 'partial' ELSE 'unpaid' END tuition_status,
 CASE WHEN pt.id IS NULL OR pt.exempt=1 THEN 0 ELSE MAX(0,pt.amount_uzs-pt.discount_uzs-pt.paid_uzs) END balance_uzs
 FROM students s JOIN tenants t ON t.id=s.tenant_id AND t.status='active'
 LEFT JOIN groups g ON g.tenant_id=s.tenant_id AND g.id=s.group_id
 LEFT JOIN parent_tuition pt ON pt.tenant_id=s.tenant_id AND pt.student_id=s.id AND pt.billing_month=?
 WHERE s.tenant_id=? AND s.status='active') `;
 const summary=await first(c.env.DB,cte+"SELECT COALESCE(SUM(amount_uzs),0) gross_uzs,COALESCE(SUM(CASE WHEN exempt=1 THEN amount_uzs ELSE discount_uzs END),0) discounts_uzs,COALESCE(SUM(paid_uzs),0) collected_uzs,COALESCE(SUM(balance_uzs),0) outstanding_uzs,COUNT(*) total,COALESCE(SUM(parent_count>0),0) linked,COALESCE(SUM(parent_count=0),0) unlinked,COALESCE(SUM(tuition_status IN ('unpaid','partial')),0) pending,COALESCE(SUM(tuition_status='overdue'),0) overdue,COALESCE(SUM(tuition_status='exempt'),0) exempt FROM roster",today,month,tenant);
 const items=await rows(c.env.DB,cte+"SELECT * FROM roster ORDER BY name,id LIMIT 50 OFFSET ?",today,month,tenant,offset);
 return c.json({summary,items,month,offset,limit:50});
});
parentTeacher.get("/students/:id/contacts",async c=>{
  const s=await scoped(c,"students",ID.parse(c.req.param("id")));
  const items=await rows(c.env.DB,"SELECT id,phone_last4,created_at,revoked_at FROM parent_contacts WHERE tenant_id=? AND student_id=? ORDER BY created_at DESC",s.tenant_id,s.id);
  return c.json({items});
});
parentTeacher.post("/students/:id/contacts/:contact/revoke",async c=>{
  const s=await scoped(c,"students",ID.parse(c.req.param("id")));
  await body(c,z.object({}).strict());
  const cid=ID.parse(c.req.param("contact")),ts=now();
  const contact=await first<Contact>(c.env.DB,"SELECT id,tenant_id,student_id,phone_hash,phone_last4 FROM parent_contacts WHERE id=? AND tenant_id=? AND student_id=?",cid,s.tenant_id,s.id);
  if(!contact)fail("Kontakt topilmadi",404);
  await c.env.DB.batch([
    stmt(c.env.DB,"UPDATE parent_contacts SET revoked_at=COALESCE(revoked_at,?) WHERE id=? AND tenant_id=? AND student_id=?",ts,cid,s.tenant_id,s.id),
    stmt(c.env.DB,"UPDATE parent_student_links SET revoked_at=COALESCE(revoked_at,?) WHERE contact_id=? AND tenant_id=? AND student_id=?",ts,cid,s.tenant_id,s.id),
    stmt(c.env.DB,"UPDATE parent_registration_challenges SET consumed_at=COALESCE(consumed_at,?) WHERE contact_id=? AND tenant_id=?",ts,cid,s.tenant_id),
    stmt(c.env.DB,"UPDATE parent_devices SET revoked_at=COALESCE(revoked_at,?) WHERE tenant_id=? AND parent_id IN (SELECT parent_id FROM parent_student_links WHERE tenant_id=? AND contact_id=?)",ts,s.tenant_id,s.tenant_id,cid),
  ]);
  return c.json({ok:true});
});
// The student's existing code and normalized name are the only enrollment credentials.
// A supplied phone is unverified contact information, never an account lookup key.
// A fresh device enrollment creates an independent parent identity; an existing
// authenticated parent may explicitly link another child in the same tenant.
parentApp.post("/registration/start",async c=>{
  await rate(c,"parent-registration",10,600);
  const input=await body(c,z.object({student_code:z.string().max(64),student_name:NAME,parent_name:NAME,phone:PHONE,consent:z.literal(true),turnstile_token:z.string().min(1).max(2048)}).strict());
  await turnstile(c,input.turnstile_token,"parent-registration");
  await guardStudentLookup(c);
  const code=normalizedCode(input.student_code),phone=normalizeParentPhone(input.phone);
  if(!phone)fail("Telefon raqamini tekshiring",422);
  if(!(/^[A-Z0-9]{6}$/.test(code)||/^[A-F0-9]{32}$/.test(code))){await invalidStudentLookup(c);fail(LOGIN_ERROR,401);}
  const candidates=await rows<{id:string;tenant_id:string;name:string}>(c.env.DB,"SELECT s.id,s.tenant_id,s.name FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE UPPER(REPLACE(REPLACE(s.student_code,'-',''),' ',''))=? AND s.status='active' AND t.status='active' LIMIT 2",code);
  if(candidates.length!==1||!parentNameMatches(candidates[0].name,input.student_name)){await invalidStudentLookup(c);fail(LOGIN_ERROR,401);}
  const s=candidates[0],ts=now();
  sessionKey(c);
  await rate(c,"parent-registration-student",10,600,s.id);
  const existing=c.req.header("authorization")?await parentSession(c):null;
  if(existing&&existing.tenant_id!==s.tenant_id)fail(LOGIN_ERROR,401);
  const account=existing?await first<{id:string;phone_hash:string;phone_last4:string}>(c.env.DB,"SELECT id,phone_hash,phone_last4 FROM parent_accounts WHERE tenant_id=? AND id=? AND status='active'",s.tenant_id,existing.parent_id):null;
  if(existing&&!account)fail("Mobil sessiya tugagan. Qayta kiring.",401);
  const parentId=account?.id??id(),hash=account?.phone_hash??await digest(token()),last4=account?.phone_last4??phone.slice(-4);
  const contactId=id(),deviceId=id(),refresh=token(),refreshHash=await digest(refresh);
  const guard="EXISTS(SELECT 1 FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE s.id=? AND s.tenant_id=? AND s.name=? AND UPPER(REPLACE(REPLACE(s.student_code,'-',''),' ',''))=? AND s.status='active' AND t.status='active')";
  const guardArgs=[s.id,s.tenant_id,s.name,code];
  const accountGuard=existing?" AND EXISTS(SELECT 1 FROM parent_devices d JOIN parent_accounts p ON p.tenant_id=d.tenant_id AND p.id=d.parent_id WHERE d.id=? AND d.tenant_id=? AND d.parent_id=? AND d.generation=? AND d.revoked_at IS NULL AND d.expires_at>? AND p.status='active' AND "+activeLink+")":"";
  const accountArgs=existing?[existing.id,existing.tenant_id,existing.parent_id,existing.generation,ts]:[];
  const writes=[];
  if(!existing)writes.push(stmt(c.env.DB,"INSERT INTO parent_accounts(id,tenant_id,display_name,phone_hash,phone_last4,created_at,verified_at,phone_number) SELECT ?,?,?,?,?,?,0,? WHERE "+guard,parentId,s.tenant_id,input.parent_name,hash,last4,ts,phone,...guardArgs));
  writes.push(stmt(c.env.DB,"INSERT INTO parent_contacts(id,tenant_id,student_id,phone_hash,phone_last4,created_at) SELECT ?,?,?,?,?,? WHERE "+guard+accountGuard+" ON CONFLICT(tenant_id,student_id,phone_hash) DO NOTHING",contactId,s.tenant_id,s.id,hash,last4,ts,...guardArgs,...accountArgs));
  writes.push(stmt(c.env.DB,"INSERT INTO parent_student_links(tenant_id,parent_id,student_id,contact_id,phone_hash,linked_at,consent_at) SELECT pc.tenant_id,?,pc.student_id,pc.id,pc.phone_hash,?,? FROM parent_contacts pc WHERE pc.tenant_id=? AND pc.student_id=? AND pc.phone_hash=? AND pc.revoked_at IS NULL AND "+guard+accountGuard+" AND EXISTS(SELECT 1 FROM parent_accounts p WHERE p.tenant_id=pc.tenant_id AND p.id=? AND p.phone_hash=pc.phone_hash AND p.status='active') ON CONFLICT(tenant_id,parent_id,student_id) DO NOTHING",parentId,ts,ts,s.tenant_id,s.id,hash,...guardArgs,...accountArgs,parentId));
  if(!existing)writes.push(stmt(c.env.DB,"INSERT INTO parent_devices(id,tenant_id,parent_id,refresh_hash,created_at,last_seen_at,expires_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM parent_student_links l WHERE l.tenant_id=? AND l.parent_id=? AND l.student_id=? AND l.revoked_at IS NULL)",deviceId,s.tenant_id,parentId,refreshHash,ts,ts,PARENT_REFRESH_EXPIRES_AT,s.tenant_id,parentId,s.id));
  const result=await c.env.DB.batch(writes);
  if(existing){
    const linked=await first(c.env.DB,"SELECT l.student_id FROM parent_student_links l JOIN parent_contacts pc ON pc.tenant_id=l.tenant_id AND pc.id=l.contact_id AND pc.student_id=l.student_id AND pc.phone_hash=l.phone_hash JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=l.tenant_id WHERE l.tenant_id=? AND l.parent_id=? AND l.student_id=? AND l.revoked_at IS NULL AND "+contactLive,s.tenant_id,parentId,s.id);
    if(!linked)fail(LOGIN_ERROR,401);
    return c.json({ok:true});
  }
  if(result[result.length-1].meta.changes!==1)fail(LOGIN_ERROR,401);
  const d=await first<Device>(c.env.DB,deviceSelect+" AND d.id=?",now(),deviceId);
  if(!d)fail(LOGIN_ERROR,401);
  return c.json(await issue(c,d,refresh),201);
});
parentApp.post("/refresh",async c=>{
  await rate(c,"parent-refresh",30,60);
  const input=await body(c,z.object({device_id:ID,refresh_token:REFRESH}).strict());
  sessionKey(c);
  const ts=now(),hash=await digest(input.refresh_token),next=token(),nextHash=await digest(next);
  const r=await stmt(c.env.DB,"UPDATE parent_devices AS d SET refresh_hash=?,generation=generation+1,last_seen_at=?,expires_at=? WHERE d.id=? AND d.refresh_hash=? AND d.revoked_at IS NULL AND d.expires_at>? AND EXISTS(SELECT 1 FROM parent_accounts p WHERE p.id=d.parent_id AND p.tenant_id=d.tenant_id AND p.status='active') AND "+activeLink,nextHash,ts,PARENT_REFRESH_EXPIRES_AT,input.device_id,hash,ts).run();
  if(r.meta.changes!==1)fail("Mobil sessiya tugagan. Qayta kiring.",401);
  const d=await first<Device>(c.env.DB,deviceSelect+" AND d.id=? AND d.refresh_hash=?",now(),input.device_id,nextHash);
  if(!d)fail("Mobil sessiya tugagan. Qayta kiring.",401);
  return c.json(await issue(c,d,next));
});
parentApp.get("/profile",async c=>{
  const d=await parentSession(c);
  const children=await rows(c.env.DB,"SELECT s.id,s.name,s.group_id,g.name group_name FROM parent_student_links l JOIN parent_contacts pc ON pc.tenant_id=l.tenant_id AND pc.id=l.contact_id AND pc.student_id=l.student_id AND pc.phone_hash=l.phone_hash JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=l.tenant_id LEFT JOIN groups g ON g.tenant_id=s.tenant_id AND g.id=s.group_id WHERE l.tenant_id=? AND l.parent_id=? AND l.revoked_at IS NULL AND "+contactLive+" ORDER BY s.name",d.tenant_id,d.parent_id);
  const info=await first<{phone_number:string|null}>(c.env.DB,"SELECT phone_number FROM parent_accounts WHERE tenant_id=? AND id=?",d.tenant_id,d.parent_id);
  return c.json({parent:{id:d.parent_id,name:d.display_name,phone_last4:d.phone_last4,phone_number:info?.phone_number??null},children});
});
parentApp.post("/logout",async c=>{
  // Revoke using the current refresh credential even when access JWT has expired.
  await rate(c,"parent-logout",30,60);
  const input=await body(c,z.object({device_id:ID,refresh_token:REFRESH}).strict());
  await stmt(c.env.DB,"UPDATE parent_devices SET revoked_at=COALESCE(revoked_at,?) WHERE id=? AND refresh_hash=?",now(),input.device_id,await digest(input.refresh_token)).run();
  return c.json({ok:true});
});

parentTeacher.get("/tuition/automation",async c=>{
 const tenant=c.get("principal").tenantId;if(!tenant)fail("Workspace talab qilinadi",403);
 return c.json({items:await listRules(c,tenant)});
});
parentTeacher.put("/tuition/automation",async c=>{
 const tenant=c.get("principal").tenantId;if(!tenant)fail("Workspace talab qilinadi",403);
 await saveRule(c,tenant,await body(c,ruleInput));
 return c.json({ok:true});
});
parentTeacher.post("/tuition/automation/run",async c=>{
 const tenant=c.get("principal").tenantId;if(!tenant)fail("Workspace talab qilinadi",403);
 await rate(c,"tuition-automation-run",5,60,c.get("principal").userId);
 return c.json({changed:await generateMonthlyTuition(c.env,Date.now(),tenant)});
});
parentTeacher.post("/students/:id/tuition/:month/receive",async c=>{
 const s=await scoped(c,"students",ID.parse(c.req.param("id")));
 return c.json(await receiveTuition(c,s.tenant_id,s.id,tuitionMonth.parse(c.req.param("month")),await body(c,receiveInput)));
});
parentTeacher.get("/students/:id/tuition/:month/history",async c=>{
 const s=await scoped(c,"students",ID.parse(c.req.param("id")));
 return c.json({items:await rows(c.env.DB,"SELECT id,previous_paid_uzs,paid_uzs,revision,created_at FROM tuition_payment_audit WHERE tenant_id=? AND student_id=? AND billing_month=? ORDER BY revision DESC LIMIT 100",s.tenant_id,s.id,tuitionMonth.parse(c.req.param("month")))});
});
parentTeacher.post("/tuition/bulk",async c=>{
 const tenant=c.get("principal").tenantId;
 if(!tenant)fail("O‘qituvchi sessiyasi talab qilinadi",403);
 const d=await body(c,bulkTuitionInput);
 if(d.group_id)await scoped(c,"groups",d.group_id);
 await rate(c,"teacher-bulk-tuition",10,60,c.get("principal").userId);
 return c.json(await bulkSetTuition(c,tenant,d));
});
parentTeacher.get("/students/:id/tuition",async c=>{
 const s=await scoped(c,"students",ID.parse(c.req.param("id")));
 return c.json(await listTuition(c,s.tenant_id,s.id));
});
parentTeacher.put("/students/:id/tuition/:month",async c=>{
 const s=await scoped(c,"students",ID.parse(c.req.param("id")));
 return c.json(await saveTuition(c,s.tenant_id,s.id,tuitionMonth.parse(c.req.param("month")),await body(c,tuitionInput)));
});
parentApp.get("/children/:id/tuition",async c=>{
 const d=await parentSession(c),sid=ID.parse(c.req.param("id"));
 const s=await first(c.env.DB,"SELECT s.id FROM parent_student_links l JOIN parent_contacts pc ON pc.tenant_id=l.tenant_id AND pc.id=l.contact_id AND pc.student_id=l.student_id AND pc.phone_hash=l.phone_hash JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=l.tenant_id WHERE l.tenant_id=? AND l.parent_id=? AND l.student_id=? AND l.revoked_at IS NULL AND "+contactLive,d.tenant_id,d.parent_id,sid);
 if(!s)fail("Farzand ma’lumoti topilmadi",404);
 return c.json(await listTuition(c,d.tenant_id,sid));
});

async function linkedChild(c:Ctx){
 const d=await parentSession(c),sid=ID.parse(c.req.param("id"));
 const s=await first<{id:string;tenant_id:string;group_id:string|null;name:string;group_name:string|null}>(c.env.DB,"SELECT s.id,s.tenant_id,s.group_id,s.name,g.name group_name FROM parent_student_links l JOIN parent_contacts pc ON pc.tenant_id=l.tenant_id AND pc.id=l.contact_id AND pc.student_id=l.student_id AND pc.phone_hash=l.phone_hash JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=l.tenant_id LEFT JOIN groups g ON g.tenant_id=s.tenant_id AND g.id=s.group_id WHERE l.tenant_id=? AND l.parent_id=? AND l.student_id=? AND l.revoked_at IS NULL AND "+contactLive,d.tenant_id,d.parent_id,sid);
 if(!s)fail("Farzand ma’lumoti topilmadi",404);
 return s;
}
parentApp.get("/children/:id/overview",async c=>{
 const s=await linkedChild(c);
 const ladder=await groupLadder(c,s),mine=ladder.find(r=>r.id===s.id);
 // Expose only the child's own rank. No classmate identities or answers.
 const att=await rows(c.env.DB,"SELECT lesson_date,status FROM attendance_records WHERE tenant_id=? AND student_id=? ORDER BY lesson_date DESC LIMIT 200",s.tenant_id,s.id);
 const duels=await rows(c.env.DB,"SELECT subject,topic,completed_ms,CASE WHEN left_id=? THEN left_correct ELSE right_correct END correct_count,CASE WHEN left_id=? THEN left_submitted_ms-started_ms ELSE right_submitted_ms-started_ms END duration_ms,CASE WHEN outcome='draw' THEN 'draw' WHEN (left_id=? AND outcome='left') OR (right_id=? AND outcome='right') THEN 'win' ELSE 'loss' END outcome FROM student_duels WHERE tenant_id=? AND (left_id=? OR right_id=?) AND status='completed' ORDER BY completed_ms DESC LIMIT 100",s.id,s.id,s.id,s.id,s.tenant_id,s.id,s.id);
 return c.json({student:{id:s.id,name:s.name,group_name:s.group_name},ranking:mine?{xp:mine.xp,rank:mine.rank,rank_end:mine.rankEnd,champion:mine.champion,pending:mine.pending,group_count:ladder.length}:null,attendance:att,duels});
});
parentApp.get("/children/:id/results",async c=>{
 const s=await linkedChild(c);
 const formal=await rows(c.env.DB,"SELECT a.id,c.title,a.score,a.max_score,a.percentage,a.correct_count,a.incorrect_count,a.unanswered_count,a.submitted_at,MAX(0,a.submitted_at-a.started_at) duration_seconds,'test' kind FROM attempts a JOIN cards c ON c.tenant_id=a.tenant_id AND c.id=a.card_id WHERE a.tenant_id=? AND a.student_id=? AND a.status='submitted' AND CASE WHEN json_valid(c.settings_json) THEN json_extract(c.settings_json,'$.show_results')=1 ELSE 0 END ORDER BY a.submitted_at DESC LIMIT 200",s.tenant_id,s.id);
 const practice=await rows(c.env.DB,"SELECT id,card_title title,score,max_score,percentage,correct_count,incorrect_count,unanswered_count,submitted_at,duration_seconds,'practice' kind FROM student_practice_results WHERE tenant_id=? AND student_id=? ORDER BY submitted_at DESC LIMIT 200",s.tenant_id,s.id);
 // Older archived results may not preserve the original visibility policy; fail closed.
 const items=[...formal,...practice].sort((a,b)=>Number(b.submitted_at)-Number(a.submitted_at)).slice(0,300);
 return c.json({items});
});
parentApp.get("/children/:id/assignments",async c=>{
 const s=await linkedChild(c);
 const items=await rows(c.env.DB,"SELECT a.id,a.title,a.description,a.kind,a.status,a.due_at,a.max_score,sub.status submission_status,sub.score,sub.feedback,sub.submitted_at FROM assignments a LEFT JOIN assignment_submissions sub ON sub.tenant_id=a.tenant_id AND sub.assignment_id=a.id AND sub.student_id=? WHERE a.tenant_id=? AND a.status!='archived' AND (a.group_id IS NULL OR a.group_id=?) AND (a.target_student_id IS NULL OR a.target_student_id=?) ORDER BY a.created_at DESC LIMIT 100",s.id,s.tenant_id,s.group_id,s.id);
 return c.json({items});
});

// Teacher-owned group defaults and optional student override; absent policy is hidden.
for(const scope of ["groups","students"] as const){
 const table=scope==="groups"?"parent_group_chat_permissions":"parent_student_chat_permissions",column=scope==="groups"?"group_id":"student_id";
 parentTeacher.get("/"+scope+"/:id/chat-permissions",async c=>{
  const target=await scoped(c,scope,ID.parse(c.req.param("id")));
  const items=await rows(c.env.DB,"SELECT channel,mode FROM "+table+" WHERE tenant_id=? AND "+column+"=?",target.tenant_id,target.id);
  return c.json({items});
 });
 parentTeacher.put("/"+scope+"/:id/chat-permissions",async c=>{
  const target=await scoped(c,scope,ID.parse(c.req.param("id")));
  const data=await body(c,z.object({items:z.array(z.object({channel:channelInput,mode:modeInput.nullable()}).strict()).length(4)}).strict());
  if(new Set(data.items.map(x=>x.channel)).size!==channels.length)fail("Chat ruxsatlari noto‘g‘ri",422);
  await c.env.DB.batch(data.items.map(x=>x.mode===null?stmt(c.env.DB,"DELETE FROM "+table+" WHERE tenant_id=? AND "+column+"=? AND channel=?",target.tenant_id,target.id,x.channel):stmt(c.env.DB,"INSERT INTO "+table+"(tenant_id,"+column+",channel,mode,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(tenant_id,"+column+",channel) DO UPDATE SET mode=excluded.mode,updated_at=excluded.updated_at",target.tenant_id,target.id,x.channel,x.mode,now())));
  return c.json({ok:true});
 });
}
// A read-only, current-state feed. Stable IDs prevent duplicate cards. No new
// chat rooms or Firebase messages; private child data never enters a group.
async function childActivity(c:Ctx,s:Awaited<ReturnType<typeof linkedChild>>){
 const tasks=await rows<{id:string;title:string;due_at:number|null;max_score:number;created_at:number;submission_status:string|null;score:number|null;graded_at:number|null}>(c.env.DB,
 "SELECT a.id,a.title,a.due_at,a.max_score,a.created_at,sub.status submission_status,sub.score,sub.graded_at FROM assignments a LEFT JOIN assignment_submissions sub ON sub.tenant_id=a.tenant_id AND sub.assignment_id=a.id AND sub.student_id=? WHERE a.tenant_id=? AND a.status<>'archived' AND (a.group_id IS NULL OR a.group_id=?) AND (a.target_student_id IS NULL OR a.target_student_id=?) ORDER BY a.created_at DESC LIMIT 50",s.id,s.tenant_id,s.group_id,s.id);
 const results=await rows<{id:string;title:string;percentage:number;score:number;max_score:number;submitted_at:number}>(c.env.DB,
 "SELECT a.id,ca.title,a.percentage,a.score,a.max_score,a.submitted_at FROM attempts a JOIN cards ca ON ca.tenant_id=a.tenant_id AND ca.id=a.card_id WHERE a.tenant_id=? AND a.student_id=? AND a.status='submitted' AND CASE WHEN json_valid(ca.settings_json) THEN json_extract(ca.settings_json,'$.show_results')=1 ELSE 0 END ORDER BY a.submitted_at DESC LIMIT 30",s.tenant_id,s.id);
 const finance=await listTuition(c,s.tenant_id,s.id);
 const tuition=finance.items.slice(0,6);
 const items:{id:string;kind:"assignment"|"result"|"tuition";title:string;body:string;ts:number}[]=[];
 for(const a of tasks){
  const graded=a.submission_status==="graded";
  const due=a.due_at?new Date(a.due_at*1000+5*3600000).toISOString().slice(0,16).replace("T"," "):"Belgilanmagan";
  items.push({id:"assignment:"+a.id,kind:"assignment",title:graded?"Vazifa baholandi":"Vazifa",body:a.title+" · "+(graded?"Ball: "+a.score+"/"+a.max_score:"Muddat: "+due+" · Maksimal ball: "+a.max_score),ts:(graded&&a.graded_at?a.graded_at:a.created_at)*1000});
 }
 for(const a of results)items.push({id:"result:"+a.id,kind:"result",title:"Test natijasi",body:a.title+" · "+a.percentage+"% · "+a.score+"/"+a.max_score+" ball",ts:a.submitted_at*1000});
 for(const a of tuition)items.push({id:"tuition:"+a.id,kind:"tuition",title:a.exempt?"To‘lovdan ozod":a.status==="paid"?"To‘lov tasdiqlandi":a.status==="overdue"?"To‘lov muddati o‘tdi":"Oylik to‘lov",body:a.billing_month+" · "+(a.exempt?"Imtiyoz":a.status==="paid"?"To‘langan":"Qoldiq: "+a.balance_uzs+" so‘m · "+a.due_date),ts:a.updated_at*1000});
 for(const p of finance.prizes.slice(0,12))if(p.status==="pending"||p.status==="applied")items.push({id:"prize:"+p.card_id,kind:"tuition",title:"Test yutug‘i",body:p.card_title+" · "+p.percent+"% · "+p.billing_month+" oyi"+(p.status==="applied"?" · "+p.applied_uzs+" so‘m qo‘llandi":""),ts:Number(p.decided_at)*1000});
 return items.sort((a,b)=>a.ts-b.ts||a.id.localeCompare(b.id)).slice(-80);
}
parentApp.get("/children/:id/activity",async c=>{
 const s=await linkedChild(c);
 return c.json({items:await childActivity(c,s)});
});
parentApp.get("/children/:id/chat",async c=>{
 const s=await linkedChild(c);
 if(!chatReady(c.env,await settings(c.env)))return c.json({enabled:false,rooms:[]});
 return c.json({enabled:true,rooms:await parentRooms(c.env,s.tenant_id,s.id,s.group_id)});
});
async function parentChatAccess(c:Ctx){
 const s=await linkedChild(c),d=await parentSession(c);
 if(!chatReady(c.env,await settings(c.env)))fail("Chat vaqtincha ishlamayapti",503);
 const room=(await parentRooms(c.env,s.tenant_id,s.id,s.group_id)).find(r=>r.id===c.req.param("room"));
 if(!room)fail("Chat guruhi topilmadi",404);
 return {d,room,s};
}
parentApp.get("/children/:id/chat/:room",async c=>{
 const {room,d,s}=await parentChatAccess(c);
 const raw=await firebase(c.env,["rooms",room.id,"messages"],"GET",undefined,{orderBy:'"$key"',limitToLast:"100"});
 const items=[];
 for(const [mid,value] of Object.entries(raw&&typeof raw==="object"?raw:{})){
  if(!/^[A-Za-z0-9_-]{1,120}$/.test(mid))continue;
  const m=await readMessage(c,room.id,mid,value);
  if(!m)continue;
  if((room.mode==="announcements"||room.channel==="announcements")&&!(m.verified&&m.senderRole==="teacher"&&m.announcement===true))continue;
  items.push({id:mid,senderName:m.senderName,senderRole:m.senderRole,senderBadge:m.senderBadge,text:m.text,ts:m.ts,mine:m.verified&&m.senderId==="par_"+d.parent_id});
 }
 const activities=room.channel==="teacher_direct"&&(room.mode==="read"||room.mode==="write")?await childActivity(c,s):[];
 return c.json({items:items.sort((a,b)=>a.ts-b.ts),canWrite:room.canWrite,activities});
});
parentApp.post("/children/:id/chat/:room",async c=>{
 const {room,d}=await parentChatAccess(c);
 if(!room.canWrite)fail("Xabar yuborishga ruxsat yo‘q",403);
 const input=await body(c,z.object({text:z.string().trim().min(1).max(1000)}).strict());
 await rate(c,"parent-chat-send",15,60,d.id);
 const senderId="par_"+d.parent_id;
 const mute=await firebase(c.env,["rooms",room.id,"mutes",senderId]);
 if(typeof mute==="number"&&mute>Date.now())fail("Xabar yuborish vaqtincha cheklangan",403);
 const ts=Date.now(),mid=String(ts).padStart(13,"0")+"_"+id();
 const m:Message={senderId,senderName:d.display_name,senderRole:"parent",senderBadge:"Ota-ona",text:input.text,ts,replyTo:null};
 await firebase(c.env,["rooms",room.id,"messages",mid],"PUT",{...m,proof:await proof(c,room.id,mid,m)});
 c.executionCtx.waitUntil(queueChatNotice(c.env,d.tenant_id,room.id,mid,false,d.parent_id).catch(()=>console.warn("PARENT_CHAT_NOTICE_FAILED")));
 return c.json({ok:true,id:mid},201);
});

parentApp.post("/devices/push",async c=>{
 const d=await parentSession(c);
 const input=await body(c,z.object({token:z.string().min(20).max(4096).regex(/^[A-Za-z0-9_:-]+$/).nullable()}).strict());
 if(input.token===null){await stmt(c.env.DB,"DELETE FROM parent_push_tokens WHERE device_id=?",d.id).run();return c.json({ok:true});}
 if(c.env.PARENT_PUSH_ENABLED!=="true")return c.json({ok:false,enabled:false});
 await c.env.DB.batch([
  stmt(c.env.DB,"DELETE FROM parent_push_tokens WHERE fcm_token=? AND device_id<>?",input.token,d.id),
  stmt(c.env.DB,"INSERT INTO parent_push_tokens(device_id,fcm_token,updated_at) VALUES(?,?,?) ON CONFLICT(device_id) DO UPDATE SET fcm_token=excluded.fcm_token,updated_at=excluded.updated_at",d.id,input.token,now())
 ]);
 return c.json({ok:true,enabled:true});
});
parentApp.get("/children/:id/notifications",async c=>{
 const s=await linkedChild(c),d=await parentSession(c);
 return c.json({items:await parentInbox(c.env,s.tenant_id,s.id,d.parent_id)});
});
