import {digest,first,now,rows,stmt,settings} from "./core";
import {chatReady} from "./chat-firebase";
import {hasTeacherFeature} from "./plan-engine";
import type {Bindings} from "./types";
import {parentRooms,parentRoomId,channels} from "./parent-room-policy";
import type {ParentChannel,ParentChatMode} from "./parent-policy";
import {sendParentPush} from "./parent-fcm";
import {tashkentDate,tuitionView,type TuitionRecord} from "./parent-tuition";
type Event={id:string;tenant_id:string;student_id:string;kind:"tuition"|"chat";source_id:string;stage:string;due_date:string;room_id:string;announcement:number;actor_parent:string;created_at:number;expires_at:number};
const live="l.revoked_at IS NULL AND pc.revoked_at IS NULL AND s.status='active' AND t.status='active' AND p.status='active'";
const joins="parent_student_links l JOIN parent_contacts pc ON pc.tenant_id=l.tenant_id AND pc.id=l.contact_id AND pc.student_id=l.student_id AND pc.phone_hash=l.phone_hash JOIN parent_accounts p ON p.tenant_id=l.tenant_id AND p.id=l.parent_id JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=l.tenant_id";
export async function queueChatNotice(env:Bindings,tenant:string,room:string,mid:string,announcement:boolean,actorParent=""){
 if(env.PARENT_APP_ENABLED!=="true")return;
 if(!chatReady(env,await settings(env))||!await hasTeacherFeature(env.DB,tenant,"group_chat"))return;
 const candidates=await rows<{id:string;group_id:string|null;channel:ParentChannel;mode:ParentChatMode}>(env.DB,`WITH linked AS (SELECT DISTINCT s.id,s.group_id FROM ${joins} WHERE l.tenant_id=? AND ${live}), ch(channel) AS (VALUES ('group'),('announcements'),('parents'),('teacher_direct'))
 SELECT s.id,s.group_id,ch.channel,COALESCE(i.mode,g.mode,'hidden') mode FROM linked s CROSS JOIN ch
 LEFT JOIN parent_student_chat_permissions i ON i.tenant_id=? AND i.student_id=s.id AND i.channel=ch.channel
 LEFT JOIN parent_group_chat_permissions g ON g.tenant_id=? AND g.group_id=s.group_id AND g.channel=ch.channel
 WHERE COALESCE(i.mode,g.mode,'hidden')<>'hidden'`,tenant,tenant,tenant);
 const ts=now(),writes=[];
 for(const s of candidates){
  if(!channels.includes(s.channel)||((s.mode==="announcements"||s.channel==="announcements")&&!announcement))continue;
  if(await parentRoomId(tenant,s.group_id,s.id,s.channel)!==room)continue;
  const event=await digest(JSON.stringify(["chat",tenant,s.id,room,mid]));
  writes.push(stmt(env.DB,"INSERT OR IGNORE INTO parent_notice_events(id,tenant_id,student_id,kind,source_id,room_id,announcement,actor_parent,created_at,expires_at) VALUES(?,?,?,'chat',?,?,?,?,?,?)",event,tenant,s.id,mid,room,announcement?1:0,actorParent,ts,ts+86400));
 }
 for(let i=0;i<writes.length;i+=50)await env.DB.batch(writes.slice(i,i+50));
}
export async function collectTuitionNotices(env:Bindings){
 const today=tashkentDate(),ts=now();
 const stage="CASE WHEN r.due_date<? THEN 'overdue' WHEN r.due_date=? THEN 'due_today' WHEN r.due_date=date(?,'+1 day') THEN 'due_tomorrow' ELSE 'due_soon' END";
 // The single SQL statement is idempotent; no paid or exempt rows produce events.
 await stmt(env.DB,`INSERT OR IGNORE INTO parent_notice_events(id,tenant_id,student_id,kind,source_id,stage,due_date,created_at,expires_at)
 SELECT 'tuition:'||q.id||':'||q.due_date||':'||q.stage,q.tenant_id,q.student_id,'tuition',q.id,q.stage,q.due_date,?,?
 FROM (SELECT r.id,r.tenant_id,r.student_id,r.due_date,${stage} AS stage FROM parent_tuition r
 JOIN students s ON s.tenant_id=r.tenant_id AND s.id=r.student_id JOIN tenants t ON t.id=r.tenant_id
 WHERE r.exempt=0 AND r.paid_uzs<r.amount_uzs-r.discount_uzs AND r.due_date<=date(?,'+3 day') AND s.status='active' AND t.status='active') q
 WHERE NOT EXISTS(SELECT 1 FROM parent_notice_events n WHERE n.id='tuition:'||q.id||':'||q.due_date||':'||q.stage)
 ORDER BY q.due_date DESC LIMIT 200`,ts,ts+3*86400,today,today,today,today).run();
}
export async function collectFinancialNotices(env:Bindings){
 const since=now()-3*86400;
 await env.DB.batch([
  stmt(env.DB,`INSERT OR IGNORE INTO parent_notice_events(id,tenant_id,student_id,kind,source_id,stage,created_at,expires_at)
  SELECT 'invoice:'||r.id,r.tenant_id,r.student_id,'tuition',r.id,'invoice_created',r.created_at,r.created_at+3*86400
  FROM parent_tuition r JOIN students s ON s.tenant_id=r.tenant_id AND s.id=r.student_id JOIN tenants t ON t.id=r.tenant_id
  WHERE r.created_at>? AND r.exempt=0 AND r.amount_uzs>0 AND s.status='active' AND t.status='active'
  AND NOT EXISTS(SELECT 1 FROM parent_notice_events n WHERE n.id='invoice:'||r.id)
  ORDER BY r.created_at LIMIT 200`,since),
  stmt(env.DB,`INSERT OR IGNORE INTO parent_notice_events(id,tenant_id,student_id,kind,source_id,stage,created_at,expires_at)
  SELECT 'payment:'||a.id,a.tenant_id,a.student_id,'tuition',a.id,'payment_recorded',a.created_at,a.created_at+3*86400
  FROM tuition_payment_audit a JOIN students s ON s.tenant_id=a.tenant_id AND s.id=a.student_id JOIN tenants t ON t.id=a.tenant_id
  WHERE a.created_at>? AND s.status='active' AND t.status='active'
  AND NOT EXISTS(SELECT 1 FROM parent_notice_events n WHERE n.id='payment:'||a.id)
  ORDER BY a.created_at LIMIT 200`,since),
  stmt(env.DB,`INSERT OR IGNORE INTO parent_notice_events(id,tenant_id,student_id,kind,source_id,stage,created_at,expires_at)
  SELECT 'prize:'||p.card_id,p.tenant_id,p.student_id,'tuition',p.card_id,'prize_won',p.approved_at,p.approved_at+3*86400
  FROM tuition_prizes p JOIN students s ON s.tenant_id=p.tenant_id AND s.id=p.student_id JOIN tenants t ON t.id=p.tenant_id
  WHERE p.approved_at>? AND p.status IN ('pending','applied') AND s.status='active' AND t.status='active'
  AND NOT EXISTS(SELECT 1 FROM parent_notice_events n WHERE n.id='prize:'||p.card_id)
  ORDER BY p.approved_at LIMIT 200`,since),
 ]);
}
async function currentNotice(env:Bindings,e:Event){
 if(e.kind==="tuition"){
  if(e.stage==="prize_won"){
   const p=await first<{card_title:string;percent:number;billing_month:string;status:string}>(env.DB,"SELECT card_title,percent,billing_month,status FROM tuition_prizes WHERE tenant_id=? AND student_id=? AND card_id=? AND approved_at IS NOT NULL",e.tenant_id,e.student_id,e.source_id);
   if(!p||!["pending","applied"].includes(p.status))return null;
   return {id:e.id,kind:e.kind,title:"Testdan "+p.percent+"% chegirma yutildi!",body:p.card_title+" · "+p.billing_month+" oyi uchun",created_at:e.created_at};
  }
  if(e.stage==="payment_recorded"){
   const a=await first<{billing_month:string;previous_paid_uzs:number;paid_uzs:number;balance_uzs:number}>(env.DB,`SELECT a.billing_month,a.previous_paid_uzs,a.paid_uzs,MAX(0,r.amount_uzs-r.discount_uzs-r.paid_uzs) balance_uzs FROM tuition_payment_audit a JOIN parent_tuition r ON r.tenant_id=a.tenant_id AND r.student_id=a.student_id AND r.billing_month=a.billing_month WHERE a.id=? AND a.tenant_id=? AND a.student_id=? AND a.revision=(SELECT MAX(x.revision) FROM tuition_payment_audit x WHERE x.tenant_id=a.tenant_id AND x.student_id=a.student_id AND x.billing_month=a.billing_month)`,e.source_id,e.tenant_id,e.student_id);
   if(!a)return null;
   const delta=a.paid_uzs-a.previous_paid_uzs;
   return {id:e.id,kind:e.kind,title:delta<0?"To‘lov qaydi tuzatildi":a.balance_uzs===0?"Oylik to‘lov tasdiqlandi":"Qisman to‘lov qabul qilindi",body:a.billing_month+" · Jami to‘langan: "+a.paid_uzs+" so‘m · Qoldiq: "+a.balance_uzs+" so‘m",created_at:e.created_at};
  }
  const r=await first<TuitionRecord>(env.DB,"SELECT * FROM parent_tuition WHERE id=? AND tenant_id=? AND student_id=?",e.source_id,e.tenant_id,e.student_id);
  if(!r)return null;
  const v=tuitionView(r);
  if(e.stage==="invoice_created")return v.balance_uzs>0?{id:e.id,kind:e.kind,title:"Yangi oylik to‘lov hisoblandi",body:v.billing_month+" · Qoldiq: "+v.balance_uzs+" so‘m · "+v.due_date,created_at:e.created_at}:null;
  if(r.due_date!==e.due_date)return null;
  if(!v.reminder||v.reminder.stage!==e.stage)return null;
  return {id:e.id,kind:e.kind,title:v.reminder.title,body:"Qolgan to‘lov: "+v.balance_uzs+" so‘m · "+v.due_date,created_at:e.created_at};
 }
 if(!chatReady(env,await settings(env)))return null;
 const s=await first<{group_id:string|null}>(env.DB,"SELECT group_id FROM students WHERE id=? AND tenant_id=? AND status='active'",e.student_id,e.tenant_id);
 if(!s)return null;
 const room=(await parentRooms(env,e.tenant_id,e.student_id,s.group_id)).find(r=>r.id===e.room_id);
 if(!room||((room.mode==="announcements"||room.channel==="announcements")&&!e.announcement))return null;
 return {id:e.id,kind:e.kind,title:"Yangi chat xabari",body:room.title,created_at:e.created_at};
}
export async function parentInbox(env:Bindings,tenant:string,student:string,parent:string){
 const events=await rows<Event>(env.DB,"SELECT * FROM parent_notice_events WHERE tenant_id=? AND student_id=? AND expires_at>? AND actor_parent<>? ORDER BY created_at DESC LIMIT 100",tenant,student,now(),parent);
 const items=[];
 for(const e of events){const item=await currentNotice(env,e);if(item)items.push(item);}
 return items;
}
export async function runParentNotifications(env:Bindings){
 if(env.PARENT_APP_ENABLED!=="true")return;
 await collectTuitionNotices(env);
 await collectFinancialNotices(env);
 if(env.PARENT_PUSH_ENABLED!=="true")return;
 const ts=now();
 await stmt(env.DB,`INSERT OR IGNORE INTO parent_notice_deliveries(event_id,device_id,next_at)
 SELECT e.id,d.id,? FROM parent_notice_events e JOIN parent_student_links l ON l.tenant_id=e.tenant_id AND l.student_id=e.student_id
 JOIN parent_contacts pc ON pc.tenant_id=l.tenant_id AND pc.id=l.contact_id AND pc.student_id=l.student_id AND pc.phone_hash=l.phone_hash
 JOIN parent_accounts p ON p.tenant_id=l.tenant_id AND p.id=l.parent_id JOIN students s ON s.tenant_id=l.tenant_id AND s.id=l.student_id JOIN tenants t ON t.id=l.tenant_id
 JOIN parent_devices d ON d.tenant_id=p.tenant_id AND d.parent_id=p.id JOIN parent_push_tokens k ON k.device_id=d.id
 WHERE e.expires_at>? AND e.actor_parent<>p.id AND ${live} AND d.revoked_at IS NULL AND d.expires_at>?
 AND NOT EXISTS(SELECT 1 FROM parent_notice_deliveries x WHERE x.event_id=e.id AND x.device_id=d.id)
 ORDER BY e.created_at LIMIT 200`,ts,ts,ts).run();
 const jobs=await rows<Event&{device_id:string;attempts:number}>(env.DB,"SELECT e.*,x.device_id,x.attempts FROM parent_notice_deliveries x JOIN parent_notice_events e ON e.id=x.event_id WHERE x.state='pending' AND x.next_at<=? AND e.expires_at>? ORDER BY x.next_at LIMIT 20",ts,ts);
 for(const e of jobs){
  const claim=await stmt(env.DB,"UPDATE parent_notice_deliveries SET attempts=attempts+1,next_at=? WHERE event_id=? AND device_id=? AND state='pending' AND next_at<=? AND attempts=?",ts+300,e.id,e.device_id,ts,e.attempts).run();
  if(claim.meta.changes!==1)continue;
  const finish=(state:string)=>stmt(env.DB,"UPDATE parent_notice_deliveries SET state=?,accepted_at=? WHERE event_id=? AND device_id=? AND attempts=?",state,state==="sent"?now():null,e.id,e.device_id,e.attempts+1).run();
  if(!await currentNotice(env,e)){await finish("cancelled");continue;}
  const target=await first<{fcm_token:string}>(env.DB,"SELECT k.fcm_token FROM "+joins+" JOIN parent_devices d ON d.tenant_id=p.tenant_id AND d.parent_id=p.id JOIN parent_push_tokens k ON k.device_id=d.id WHERE l.tenant_id=? AND l.student_id=? AND d.id=? AND p.id<>? AND "+live+" AND d.revoked_at IS NULL AND d.expires_at>?",e.tenant_id,e.student_id,e.device_id,e.actor_parent,now());
  if(!target){await finish("cancelled");continue;}
  const result=await sendParentPush(env,target.fcm_token,e.device_id,e.id);
  if(result==="sent")await finish("sent");
  else if(result==="invalid"){
   await stmt(env.DB,"DELETE FROM parent_push_tokens WHERE device_id=? AND fcm_token=?",e.device_id,target.fcm_token).run();await finish("cancelled");
  }else if(e.attempts>=5)await finish("cancelled");
  else await stmt(env.DB,"UPDATE parent_notice_deliveries SET next_at=? WHERE event_id=? AND device_id=? AND attempts=?",now()+Math.min(3600,60*2**(e.attempts+1)),e.id,e.device_id,e.attempts+1).run();
 }
}
