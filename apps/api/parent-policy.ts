// Pure policy helpers. No routes or credentials are issued in this foundation.
export const PARENT_ACCESS_SECONDS=15*60;
// Persistent mobile sessions: rotating credentials remain valid until revoked.
export const PARENT_REFRESH_EXPIRES_AT=253402300799;
export type ParentChatMode="hidden"|"read"|"announcements"|"write";
export type ParentChannel="group"|"announcements"|"parents"|"teacher_direct";

export function normalizeParentPhone(raw:string):string|null {
  if(raw.length>40 || !/^[+0-9 ()-]+$/.test(raw))return null;
  const v=raw.replace(/[ ()-]/g,"");
  if(/^\+998[0-9]{9}$/.test(v))return v;
  if(/^998[0-9]{9}$/.test(v))return "+"+v;
  if(/^[0-9]{9}$/.test(v))return "+998"+v;
  return null;
}
export function normalizeParentName(raw:string):string {
  return raw.normalize("NFKC").replace(/['‘’ʻʼ`]/g,"ʻ").trim().replace(/\s+/g," ").toLocaleLowerCase("uz");
}
export function parentNameMatches(stored:string,entered:string):boolean {
  const a=normalizeParentName(stored),b=normalizeParentName(entered);
  return a.length>=2&&a.length<=120&&a===b;
}
export function parentChatMode(group:ParentChatMode|null,student:ParentChatMode|null):ParentChatMode {
  return student??group??"hidden";
}
export function parentCanRead(mode:ParentChatMode,teacherAnnouncement:boolean):boolean {
  return mode==="read"||mode==="write"||(mode==="announcements"&&teacherAnnouncement===true);
}
export function parentCanWrite(mode:ParentChatMode):boolean {return mode==="write";}
