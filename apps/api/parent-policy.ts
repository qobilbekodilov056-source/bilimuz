// Pure policy helpers. No routes or credentials are issued in this foundation.
export const PARENT_ACCESS_SECONDS=15*60;
export const PARENT_REFRESH_IDLE_SECONDS=90*24*3600;
export const PARENT_OTP_SECONDS=5*60;
export const PARENT_OTP_MAX_ATTEMPTS=5;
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
export async function parentPhoneHash(tenantId:string,phone:string,key:Uint8Array):Promise<string>{
  if(!tenantId||normalizeParentPhone(phone)!==phone||key.byteLength<32)throw new Error("Invalid phone identity configuration");
  const secret=await crypto.subtle.importKey("raw",new Uint8Array(key),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
  const digest=await crypto.subtle.sign("HMAC",secret,new TextEncoder().encode(JSON.stringify(["bilimuz-parent-phone-v1",tenantId,phone])));
  return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
}
export type EnrollmentEvidence={
  uniqueStudent:boolean; studentActive:boolean; tenantActive:boolean;
  nameMatches:boolean; trustedContactActive:boolean;
  verifiedPhoneMatchesTrustedContact:boolean; otpVerified:boolean; consentAccepted:boolean;
};
export function canLinkParent(e:EnrollmentEvidence):boolean {
  return e.uniqueStudent===true&&e.studentActive===true&&e.tenantActive===true&&
    e.nameMatches===true&&e.trustedContactActive===true&&e.verifiedPhoneMatchesTrustedContact===true&&
    e.otpVerified===true&&e.consentAccepted===true;
}
export function parentChatMode(group:ParentChatMode|null,student:ParentChatMode|null):ParentChatMode {
  return student??group??"hidden";
}
export function parentCanRead(mode:ParentChatMode,teacherAnnouncement:boolean):boolean {
  return mode==="read"||mode==="write"||(mode==="announcements"&&teacherAnnouncement===true);
}
export function parentCanWrite(mode:ParentChatMode):boolean {return mode==="write";}
