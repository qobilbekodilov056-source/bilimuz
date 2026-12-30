import {answerData,clean,dueSlots,formatDue,groupRanking,localClock,parseAnswer,payLabel,quizTopicUrl,protectedForumMessage} from './logic.ts';
import {duelClock,duelCallback,duelOwner,duelDailyRefresh} from './duel-controller.ts';
import {financeDispatch} from './finance.ts';
import {HONORS_TOPIC,HONORS_GROUP,HONORS_OWNER,honorRows,renderHonors} from './honors.ts';
const env=(k:string)=>Deno.env.get(k)||'';
const envConfig=()=>({token:env('ACADEMY_TELEGRAM_TOKEN'),telegramSecret:env('ACADEMY_TELEGRAM_WEBHOOK_SECRET'),cronSecret:env('ACADEMY_CRON_SECRET'),bridgeSecret:env('ACADEMY_BRIDGE_SECRET'),origin:env('BILIMUZ_ORIGIN'),group:env('ACADEMY_CHAT_ID'),assign:Number(env('ACADEMY_ASSIGNMENTS_TOPIC')),rank:Number(env('ACADEMY_RANKING_TOPIC')),questions:Number(env('ACADEMY_QUESTIONS_TOPIC')),payments:Number(env('ACADEMY_PAYMENTS_TOPIC')),review:Number(env('ACADEMY_REVIEW_HOUR')||18),admin:env('ACADEMY_ADMIN_TELEGRAM_ID'),db:env('SUPABASE_URL'),dbKey:env('SUPABASE_SERVICE_ROLE_KEY')});
type Config=ReturnType<typeof envConfig>;
let memoryConfig:{value:Config;expires:number}|null=null;
async function cfg():Promise<Config>{
 const local=envConfig();if(local.token)return local;
 if(memoryConfig&&memoryConfig.expires>Date.now())return memoryConfig.value;
 if(!local.db||!local.dbKey)return local;
 const r=await fetch(local.db+"/rest/v1/rpc/academy_runtime_config",{method:"POST",headers:{apikey:local.dbKey,authorization:"Bearer "+local.dbKey,"content-type":"application/json"},body:"{}",signal:AbortSignal.timeout(5000)});
 if(!r.ok)return local;const input=await r.json();if(!input||typeof input!=="object"||Array.isArray(input))return local;
 const value={...local,token:String(input.token||""),telegramSecret:String(input.telegramSecret||""),cronSecret:String(input.cronSecret||""),bridgeSecret:String(input.bridgeSecret||""),origin:String(input.origin||""),group:String(input.group||""),assign:Number(input.assign),rank:Number(input.rank),questions:Number(input.questions),payments:Number(input.payments),review:Number(input.review),admin:String(input.admin||"")};
 if(valid(value))memoryConfig={value,expires:Date.now()+120000};return value;
}
const json=(v:unknown,status=200)=>Response.json(v,{status,headers:{'cache-control':'no-store'}});
function valid(c:Config){return c.token&&c.telegramSecret.length>=32&&c.cronSecret.length>=32&&c.bridgeSecret.length>=32&&/^https:\/\/bilimuz\.dpdns\.org\/?$/.test(c.origin)&&/^-[1-9]\d+$/.test(c.group)&&[c.assign,c.rank,c.questions,c.payments].every(x=>Number.isInteger(x)&&x>1)&&new Set([c.assign,c.rank,c.questions,c.payments]).size===4&&Number.isInteger(c.review)&&c.review>=18&&c.review<=22&&c.db&&c.dbKey;}
class RemoteError extends Error{constructor(public status:number, message:string){super(message);}}
async function remote(url:string,init:RequestInit){const r=await fetch(url,{...init,signal:AbortSignal.timeout(10000)});const data=await r.json().catch(()=>({}));if(!r.ok)throw new RemoteError(r.status,String(data.error||data.description||'Remote service error'));return data;}
async function bridge(c:Config,path:string,data:Record<string,unknown>={}){return remote(`${c.origin.replace(/\/$/,'')}/api/v2/academy-bot/${path}`,{method:'POST',headers:{authorization:'Bearer '+c.bridgeSecret,'content-type':'application/json'},body:JSON.stringify(data)});}
async function tg(c:Config,method:string,body:Record<string,unknown>){const data=await remote(`https://api.telegram.org/bot${c.token}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});if(!data.ok)throw new RemoteError(400,'Telegram refused request');return data.result;}
const dbPath=(c:Config)=>`${c.db}/rest/v1/academy_bot_state`;
const dbHeaders=(c:Config,extra:Record<string,string>={})=>({apikey:c.dbKey,authorization:`Bearer ${c.dbKey}`,'content-type':'application/json',...extra});
async function getState(c:Config,key:string){const data=await remote(dbPath(c)+`?key=eq.${encodeURIComponent(key)}&select=key,status,value,updated_at`,{headers:dbHeaders(c)});return data[0]??null;}
async function claim(c:Config,key:string){const r=await remote(dbPath(c)+'?on_conflict=key',{method:'POST',headers:dbHeaders(c,{prefer:'resolution=ignore-duplicates,return=representation'}),body:JSON.stringify({key,status:'sending'})});return Array.isArray(r)&&r.length===1;}
async function save(c:Config,key:string,status:string,value:Record<string,unknown>={}){await remote(dbPath(c)+`?key=eq.${encodeURIComponent(key)}`,{method:'PATCH',headers:dbHeaders(c,{prefer:'return=representation'}),body:JSON.stringify({status,value,updated_at:new Date().toISOString()})});}
async function once(c:Config,key:string,action:()=>Promise<unknown>){if(!await claim(c,key))return false;try{const result=await action();await save(c,key,'sent',{result});return true;}catch(err){ // Ambiguous delivery: never automatically replay a possibly posted message.
 await save(c,key,'failed',{manual_review:true,reason:err instanceof RemoteError?`HTTP ${err.status}`:'network_or_timeout'}).catch(()=>{});throw err;}}
const send=(c:Config,chat:string,text:string,extra:Record<string,unknown>={})=>tg(c,'sendMessage',{chat_id:chat,text,parse_mode:'HTML',link_preview_options:{is_disabled:true},...extra});
const sendTopic=(c:Config,topic:number,text:string,extra:Record<string,unknown>={})=>send(c,c.group,text,{message_thread_id:topic,disable_notification:true,...extra});
const site=(c:Config,tab='hw',id='')=>c.origin.replace(/\/$/,'')+'/student?tab='+tab+(id?'&assignment='+encodeURIComponent(id):'');
const button=(label:string,url:string)=>({reply_markup:{inline_keyboard:[[{text:label,url}]]}});
const linkSite=(c:Config)=>c.origin.replace(/\/$/,'')+'/student?academy=link';
const recoverySite='https://t.me/BilimUZAcademyBot?start=support';
const quizSupportButton={text:'🆔 Kodimni olish',url:recoverySite};
const returnToQuiz=(c:Config)=>{const url=quizTopicUrl(c.group,c.questions);return url?button('🧠 Savollarga qaytish',url):{};};
async function postQuestion(c:Config,q:any){let options=[...q.options];for(let i=options.length-1;i>0;i--){const b=new Uint32Array(1);crypto.getRandomValues(b);const j=b[0]%(i+1);[options[i],options[j]]=[options[j],options[i]];}
 const keyboard:Array<Array<{text:string;callback_data?:string;url?:string}>>=options.map(o=>[{text:String(o.text).slice(0,120),callback_data:answerData(q.day,q.slot,q.phase,o.id)}]);
 keyboard.push([{text:'🔗 Birinchi marta? Botni ulash',url:'https://t.me/BilimUZAcademyBot?start=quiz'}],[quizSupportButton]);
 return sendTopic(c,c.questions,`🧠 <b>${q.phase==='review'?'Takrorlash':'Kun savoli'} ${q.slot+1}/4</b>\n\n${clean(q.title)}\n\nJavobni pastdan tanlang. To‘g‘ri javob XP beradi.\n\nBotni bir marta ulaysiz, keyingi barcha savollarga shu yerda javob berasiz.`,{reply_markup:{inline_keyboard:keyboard}});}
async function publishHonors(c:Config,items:unknown,archive=false){
 if(c.group!==HONORS_GROUP||c.admin!==HONORS_OWNER)return false;
 const t=localClock(), clock=String(t.hour).padStart(2,"0")+":"+String(t.minute).padStart(2,"0");
 const daily=await bridge(c,"daily-honors",{day:t.day});
 if(daily.day!==t.day||!Array.isArray(daily.items))throw new Error("Daily honors data unavailable");
 items=daily.items;
 let text=renderHonors(items,t.day,clock,false);
 let milestones:string[]=[];try{const d=await remote(c.db+'/rest/v1/academy_duel_runtime?id=eq.1&select=state',{headers:dbHeaders(c)});milestones=(d[0]?.state?.achievements??[]).filter((a:any)=>a.day===t.day).map((a:any)=>clean(a.text)).slice(-6);}catch{}
 if(text&&milestones.length)text+='\n\n🎖️ <b>Bugungi yutuqlar</b>\n'+milestones.join('\n');
 if(!text)return false;
 const key="honors:current", state=await getState(c,key);
 // Only an authenticated owner command or the existing authenticated rank job reaches this code.
 // One active operation per time slot, and the permanent current key is claimed before the first send.
 const slot="honors:update:"+t.day+":"+t.hour+":"+Math.floor(t.minute/15)+(archive?":archive":"");
 if(await getState(c,slot))return false;
 await once(c,slot,async()=>{
   let messageId=Number(state?.value?.message_id||0);
   const rows=honorRows(items);
   const unchanged=JSON.stringify(state?.value?.rows)===JSON.stringify(rows)&&state?.value?.day===t.day&&JSON.stringify(state?.value?.milestones??[])===JSON.stringify(milestones);
   const historyKey="honors:history:"+t.day, needsArchive=archive&&!await getState(c,historyKey);
   if(unchanged&&!needsArchive)return {unchanged:true};
   if(!messageId&&state)throw new Error("Honor board initial send needs owner review");
   // Existing messages can be edited without changing forum state. Only a
   // new post may require reopening, and only on explicit TOPIC_CLOSED.
   const postClosedSafe=async(body:string)=>{
     try{return await sendTopic(c,HONORS_TOPIC,body);}
     catch(e){
       if(!(e instanceof RemoteError)||e.status!==400||!/(?:TOPIC_CLOSED|topic is closed)/i.test(e.message))throw e;
       await tg(c,"reopenForumTopic",{chat_id:c.group,message_thread_id:HONORS_TOPIC});
       try{return await sendTopic(c,HONORS_TOPIC,body);}
       finally{
         try{await tg(c,"closeForumTopic",{chat_id:c.group,message_thread_id:HONORS_TOPIC});}
         catch(err){await send(c,c.admin,"⚠️ Bilimdonlar doskasini yopish amalga oshmadi. Topicni tekshiring.").catch(()=>{});throw err;}
       }
     }
   };
   if(!messageId){
     if(!await claim(c,key))throw new Error("Honor board initial send is already claimed");
     const sent=await postClosedSafe(text);
     messageId=Number(sent.message_id);
     if(!Number.isSafeInteger(messageId)||messageId<=0)throw new Error("Missing honor message id");
     await save(c,key,"sent",{message_id:messageId,rows,day:t.day,milestones});
     await tg(c,"pinChatMessage",{chat_id:c.group,message_id:messageId,disable_notification:true}).catch(()=>{});
   }else if(!unchanged){
     await tg(c,"editMessageText",{chat_id:c.group,message_id:messageId,text,parse_mode:"HTML"});
     await save(c,key,"sent",{message_id:messageId,rows,day:t.day,milestones});
   }
   if(needsArchive){let history=renderHonors(items,t.day,clock,true);if(history&&milestones.length)history+='\n\n🎖️ Yutuqlar\n'+milestones.join('\n');if(history)await once(c,historyKey,()=>postClosedSafe(history));}
   return {message_id:messageId,archive:needsArchive};
 });
 return true;
}

function duelIO(c:Config){
 return {group:c.group,owner:c.admin,rpc:(name:string,data:Record<string,unknown>)=>remote(c.db+"/rest/v1/rpc/"+name,{method:"POST",headers:dbHeaders(c),body:JSON.stringify(data)}),bridge:(name:string,data:Record<string,unknown>)=>bridge(c,name,data),tg:(name:string,data:Record<string,unknown>)=>tg(c,name,data),send:(id:string,text:string,extra?:Record<string,unknown>)=>send(c,id,text,extra),rankCache:async()=>{const r=await getState(c,'duel:rank-cache');return Array.isArray(r?.value?.items)?r.value.items:[];}};
}
async function saveDuelRank(c:Config,items:any[]){const key='duel:rank-cache';await claim(c,key);await save(c,key,'sent',{items:items.map(x=>({alias:x.alias,xp:x.xp}))});}
async function updateRank(c:Config){const day=localClock().day, key='rank:'+day+':'+localClock().hour;if(await getState(c,key)){if(localClock().hour===c.review+1&&!await getState(c,'honors:history:'+day))await publishHonors(c,[],true).catch(()=>{});return;}const p=await bridge(c,'ranking');if(!p.items.length){await publishHonors(c,[],localClock().hour===c.review+1);return;}await saveDuelRank(c,p.items).catch(()=>{});const text=groupRanking(p.items);if(text.length>3900)throw new Error('Rank exceeds safe Telegram limits');const groupKey='rank:current';const current=await getState(c,groupKey);await once(c,key,async()=>{
 if(current?.value?.message_id){try{await tg(c,'editMessageText',{chat_id:c.group,message_id:current.value.message_id,text,parse_mode:'HTML'});return {edited:true};}catch(e){if(e instanceof RemoteError&&e.status!==400)throw e; /* Missing or unchanged message: avoid duplicates, leave existing post. */return {edit_not_applied:true};}}
 const sent=await sendTopic(c,c.rank,text);await tg(c,'pinChatMessage',{chat_id:c.group,message_id:sent.message_id,disable_notification:true}).catch(()=>{});if(await claim(c,groupKey))await save(c,groupKey,'sent',{message_id:sent.message_id});return {message_id:sent.message_id};});await publishHonors(c,p.items,localClock().hour===c.review+1).catch(()=>{console.warn('academy honor board update failed');});}
async function tick(c:Config){const at=Date.now(),time=localClock(at),due=dueSlots(at,c.review),bucket=Math.floor(time.minute/15);const slotKey=`tick:${time.day}:${time.hour}:${bucket}`;if(!await claim(c,slotKey))return {ok:true,duplicate:true};
 const run=async(name:string,fn:()=>Promise<unknown>)=>{try{await fn();return {name,ok:true};}catch(e){return {name,ok:false,status:e instanceof RemoteError?e.status:500};}};
 const out=[];
 out.push(await run('recovery-photo-cleanup',()=>cleanupRecoveryPhotos(c)));
 // 15-minute batching, not continuous polling. Stable update keys prevent reposting.
 out.push(await run('assignments',async()=>{
  const cursorKey='assignment-cursor';const last=await getState(c,cursorKey);const since=Number(last?.value?.since||Math.floor(Date.now()/1000)-86400);const r=await bridge(c,'assignments',{since});
  for(const a of r.items){if(a.status!=='active')continue;await once(c,`assignment:${a.id}:${a.updated_at}`,()=>sendTopic(c,c.assign,`📝 <b>${clean(a.title)}</b>\n${a.group_name?'Guruh: '+clean(a.group_name)+'\n':''}⏳ Muddat: ${clean(formatDue(a.due_at))}\n\nHar bir o‘quvchi vazifani o‘z BilimUZ kabinetida bajaradi.`,button('Vazifani bajarish',site(c,'hw',a.id))));}
  const next=Math.max(since,...r.items.map((a:any)=>Number(a.updated_at)));if(!last)await claim(c,cursorKey);if(next>since||!last)await save(c,cursorKey,'sent',{since:next});
 }));
 for(const s of due.daily)out.push(await run('daily-'+s,async()=>{
  const key=`quiz:${time.day}:daily:${s}`;if(await getState(c,key))return;const r=await bridge(c,'questions',{phase:'daily',slot:s});for(const q of r.items)await once(c,key,()=>postQuestion(c,q));}));
 if(due.review)out.push(await run('review',async()=>{if(await getState(c,`review-done:${time.day}`))return;const r=await bridge(c,'questions',{phase:'review'});for(const q of r.items)await once(c,`quiz:${time.day}:review:${q.slot}`,()=>postQuestion(c,q));const k=`review-done:${time.day}`;if(await claim(c,k))await save(c,k,'sent');}));
 if(due.ranking){out.push(await run('ranking',()=>updateRank(c)));out.push(await run('duel-refresh',()=>duelDailyRefresh(duelIO(c))));}else if(time.hour>=8&&time.hour<=22){out.push(await run('ranking',()=>updateRank(c)));}
 if(due.payments)out.push(await run('payments',async()=>{const key=`pay:${time.day}`;if(await getState(c,key))return;const p=await bridge(c,'payments');if(p.month!==time.day.slice(0,7)||p.month<'2027-01')throw new Error('Payment report month mismatch');await once(c,key,()=>sendTopic(c,c.payments,`💳 <b>${clean(p.month)} · To‘lovlar</b>\n\n✅ To‘langan: ${p.paid}/${p.total}\n◐ Qisman: ${p.partial}\n⏳ Kutilmoqda: ${p.unpaid}\n— Hisob belgilanmagan: ${p.not_set}\n\nShaxsiy holatingizni botdan yoki kabinetdan tekshiring.`,button('BilimUZ kabineti',site(c))));}));
 await save(c,slotKey,'sent',{jobs:out});return {ok:true,jobs:out};}
// This is the only forum approved for topic moderation. The explicit open topic
// ID 26 was independently verified in Telegram. Fresh-message guard excludes past posts.
const moderation={group:"-1005845083504",openTopic:26,owner:"8762959789",bot:"9186250748",activateAt:1798177697};
const SUPPORT_PROMPT="Birinchi tasdiq uchun shu xabarga javob tarzida yuzingiz aniq ko‘rinadigan bitta surat yuboring va surat izohiga ism-familiyangizni to‘liq yozing. Surat faqat o‘qituvchiga shaxsni qo‘lda tasdiqlash uchun yuboriladi; tasdiq yoki muddat tugagach bot suratni chatlardan o‘chirishga harakat qiladi. Keyingi safar surat kerak bo‘lmaydi. Surat yuborishni istamasangiz, o‘qituvchi bilan shaxsan bog‘laning.";
const RECOVERY_ACK="So‘rovingiz qayd etildi. Tasdiqlansa, kod shu chatga keladi. 15 daqiqada javob kelmasa, ism-familiyangizni tekshirib /code orqali qayta urinib ko‘ring.";
async function recoveryMember(c:Config,id:string){
 try{const m=await tg(c,"getChatMember",{chat_id:c.group,user_id:Number(id)});return ["creator","administrator","member"].includes(String(m.status))||(m.status==="restricted"&&m.is_member===true);}catch{return false;}
}
async function recoveredCode(c:Config,id:string,r:any){
 if(!/^[A-Z][0-9]{5}$/.test(String(r?.login_code||""))||! /^(request|review):[0-9]{1,18}$/.test(String(r?.delivery_event||"")))return false;
 let delivered=false;
 try{await send(c,id,"🔐 <b>Shaxsiy kirish kodingiz:</b> <code>"+clean(r.login_code)+"</code>\n\nBu kod parol kabi ishlaydi. Hech kimga yubormang. O‘qib bo‘lgach, ushbu xabarni o‘chirishingiz mumkin.",{protect_content:true,...returnToQuiz(c)});delivered=true;}
 finally{
  const receipt=await bridge(c,"recover/delivery",{delivery_event:r.delivery_event,telegram_id:id,delivered}).catch(()=>null);
  if(r.delivery_event.startsWith("review:")&&delivered&&receipt?.linked!==true)delivered=false;
 }
 return delivered;
}
// Keep only the owner message id and expiry, not photos/file identifiers.
const recoveryPhotoKey=(rid:string)=>"recovery-photo:"+rid;
async function deleteRecoveryPhoto(c:Config,key:string,msg:unknown){
 if(!/^recovery-photo:[A-Za-z0-9_-]{22}$/.test(key)||!Number.isSafeInteger(msg)||Number(msg)<=0)return;
 try{await tg(c,"deleteMessage",{chat_id:c.admin,message_id:msg});}
 catch(e){if(!(e instanceof RemoteError)||e.status!==400||!/message to delete not found/i.test(e.message))throw e;}
 await remote(dbPath(c)+"?key=eq."+encodeURIComponent(key),{method:"DELETE",headers:dbHeaders(c)}).catch(()=>{});
}
async function cleanupRecoveryPhotos(c:Config){
 if(c.group!==moderation.group||c.admin!==moderation.owner)return;
 const data=await remote(dbPath(c)+"?key=like.recovery-photo:*&status=eq.sent&select=key,value&order=updated_at.asc&limit=100",{headers:dbHeaders(c)});
 if(!Array.isArray(data))return;
 for(const x of data)if(Number(x.value?.expires_at)<=Math.floor(Date.now()/1000))await deleteRecoveryPhoto(c,String(x.key),x.value?.message_id).catch(()=>{});
}
async function cleanupReviewedPhoto(c:Config,rid:string,fallback?:number){
 const key=recoveryPhotoKey(rid);
 let state;
 try{state=await getState(c,key);}catch{/* Fallback to the authenticated owner's callback message. */}
 const msg=state?.value?.message_id??fallback;
 if(Number.isSafeInteger(msg)&&Number(msg)>0)await deleteRecoveryPhoto(c,key,msg).catch(()=>{});
}
async function recoveryRequest(c:Config,id:string,updateId:number,name:string,photoId?:string){
 if(c.group!==moderation.group||c.admin!==moderation.owner)return;
 if(!photoId){
  let bound=false;try{await bridge(c,"me",{telegram_id:id});bound=true;}catch(e){if(!(e instanceof RemoteError&&e.status===401))throw e;}
  if(!bound){await send(c,id,SUPPORT_PROMPT,{protect_content:true,reply_markup:{force_reply:true,input_field_placeholder:"Surat + ism-familiya"}});return;}
 }
 const r=await bridge(c,"recover/request",{telegram_id:id,update_id:updateId,full_name:name.length>256?"":name,member:await recoveryMember(c,id)});
 if(r.status==="released"){await recoveredCode(c,id,r);return;}
 await send(c,id,RECOVERY_ACK);
 const q=r.review_request;
 if(q&&c.group===moderation.group&&c.admin===moderation.owner&&/^[A-Za-z0-9_-]{22}$/.test(String(q.request_id))&&String(q.caller_telegram_id)===id){
  const approve="/approve_recovery "+q.request_id+" "+id+" TASDIQLAYMAN";
  const deny="/deny_recovery "+q.request_id+" "+id;
  if(!photoId)return;
  const key=recoveryPhotoKey(q.request_id);
  if(!await claim(c,key))return;
  const photoMessage=await tg(c,"sendPhoto",{chat_id:c.admin,photo:photoId,parse_mode:"HTML",protect_content:true,
   caption:"🔐 <b>Kod tiklash so‘rovi (15 daqiqa)</b>\nIsm: "+clean(name.slice(0,128))+"\nTelegram ID: <code>"+clean(id)+"</code>\n\nSuratdagi shaxsni mustaqil ravishda (shaxsan tanish yoki oldindan tasdiqlangan aloqa orqali) tekshiring. Tasdiqlasangiz ushbu Telegram hisobi o‘quvchiga doimiy bog‘lanadi.\nTasdiqlash: <code>"+clean(approve)+"</code>\nRad etish: <code>"+clean(deny)+"</code>",
   reply_markup:{inline_keyboard:[[{text:"✅ Shaxsni tasdiqlash",callback_data:"r:a:"+q.request_id+":"+id}],[{text:"❌ Rad etish",callback_data:"r:d:"+q.request_id+":"+id}]]}
  });
  const msg=Number(photoMessage?.message_id);
  if(!Number.isSafeInteger(msg)||msg<=0)throw new Error("Unconfirmed recovery photo");
  try{await save(c,key,"sent",{message_id:msg,expires_at:Number(q.expires_at)||Math.floor(Date.now()/1000)+900});}
  catch(e){await deleteRecoveryPhoto(c,key,msg).catch(()=>{});throw e;}
 }
}
async function handleFinance(c:Config,u:any,id:string){
 if(c.group!==moderation.group||c.admin!==moderation.owner)return false;
 const key='finance-prompt:'+id;
 return financeDispatch({id,owner:c.admin,group:c.group,bridge:(p,d)=>bridge(c,p,d),tg:(p,d)=>tg(c,p,d),send:(chat,text,extra)=>send(c,chat,text,extra),getPrompt:async()=>{const s=await getState(c,key);return s?.value??null;},putPrompt:async value=>{await claim(c,key);await save(c,key,'sent',value);}},u);
}

// Owner-directed teaching materials: a fixed destination, PDF only, bounded size.
const LESSON_TOPIC=30;
async function publishLesson(c:Config,filename:string,caption:string,key:string,document:string|Blob){
 if(c.group!==moderation.group||c.admin!==moderation.owner)throw new Error('Unexpected academy destination');
 if(!/^.{1,120}\.pdf$/iu.test(filename)||/[\\/\x00-\x1f]/.test(filename)||!/^lesson:[a-zA-Z0-9_-]{1,90}$/.test(key)||caption.length>900)throw new Error('Invalid lesson details');
 const sendDocument=async()=>{const data=new FormData();data.append('chat_id',c.group);data.append('message_thread_id',String(LESSON_TOPIC));data.append('caption',caption);data.append('disable_notification','true');if(typeof document==='string')data.append('document',document);else data.append('document',document,filename);
 const response=await remote('https://api.telegram.org/bot'+c.token+'/sendDocument',{method:'POST',body:data});if(!response.ok||!Number.isSafeInteger(response.result?.message_id))throw new Error('Document send not confirmed');return response.result;};
 if(!await claim(c,key))return {ok:true,duplicate:true,status:(await getState(c,key))?.status};
 try{let result;try{result=await sendDocument();}catch(e){if(!(e instanceof RemoteError)||e.status!==400||!/(?:TOPIC_CLOSED|topic is closed)/i.test(e.message))throw e;await tg(c,'reopenForumTopic',{chat_id:c.group,message_thread_id:LESSON_TOPIC});try{result=await sendDocument();}finally{await tg(c,'closeForumTopic',{chat_id:c.group,message_thread_id:LESSON_TOPIC});}}await save(c,key,'sent',{message_id:result.message_id,topic:LESSON_TOPIC});return {ok:true,message_id:result.message_id};}
 catch(e){await save(c,key,'failed',{manual_review:true,reason:e instanceof RemoteError?'HTTP '+e.status:'network_or_timeout'}).catch(()=>{});throw e;}
}
async function lessonUpload(c:Config,req:Request){
 if(req.headers.get('authorization')!=='Bearer '+c.cronSecret)return json({ok:false},403);
 const raw=await req.text();if(raw.length>1400000)return json({ok:false},413);
 const input=JSON.parse(raw);if(typeof input.base64!=='string'||typeof input.filename!=='string'||typeof input.caption!=='string'||typeof input.id!=='string')return json({ok:false},400);
 const bytes=Uint8Array.from(atob(input.base64),x=>x.charCodeAt(0));
 if(bytes.length>1000000||new TextDecoder().decode(bytes.slice(0,5))!=='%PDF-')return json({ok:false},400);
 return json(await publishLesson(c,input.filename,input.caption,'lesson:'+input.id,new Blob([bytes],{type:'application/pdf'})));
}

async function reviewRecovery(c:Config,actor:string,caller:string,rid:string,updateId:number,approve:boolean){
 if(c.group!==moderation.group||c.admin!==moderation.owner)return;
 const r=await bridge(c,"recover/review",{actor_telegram_id:actor,caller_telegram_id:caller,request_id:rid,update_id:updateId,decision:approve?"approve":"deny",member:approve&&actor===c.admin?await recoveryMember(c,caller):false});
 if(actor!==c.admin)return;
 if(r.status==="released"&&r.caller_telegram_id===caller){const sent=await recoveredCode(c,caller,r);await send(c,actor,sent?"✅ Shaxs tasdiqlandi, Telegram bog‘landi va kod shaxsiy yuborildi.":"Kod yoki hisob bog‘lanishi tasdiqlanmadi. Shaxsiy tartibda hal qiling.");}
 else await send(c,actor,"So‘rov yakunlandi yoki muddati tugagan. Kod yuborilmadi. Auditni tekshiring.");
}
async function webhook(c:Config,u:any){
 if(u.callback_query){const q=u.callback_query;
  const rec=/^r:([ad]):([A-Za-z0-9_-]{22}):([1-9][0-9]{0,18})$/.exec(String(q.data||""));
  if(rec){if(q.message?.chat?.type==="private"&&!q.from?.is_bot&&String(q.message.chat.id)===String(q.from.id)&&String(q.from.id)===c.admin&&c.admin===moderation.owner&&c.group===moderation.group){
   await tg(c,"answerCallbackQuery",{callback_query_id:q.id,text:"So‘rov tekshirilmoqda."});
   await reviewRecovery(c,c.admin,rec[3],rec[2],Number(u.update_id),rec[1]==="a");
   await cleanupReviewedPhoto(c,rec[2],Number(q.message.message_id));
  }return {ok:true};}
 if(String(q.data||'').startsWith('d:')){await duelCallback(duelIO(c),q);return {ok:true};}if(String(q.data||'').startsWith('f:')){if(q.message?.chat?.type==='private'&&!q.from?.is_bot&&String(q.message.chat.id)===String(q.from?.id))await handleFinance(c,u,String(q.from.id));return {ok:true};}const a=parseAnswer(String(q.data||''));if(!a||String(q.message?.chat?.id)!==c.group||Number(q.message?.message_thread_id)!==c.questions||q.from?.is_bot)return {ok:true};
  let info='✅ Javob saqlandi. To‘g‘ri bo‘lsa XP avtomatik yoziladi.',alert=false;try{const r=await bridge(c,'answer',{telegram_id:String(q.from.id),...a});if(!r.accepted)info='Siz bu savolga avval javob bergansiz.';}catch(e){alert=true;info=e instanceof RemoteError&&e.status===401?'Avval «Kodimni olish» tugmasi orqali botda shaxsingizni tasdiqlang. Saytga kirish shart emas. So‘ng savolga qayting.':e instanceof RemoteError&&e.status===409?'Savol vaqti tugagan yoki hali ochilmagan.':'Hozircha javob saqlanmadi. Keyin qayta urinib ko‘ring.';}await tg(c,'answerCallbackQuery',{callback_query_id:q.id,text:info,show_alert:alert});return {ok:true};}
 // The callback branch above remains unchanged. A normal forum message is
 // moderated only when runtime configuration matches our verified owner/group.
 if(c.group===moderation.group&&c.admin===moderation.owner){
  const messageId=protectedForumMessage(u,moderation);
  if(messageId!==null){
   try{await tg(c,"deleteMessage",{chat_id:moderation.group,message_id:messageId});}
   catch(e){if(e instanceof RemoteError&&e.status===400){console.warn("academy moderation: Telegram deletion unavailable or message already removed");return {ok:true};}throw e;}
   return {ok:true,moderated:true};
  }
 }
 const m=u.message;if(!m||m.chat?.type!=='private'||m.from?.is_bot||String(m.from?.id)!==String(m.chat.id))return {ok:true};
 const t=String(m.text||'').trim(),id=String(m.from.id);const cmd=t.split(/\s+/)[0];
 if(m.document&&id===c.admin&&c.admin===moderation.owner&&c.group===moderation.group&&String(m.caption||'').startsWith('/lesson ')){
   const doc=m.document;const filename=String(doc.file_name||'');const caption=String(m.caption).slice(8).trim();
   if(typeof doc.file_id!=='string'||doc.mime_type!=='application/pdf'||!filename.toLowerCase().endsWith('.pdf')||Number(doc.file_size)>20000000){await send(c,id,'Faqat 20 MB gacha PDF darslik yuboring.');return {ok:true};}
   try{const r=await publishLesson(c,filename,caption,'lesson:owner_'+String(u.update_id),String(doc.file_id));await send(c,id,r.duplicate?'Bu darslik so‘rovi avval qayd qilingan.':'✅ Darslik Darsliklar mavzusiga yuborildi.');}catch{await send(c,id,'Darslik yuborilishi tasdiqlanmadi. Takror yuborishdan oldin mavzuni tekshiring.');}return {ok:true};
 }
 try{
  if(await duelOwner(duelIO(c),id,cmd))return {ok:true};
  if(await handleFinance(c,u,id))return {ok:true};
  if(cmd==="/honors"&&id===c.admin&&id===HONORS_OWNER&&c.group===HONORS_GROUP){const p=await bridge(c,"ranking");const ok=await publishHonors(c,p.items,false);await send(c,id,ok?"✅ Bilimdonlar doskasi yangilash amali bajarildi.":"Bilimdonlar doskasi hozir yangilanmayapti yoki shu 15 daqiqalik amal avval bajarilgan.");}
  else if((["/support","/code"].includes(cmd)&&t===cmd)||t==="/start support"){
   // A previously verified linked member can retrieve only their own code with one tap.
   let bound=false;try{await bridge(c,"me",{telegram_id:id});bound=true;}catch(e){if(!(e instanceof RemoteError&&e.status===401))throw e;}
   if(bound){if(await recoveryMember(c,id)){const r=await bridge(c,"recover/request",{telegram_id:id,update_id:Number(u.update_id),full_name:"",member:true});if(r.status==="released"){await recoveredCode(c,id,r);return {ok:true};}}await send(c,id,"Kodni hozir yuborib bo‘lmadi. Guruh a’zoligingizni tekshirib, keyinroq urinib ko‘ring yoki BilimUZ kabinetidan foydalaning.",button("Kabinetni ochish",linkSite(c)));return {ok:true};}
   await send(c,id,SUPPORT_PROMPT,{protect_content:true,reply_markup:{force_reply:true,input_field_placeholder:"Surat + ism-familiya"}});
  }
  else if(Array.isArray(m.photo)&&m.photo.length>0&&String(m.reply_to_message?.from?.id)===moderation.bot&&m.reply_to_message?.text===SUPPORT_PROMPT){
   const name=String(m.caption||"").trim();const photo=m.photo[m.photo.length-1];
   try{
    if(id!==c.admin&&typeof photo?.file_id==="string"&&photo.file_id.length<=256&&name.length>=3&&name.length<=128&&name.split(/\s+/).length>=2&&await recoveryMember(c,id))await recoveryRequest(c,id,Number(u.update_id),name,photo.file_id);
    else if(id!==c.admin)await send(c,id,SUPPORT_PROMPT,{protect_content:true,reply_markup:{force_reply:true,input_field_placeholder:"Surat + ism-familiya"}});
   }finally{if(Number.isSafeInteger(m.message_id)&&m.message_id>0)await tg(c,"deleteMessage",{chat_id:id,message_id:m.message_id}).catch(()=>{});}
  }
  else if(["/support","/code"].includes(cmd)||(String(m.reply_to_message?.from?.id)===moderation.bot&&m.reply_to_message?.text===SUPPORT_PROMPT)){
   await recoveryRequest(c,id,Number(u.update_id),["/support","/code"].includes(cmd)?t.slice(cmd.length).trim():t);
  }else if(cmd==="/approve_recovery"||cmd==="/deny_recovery"){
   if(c.group!==moderation.group||c.admin!==moderation.owner)return {ok:true};
   const parts=t.split(/\s+/),approve=cmd==="/approve_recovery";
   if(!/^[A-Za-z0-9_-]{22}$/.test(parts[1]||"")||! /^[1-9][0-9]{0,18}$/.test(parts[2]||"")||(approve?(parts.length!==4||parts[3]!=="TASDIQLAYMAN"):parts.length!==3)){
    if(id===c.admin)await send(c,id,"Buyruqni faqat maxsus shaxsiy tiklash so‘rovi xabaridan nusxalang.");return {ok:true};
   }
   await reviewRecovery(c,id,parts[2],parts[1],Number(u.update_id),approve);
   if(id===c.admin)await cleanupReviewedPhoto(c,parts[1]);
  }else if(cmd==="/recovery_audit"&&c.admin===moderation.owner&&id===c.admin){
   const r=await bridge(c,"recover/audit",{actor_telegram_id:id});const lines=r.items.map((x:any)=>[new Date(Number(x.created_at)*1000).toISOString().slice(0,19),clean(x.caller_telegram_id),clean(x.outcome),x.actor_telegram_id?"actor: "+clean(x.actor_telegram_id):"",x.matched_student_id?clean(x.matched_student_id):""].filter(Boolean).join(" · "));
   await send(c,id,"🔎 <b>So‘nggi kod tiklash auditi (UTC)</b>\n\n"+(lines.join("\n")||"So‘rovlar yo‘q"),{protect_content:true});
  }else if(/^\/start link_[A-Za-z0-9_-]{32}$/.test(t)){
   const member=await tg(c,'getChatMember',{chat_id:c.group,user_id:m.from.id});if(['left','kicked'].includes(member.status)||member.status==='restricted'&&!member.is_member){await send(c,id,'Avval BilimUZ Academy guruhiga qo‘shiling.');return {ok:true};}
   await bridge(c,'link',{telegram_id:id,code:t.slice('/start link_'.length)});await send(c,id,'✅ <b>BilimUZ akkauntingiz ulandi!</b>\n\nEndi testlarga guruhning o‘zida javob bering. Qayta ulash shart emas.',returnToQuiz(c));
  }else if(t==='/start quiz'){let bound=false;try{await bridge(c,'me',{telegram_id:id});bound=true;}catch(e){if(!(e instanceof RemoteError&&e.status===401))throw e;}if(bound){await send(c,id,'✅ Hisobingiz bog‘langan. Savollarga qaytib javob bering.',returnToQuiz(c));}else{await send(c,id,SUPPORT_PROMPT,{protect_content:true,reply_markup:{force_reply:true,input_field_placeholder:'Surat + ism-familiya'}});}}
  else if(cmd==='/unlink'){await bridge(c,'unlink',{telegram_id:id});await send(c,id,'Telegram ulanishi uzildi.');}
  else if(cmd==='/admin_payments'&&c.admin&&id===c.admin){const p=await bridge(c,'admin-payments');await send(c,id,`💳 <b>${clean(p.month)} · Administrator hisoboti</b>\n\n`+p.items.map((r:any)=>`${clean(r.name)} · ${payLabel(r.status)}${r.balance!==null?' · '+Number(r.balance).toLocaleString('uz-UZ')+' so‘m qoldiq':''}`).join('\n'));}
  else if(['/me','/tasks','/payment','/rank'].includes(cmd)){
   const p=await bridge(c,'me',{telegram_id:id});
   if(cmd==='/rank'){const r=await bridge(c,'ranking');const me=r.items.find((x:any)=>x.alias===p.alias);await send(c,id,`${clean(p.alias)} — ${me?`${me.rank}-o‘rin, ${me.xp} XP`:'Reyting tayyorlanmoqda'}.`,button('Kabinetni ochish',site(c)));}
   else if(cmd==='/payment'){await send(c,id,`💳 <b>Shaxsiy to‘lov</b>\n${payLabel(p.payment?.status)}\nMuddat: ${clean(p.payment?.due||'Belgilanmagan')}\nQoldiq: ${p.payment?.balance==null?'—':Number(p.payment.balance).toLocaleString('uz-UZ')+' so‘m'}`,button('Kabinetni ochish',site(c)));}
   else{await send(c,id,`👤 <b>${clean(p.alias)}</b>\n\n📝 Vazifalar:\n${p.assignments.map((a:any)=>`• ${clean(a.title)} · ${clean(a.status)} · ${clean(formatDue(a.due_at))}`).join('\n')||'Faol vazifa yo‘q'}`,button('Vazifalarni bajarish',site(c)));}
  }else await send(c,id,'👋 <b>BilimUZ Academy</b>\n\nBirinchi marta bo‘lsa, «Kodimni olish» orqali shu botda shaxsingizni tasdiqlang.\n\n/me — profil\n/tasks — vazifalar\n/payment — shaxsiy to‘lov\n/rank — umumiy reytingdagi o‘rningiz\n/unlink — ulanishni uzish\n/code — shaxsiy kodni olish',button('🆔 Kodimni olish',recoverySite));
 }catch(e){const needsLink=e instanceof RemoteError&&(e.status===401||e.status===409);await send(c,id,e instanceof RemoteError&&e.status===401?'Avval shu botda shaxsingizni tasdiqlang. «Kodimni olish» tugmasini bosing.':e instanceof RemoteError&&e.status===409?'Havola eskirgan yoki akkaunt band. Kabinetdan yangi havola oling.':'Hozircha amal bajarilmadi. Keyin urinib ko‘ring.',needsLink?button('🆔 Kodimni olish',recoverySite):{});}
 return {ok:true};}
Deno.serve(async req=>{const path=new URL(req.url).pathname;try{
 if(!["/health","/cron","/webhook","/duel-clock","/duel-setup","/lesson-upload"].some(x=>path.endsWith(x)))return json({ok:false},404);const c=await cfg();
 if(req.method==='GET'&&path.endsWith('/health'))return json({ok:true,configured:!!valid(c)});
 if(req.method!=='POST'||!valid(c))return json({ok:false},503);
 if(path.endsWith('/lesson-upload'))return await lessonUpload(c,req);
 if(path.endsWith('/duel-setup')){if(req.headers.get('authorization')!=='Bearer '+c.cronSecret)return json({ok:false},403);return json({ok:await duelOwner(duelIO(c),c.admin,'/duel_setup')});}
 if(path.endsWith('/duel-clock')){if(req.headers.get('authorization')!=='Bearer '+c.cronSecret)return json({ok:false},403);return json({ok:await duelClock(duelIO(c))});}
 if(path.endsWith('/cron')){if(req.headers.get('authorization')!=='Bearer '+c.cronSecret)return json({ok:false},403);return json(await tick(c));}
 if(path.endsWith('/webhook')){if(req.headers.get('x-telegram-bot-api-secret-token')!==c.telegramSecret)return json({ok:false},403);const raw=await req.text();if(raw.length>500000)return json({ok:false},413);return json(await webhook(c,JSON.parse(raw)));}
 return json({ok:false},404);
}catch(e){console.error('academy-bot request failed',e instanceof RemoteError?e.status:'internal');return json({ok:false},500);}});

