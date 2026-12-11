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
async function currentNotice(env:Bindings,e:Event){
 if(e.kind==="tuition"){
  const r=await first<TuitionRecord>(env.DB,"SELECT * FROM parent_tuition WHERE id=? AND tenant_id=? AND student_id=?",e.source_id,e.tenant_id,e.student_id);
  if(!r||r.due_date!==e.due_date)return null;
  const v=tuitionView(r);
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
