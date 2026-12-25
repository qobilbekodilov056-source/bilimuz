import {useCallback,useEffect,useState} from 'react';
import {api} from './api';
import {ExternalLink,MessageCircle} from 'lucide-react';
import {safeBotLink} from './academy-link-flow';

type Status={enabled:boolean;linked:boolean;bot_url?:string};

export function StudentAcademyTelegram({dedicated=false}:{dedicated?:boolean}={}){
 const [status,setStatus]=useState<Status|null>(null);
 const [link,setLink]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const refresh=useCallback(async()=>{try{const s=await api<Status>('/api/v2/student-cabinet/academy/status');setStatus(s);setError('');if(s.linked)setLink('');}catch{setStatus(null);setError('Holatni tekshirib bo‘lmadi. Qayta urinib ko‘ring.');}},[]);
 useEffect(()=>{void refresh();},[refresh]);
 const btnStyle={minHeight:48,width:'100%',display:'inline-flex',alignItems:'center',justifyContent:'center',gap:8} as const;
 if(!status?.enabled){
  if(!dedicated)return null;
  return <section aria-label="Academy Telegram" aria-live="polite"><h2>Telegramni ulash</h2><p>{error||(!status?'Tekshirilmoqda…':'Hozircha Telegram ulanishi yoqilmagan.')}</p>{error&&<button type="button" className="btn secondary" style={btnStyle} onClick={()=>void refresh()}>Qayta tekshirish</button>}</section>;
 }
 async function change(action:'link'|'unlink'){
  if(busy)return;
  setBusy(true);setError('');try{
   const r=await api<{url?:string}>('/api/v2/student-cabinet/academy/'+action,{method:'POST',data:{}});
   if(action==='link'){
    const url=safeBotLink(r.url,'link');
    if(!url)throw new Error('Telegram havolasi yaroqsiz. Qayta urinib ko‘ring.');
    setLink(url);
    if(dedicated){
      // Open the generated link immediately. Keep a manual anchor as a fallback
      // for in-app browsers that block cross-app navigation after a request.
      try{window.location.assign(url);}catch{/* use visible fallback link */}
    }
   }else{setLink('');await refresh();}
  }catch(e){setError(e instanceof Error?e.message:'Amal bajarilmadi');}finally{setBusy(false);}
 }
 const bot=safeBotLink(status.bot_url,'quiz');
 if(dedicated)return <section aria-label="Academy Telegram">
  <h2><MessageCircle size={22}/> Telegramni ulash</h2>
  {status.linked?<><p role="status">✅ Ulangan! Endi Telegramdagi testlarga bevosita javob bering.</p>{bot&&<a className="btn primary" style={btnStyle} href={bot} rel="noopener noreferrer">Telegramdagi savollarga qaytish <ExternalLink size={16}/></a>}</>:<>
   <p>Bu amal faqat bir marta kerak. Bot orqali javoblaringiz o‘z reytingingizga yoziladi.</p>
   <button type="button" className="btn primary" style={btnStyle} disabled={busy} onClick={()=>void change('link')}>{busy?'Havola tayyorlanmoqda…':'Telegramni ulash va botni ochish'}</button>
   <p className="muted">Telegramda <b>Start</b> tugmasini bosing. Bot sizni Savollar bo‘limiga qaytaradi.</p>
   {link&&<div><a className="btn secondary" style={btnStyle} href={link} rel="noopener noreferrer">Telegram ochilmasa, shu yerga bosing <ExternalLink size={16}/></a><p>Havola 5 daqiqa ichida ishlatilishi kerak. Uni hech kimga yubormang.</p></div>}
  </>}
  <button type="button" className="btn secondary" style={btnStyle} disabled={busy} onClick={()=>void refresh()}>Ulanish holatini tekshirish</button>
  {error&&<p role="alert">{error}</p>}
 </section>;
 return <section className="mg-card" aria-label="Academy Telegram"><h3><MessageCircle size={18}/> BilimUZ Academy Telegram</h3>
 <p className="muted">Viktorina, vazifalar va natijalaringiz uchun Telegramni bir marta ulang.</p>
 {status.linked?<><strong>✅ Telegram ulangan</strong> <button type="button" className="btn secondary tiny" disabled={busy} onClick={()=>void change('unlink')}>Ulanishni uzish</button></>:<><button type="button" className="btn primary tiny" disabled={busy} onClick={()=>void change('link')}>Telegramni ulash</button>{link&&<div><p>Havola 5 daqiqa amal qiladi. Telegramda Start tugmasini bosing.</p><a className="btn secondary tiny" href={link} target="_blank" rel="noopener noreferrer"><ExternalLink size={15}/> Botni ochish</a> <button type="button" className="btn secondary tiny" onClick={()=>void refresh()}>Holatni tekshirish</button></div>}</>}
 {error&&<p role="alert">{error}</p>}
 </section>;
}


// Explicitly revealed in a verified student's own page, never in a group feed.
export function StudentPrivateLoginCode(){
 const [code,setCode]=useState<string|null>(null),[revealed,setRevealed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function reveal(){
   if(busy)return;
   if(revealed){setCode(null);setRevealed(false);return;}
   setBusy(true);setError("");
   try{const r=await api<{login_code:string|null}>('/api/v2/student-cabinet/my-login-code');setCode(r.login_code);setRevealed(true);}
   catch{setError("Kodni ko‘rib bo‘lmadi. Qayta kiring yoki o‘qituvchingizga murojaat qiling.");}
   finally{setBusy(false);}
 }
 useEffect(()=>{if(!revealed)return;const hide=()=>{setCode(null);setRevealed(false);};const timer=setTimeout(hide,30_000);const visibility=()=>{if(document.hidden)hide();};document.addEventListener("visibilitychange",visibility);return ()=>{clearTimeout(timer);document.removeEventListener("visibilitychange",visibility);};},[revealed]);
 return <section className="mg-card" aria-label="Shaxsiy kirish kodi">
  <h3>Shaxsiy kodim</h3>
  <p className="muted">Bu kod parol kabi ishlaydi. Uni guruhga yozmang va hech kimga yubormang.</p>
  <button type="button" className="btn secondary" style={{minHeight:44}} disabled={busy} onClick={()=>void reveal()}>{busy?"Tekshirilmoqda…":revealed?"Kodni yashirish":"Kodimni ko‘rsatish"}</button>
  {revealed&&(code?<p role="status"><strong style={{fontSize:"1.5rem",letterSpacing:".15em"}}>{code}</strong><br/><small>30 soniyadan keyin avtomatik yashiriladi.</small></p>:<p role="status">Qisqa kod mavjud emas. O‘qituvchingizdan shaxsiy tartibda so‘rang.</p>)}
  {error&&<p role="alert">{error}</p>}
 </section>
}
