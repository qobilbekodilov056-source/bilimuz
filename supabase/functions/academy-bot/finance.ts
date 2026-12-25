import {clean} from './logic.ts';
type IO={
 id:string;owner:string;group:string;
 bridge:(path:string,data:Record<string,unknown>)=>Promise<any>;
 tg:(method:string,data:Record<string,unknown>)=>Promise<any>;
 send:(chat:string,text:string,extra?:Record<string,unknown>)=>Promise<any>;
 getPrompt:()=>Promise<any>;putPrompt:(value:Record<string,unknown>)=>Promise<void>;
};
const money=(n:unknown)=>n==null?'Belgilanmagan':Number(n).toLocaleString('en-US').replaceAll(',',' ')+' so‘m';
const button=(text:string,code:string)=>({text,callback_data:'f:'+code});
const keyboard=(rows:any[][])=>({reply_markup:{inline_keyboard:rows},protect_content:true});
const validId=(v:string)=>/^[1-9][0-9]{0,18}$/.test(v);
const token=(v:string)=>/^[A-Za-z0-9_-]{22}$/.test(v);
const student=(v:string)=>/^[A-Za-z0-9_-]{1,48}$/.test(v);
const positive=(v:string)=>/^\d{1,10}$/.test(v)&&Number(v)>0&&Number(v)<=1e9?Number(v):null;
async function member(io:IO,id=io.id){
 try{const x=await io.tg('getChatMember',{chat_id:io.group,user_id:Number(id)});return (['creator','administrator','member'].includes(x.status)||(x.status==='restricted'&&x.is_member===true))&&!x.user?.is_bot?x:null;}catch{return null;}
}
const privateSend=(io:IO,text:string,extra:Record<string,unknown>={})=>io.send(io.id,text,{protect_content:true,...extra});
async function api(io:IO,path:string,data:Record<string,unknown>={},verified?:boolean){const ok=verified??!!await member(io);return io.bridge('finance/'+path,{actor_telegram_id:io.id,member:ok,...data});}
function menu(role:string,active:boolean){
 const rows:any[][]=[[button('👥 O‘quvchilar','list:0'),button('🔎 Qidirish','search')],[button('📊 Hisobot','report'),button('🧾 Cheklar','history:receipts:0')],[button('🏦 Bankka topshirish','bank'),button('📒 Bank yozuvlari','history:bank:0')]];
 if(role==='owner')rows.push([button('👤 Xodimlar','staff'),button('🔎 Audit','history:audit:0')],[button('🏆 Bonus va chegirmalar','bonuslist:0'),button('Bonus yozuvlari','history:bonuses:0')]);
 return {text:'💳 <b>BilimUZ Finance</b>\n'+(role==='owner'?'Egasi':'To‘lov qabul qiluvchi')+'\n'+(active?'Ichki hisob, rasmiy fiskal chek emas.':'To‘lov qabul qilish 2027-yil 1-yanvar 00:00 dan boshlanadi.'),rows};
}
async function showMenu(io:IO,role:string,active:boolean){const m=menu(role,active);await privateSend(io,m.text,keyboard(m.rows));}
async function prompt(io:IO,kind:string,target:string,label:string){
 const m=await privateSend(io,'📝 Finance: '+label,{reply_markup:{force_reply:true,input_field_placeholder:kind==='search'?'Ism familiya':'Qiymatni yozing'}});
 await io.putPrompt({kind,target,message_id:m.message_id,expires_at:Date.now()+300000});
}
async function preview(io:IO,operation:string,target:string,a?:number,reference='',entry_date?:string,targetMember?:any,billingMonth?:string,percent?:number){
 const r=await api(io,'preview',{operation,target,...(a!==undefined?{amount:a}:{}),reference,...(entry_date?{entry_date}:{}),...(targetMember?{target_member:true}:{}),...(billingMonth?{billing_month:billingMonth}:{}),...(percent?{percent}:{})});
 const p=r.preview;
 let title='Tasdiqlash',description='';
 if(operation==='invite'){title='Xodimni taklif qilish';description='Telegram ID: '+clean(target)+'\nIsm: '+clean([targetMember?.user?.first_name,targetMember?.user?.last_name].filter(Boolean).join(' '))+'\nFaqat moliya roli. Guruh admin huquqi berilmaydi.';}
 else if(operation==='revoke'){title='Xodim ruxsatini bekor qilish';description='Telegram ID: '+clean(p.target);}
 else if(operation==='payment'||operation==='payment_reversal'){title=operation==='payment'?'To‘lovni qabul qilish':'To‘lovni bekor qilish';description=clean(p.name)+'\nOy: '+clean(p.month)+'\nSumma: '+money(p.amount)+'\nAvval: '+money(p.paid)+'\nKeyin: '+money(p.paid+(operation==='payment'?p.amount:-p.amount));}
 else if(operation==='bonus'||operation==='bonus_reversal'){title=operation==='bonus'?'Bonus chegirmasi':'Bonusni bekor qilish';description=clean(p.name)+' · '+clean(p.month)+'\nAsosiy tarif: '+money(p.base)+'\nFoiz: '+p.percent+'% · '+money(p.amount)+'\nAvvalgi chegirma: '+money(p.before_discount)+'\nYangi chegirma: '+money(p.after_discount)+'\nYangi qoldiq: '+money(p.new_remaining)+'\n'+(operation==='bonus'?'Mavjud chegirma saqlanadi, bonus qo‘shiladi.':'Faqat tanlangan bonus bekor qilinadi.')+' Pul qaytarilmaydi.';}
 else{title=({deposit:'Bankka topshirildi',return:'Bankdan qaytdi',bank_reversal:'Bank yozuvini bekor qilish'} as any)[operation];description='Xodim ID: '+clean(p.collector)+'\nSana: '+clean(p.date)+'\nSumma: '+money(p.amount)+'\nFaqat ichki hisob yozuvi; pul o‘tkazilmaydi.';}
 const cb='confirm:'+r.intent_id+(operation==='invite'?':'+target:'');
 await privateSend(io,'⚠️ <b>'+title+'</b>\n\n'+description+(reference?'\nIzoh: '+clean(reference):'')+'\n\n5 daqiqa ichida tasdiqlang.',keyboard([[button('✅ Tasdiqlash',cb)],[button('❌ Bekor qilish','cancel:'+r.intent_id)]]));
}
async function list(io:IO,page:number,search='',bonusMode=false){
 const p=await api(io,'students',{page,search});
 const lines=p.items.map((s:any,i:number)=>(i+1)+'. '+clean(s.name)+'\n   '+money(s.expected)+' · to‘langan '+money(s.paid)+' · qoldiq '+money(s.remaining));
 const rows=p.items.filter((s:any)=>bonusMode||s.expected!==null).map((s:any)=>[button(String(s.name).slice(0,80),(bonusMode?'bon:':'s:')+s.student_id)]);
 if(!search){const nav=[];if(page>0)nav.push(button('◀️',(bonusMode?'bonuslist:':'list:')+(page-1)));if(p.more)nav.push(button('▶️',(bonusMode?'bonuslist:':'list:')+(page+1)));if(nav.length)rows.push(nav);}
 rows.push([button('🔎 Qidirish',bonusMode?'bonussearch':'search'),button('↩️ Menyu','menu')]);
 await privateSend(io,'👥 <b>'+clean(p.month)+' · O‘quvchilar</b>\n\n'+(lines.join('\n\n')||'Hisoblar yo‘q')+(search&&p.more?'\nQidiruvni aniqroq yozing.':''),keyboard(rows));
}
async function staff(io:IO){
 const p=await api(io,'staff');const lines=p.items.map((s:any)=>clean(s.telegram_id)+' — '+clean(s.status));
 const rows=p.items.filter((s:any)=>['invited','active'].includes(s.status)).map((s:any)=>[button('Bekor qilish '+s.telegram_id,'revoke:'+s.telegram_id)]);
 rows.push([button('➕ Xodim taklif qilish','invite')],[button('↩️ Menyu','menu')]);
 await privateSend(io,'👤 <b>Moliya xodimlari</b>\n'+(lines.join('\n')||'Hali xodim tayinlanmagan.'),keyboard(rows));
}
async function history(io:IO,kind:string,page:number,role:string){
 const p=await api(io,'history',{kind,page});const rows:any[][]=[];const labels:Record<string,string>={payment:'To‘lov',payment_reversal:'To‘lov bekor qilindi',deposit:'Bankka topshirildi',return:'Bankdan qaytdi',deposit_reversal:'Topshirish bekor qilindi',return_reversal:'Qaytim bekor qilindi'};
 const lines=p.items.map((x:any)=>{
  if(kind==='bonuses'){if(role==='owner'&&x.kind==='bonus')rows.push([button('Bonusni bekor qilish '+x.id.slice(0,6),'borev:'+x.id)]);return clean(x.student_name)+' · '+clean(x.month)+' · '+Number(x.percent)+'% · '+money(x.amount)+'\nChegirma '+money(x.before_discount)+' → '+money(x.after_discount)+' · '+clean(x.reason);}
  if(kind==='audit')return clean(new Date(x.created_at*1000).toISOString().slice(0,16))+' · '+clean(x.actor_telegram_id)+' · '+clean(x.action)+' · '+clean(x.outcome)+' · '+clean(x.target_id||'');
  const detail=kind==='receipts'?clean(x.student_name)+' · '+clean(x.month):clean(x.date);
  if(role==='owner'&&kind==='receipts'&&x.kind==='payment')rows.push([button('Bekor qilish '+x.id.slice(0,6),'rev:'+x.id)]);
  if(role==='owner'&&kind==='bank'&&x.kind==='deposit')rows.push([button('Bankdan qaytdi '+x.id.slice(0,6),'ret:'+x.id),button('Bekor qilish','brev:'+x.id)]);
  if(role==='owner'&&kind==='bank'&&x.kind==='return')rows.push([button('Qaytimni bekor qilish '+x.id.slice(0,6),'brev:'+x.id)]);
  return clean(labels[x.kind]||x.kind)+' · '+detail+'\n'+money(x.amount)+' · Xodim '+clean(x.collector)+' · qayd '+clean(x.id.slice(0,6))+(x.reference?' · '+clean(x.reference):'');
 });
 const nav=[];if(page>0)nav.push(button('◀️','history:'+kind+':'+(page-1)));if(p.more)nav.push(button('▶️','history:'+kind+':'+(page+1)));if(nav.length)rows.push(nav);rows.push([button('↩️ Menyu','menu')]);
 await privateSend(io,'📒 <b>Yozuvlar · ichki hisob</b>\n\n'+(lines.join('\n\n')||'Yozuvlar yo‘q'),keyboard(rows));
}
async function report(io:IO){
 const p=await api(io,'report');const lines=p.totals.map((x:any)=>'Xodim '+clean(x.collector)+'\nQabul: '+money(x.collected)+'\nBankka topshirildi: '+money(x.deposited)+'\nBankdan qaytdi: '+money(x.returned)+'\nXodimda qoldiq: '+money(x.custody)+'\nBankda kutilmoqda: '+money(x.pending_bank));
 const x=p.reconciliation;await privateSend(io,'📊 <b>Ichki moliya hisoboti</b>\n\n'+lines.join('\n\n')+(x?'\n\n'+clean(x.month)+' · Platformada to‘langan: '+money(x.canonical_paid)+'\nBot cheklari: '+money(x.bot_net)+'\nBoshqa platforma yozuvlari: '+money(x.other_platform)+'\nMos kelmagan audit: '+Number(x.unmatched_audit):''),keyboard([[button('↩️ Menyu','menu')]]));
}
async function bank(io:IO,role:string){
 if(role==='collector'){await prompt(io,'deposit',io.id,'Bankka topshirilgan summa (masalan 100000 | 2027-01-10 | izoh). Faqat summa ham yetarli.');return;}
 const s=await api(io,'staff');const rows=[[button('O‘zimdan','dep:'+io.id)],...s.items.filter((x:any)=>x.status==='active'||x.status==='revoked').map((x:any)=>[button('Xodim '+x.telegram_id,'dep:'+x.telegram_id)]),[button('Bankdan qaytdi – yozuvni tanlang','history:bank:0')],[button('↩️ Menyu','menu')]];
 await privateSend(io,'🏦 <b>Bankka topshirish</b>\nFaqat mavjud pul qayd qilinadi, bank amali bajarilmaydi.',keyboard(rows));
}
async function confirm(io:IO,key:string,target?:string){
 const targetMember=target?await member(io,target):undefined;
 const r=await api(io,'confirm',{intent_id:key,...(target?{target_telegram_id:target,target_member:!!targetMember}: {})});
 if(r.invite&&r.target===target&&token(r.invite)){
  const url='https://t.me/BilimUZAcademyBot?start=finance_'+r.invite;
  try{await io.send(target!,'💳 BilimUZ moliya roli uchun shaxsiy taklif. Faqat o‘zingiz qabul qiling.',{protect_content:true,reply_markup:{inline_keyboard:[[{text:'Taklifni qabul qilish',url}]]}});}catch{/* owner can pass the identity-bound link */}
  await privateSend(io,'✅ Taklif tayyor. U faqat yuqoridagi aniq Telegram ID uchun amal qiladi. 24 soat ichida qabul qilinishi kerak.',{reply_markup:{inline_keyboard:[[{text:'Shaxsiy taklif havolasi',url}],[button('↩️ Menyu','menu')]]}});return;
 }
 if(r.revoked_target&&validId(r.revoked_target)){await io.tg('deleteMyCommands',{scope:{type:'chat',chat_id:Number(r.revoked_target)}}).catch(()=>{});}
 if(r.receipt){const x=r.receipt;await privateSend(io,'✅ <b>Ichki to‘lov qaydi</b>\n'+clean(x.student_name)+' · '+clean(x.month)+'\n'+money(x.amount)+'\nJami to‘langan: '+money(x.paid)+'\nQoldiq: '+money(x.remaining)+'\nHolat: '+({paid:'To‘liq',partial:'Qisman',unpaid:'To‘lanmagan'} as any)[x.status]+'\nQayd: <code>'+clean(x.id)+'</code>\nQabul qiluvchi: '+clean(x.collector)+' · Qayd etuvchi: '+clean(x.actor)+'\nPlatforma egasi delegatsiyasi; bu fiskal chek emas.'+(r.replayed?'\nAvval qayd etilgan.':''),keyboard([[button('↩️ Menyu','menu')]]));return;}
 if(r.bonus){const x=r.bonus;await privateSend(io,'✅ <b>Bonus qaydi</b>\n'+clean(x.student_name)+' · '+clean(x.month)+'\n'+x.percent+'% · '+money(x.amount)+'\nYangi chegirma: '+money(x.after_discount)+'\nQayd: '+clean(x.id),keyboard([[button('↩️ Menyu','menu')]]));return;}
 if(r.bank){const x=r.bank;await privateSend(io,'✅ <b>Ichki bank hisobi</b>\n'+clean(({deposit:'Bankka topshirildi',return:'Bankdan qaytdi',deposit_reversal:'Topshirish bekor qilindi',return_reversal:'Qaytim bekor qilindi'} as any)[x.kind]||x.kind)+' · '+money(x.amount)+'\nSana: '+clean(x.date)+'\nQayd: <code>'+clean(x.id)+'</code>\nPul o‘tkazilmadi.'+(r.replayed?'\nAvval qayd etilgan.':''),keyboard([[button('↩️ Menyu','menu')]]));return;}
 await privateSend(io,'✅ Amal bajarildi.',keyboard([[button('↩️ Menyu','menu')]]));
}
function parseBank(text:string){const parts=text.split('|').map(x=>x.trim());const a=positive(parts[0].replaceAll(' ',''));if(!a)throw Error('Summani butun musbat so‘mda yozing.');const d=parts[1]&&/^\d{4}-\d{2}-\d{2}$/.test(parts[1])?parts[1]:undefined;return {a,d,ref:(d?parts.slice(2):parts.slice(1)).join(' | ').slice(0,120)};}
export async function financeDispatch(io:IO,u:any):Promise<boolean>{
 const q=u.callback_query,m=u.message,text=String(m?.text||'').trim(),cmd=text.split(/\s+/)[0],action=String(q?.data||'');
 const financeCommand=action.startsWith('f:')||cmd==='/finance'||cmd.startsWith('/finance_')||/^\/start finance_/.test(text)||String(m?.reply_to_message?.text||'').startsWith('📝 Finance: ');
 if(q&&!financeCommand)return false;
 let rs:any;try{rs=await io.bridge('finance/role',{actor_telegram_id:io.id});}catch{if(!financeCommand)return false;await privateSend(io,'Moliya xizmati vaqtincha ishlamayapti.');return true;}const role=String(rs.role||'none');
 const ownerMenu=role==='owner'&&(text==='/start'||text==='/menu');
 if(!financeCommand&&role!=='collector'&&!ownerMenu)return false;
 if(q)await io.tg('answerCallbackQuery',{callback_query_id:q.id,text:'Finance'});
 try{
  if(/^\/start finance_[A-Za-z0-9_-]{22}$/.test(text)){
   await api(io,'accept',{invite:text.slice('/start finance_'.length)});await io.tg('setMyCommands',{scope:{type:'chat',chat_id:Number(io.id)},commands:[{command:'finance',description:'To‘lov qabul qiluvchi'}]}).catch(()=>{});
   await showMenu(io,'collector',rs.active);return true;
  }
  if(role!=='owner'&&role!=='collector'){
   if(action==='f:access'){
    const info=await member(io);if(!info)throw Error('Academy guruhiga a’zolik tasdiqlanmadi.');
    const r=await api(io,'access_request',{},true);if(r.requested){
     await io.send(io.owner,'👤 <b>Moliya xodimi bo‘lish so‘rovi</b>\nTelegram ID: <code>'+clean(io.id)+'</code>\nIsm: '+clean([info.user?.first_name,info.user?.last_name].filter(Boolean).join(' '))+'\nRuxsat berishdan avval xodimning shaxsini mustaqil tasdiqlang.',keyboard([[button('Taklifni ko‘rib chiqish','reqinvite:'+io.id)]]));
     await privateSend(io,'So‘rov egasiga yuborildi. Faqat egasi tasdiqlab taklif yuborishi mumkin.');
    }return true;
   }
   await privateSend(io,'Finance ruxsati yo‘q. Agar maktab xodimi bo‘lsangiz, egasidan ruxsat so‘rang.',keyboard([[button('Ruxsat so‘rash','access')]]));return true;
  }
  if(!await member(io)){await privateSend(io,'Academy guruhidagi a’zolik tasdiqlanmadi.');return true;}
  if(ownerMenu){await privateSend(io,'👑 <b>BilimUZ Academy · Egasi</b>\n\nSiz administrator sifatida tasdiqlandingiz.\n/finance — moliya boshqaruvi\n/admin_payments — to‘lov hisoboti\n/recovery_audit — kod tiklash auditi',keyboard([[button('💳 Finance boshqaruvi','menu')]]));return true;}
  if(cmd==='/finance_invite'&&role==='owner'){const target=text.slice(cmd.length).trim();if(!validId(target))throw Error('Telegram ID ni aniq yozing.');const info=await member(io,target);if(!info)throw Error('Xodim topilmadi yoki guruh a’zosi emas.');await preview(io,'invite',target,undefined,'',undefined,info);return true;}
  if(m?.reply_to_message&&String(m.reply_to_message.from?.id)==='9186250748'&&String(m.reply_to_message.text||'').startsWith('📝 Finance: ')){
   const p=await io.getPrompt();if(!p||p.expires_at<Date.now()||Number(p.message_id)!==Number(m.reply_to_message.message_id))throw Error('So‘rov eskirgan. Menyudan qayta tanlang.');
   if(p.kind==='search'||p.kind==='bonussearch')await list(io,0,text.slice(0,80),p.kind==='bonussearch');
   else if(p.kind==='invite'&&role==='owner'){if(!validId(text))throw Error('Telegram ID noto‘g‘ri.');const info=await member(io,text);if(!info)throw Error('Xodim guruh a’zosi emas.');await preview(io,'invite',text,undefined,'',undefined,info);}
   else if(p.kind==='custom'){const a=positive(text.replaceAll(' ',''));if(!a)throw Error('Musbat butun summa yozing.');await preview(io,'payment',p.target,a);}
   else if(p.kind==='deposit'||p.kind==='return'){const v=parseBank(text);await preview(io,p.kind,p.target,v.a,v.ref,v.d);}
   else if(p.kind==='bonus'&&role==='owner'){const [m,pct,...rest]=text.split('|').map(x=>x.trim());if(!/^20\d\d-(0[1-9]|1[0-2])$/.test(m)||!/^\d{1,3}$/.test(pct)||Number(pct)<1||Number(pct)>100||rest.join(' | ').length<3)throw Error('Oy | foiz | tanlov sababini yozing.');await preview(io,'bonus',p.target,undefined,rest.join(' | ').slice(0,120),undefined,undefined,m,Number(pct));}
   else if(p.kind==='payment_reversal'||p.kind==='bank_reversal'||p.kind==='bonus_reversal'){if(text.length<3)throw Error('Sababni yozing.');await preview(io,p.kind,p.target,undefined,text.slice(0,120));}
   else throw Error('Menyu orqali qayta tanlang.');
   return true;
  }
  if(!q||action==='f:menu'){await showMenu(io,role,rs.active);return true;}
  const [,a,b,d]=action.split(':');
  if(a==='list')await list(io,Number(b)||0);
  else if(a==='search')await prompt(io,'search','','Ism yoki familiyani yozing.');
  else if(a==='bonuslist'&&role==='owner')await list(io,Number(b)||0,'',true);
  else if(a==='bonussearch'&&role==='owner')await prompt(io,'bonussearch','','Ism yoki familiyani yozing.');
  else if(a==='bon'&&role==='owner'&&student(b))await prompt(io,'bonus',b,'Oy | foiz | tanlov sababi (masalan 2027-01 | 15 | Test g‘olibi).');
  else if(a==='borev'&&role==='owner'&&token(b))await prompt(io,'bonus_reversal',b,'Bonusni bekor qilish sababini yozing.');
  else if(a==='s'&&student(b)){
   const x=await api(io,'student',{student_id:b});const rows=x.remaining>0?[[button('To‘liq '+money(x.remaining),'full:'+b)],[button('Boshqa summa','custom:'+b)]]:[];rows.push([button('↩️ Ro‘yxat','list:0')]);await privateSend(io,'👤 <b>'+clean(x.name)+'</b>\nOy: '+clean(x.month)+'\nBelgilangan: '+money(x.expected)+'\nTo‘langan: '+money(x.paid)+'\nQoldiq: '+money(x.remaining),keyboard(rows));
  }else if(a==='full'&&student(b))await preview(io,'payment',b);
  else if(a==='custom'&&student(b)){const x=await api(io,'student',{student_id:b});await prompt(io,'custom',b,clean(x.name)+' — qoldiq '+money(x.remaining)+'. Qabul qilingan summani yozing.');}
  else if(a==='confirm'&&token(b))await confirm(io,b,d);
  else if(a==='cancel'&&token(b)){await api(io,'cancel',{intent_id:b});await showMenu(io,role,rs.active);}
  else if(a==='report')await report(io);
  else if(a==='staff'&&role==='owner')await staff(io);
  else if(a==='reqinvite'&&role==='owner'&&validId(b)){const info=await member(io,b);if(!info)throw Error('Xodim guruh a’zosi emas.');await preview(io,'invite',b,undefined,'',undefined,info);}
  else if(a==='invite'&&role==='owner')await prompt(io,'invite','','Xodimning aniq Telegram raqamli ID sini yozing.');
  else if(a==='revoke'&&role==='owner'&&validId(b))await preview(io,'revoke',b);
  else if(a==='bank')await bank(io,role);
  else if(a==='dep'&&role==='owner'&&validId(b))await prompt(io,'deposit',b,'Topshirilgan summa (masalan 100000 | 2027-01-10 | izoh).');
  else if(a==='ret'&&role==='owner'&&token(b))await prompt(io,'return',b,'Bankdan haqiqatan qaytgan summa (masalan 100000 | 2027-01-10 | izoh).');
  else if(a==='rev'&&role==='owner'&&token(b))await prompt(io,'payment_reversal',b,'To‘lovni bekor qilish sababini yozing.');
  else if(a==='brev'&&role==='owner'&&token(b))await prompt(io,'bank_reversal',b,'Bank yozuvini bekor qilish sababini yozing.');
  else if(a==='history'&&['receipts','bank','audit','bonuses'].includes(b))await history(io,b,Number(d)||0,role);
  else await showMenu(io,role,rs.active);
 }catch(e){await privateSend(io,'⚠️ '+clean(e instanceof Error?e.message:'Amal bajarilmadi')+'\nQayta menyudan tanlang.',keyboard([[button('↩️ Menyu','menu')]]));}
 return true;
}
