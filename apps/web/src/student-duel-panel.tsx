import { useEffect,useRef,useState } from "react";
import { ArrowLeft, Clock, RefreshCw, Swords, Trophy } from "lucide-react";
import { api } from "./api";
import { Busy, Empty, ErrorBox, useToast } from "./ui";

type Peer={id:string;name:string;xp:number;rank:number;rankEnd:number};
type Topic={subject:string;topic:string;count:number};
type Question={position:number;title:string;kind:string;code:string;options:{id:string;text:string}[];attribution:string;source_id:string;license:string};
type Duel={id:string;opponent_id:string;opponent_name:string;incoming:boolean;subject:string;topic:string;xp:number;status:"invited"|"ready"|"running"|"completed"|"cancelled";created_ms:number;expires_ms:number;started_ms:number|null;server_ms:number;my_ready:boolean;opponent_ready:boolean;my_submitted:boolean;opponent_submitted:boolean;questions:Question[];result:null|{my_correct:number;opponent_correct:number;my_elapsed_ms:number;opponent_elapsed_ms:number;outcome:"win"|"loss"|"draw"}};
const base="/api/v2/student-duels";
const active=(d:Duel)=>["invited","ready","running"].includes(d.status);
const label=(s:Duel["status"])=>({invited:"Taklif",ready:"Tayyorlanish",running:"Bellashuv",completed:"Yakunlandi",cancelled:"Bekor qilindi"})[s];
const elapsed=(ms:number)=>{const seconds=Math.max(0,Math.ceil(ms/1000));return String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");};
const resultTime=(ms:number)=>elapsed(Math.floor(ms/1000)*1000)+"."+String(ms%1000).padStart(3,"0");
const emptyAnswers=()=>Array.from({length:10},()=>[] as string[]);

export function StudentDuelPanel({studentId,initialOpponent,initialDuel,onRankChange}:{studentId:string;initialOpponent:string;initialDuel:string;onRankChange:()=>void}){
  const toast=useToast();
  const [items,setItems]=useState<Duel[]>([]);
  const [peers,setPeers]=useState<Peer[]>([]);
  const [topics,setTopics]=useState<Topic[]>([]);
  const [opponent,setOpponent]=useState(initialOpponent);
  const [topicIndex,setTopicIndex]=useState("");
  const [selected,setSelected]=useState(initialDuel);
  const [duel,setDuel]=useState<Duel|null>(null);
  const [answers,setAnswers]=useState<string[][]>(emptyAnswers);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState<unknown>(null);
  const [busy,setBusy]=useState(false);
  const [tick,setTick]=useState(Date.now());
  const [offset,setOffset]=useState(0);
  const [revision,setRevision]=useState(0);
  const latestResult=useRef("");
  const callback=useRef(onRankChange);callback.current=onRankChange;
  const draftKey="bilimuz-duel-draft:"+studentId+":"+selected;
  useEffect(()=>{
    let draft=emptyAnswers();
    try{const raw=JSON.parse(sessionStorage.getItem(draftKey)||"null");if(Array.isArray(raw)&&raw.length===10&&raw.every(v=>Array.isArray(v)&&v.every(x=>typeof x==="string")))draft=raw;}catch{/* storage optional */}
    setAnswers(draft);setDuel(null);setError(null);setLoading(true);
  },[selected,draftKey]);
  useEffect(()=>{
    const t=window.setInterval(()=>setTick(Date.now()),250);
    return ()=>clearInterval(t);
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    Promise.all([api<{items:Peer[]}>(base+"/peers",{signal:controller.signal}),api<{items:Topic[]}>(base+"/topics",{signal:controller.signal})])
      .then(([p,t])=>{if(!controller.signal.aborted){setPeers(p.items);setTopics(t.items);}})
      .catch(e=>{if(!controller.signal.aborted)setError(e);});
    return ()=>controller.abort();
  },[revision,studentId]);
  useEffect(()=>{
    if(busy)return;
    let stopped=false,request:AbortController|null=null;
    async function poll(){
      if(stopped||request||document.hidden)return;
      request=new AbortController();
      try{
        if(selected){
          const d=await api<Duel>(base+"/"+encodeURIComponent(selected),{signal:request.signal});
          if(stopped)return;
          setDuel(d);setOffset(d.server_ms-Date.now());
          if(d.status==="completed"&&latestResult.current!==d.id){
            latestResult.current=d.id;callback.current();setRevision(v=>v+1);
            try{sessionStorage.removeItem(draftKey);}catch{/* optional */}
          }
        }else{
          const r=await api<{items:Duel[]}>(base+"/",{signal:request.signal});
          if(!stopped)setItems(r.items);
        }
        if(!stopped)setError(null);
      }catch(e){if(!stopped)setError(e);}
      finally{request=null;if(!stopped)setLoading(false);}
    }
    void poll();const interval=window.setInterval(()=>void poll(),selected?1800:5000);
    const visible=()=>void poll();document.addEventListener("visibilitychange",visible);
    return ()=>{stopped=true;request?.abort();clearInterval(interval);document.removeEventListener("visibilitychange",visible);};
  },[selected,busy,revision,draftKey]);
  function choose(position:number,option:string,multiple:boolean){
    setAnswers(previous=>{
      const next=previous.map((v,i)=>i!==position?v:multiple?(v.includes(option)?v.filter(x=>x!==option):[...v,option]):v.includes(option)?[]:[option]);
      try{sessionStorage.setItem(draftKey,JSON.stringify(next));}catch{/* optional */}
      return next;
    });
  }
  async function action(path:string,data:unknown={}){
    if(busy)return;
    setBusy(true);setError(null);
    try{
      const d=await api<Duel>(base+path,{method:"POST",data});
      if(path==="/invite"){setSelected(d.id);setOpponent("");}
      else if(path.endsWith("/decline")){setSelected("");setRevision(v=>v+1);}
      else {setDuel(d);setOffset(d.server_ms-Date.now());}
    }catch(e){toast(e instanceof Error?e.message:"Duel amali bajarilmadi");}
    finally{setBusy(false);}
  }
  const topic=topics[Number(topicIndex)];
  const canInvite=topicIndex!==""&&topic&&peers.some(p=>p.id===opponent);
  const remaining=duel?Math.max(0,duel.expires_ms-(tick+offset)):0;
  const startRemaining=duel?.started_ms?Math.max(0,duel.started_ms-(tick+offset)):0;
  const answered=answers.filter(v=>v.length>0).length;
  return <section className="mg-card duel-panel" aria-label="Bilim Duel">
    <header className="duel-head"><div><h2><Swords size={22}/> Bilim Duel</h2><p>10 ta savol · 5 daqiqa · teng XP uchun hal qiluvchi bellashuv</p></div>
      <button type="button" className="btn secondary" disabled={busy} onClick={()=>setRevision(v=>v+1)}><RefreshCw size={15}/> Yangilash</button></header>
    {error != null && <ErrorBox error={error} retry={()=>setRevision(v=>v+1)}/>}
    {loading&&!duel&&<Busy/>}
    {!selected&&!loading&&<>
      <div className="duel-invite">
        <h3>Duelga chaqirish</h3>
        <p className="muted">Teng XP bosqichida hali bellashmagan guruhdoshingizni va mavzuni tanlang. Raqib taklifni qabul qilishi kerak.</p>
        <div className="duel-form">
          <label>Raqib<select value={opponent} onChange={e=>setOpponent(e.target.value)}><option value="">O‘quvchini tanlang</option>{peers.map(p=><option key={p.id} value={p.id}>{p.name} · {p.xp} XP</option>)}</select></label>
          <label>Mavzu<select value={topicIndex} onChange={e=>setTopicIndex(e.target.value)}><option value="">Mavzuni tanlang</option>{topics.map((t,i)=><option key={i} value={i}>{t.subject}{t.topic?" — "+t.topic:""} ({t.count})</option>)}</select></label>
          <button type="button" className="btn primary" disabled={!canInvite||busy||items.some(active)} onClick={()=>void action("/invite",{opponent_id:opponent,subject:topic.subject,topic:topic.topic})}><Swords size={16}/> Taklif yuborish</button>
        </div>
        {!peers.length&&<p className="muted">Hozircha teng XP bo‘yicha yangi raqib yo‘q.</p>}
        {!topics.length&&<p className="muted">Duel uchun kamida 10 ta tasdiqlangan savolli mavzu kerak.</p>}
      </div>
      <h3>Takliflar va duellar tarixi</h3>
      {!items.length?<Empty title="Duellar yo‘q" text="Yangi takliflar shu yerda paydo bo‘ladi."/>:<div className="duel-list">{items.map(d=><button type="button" key={d.id} className="duel-list-row" onClick={()=>setSelected(d.id)}><span><strong>{d.opponent_name}</strong><small>{d.subject}{d.topic?" · "+d.topic:""}</small></span><span className={"duel-status "+(active(d)?"duel-active":"")}>{d.status==="invited"?(d.incoming?"Kirish taklifi":"Taklif yuborildi"):label(d.status)}</span></button>)}</div>}
    </>}
    {selected&&<button type="button" className="btn secondary" disabled={busy} onClick={()=>{setSelected("");setRevision(v=>v+1);}}><ArrowLeft size={16}/> Duellar ro‘yxati</button>}
    {selected&&duel&&duel.id===selected&&<>
      <div className="duel-match-head"><div><h3>{duel.opponent_name}</h3><p>{duel.subject}{duel.topic?" · "+duel.topic:""} · {duel.xp} XP</p></div><span className="duel-status">{label(duel.status)}</span></div>
      {duel.status==="invited"&&<div className="duel-state"><p>{duel.incoming?"Raqib sizni shu mavzuda duelga chaqirdi.":"Raqibning roziligi kutilmoqda."}</p><div className="duel-actions">{duel.incoming&&<button className="btn primary" disabled={busy} onClick={()=>void action("/"+selected+"/accept")}>Qabul qilish</button>}<button className="btn secondary" disabled={busy} onClick={()=>void action("/"+selected+"/decline")}>{duel.incoming?"Rad etish":"Bekor qilish"}</button></div></div>}
      {duel.status==="ready"&&<div className="duel-state"><p>Siz: {duel.my_ready?"Tayyor":"Kutilmoqda"} · Raqib: {duel.opponent_ready?"Tayyor":"Kutilmoqda"}</p><p>Har ikkala o‘quvchi tayyor bo‘lgach, umumiy vaqt boshlanadi.</p><div className="duel-actions"><button className="btn primary" disabled={busy||duel.my_ready} onClick={()=>void action("/"+selected+"/ready")}>{duel.my_ready?"Raqib kutilmoqda":"Men tayyorman"}</button><button className="btn secondary" disabled={busy} onClick={()=>void action("/"+selected+"/decline")}>Bekor qilish</button></div></div>}
      {duel.status==="running"&&<><div className="duel-timer"><Clock size={20}/><strong>{startRemaining>0?"Boshlanish: "+elapsed(startRemaining):elapsed(remaining)}</strong><span>{answered}/10 javob · {duel.opponent_submitted?"Raqib yakunladi":"Raqib ishtirok etmoqda"}</span></div>
        {duel.my_submitted?<div className="duel-state" role="status">Javoblaringiz saqlandi. Raqibning natijasi kutilmoqda.</div>:startRemaining>0||!duel.questions.length?<div className="duel-state" role="status">{remaining===0?"Vaqt tugadi. Natija tekshirilmoqda.":"Savollar ochilmoqda…"}</div>:<>
          <div className="duel-questions">{duel.questions.map(q=><fieldset key={q.position}><legend>{q.position+1}. {q.title}</legend>{q.code&&<pre>{q.code}</pre>}{q.kind==="multiple"&&<small className="muted">Bir nechta javobni tanlash mumkin.</small>}{q.options.map(o=><label key={o.id} className={"duel-option"+(answers[q.position]?.includes(o.id)?" is-selected":"")}><input type={q.kind==="multiple"?"checkbox":"radio"} name={"duel-"+q.position} checked={answers[q.position]?.includes(o.id)||false} disabled={busy||remaining===0} onChange={()=>choose(q.position,o.id,q.kind==="multiple")}/><span>{o.text}</span></label>)}<small className="muted">{q.attribution} · {q.license}</small></fieldset>)}</div>
          <button type="button" className="btn primary duel-submit" disabled={busy||remaining===0||answered===0} onClick={()=>void action("/"+selected+"/submit",{answers})}>Yakunlash ({answered}/10)</button>
        </>}
      </>}
      {duel.result&&<div className="duel-result"><Trophy size={30}/><h2>{duel.result.outcome==="win"?"G‘alaba!":duel.result.outcome==="loss"?"Bu safar raqib ustun":"Durang"}</h2><div className="duel-scores"><div><small>Siz</small><strong>{duel.result.my_correct}/10</strong><span>{resultTime(duel.result.my_elapsed_ms)}</span></div><div><small>{duel.opponent_name}</small><strong>{duel.result.opponent_correct}/10</strong><span>{resultTime(duel.result.opponent_elapsed_ms)}</span></div></div><p>Avval to‘g‘ri javoblar, keyin serverda o‘lchangan vaqt solishtiriladi. XP o‘zgarmaydi; reyting rasmiy duel bosqichi asosida yangilanadi.</p></div>}
      {duel.status==="cancelled"&&<div className="duel-state">Duel bekor qilindi yoki muddati tugadi. O‘rin yoki XP o‘zgarmadi.</div>}
    </>}
  </section>;
}
