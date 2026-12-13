import {SignJWT,jwtVerify} from "jose";
import type {Bindings,Ctx} from "./types";
import {digest,fail,first,id,now,stmt} from "./core";
const issuer="bilimuz-tug-reward-v1";
const normalize=(code:string)=>code.trim().toUpperCase().replace(/[\s-]+/g,"");
type Identity={tenant_id:string;student_id:string;codeHash:string};
type Student={id:string;tenant_id:string;student_code:string};
async function secret(env:Bindings){
 if(!env.PASSWORD_PEPPER)fail("O‘yin mukofoti sozlanmagan",503);
 return new TextEncoder().encode(await digest(issuer+":"+env.PASSWORD_PEPPER));
}
export async function issueTugRewardTicket(c:Ctx,s:Student){
 const ts=now();
 return new SignJWT({tenant:s.tenant_id,codeHash:await digest(normalize(s.student_code))}).setProtectedHeader({alg:"HS256"}).setIssuer(issuer).setAudience(issuer).setSubject(s.id).setJti(id()).setIssuedAt(ts).setExpirationTime(ts+600).sign(await secret(c.env));
}
export async function verifyTugRewardTicket(c:Ctx,raw:unknown):Promise<Identity>{
 if(typeof raw!=="string"||raw.length>2048)fail("O‘yin ruxsati noto‘g‘ri",401);
 let p;
 try{p=(await jwtVerify(raw,await secret(c.env),{algorithms:["HS256"],issuer,audience:issuer,requiredClaims:["sub","iat","exp","jti"]})).payload;}catch{fail("O‘yin ruxsati tugagan. Kabinetdan qayta oching.",401);}
 if(typeof p.sub!=="string"||typeof p.tenant!=="string"||typeof p.codeHash!=="string"||typeof p.iat!=="number"||typeof p.exp!=="number"||p.exp-p.iat!==600)fail("O‘yin ruxsati noto‘g‘ri",401);
 const s=await first(c.env.DB,"SELECT s.student_code FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE s.id=? AND s.tenant_id=? AND s.status='active' AND t.status='active'",p.sub,p.tenant);
 if(!s||await digest(normalize(s.student_code))!==p.codeHash)fail("O‘quvchi ruxsati o‘zgargan",401);
 return {tenant_id:p.tenant,student_id:p.sub,codeHash:p.codeHash};
}
type Match={phase:string;grantId:string;gameId:string;finishedAt:number|null;players:{id:string;correct:number;studentIdentity?:Identity}[]};
export async function settleTugRewards(env:Bindings,room:Match){
 if(room.phase!=="finished"||!room.finishedAt)return;
 const finished=Math.floor(room.finishedAt/1000),date=new Date(room.finishedAt+5*3600000).toISOString().slice(0,10);
 for(const p of room.players){
  const st=p.studentIdentity;
  if(!st||!Number.isInteger(p.correct)||p.correct<0||p.correct>100)continue;
  const live=await first(env.DB,"SELECT s.student_code FROM students s JOIN tenants t ON t.id=s.tenant_id WHERE s.tenant_id=? AND s.id=? AND s.status='active' AND t.status='active'",st.tenant_id,st.student_id);
  if(!live||await digest(normalize(live.student_code))!==st.codeHash)continue;
  // One atomic statement caps the daily totals even for concurrent finished rooms.
  await stmt(env.DB,`INSERT INTO game_reward_ledger(tenant_id,student_id,match_id,player_id,game_id,earned_date,correct,xp,coins,created_at)
 SELECT ?,?,?,?,?,?,?,MAX(0,MIN(?,150-COALESCE(SUM(xp),0))),MAX(0,MIN(?,100-COALESCE(SUM(coins),0))),?
 FROM game_reward_ledger WHERE tenant_id=? AND student_id=? AND earned_date=?
 ON CONFLICT DO NOTHING`,st.tenant_id,st.student_id,room.grantId,p.id,room.gameId,date,p.correct,p.correct*5,p.correct*2,finished,st.tenant_id,st.student_id,date).run();
 }
}
