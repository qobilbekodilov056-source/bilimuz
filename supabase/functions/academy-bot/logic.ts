export const UZ_OFFSET=5*60*60*1000;
export const DAILY_HOURS=[8,11,14,17];
export function localClock(ms=Date.now()) {const date=new Date(ms+UZ_OFFSET);return {day:date.toISOString().slice(0,10),hour:date.getUTCHours(),minute:date.getUTCMinutes()};}
export function dueSlots(ms:number,reviewHour=18){const {day,hour}=localClock(ms);return {daily:DAILY_HOURS.flatMap((h,i)=>hour===h?[i]:[]),review:hour===reviewHour,ranking:DAILY_HOURS.includes(hour)||hour===reviewHour+1, payments:day>="2027-01-01"&&hour===10};}
export const clean=(x:unknown)=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function answerData(day:string,slot:number,phase:'daily'|'review',id:string){return `a|${day}|${slot}|${phase==='daily'?'d':'r'}|${id}`;}
export function parseAnswer(data:string){const m=/^a\|(\d{4}-\d\d-\d\d)\|([0-3])\|([dr])\|([A-Za-z0-9_-]{1,32})$/.exec(data);if(!m)return null;return {day:m[1],slot:Number(m[2]),phase:m[3]==='d'?'daily':'review',option_id:m[4]};}
export function formatDue(ts:unknown){return typeof ts==='number'&&ts>0?new Intl.DateTimeFormat('uz-UZ',{timeZone:'Asia/Tashkent',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(ts*1000)):'Muddatsiz';}
export function groupRanking(items:{alias:string,name?:string,rank:number,xp:number}[]){
 const rows=items.map(r=>{
  const name=String(r.name??'').trim().split(/\s+/).slice(0,2).join(' ')||r.alias;
  const rank=r.rank<=3?['','🥇','🥈','🥉'][r.rank]:'▫️';
  return `${rank} ${r.rank}. <b>${clean(name)}</b>\n     ${Number(r.xp).toLocaleString('en-US').replaceAll(',',' ')} XP`;
 });
 return '🏆 <b>BilimUZ · Umumiy reyting</b>\n\n'+rows.join('\n\n')+'\n\nBarcha guruhlar · Joriy natijalar.';
}
export function payLabel(s:string){return ({paid:'✅ To‘langan',partial:'◐ Qisman',unpaid:'⏳ To‘lanmagan',not_set:'— Hisob belgilanmagan'} as Record<string,string>)[s]||'—';}

export function quizTopicUrl(group:string,topic:number){const m=/^-100([1-9]\d*)$/.exec(group);if(!m||!Number.isSafeInteger(topic)||topic<=1)return null;return `https://t.me/c/${m[1]}/${topic}`;}

// Moderate only freshly delivered, ordinary content in the exact Academy forum.
// No historical scan, global mute, content storage, or cross-chat deletion.
const MODERATED_CONTENT = ["text","animation","audio","document","paid_media","photo","sticker","story","video","video_note","voice","contact","dice","game","poll","venue","location","checklist","invoice","giveaway","giveaway_winners","web_app_data","users_shared","chat_shared"];
export type ForumModerationConfig={group:string;openTopic:number;owner:string;bot:string;activateAt:number};
export function protectedForumMessage(u:any,c:ForumModerationConfig,now=Math.floor(Date.now()/1000)):number|null{
 const m=u?.message;
 if(!m||u.callback_query||m.chat?.type!=="supergroup"||!m.chat?.is_forum||String(m.chat.id)!==c.group)return null;
 if(!/^-100[1-9][0-9]+$/.test(c.group)||!Number.isSafeInteger(c.openTopic)||c.openTopic<=1||!/^\d+$/.test(c.owner)||!/^\d+$/.test(c.bot)||!Number.isSafeInteger(c.activateAt)||c.activateAt<=0)return null;
 if(!Number.isSafeInteger(m.message_id)||m.message_id<=0||!Number.isSafeInteger(m.date)||m.date<c.activateAt||m.date<now-300||m.date>now+30)return null;
 // General has no topic flag; never mistake its reply/thread IDs for the open topic.
 if(m.is_topic_message===true&&Number(m.message_thread_id)===c.openTopic)return null;
 // The Telegram group itself represents legitimate anonymous administrators.
 if(m.sender_chat&&String(m.sender_chat.id)===c.group)return null;
 if(!m.sender_chat&&[c.owner,c.bot].includes(String(m.from?.id)))return null;
 if(m.is_automatic_forward===true||(!m.from&&!m.sender_chat))return null;
 if(!MODERATED_CONTENT.some(k=>Object.prototype.hasOwnProperty.call(m,k)))return null;
 return m.message_id;
}
