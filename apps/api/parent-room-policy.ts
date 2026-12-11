import {z} from "zod";
import {digest,first,rows} from "./core";
import type {Bindings} from "./types";
import {hasTeacherFeature} from "./plan-engine";
import {parentChatMode,type ParentChannel,type ParentChatMode} from "./parent-policy";
export const channels=["group","announcements","parents","teacher_direct"] as const;
export const channelInput=z.enum(channels);
export const modeInput=z.enum(["hidden","read","announcements","write"]);
export const labels:Record<ParentChannel,string>={group:"Guruh chati",announcements:"E’lonlar",parents:"Ota-onalar chati",teacher_direct:"O‘qituvchi bilan chat"};
export async function parentRoomId(tenant:string,group:string|null,student:string,channel:ParentChannel){
 if(channel==="group")return group?"grp_"+(await digest(`bilimuz_chat_room_v1:${tenant}:${group}`)).slice(0,16):null;
 const target=channel==="teacher_direct"?student:group;
 return target?"pr_"+channel+"_"+(await digest(JSON.stringify([tenant,target,channel]))).slice(0,32):null;
}
export async function roomMode(env:Bindings,tenant:string,student:string,group:string|null,channel:ParentChannel):Promise<ParentChatMode>{
 const override=await first<{mode:ParentChatMode}>(env.DB,"SELECT mode FROM parent_student_chat_permissions WHERE tenant_id=? AND student_id=? AND channel=?",tenant,student,channel);
 const defaults=group?await first<{mode:ParentChatMode}>(env.DB,"SELECT mode FROM parent_group_chat_permissions WHERE tenant_id=? AND group_id=? AND channel=?",tenant,group,channel):null;
 return parentChatMode(defaults?.mode??null,override?.mode??null);
}
export async function parentRooms(env:Bindings,tenant:string,student:string,group:string|null){
 if(!await hasTeacherFeature(env.DB,tenant,"group_chat"))return [];
 const rules=await rows<{channel:ParentChannel;mode:ParentChatMode;individual:number}>(env.DB,"SELECT channel,mode,0 individual FROM parent_group_chat_permissions WHERE tenant_id=? AND group_id=? UNION ALL SELECT channel,mode,1 individual FROM parent_student_chat_permissions WHERE tenant_id=? AND student_id=?",tenant,group,tenant,student);
 const rooms=[];
 for(const channel of channels){
  const mode=parentChatMode(rules.find(r=>r.channel===channel&&r.individual===0)?.mode??null,rules.find(r=>r.channel===channel&&r.individual===1)?.mode??null);
  const id=await parentRoomId(tenant,group,student,channel);
  if(id&&mode!=="hidden")rooms.push({id,channel,title:labels[channel],mode,canWrite:mode==="write"&&channel!=="announcements"});
 }
 return rooms;
}
export async function teacherParentRooms(env:Bindings,tenant:string){
 const out:{id:string;title:string;subtitle:string;type:"group";canModerate:boolean;channel:ParentChannel}[]=[];
 const groups=await rows<{id:string;name:string}>(env.DB,"SELECT id,name FROM groups WHERE tenant_id=? ORDER BY name",tenant);
 for(const g of groups)for(const channel of ["announcements","parents"] as const){
  const id=await parentRoomId(tenant,g.id,"",channel);
  if(id)out.push({id,title:g.name+" · "+labels[channel],subtitle:"Ota-onalar uchun",type:"group",canModerate:true,channel});
 }
 const students=await rows<{id:string;name:string;group_id:string|null}>(env.DB,"SELECT DISTINCT s.id,s.name,s.group_id FROM students s JOIN parent_student_links l ON l.tenant_id=s.tenant_id AND l.student_id=s.id JOIN parent_accounts p ON p.tenant_id=l.tenant_id AND p.id=l.parent_id WHERE s.tenant_id=? AND s.status='active' AND l.revoked_at IS NULL AND p.status='active' ORDER BY s.name",tenant);
 for(const s of students){
  const id=await parentRoomId(tenant,s.group_id,s.id,"teacher_direct");
  if(id)out.push({id,title:s.name+" · Ota-ona",subtitle:"Shaxsiy suhbat",type:"group",canModerate:true,channel:"teacher_direct"});
 }
 return out;
}
