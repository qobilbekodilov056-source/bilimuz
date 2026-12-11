import {importPKCS8,SignJWT} from "jose";
import type {Bindings} from "./types";
const TOKEN_URL="https://oauth2.googleapis.com/token";
let cache:{credential:string;token:string;project:string;expiry:number}|undefined;
async function googleFetch(url:string,init:RequestInit){
 const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),10000);
 try{return await fetch(url,{...init,redirect:"manual",signal:ctl.signal});}finally{clearTimeout(timer);}
}
async function credential(env:Bindings){
 const raw=env.FIREBASE_SERVICE_ACCOUNT_JSON||"";
 if(cache&&cache.credential===raw&&cache.expiry>Date.now()+60000)return cache;
 const sa=JSON.parse(raw);
 if(sa.type!=="service_account"||typeof sa.project_id!=="string"||!/^[a-z][a-z0-9-]{4,62}$/.test(sa.project_id)||typeof sa.client_email!=="string"||typeof sa.private_key!=="string")throw Error("FCM configuration");
 const key=await importPKCS8(sa.private_key,"RS256");
 const assertion=await new SignJWT({scope:"https://www.googleapis.com/auth/firebase.messaging"}).setProtectedHeader({alg:"RS256"}).setIssuer(sa.client_email).setAudience(TOKEN_URL).setIssuedAt().setExpirationTime("55m").sign(key);
 const r=await googleFetch(TOKEN_URL,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion}).toString()});
 if(!r.ok)throw Error("FCM OAuth");
 const data=await r.json() as {access_token?:string;expires_in?:number};
 if(!data.access_token||!Number.isFinite(data.expires_in)||data.expires_in!<1)throw Error("FCM OAuth response");
 cache={credential:raw,token:data.access_token,project:sa.project_id,expiry:Date.now()+Math.min(data.expires_in!,3600)*1000};
 return cache;
}
export async function sendParentPush(env:Bindings,token:string,device:string,event:string):Promise<"sent"|"invalid"|"retry">{
 try{
  const auth=await credential(env);
  const r=await googleFetch("https://fcm.googleapis.com/v1/projects/"+auth.project+"/messages:send",{method:"POST",headers:{Authorization:"Bearer "+auth.token,"Content-Type":"application/json"},body:JSON.stringify({message:{token,data:{kind:"bilimuz_parent",device_id:device,event_id:event},android:{priority:"high",ttl:"300s"}}})});
  if(r.ok)return "sent";
  if(r.status===401)cache=undefined;
  const data=await r.json().catch(()=>null) as {error?:{details?:{errorCode?:string}[]}}|null;
  if(data?.error?.details?.some(d=>d.errorCode==="UNREGISTERED"))return "invalid";
  return "retry";
 }catch{return "retry";}
}
