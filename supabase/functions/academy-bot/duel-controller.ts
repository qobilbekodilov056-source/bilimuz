import {type Arena,type Player,fresh,nextAt,weekKey,join,pair,ready,startQuestions,answer,advance,finish,render} from './duel.ts';
import { clean } from './logic.ts';
type IO={
 group:string;owner:string;
 rpc:(name:string,body:Record<string,unknown>)=>Promise<any>;
 bridge:(name:string,body:Record<string,unknown>)=>Promise<any>;
 tg:(method:string,body:Record<string,unknown>)=>Promise<any>;
 send:(id:string,text:string,extra?:Record<string,unknown>)=>Promise<any>;
 rankCache:()=>Promise<any[]>;
};
const GROUP='-1005845083504',OWNER='8762959789';
async function refreshPool(io:IO,s:Arena){const p=await io.bridge('duel/availability',{});s.available=Number(p.available)||0;s.poolUpdated=new Date(Date.now()+5*3600000).toISOString().slice(0,10);}
const enabled=(io:IO)=>io.group===GROUP&&io.owner===OWNER;
const call=(io:IO,token:string,s:Arena,release=false)=>io.rpc(release?'academy_duel_release':'academy_duel_checkpoint',{p_token:token,p_state:s,p_next_at:nextAt(s)===null?null:new Date(nextAt(s)!).toISOString()});
async function locked(io:IO,action:(s:Arena,checkpoint:()=>Promise<void>)=>Promise<void>){
 const token=crypto.randomUUID(),rows=await io.rpc('academy_duel_acquire',{p_token:token});
 if(!Array.isArray(rows)||rows.length!==1)return false;
 const original=rows[0].state as Partial<Arena>,s={...fresh(),...original};
 const checkpoint=async()=>{if(await call(io,token,s)!==true)throw Error('Duel lease lost');};
 try{await action(s,checkpoint);}
 finally{if(await call(io,token,s,true)!==true)throw Error('Duel lease lost');}
 return true;
}
async function redraw(io:IO,s:Arena,checkpoint:()=>Promise<void>){
 if(!s.topic||!s.message)return;
 s.dirty=true;await checkpoint();
 try{await io.tg('editMessageText',{chat_id:io.group,message_id:s.message,parse_mode:'HTML',...render(s)});}
 catch(e:any){if(!String(e?.message).toLowerCase().includes('message is not modified'))throw e;}
 s.dirty=false;
}
async function transition(io:IO,s:Arena,checkpoint:()=>Promise<void>){
 const g=s.game;if(!g)return;
 if(g.phase==='ready'&&g.ready.length===2&&Date.now()<g.deadline){
  try{const p=await io.bridge('duel/start',{match_id:g.id,left:g.players[0].id,right:g.players[1].id,count:g.tournament?10:g.players[0].count});startQuestions(s,p.questions,Date.now());}
  catch(e:any){if(e?.status===409||e?.status===401){s.last='Savollar yetarli emas yoki akkaunt bog‘lanishi o‘zgargan. XP yozilmadi.';if(g.tournament&&s.cup)s.cup.phase='done';delete s.game;return;}throw e;}
 }
 else advance(s,Date.now());
 if(s.game?.phase==='settle'){
  const m=s.game;await checkpoint();
  try{const r=await io.bridge('duel/settle',{match_id:m.id,left:m.players[0].id,right:m.players[1].id,left_answers:m.answers[0],right_answers:m.answers[1]});finish(s,r,Date.now());await checkpoint();}
  catch(e:any){if(e?.status===409||e?.status===401){s.last='Duel bekor qilindi: akkaunt yoki vaqt o‘zgargan. XP yozilmadi.';delete s.game;if(m.tournament&&s.cup)s.cup.phase='done';}else{m.deadline=Date.now()+15000;throw e;}}
 }
 if(!s.game)pair(s,Date.now());
}
async function privateResults(io:IO,s:Arena,checkpoint:()=>Promise<void>){
 const pending=s.privateResults??[];if(!pending.length)return;
 delete s.privateResults;await checkpoint();
 for(const x of pending)if(x.text.trim()!=='📋 Duel natijangiz')await io.send(x.player.id,clean(x.text),{protect_content:true}).catch(()=>{});
}
export async function duelClock(io:IO){if(!enabled(io))return false;return locked(io,async(s,checkpoint)=>{if(!s.topic||!s.message)return;await transition(io,s,checkpoint);await redraw(io,s,checkpoint);await privateResults(io,s,checkpoint);});}
function badge(xp:unknown){const n=Number(xp);return !Number.isFinite(n)?'':n>=1500?'💎 ':n>=1000?'🥇 ':n>=500?'🥈 ':'🥉 ';}
export async function duelCallback(io:IO,q:any){
 if(!enabled(io)||q.from?.is_bot||String(q.message?.chat?.id)!==io.group)return false;
 const data=String(q.data||'');if(!data.startsWith('d:'))return false;
 let info='Duel hozir band. Yana bosing.';
 try{
  const did=await locked(io,async(s,checkpoint)=>{
   if(!s.topic||Number(q.message?.message_thread_id)!==s.topic||Number(q.message?.message_id)!==s.message){info='Bu tugma eskirgan.';return;}
   const id=String(q.from.id),p=data.split(':');
   // Convert compact UUID from callback to full form, exact match only.
   const match=s.game?.id.replaceAll('-','')===p[2]?s.game.id:'';
   const now=Date.now();
   if((p[1]==='j'&&['5','10'].includes(p[2])&&p.length===3)||(p[1]==='t'&&p.length===2)){
    if(Number(s.available??0)<(p[1]==='t'||p[2]==='10'?10:5)){info='Tasdiqlangan o‘tilgan savollar yetarli emas.';return;}
    if(s.queue.some(x=>x.id===id)&&p[1]==='j'){info='Siz navbatdasiz.';return;}
    const member=await io.tg('getChatMember',{chat_id:io.group,user_id:Number(id)});
    if(!['creator','administrator','member'].includes(member.status)&&!(member.status==='restricted'&&member.is_member)){info='Avval guruhga a’zo bo‘ling.';return;}
    let profile;try{profile=await io.bridge('duel/profile',{telegram_id:id});}catch(e:any){if(e?.status===401){info='Avval BilimUZ akkauntingizni ulang.';return;}throw e;}
    const rank=(await io.rankCache()).find(r=>r.alias===profile.alias);
    const player:Player={id,name:badge(rank?.xp)+String(profile.name).slice(0,80),count:p[2]==='5'?5:10,joined:now};
    info=join(s,player,p[1]==='t');if(!s.game)pair(s,Date.now());
   }else if(p[1]==='l'&&p.length===2){
    const before=s.queue.length;s.queue=s.queue.filter(x=>x.id!==id);
    if(s.cup?.phase==='register')s.cup.entrants=s.cup.entrants.filter(x=>x.id!==id);
    info=before!==s.queue.length?'Navbatdan chiqdingiz.':'Faol duelni navbat tugmasidan bekor qilib bo‘lmaydi.';
   }else if(p[1]==='r'&&p.length===3){info=ready(s,id,match,now)?'✅ Tayyorlik tasdiqlandi.':'Taklif eskirgan yoki Siz ishtirokchi emassiz.';}
   else if(p[1]==='a'&&p.length===5){const index=Number(p[3]),option=Number(p[4]);const g=s.game;const o=g&&Number.isInteger(index)&&Number.isInteger(option)?g.questions[index]?.options[option]:undefined;info=o?answer(s,id,match,index,o.id,now):'Variant eskirgan.';}
   else {info='Tugma eskirgan.';return;}
   // Persist accepted input before any bridge call; retries never alter the first answer.
   s.dirty=true;await checkpoint();
   // Acknowledge promptly; result/next question is rendered after this.
   await io.tg('answerCallbackQuery',{callback_query_id:q.id,text:info}).catch(()=>{});
   await transition(io,s,checkpoint);await redraw(io,s,checkpoint);await privateResults(io,s,checkpoint);
   info='';
  });
  if(!did||info)await io.tg('answerCallbackQuery',{callback_query_id:q.id,text:info||'Qayta urinib ko‘ring.',show_alert:true}).catch(()=>{});
 }catch{await io.tg('answerCallbackQuery',{callback_query_id:q.id,text:'Amal vaqti tugadi. Qayta urinib ko‘ring.',show_alert:true}).catch(()=>{});}
 return true;
}
export async function duelOwner(io:IO,id:string,cmd:string){
 if(!enabled(io)||id!==io.owner||!['/duel_setup','/duel_cup','/duel_cup_start','/duel_refresh'].includes(cmd))return false;
 let ack='✅ Duel yangilandi.';
 const ok=await locked(io,async(s,checkpoint)=>{
  if(cmd==='/duel_setup'){
   await refreshPool(io,s);
   if(!s.topic){const pending=(s as any).setupPending;if(pending){ack='Topic yaratish natijasi noaniq. Avval guruhni tekshiring.';return;}
    (s as any).setupPending=true;await checkpoint();const topic=await io.tg('createForumTopic',{chat_id:io.group,name:'⚔️ Duel'});s.topic=topic.message_thread_id;delete (s as any).setupPending;await checkpoint();
   }
   if(!s.message){if((s as any).messagePending){ack='Duel xabarini guruhda tekshiring.';return;}(s as any).messagePending=true;await checkpoint();const m=await io.tg('sendMessage',{chat_id:io.group,message_thread_id:s.topic,parse_mode:'HTML',disable_notification:true,...render(s)});s.message=m.message_id;delete (s as any).messagePending;await checkpoint();await io.tg('pinChatMessage',{chat_id:io.group,message_id:s.message,disable_notification:true}).catch(()=>{});}
   ack='✅ Duel topici tayyor: https://t.me/bilimuz_dpdns_org/'+s.topic;
  }else if(!s.topic||!s.message){ack='Avval /duel_setup buyrug‘ini yuboring.';return;}
  else if(cmd==='/duel_cup'){
   if(Number(s.available??0)<10){ack='Turnir uchun 10 ta tasdiqlangan savol kerak.';return;}
   const week=weekKey(Date.now());if(s.cup?.week===week||s.cup?.phase==='play'||s.cup?.phase==='register'){ack='Haftalik turnir allaqachon mavjud.';return;}
   s.cup={week,phase:'register',entrants:[],round:[],winners:[],roundNo:1};ack='🏆 Haftalik turnirga ro‘yxat ochildi.';
  }else if(cmd==='/duel_cup_start'){
   if(s.cup?.phase!=='register'||s.cup.entrants.length<2){ack='Kamida ikki o‘quvchi ro‘yxatdan o‘tishi kerak.';return;}
   s.cup.phase='play';s.cup.round=s.cup.entrants.slice();s.cup.entrants=[];if(!s.game)pair(s,Date.now());ack='🏆 Turnir navbatga qo‘yildi.';
  }
  if(cmd==='/duel_refresh')await refreshPool(io,s);
  await redraw(io,s,checkpoint);
 });
 await io.send(id,ok?ack:'Duel band, keyinroq urinib ko‘ring.');return true;
}

export async function duelDailyRefresh(io:IO){if(!enabled(io))return false;return locked(io,async(s,checkpoint)=>{if(!s.topic||!s.message||s.game||s.poolUpdated===new Date(Date.now()+5*3600000).toISOString().slice(0,10))return;await refreshPool(io,s);await redraw(io,s,checkpoint);});}
