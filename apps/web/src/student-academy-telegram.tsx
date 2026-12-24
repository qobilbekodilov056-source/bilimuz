import {useEffect,useState} from 'react';
import {api} from './api';
import {ExternalLink,MessageCircle} from 'lucide-react';
export function StudentAcademyTelegram(){
 const [status,setStatus]=useState<{enabled:boolean;linked:boolean}|null>(null);
 const [link,setLink]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function refresh(){try{setStatus(await api('/api/v2/student-cabinet/academy/status'));}catch{setStatus(null);}}
 useEffect(()=>{void refresh();},[]);
 if(!status?.enabled)return null;
 async function change(action:'link'|'unlink'){
  setBusy(true);setError('');try{
   const r=await api<{url?:string}>('/api/v2/student-cabinet/academy/'+action,{method:'POST',data:{}});
   if(action==='link'&&r.url?.startsWith('https://t.me/'))setLink(r.url);
   else{setLink('');await refresh();}
  }catch(e){setError(e instanceof Error?e.message:'Amal bajarilmadi');}finally{setBusy(false);}
 }
 return <section className="mg-card" aria-label="Academy Telegram"><h3><MessageCircle size={18}/> BilimUZ Academy Telegram</h3>
 <p className="muted">Viktorina, vazifalar va o‘z natijalaringizni bot orqali oling. Guruhdagi reytingda shaxsiy taxallus ko‘rsatiladi.</p>
 {status.linked?<><strong>✅ Telegram ulangan</strong> <button className="btn secondary tiny" disabled={busy} onClick={()=>void change('unlink')}>Ulanishni uzish</button></>:<><button className="btn primary tiny" disabled={busy} onClick={()=>void change('link')}>Telegramni ulash</button>{link&&<div><p>Havola 5 daqiqa amal qiladi. Telegramda Start tugmasini bosing.</p><a className="btn secondary tiny" href={link} target="_blank" rel="noopener noreferrer"><ExternalLink size={15}/> Botni ochish</a> <button className="btn secondary tiny" onClick={()=>void refresh()}>Holatni tekshirish</button></div>}</>}
 {error&&<p role="alert">{error}</p>}
 </section>;
}
