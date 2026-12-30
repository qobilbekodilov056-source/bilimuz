import {clean} from './logic.ts';
export const HONORS_TOPIC=138;
export const HONORS_GROUP="-1005845083504";
export const HONORS_OWNER="8762959789";
export function honorRows(items:unknown){
 if(!Array.isArray(items))return [];
 const valid=items.filter(x=>x&&Number.isInteger(Number(x.rank))&&Number(x.rank)>0&&typeof x.name==="string"&&x.name.trim()&&Number.isFinite(Number(x.xp))&&Number(x.xp)>=0);
 return valid.sort((a,b)=>Number(a.rank)-Number(b.rank)).slice(0,3).map(x=>({rank:Number(x.rank),name:String(x.name).trim().split(/\s+/).slice(0,2).join(" "),xp:Number(x.xp)}));
}
export function renderHonors(items:unknown,day:string,time:string,history=false){
 const rows=honorRows(items);
 
 const medals=["🥇","🥈","🥉"];
 return (history?"📜 <b>Bilimdonlar tarixi</b>":"🏆 <b>Bilimdonlar doskasi</b>")+
 "\n\n📅 "+clean(day)+" · "+clean(time)+" (Toshkent)\n\n"+
 (rows.length?rows.map((r,i)=>medals[i]+" "+r.rank+". <b>"+clean(r.name)+"</b>\n     "+r.xp.toLocaleString("en-US").replaceAll(","," ")+" XP").join("\n\n"):"Bugun shu vaqtgacha XP to‘plagan o‘quvchilar yo‘q.")+
 "\n\n"+(history?"Bugungi tasdiqlangan faoliyat XP natijasi (00:00–19:00).":"Bugun faoliyat orqali XP to‘plagan yetakchilar (00:00–19:00). Umumiy reyting alohida hisoblanadi.")+
 "\n\nBilimUZ Academy";
}

