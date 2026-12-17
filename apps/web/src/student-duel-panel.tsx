import { useEffect,useRef,useState } from "react";
import { ArrowLeft, Clock, RefreshCw, Swords, Trophy } from "lucide-react";
import { api } from "./api";
import { Busy, Empty, ErrorBox, useToast } from "./ui";

type Mode="ranked"|"friendly";
type Peer={id:string;name:string;xp?:number;group_id?:string;group_name?:string;busy?:number};
type Stats={played:number;wins:number;draws:number;losses:number};
type Topic={subject:string;topic:string;count:number;difficulty?:string};
const difficultyLabel:Record<string,string>={any:"Aralash",easy:"Oson",medium:"O‘rtacha",hard:"Qiyin",expert:"Ekspert"};
type Question={position:number;title:string;kind:string;code:string;options:{id:string;text:string}[];attribution:string;source_id:string;license:string};
type Duel={mode:Mode;question_count:number;difficulty:string;id:string;opponent_id:string;opponent_name:string;incoming:boolean;subject:string;topic:string;xp:number;status:"invited"|"ready"|"running"|"completed"|"cancelled";created_ms:number;expires_ms:number;started_ms:number|null;server_ms:number;my_ready:boolean;opponent_ready:boolean;my_submitted:boolean;opponent_submitted:boolean;questions:Question[];result:null|{my_correct:number;opponent_correct:number;my_elapsed_ms:number;opponent_elapsed_ms:number;reward_xp:number;reward_coins:number;outcome:"win"|"loss"|"draw"}};
const base="/api/v2/student-duels";
const active=(d:Duel)=>["invited","ready","running"].includes(d.status);
const label=(s:Duel["status"])=>({invited:"Taklif",ready:"Tayyorlanish",running:"Bellashuv",completed:"Yakunlandi",cancelled:"Bekor qilindi"})[s];
const elapsed=(ms:number)=>{const seconds=Math.max(0,Math.ceil(ms/1000));return String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");};
const resultTime=(ms:number)=>elapsed(Math.floor(ms/1000)*1000)+"."+String(ms%1000).padStart(3,"0");
const emptyAnswers=()=>Array.from({length:30},()=>[] as string[]);

export function StudentDuelPanel({studentId,initialOpponent,initialDuel,onRankChange}:{studentId:string;initialOpponent:string;initialDuel:string;onRankChange:()=>void}){
  const toast=useToast();
  const [items,setItems]=useState<Duel[]>([]);
  const [peers,setPeers]=useState<Peer[]>([]);
  const [topics,setTopics]=useState<Topic[]>([]);
  const [mode,setMode]=useState<Mode>(initialOpponent?"ranked":"friendly");
  const [search,setSearch]=useState("");
  const [group,setGroup]=useState("");
  const [count,setCount]=useState(10);
  const [stats,setStats]=useState<Stats>({played:0,wins:0,draws:0,losses:0});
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
    try{const raw=JSON.parse(sessionStorage.getItem(draftKey)||"null");if(Array.isArray(raw)&&[10,30].includes(raw.length)&&raw.every(v=>Array.isArray(v)&&v.every(x=>typeof x==="string")))draft=Array.from({length:30},(_,i)=>raw[i]||[]);}catch{/* storage optional */}
    setAnswers(draft);setDuel(null);setError(null);setLoading(true);
  },[selected,draftKey]);
  useEffect(()=>{
    const t=window.setInterval(()=>setTick(Date.now()),250);
    return ()=>clearInterval(t);
  },[]);
  useEffect(()=>{
    const controller=new AbortController();
    Promise.all([api<{items:Peer[]}>(base+"/peers?mode="+mode,{signal:controller.signal}),api<{items:Topic[]}>(base+"/topics?mode="+mode,{signal:controller.signal})])
      .then(([p,t])=>{if(!controller.signal.aborted){setPeers(p.items);setTopics(t.items);}})
      .catch(e=>{if(!controller.signal.aborted)setError(e);});
    return ()=>controller.abort();
  },[revision,studentId,mode]);
  useEffect(()=>{
    if(busy)return;
    let stopped=false,terminal=false,failures=0,request:AbortController|null=null;
    let timer:ReturnType<typeof setTimeout>|undefined;
    function schedule(delay:number){clearTimeout(timer);if(!stopped&&!terminal&&!document.hidden)timer=setTimeout(()=>void poll(),delay);}
    async function poll(){
      if(stopped||terminal||request||document.hidden)return;
      request=new AbortController();
      try{
        if(selected){
          const d=await api<Duel>(base+"/"+encodeURIComponent(selected),{signal:request.signal});
          if(stopped)return;
          setDuel(d);setOffset(d.server_ms-Date.now());terminal=d.status==="completed"||d.status==="cancelled";
          if(d.status==="completed"&&latestResult.current!==d.id){
            latestResult.current=d.id;callback.current();setRevision(v=>v+1);
            try{sessionStorage.removeItem(draftKey);}catch{/* optional */}
          }
        }else{
          const r=await api<{items:Duel[];stats?:Stats}>(base,{signal:request.signal});
          if(!stopped){setItems(r.items);if(r.stats)setStats(r.stats);}
        }
        if(!stopped){setError(null);failures=0;}
      }catch(e){if(!stopped){setError(e);failures++;}}
      finally{request=null;if(!stopped)setLoading(false);schedule(Math.min(60000,(selected?4000:12000)*2**Math.min(failures,4)));}
    }
    void poll();
    const visible=()=>{if(document.hidden)clearTimeout(timer);else if(!request)schedule(0);};document.addEventListener("visibilitychange",visible);
    return ()=>{stopped=true;request?.abort();clearTimeout(timer);document.removeEventListener("visibilitychange",visible);};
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
  const eligible=peers.filter(p=>(!group||p.group_id===group)&&p.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const groups=Array.from(new Map(peers.filter(p=>p.group_id).map(p=>[p.group_id!,p.group_name||"Guruh"])).entries());
  const canInvite=topicIndex!==""&&topic&&topic.count>=count&&eligible.some(p=>p.id===opponent&&!p.busy);
  function changeMode(value:Mode){setMode(value);setRevision(v=>v+1);setOpponent("");setSearch("");setGroup("");setTopicIndex("");setCount(10);setPeers([]);setTopics([]);}
  function rematch(d:Duel){changeMode("friendly");setOpponent(d.opponent_id);setCount(d.question_count);setSelected("");setRevision(v=>v+1);}
  const remaining=duel?Math.max(0,duel.expires_ms-(tick+offset)):0;
  const startRemaining=duel?.started_ms?Math.max(0,duel.started_ms-(tick+offset)):0;
  const questionCount=duel?.question_count??10;
  const answered=answers.slice(0,questionCount).filter(v=>v.length>0).length;
  return <section className="mg-card duel-panel" aria-label="Bilim Duel">
    <header className="duel-head"><div><h2><Swords size={22}/> Duel Arena</h2><p>Do‘stona bellashuv yoki rasmiy reyting dueli</p></div>
      <button type="button" className="btn secondary" disabled={busy} onClick={()=>setRevision(v=>v+1)}><RefreshCw size={15}/> Yangilash</button></header>
    {error != null && <ErrorBox error={error} retry={()=>setRevision(v=>v+1)}/>}
    {loading&&!duel&&<Busy/>}
    {!selected&&!loading&&<>
      <div className="duel-invite">
        <h3>Duelga chaqirish</h3>
        <div className="duel-mode-switch" aria-label="Duel rejimi"><button type="button" className={"btn "+(mode==="friendly"?"primary":"secondary")} aria-pressed={mode==="friendly"} onClick={()=>changeMode("friendly")}>Friendly Duel</button><button type="button" className={"btn "+(mode==="ranked"?"primary":"secondary")} aria-pressed={mode==="ranked"} onClick={()=>changeMode("ranked")}>Ranked Duel</button></div>
        <p className="muted">{mode==="friendly"?"Workspace ichidagi istalgan faol guruh a’zosini chaqiring. To‘g‘ri javoblar uchun umumiy XP va Coin mukofoti.":"Teng XP bosqichida hali bellashmagan guruhdoshingizni tanlang."} Raqib taklifni qabul qilishi kerak.</p>
        {mode==="friendly"&&<><div className="duel-stats"><span>Duellar <strong>{stats.played}</strong></span><span>G‘alaba <strong>{stats.wins}</strong></span><span>Durang <strong>{stats.draws}</strong></span><span>Mag‘lubiyat <strong>{stats.losses}</strong></span></div><div className="duel-peer-filters"><label>O‘quvchi qidirish<input value={search} onChange={e=>{setSearch(e.target.value);setOpponent("");}} placeholder="Ism orqali"/></label><label>Guruh<select value={group} onChange={e=>{setGroup(e.target.value);setOpponent("");}}><option value="">Barcha guruhlar</option>{groups.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label></div></>}
        {mode==="friendly"&&<p className="muted">G‘olib: har to‘g‘ri javobga 2 XP va 1 Coin. Boshqa natija: 1 XP va har 2 to‘g‘ri javobga 1 Coin. Bir raqib bilan kuniga bitta mukofotli duel; kunlik limit 150 XP / 100 Coin.</p>}<div className="duel-form">
          <label>Raqib<select value={opponent} onChange={e=>setOpponent(e.target.value)}><option value="">O‘quvchini tanlang</option>{eligible.map(p=><option key={p.id} value={p.id} disabled={!!p.busy}>{p.name} · {mode==="ranked"?p.xp+" XP":p.group_name}{p.busy?" · Band":""}</option>)}</select></label>
          {mode==="friendly"&&<label>Savollar soni<select value={count} onChange={e=>{setCount(Number(e.target.value));setTopicIndex("");}}>{[5,10,15,20,25,30].map(n=><option key={n} value={n}>{n} ta</option>)}</select></label>}
          <label>Mavzu va qiyinlik<select value={topicIndex} onChange={e=>setTopicIndex(e.target.value)}><option value="">Mavzuni tanlang</option>{topics.map((t,i)=>t.count>=count?<option key={i} value={i}>{t.subject||"Barcha savollar — Random"}{t.topic?" — "+t.topic:""}{mode==="friendly"?" · "+difficultyLabel[t.difficulty||"any"]:""} ({t.count})</option>:null)}</select></label>
          <button type="button" className="btn primary" disabled={!canInvite||busy||items.some(active)} onClick={()=>void action("/invite",{opponent_id:opponent,subject:topic.subject,topic:topic.topic,mode,question_count:count,difficulty:topic.difficulty||"any"})}><Swords size={16}/> Taklif yuborish</button>
        </div>
        {!peers.length&&<p className="muted">{mode==="friendly"?"Faol raqiblar topilmadi.":"Hozircha teng XP bo‘yicha yangi raqib yo‘q."}</p>}
        {!topics.length&&<p className="muted">Duel uchun yetarli tasdiqlangan savolli mavzu kerak.</p>}
      </div>
      <h3>Takliflar va duellar tarixi</h3>
      {!items.length?<Empty title="Duellar yo‘q" text="Yangi takliflar shu yerda paydo bo‘ladi."/>:<div className="duel-list">{items.map(d=><button type="button" key={d.id} className="duel-list-row" onClick={()=>setSelected(d.id)}><span><strong>{d.opponent_name}</strong><small>{d.mode==="friendly"?"Friendly":"Ranked"} · {d.subject||"Random"}{d.topic?" · "+d.topic:""}</small></span><span className={"duel-status "+(active(d)?"duel-active":"")}>{d.status==="invited"?(d.incoming?"Kirish taklifi":"Taklif yuborildi"):label(d.status)}</span></button>)}</div>}
    </>}
    {selected&&<button type="button" className="btn secondary" disabled={busy} onClick={()=>{setSelected("");setRevision(v=>v+1);}}><ArrowLeft size={16}/> Duellar ro‘yxati</button>}
    {selected&&duel&&duel.id===selected&&<>
      <div className="duel-match-head"><div><h3>{duel.opponent_name}</h3><p>{duel.subject||"Random"}{duel.topic?" · "+duel.topic:""} · {duel.mode==="friendly"?"Friendly Duel":duel.xp+" XP"} · {questionCount} savol</p></div><span className="duel-status">{label(duel.status)}</span></div>
      {duel.status==="invited"&&<div className="duel-state"><p>{duel.incoming?"Raqib sizni shu mavzuda duelga chaqirdi.":"Raqibning roziligi kutilmoqda."}</p><div className="duel-actions">{duel.incoming&&<button className="btn primary" disabled={busy} onClick={()=>void action("/"+selected+"/accept")}>Qabul qilish</button>}<button className="btn secondary" disabled={busy} onClick={()=>void action("/"+selected+"/decline")}>{duel.incoming?"Rad etish":"Bekor qilish"}</button></div></div>}
      {duel.status==="ready"&&<div className="duel-state"><p>Siz: {duel.my_ready?"Tayyor":"Kutilmoqda"} · Raqib: {duel.opponent_ready?"Tayyor":"Kutilmoqda"}</p><p>Har ikkala o‘quvchi tayyor bo‘lgach, umumiy vaqt boshlanadi.</p><div className="duel-actions"><button className="btn primary" disabled={busy||duel.my_ready} onClick={()=>void action("/"+selected+"/ready")}>{duel.my_ready?"Raqib kutilmoqda":"Men tayyorman"}</button><button className="btn secondary" disabled={busy} onClick={()=>void action("/"+selected+"/decline")}>Bekor qilish</button></div></div>}
      {duel.status==="running"&&<><div className="duel-timer"><Clock size={20}/><strong>{startRemaining>0?"Boshlanish: "+elapsed(startRemaining):elapsed(remaining)}</strong><span>{answered}/{questionCount} javob · {duel.opponent_submitted?"Raqib yakunladi":"Raqib ishtirok etmoqda"}</span></div>
        {duel.my_submitted?<div className="duel-state" role="status">Javoblaringiz saqlandi. Raqibning natijasi kutilmoqda.</div>:startRemaining>0||!duel.questions.length?<div className="duel-state" role="status">{remaining===0?"Vaqt tugadi. Natija tekshirilmoqda.":"Savollar ochilmoqda…"}</div>:<>
          <div className="duel-questions">{duel.questions.map(q=><fieldset key={q.position}><legend>{q.position+1}. {q.title}</legend>{q.code&&<pre>{q.code}</pre>}{q.kind==="multiple"&&<small className="muted">Bir nechta javobni tanlash mumkin.</small>}{q.options.map(o=><label key={o.id} className={"duel-option"+(answers[q.position]?.includes(o.id)?" is-selected":"")}><input type={q.kind==="multiple"?"checkbox":"radio"} name={"duel-"+q.position} checked={answers[q.position]?.includes(o.id)||false} disabled={busy||remaining===0} onChange={()=>choose(q.position,o.id,q.kind==="multiple")}/><span>{o.text}</span></label>)}<small className="muted">{q.attribution} · {q.license}</small></fieldset>)}</div>
          <button type="button" className="btn primary duel-submit" disabled={busy||remaining===0||answered===0} onClick={()=>void action("/"+selected+"/submit",{answers:answers.slice(0,questionCount)})}>Yakunlash ({answered}/{questionCount})</button>
        </>}
      </>}
      {duel.result&&<div className="duel-result"><Trophy size={30}/><h2>{duel.result.outcome==="win"?"G‘alaba!":duel.result.outcome==="loss"?"Bu safar raqib ustun":"Durang"}</h2><div className="duel-scores"><div><small>Siz</small><strong>{duel.result.my_correct}/{questionCount}</strong><span>{resultTime(duel.result.my_elapsed_ms)}</span></div><div><small>{duel.opponent_name}</small><strong>{duel.result.opponent_correct}/{questionCount}</strong><span>{resultTime(duel.result.opponent_elapsed_ms)}</span></div></div><p>Avval to‘g‘ri javoblar, keyin serverda o‘lchangan vaqt solishtiriladi. {duel.mode==="friendly"?"Mukofot yagona XP reytingi va Coin hamyoniga qo‘shildi.":"XP o‘zgarmaydi; reyting rasmiy duel bosqichi asosida yangilanadi."}</p>{duel.mode==="friendly"&&<div className="duel-stats"><span>+{duel.result.reward_xp||0} XP</span><span>+{duel.result.reward_coins||0} Coin</span></div>}{duel.mode==="friendly"&&<button className="btn primary" disabled={busy} onClick={()=>rematch(duel)}><Swords size={16}/> Qayta duel</button>}</div>}
      {duel.status==="cancelled"&&<div className="duel-state">Duel bekor qilindi yoki muddati tugadi. O‘rin yoki XP o‘zgarmadi.</div>}
    </>}
  </section>;
}
