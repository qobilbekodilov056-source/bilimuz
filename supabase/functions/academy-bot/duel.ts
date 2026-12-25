import {clean} from './logic.ts';
export type Player={id:string;name:string;count:5|10;joined:number};
export type Question={title:string;options:{id:string;text:string}[];correct:string[];topic?:string};
type Game={id:string;players:[Player,Player];ready:string[];phase:'ready'|'question'|'settle';deadline:number;index:number;questions:Question[];answers:[(string|null)[],(string|null)[]];tournament:boolean};
type Cup={week:string;phase:'register'|'play'|'done';entrants:Player[];round:Player[];winners:Player[];roundNo:number;champion?:Player};
export type Arena={topic?:number;message?:number;available?:number;poolUpdated?:string;achievements?:{day:string;text:string}[];queue:Player[];game?:Game;cup?:Cup;last?:string;streaks:Record<string,number>;privateResults?:{player:Player;text:string}[];dirty?:boolean};
export const fresh=():Arena=>({queue:[],streaks:{}});
export const nextAt=(s:Arena)=>s.dirty?Math.min(s.game?.deadline??Infinity,Date.now()+5000):s.game?.deadline??null;
export const weekKey=(at:number)=>{const d=new Date(at+5*3600000);d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.toISOString().slice(0,10);};
export function join(s:Arena,p:Player,cup=false):string{
 if(s.game?.players.some(x=>x.id===p.id))return 'Siz hozir dueldasiz.';
 const q=cup?s.cup?.phase==='register'?s.cup.entrants:null:s.queue;
 if(!q)return 'Turnir ro‘yxati ochiq emas.';
 if(q.some(x=>x.id===p.id))return 'Siz ro‘yxatdasiz.';
 if(q.length>=50)return 'Navbat to‘la.';
 q.push(p);return '✅ Ro‘yxatga qo‘shildingiz.';
}
export function pair(s:Arena,at:number,id=crypto.randomUUID()){
 if(s.game)return false;
 let participants:Player[]=[];
 let cup=false;
 if(s.cup?.phase==='play'){
  const t=s.cup;cup=true;
  while(t.round.length<2){
   if(t.round.length===1)t.winners.push(t.round.shift()!);
   if(t.winners.length<=1){t.champion=t.winners[0];t.phase='done';s.last=t.champion?'🏆 Haftalik turnir g‘olibi: '+t.champion.name:'Turnir durang bilan yakunlandi.';if(t.champion)achievement(s,at,s.last);break;}
   t.round=t.winners.splice(0);t.roundNo++;
  }
  if(t.phase==='play')participants=t.round.splice(0,2);
 }
 if(!participants.length){cup=false;if(s.queue.length<2)return false;participants=s.queue.splice(0,2);}
 const players=participants as [Player,Player];
 s.game={id,players,ready:[],phase:'ready',deadline:at+30000,index:0,questions:[],answers:[[],[]],tournament:cup};
 return true;
}
export function ready(s:Arena,id:string,match:string,at:number){const g=s.game;if(!g||g.id!==match||g.phase!=='ready'||at>=g.deadline||!g.players.some(p=>p.id===id))return false;if(!g.ready.includes(id))g.ready.push(id);return true;}
export function startQuestions(s:Arena,questions:Question[],at:number){
 const g=s.game;if(!g||g.phase!=='ready'||g.ready.length!==2||questions.length!==(g.tournament?10:g.players[0].count))throw Error('Tayyorlik mos emas');
 g.questions=questions;g.answers=[questions.map(()=>null),questions.map(()=>null)];g.index=0;g.phase='question';g.deadline=at+15000;
}
export function answer(s:Arena,id:string,match:string,index:number,option:string,at:number){
 const g=s.game;if(!g||g.id!==match||g.phase!=='question'||g.index!==index||at>=g.deadline)return 'Savol yopilgan.';
 const side=g.players.findIndex(p=>p.id===id);if(side<0)return 'Faqat faol duel ishtirokchilari javob beradi.';
 if(!g.questions[index].options.some(o=>o.id===option))return 'Variant noto‘g‘ri.';
 if(g.answers[side][index]!==null)return 'Avval javob bergansiz.';
 g.answers[side][index]=option;return '✅ Javob qabul qilindi.';
}
export function advance(s:Arena,at:number){const g=s.game;if(!g)return false;
 if(g.phase==='ready'&&at>=g.deadline){
  const present=g.players.filter(p=>g.ready.includes(p.id));
  if(g.tournament){if(present.length===1)s.cup?.winners.push(present[0]);}
  else s.queue.unshift(...present);
  s.last='⏳ Tayyor bo‘lmagan ishtirokchi navbatdan chiqdi.';delete s.game;return true;
 }
 if(g.phase==='question'&&(at>=g.deadline||g.answers.every(a=>a[g.index]!==null))){
  if(g.index+1===g.questions.length){g.phase='settle';g.deadline=at;}
  else{g.index++;g.deadline=at+15000;}
  return true;
 }
 return false;
}
function achievement(s:Arena,at:number,text:string){const day=new Date(at+5*3600000).toISOString().slice(0,10);s.achievements=[...(s.achievements??[]),{day,text}].slice(-60);}
export function finish(s:Arena,result:any,at:number){
 const g=s.game;if(!g||g.phase!=='settle')throw Error('Duel yakunlanmagan');
 const [l,r]=g.players;const winner=result.outcome==='left'?l:result.outcome==='right'?r:undefined;
 for(const p of g.players){s.streaks[p.id]=winner?.id===p.id?(s.streaks[p.id]||0)+1:0;}
 if(g.tournament&&winner)s.cup?.winners.push(winner);
 const streak=winner?s.streaks[winner.id]:0;if(winner&&[3,5,10].includes(streak))achievement(s,at,'🔥 '+winner.name+' · '+streak+' ketma-ket g‘alaba');
 s.last=(winner?'🏆 '+winner.name+' yutdi!':'🤝 Durang!')+'\n'+l.name+': '+result.left.correct+'/'+g.questions.length+' · +'+result.left.xp+' XP\n'+r.name+': '+result.right.correct+'/'+g.questions.length+' · +'+result.right.xp+' XP'+([3,5,10].includes(streak)?'\n🔥 '+streak+' ketma-ket g‘alaba!':'');
 s.privateResults=g.players.map((player,i)=>({player,text:'📋 Duel natijangiz\n\n'+g.questions.map((q,j)=>{const a=g.answers[i][j];return q.correct.includes(a??'')?'':(j+1)+'. '+q.title+'\nTo‘g‘ri: '+q.options.find(o=>q.correct.includes(o.id))?.text;}).filter(Boolean).join('\n\n').slice(0,3000)}));
 delete s.game;pair(s,at);
}
const btn=(text:string,callback_data:string)=>({text,callback_data});
const key=(g:Game)=>g.id.replaceAll('-','');
export function render(s:Arena){
 const g=s.game;const rows:any[][]=[];let text='⚔️ <b>BilimUZ Duel</b>\nYagona platforma XP reytingi\n\n';
 if(s.last)text+=clean(s.last)+'\n\n';
 if(g){text+='<b>'+clean(g.players[0].name)+' × '+clean(g.players[1].name)+'</b>\n';
  if(g.phase==='ready'){text+='⏳ 30 soniya ichida ikkala ishtirokchi tayyorligini tasdiqlasin.\n'+g.ready.length+'/2 tayyor';rows.push([btn('✅ Tayyor','d:r:'+key(g))]);}
  else if(g.phase==='question'){const q=g.questions[g.index];text+= '🧠 '+(g.index+1)+'/'+g.questions.length+' · 15 soniya\n\n'+clean(q.title)+'\n\nJavoblar: '+g.answers.filter(a=>a[g.index]!==null).length+'/2';q.options.forEach((o,i)=>rows.push([btn(o.text.slice(0,100),'d:a:'+key(g)+':'+g.index+':'+i)]));}
  else text+='⏳ Natija platformaga yozilmoqda.';
  text+='\n\n';
 }else text+=(Number(s.available??0)>=5?'🟢 Navbat ochiq. Ikki kishi qo‘shilganda duel boshlanadi.':'⏳ O‘tilgan, tasdiqlangan savollar banki to‘ldirilmoqda. Duel avtomatik ochiladi.')+'\n\n';
 text+='Navbat: '+s.queue.length+'\n'+s.queue.slice(0,8).map((p,i)=>(i+1)+'. '+clean(p.name)).join('\n');
 const modes=[];if(Number(s.available??0)>=5)modes.push(btn('⚡ 5 savol','d:j:5'));if(Number(s.available??0)>=10)modes.push(btn('🎯 10 savol','d:j:10'));if(modes.length)rows.push(modes);if(g||s.queue.length)rows.push([btn('Navbatdan chiqish','d:l')]);
 if(s.cup){text+='\n\n🏆 Haftalik turnir · '+clean(s.cup.week)+'\n'+(s.cup.phase==='register'?'Ro‘yxat: '+s.cup.entrants.length:s.cup.phase==='play'?'Bosqich: '+s.cup.roundNo:s.cup.champion?'G‘olib: '+clean(s.cup.champion.name):'Yakunlandi');if(s.cup.phase==='register'&&Number(s.available??0)>=10)rows.push([btn('🏆 Turnirga qo‘shilish','d:t')]);}
 rows.push([{text:'🔗 Botni ulash',url:'https://bilimuz.dpdns.org/student?academy=link'},{text:'🆔 Kodimni olish',url:'https://t.me/BilimUZAcademyBot?start=support'}]);
 return {text,reply_markup:{inline_keyboard:rows}};
}
