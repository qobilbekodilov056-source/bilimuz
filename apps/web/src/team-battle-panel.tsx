import { useEffect,useRef,useState } from "react";
import { api } from "./api";
import { ErrorBox } from "./ui";
import "./team-battle.css";
type Side="red"|"blue";
type Member={student_id:string;name:string;team:Side;ready:boolean;submitted:boolean;correct?:number;answered?:number;reward_xp?:number;reward_coins?:number};
type Question={position:number;title:string;kind:string;code:string;options:{id:string;text:string}[]};
type Battle={score?:Record<Side,{correct:number;submitted:number}>;mvp?:string[];id:string;title:string;host_kind:string;team_size:number;question_count:number;status:"lobby"|"running"|"completed"|"cancelled";expires_ms:number;started_ms:number|null;server_ms:number;winner?:Side|"draw";is_host:boolean;my_id:string|null;members:Member[];questions:Question[];member_count?:number;xp_pool:number;coin_pool:number;loser_xp:number;loser_coins:number};
type Room={id:string;title:string;type:string;channel?:string};
type Invitee={id:string;name:string;group_name:string;status:"available"|"invited"|"declined"|"joined"};
const stateLabel={lobby:"LOBBY",running:"JANG",completed:"NATIJALAR",cancelled:"BEKOR QILINDI"};
const blank=()=>Array.from({length:30},()=>[] as string[]);
export function TeamBattlePanel({teacher=false,initialId="",studentId="",onRewards}:{teacher?:boolean;initialId?:string;studentId?:string;onRewards?:()=>void}){
 const base=teacher?"/api/v2/teacher/team-battles":"/api/v2/team-battles";
 const [creationEnabled,setCreationEnabled]=useState(true);
 const [selected,setSelected]=useState(initialId),[battle,setBattle]=useState<Battle|null>(null),[items,setItems]=useState<Battle[]>([]);
 const [title,setTitle]=useState("Team Battle"),[size,setSize]=useState(5),[count,setCount]=useState(10),[subject,setSubject]=useState(""),[topic,setTopic]=useState(""),[difficulty,setDifficulty]=useState("any");
 const [xp,setXp]=useState(0),[coins,setCoins]=useState(1000),[lx,setLx]=useState(50),[lc,setLc]=useState(50);
 const [groups,setGroups]=useState<{id:string;name:string}[]>([]),[group,setGroup]=useState("");
 const [answers,setAnswers]=useState<string[][]>(blank),[error,setError]=useState<unknown>(null),[busy,setBusy]=useState(false),[now,setNow]=useState(Date.now()),[offset,setOffset]=useState(0);
 const [chatRooms,setChatRooms]=useState<Room[]>([]),[chatIdentity,setChatIdentity]=useState(""),[chatRoom,setChatRoom]=useState(""),[shared,setShared]=useState(false);
 const [invitees,setInvitees]=useState<Invitee[]|null>(null),[inviteSearch,setInviteSearch]=useState(""),[inviteError,setInviteError]=useState<unknown>(null),[inviting,setInviting]=useState("");
 const callback=useRef(onRewards);callback.current=onRewards;
 const notified=useRef("");
 const draftKey="bilimuz-team-battle:"+studentId+":"+selected;
 useEffect(()=>{setSelected(initialId);},[initialId]);
 useEffect(()=>{setBattle(null);setError(null);setShared(false);setChatRooms([]);setChatRoom("");setInvitees(null);setInviteSearch("");setInviteError(null);let draft=blank();try{const d=JSON.parse(sessionStorage.getItem(draftKey)||"null");if(Array.isArray(d)&&d.length===30&&d.every(v=>Array.isArray(v)&&v.every(x=>typeof x==="string")))draft=d;}catch{/* optional storage */}setAnswers(draft);},[selected,draftKey]);
 useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),250);return()=>clearInterval(t);},[]);
 useEffect(()=>{if(!teacher)return;const c=new AbortController();void api<{items:{id:string;name:string}[]}>("/api/v2/teacher/groups?limit=100",{signal:c.signal}).then(r=>setGroups(r.items)).catch(e=>{if(!c.signal.aborted)setError(e);});return()=>c.abort();},[teacher]);
 useEffect(()=>{
  if(busy)return;let stopped=false,terminal=false,failures=0;let request:AbortController|null=null;let timer:ReturnType<typeof setTimeout>|undefined;
  function schedule(delay:number){clearTimeout(timer);if(!stopped&&!terminal&&!document.hidden)timer=setTimeout(()=>void poll(),delay);}
  async function poll(){if(stopped||terminal||request||document.hidden)return;request=new AbortController();
   try{if(selected){const r=await api<Battle>(base+"/"+encodeURIComponent(selected),{signal:request.signal});if(stopped)return;setBattle(r);setOffset(r.server_ms-Date.now());terminal=r.status==="completed"||r.status==="cancelled";if(r.status==="completed"&&notified.current!==r.id){notified.current=r.id;callback.current?.();try{sessionStorage.removeItem(draftKey);}catch{/* optional */}}}
    else{const r=await api<{items:Battle[];student_creation_enabled:boolean}>(base,{signal:request.signal});if(!stopped){setItems(r.items);setCreationEnabled(r.student_creation_enabled);}}
    if(!stopped){setError(null);failures=0;}
   }catch(e){if(!stopped){setError(e);failures++;}}finally{request=null;schedule(Math.min(60000,(selected?4000:12000)*2**Math.min(failures,4)));}}
  const visible=()=>{if(document.hidden)clearTimeout(timer);else if(!request)schedule(0);};
  void poll();document.addEventListener("visibilitychange",visible);return()=>{stopped=true;request?.abort();clearTimeout(timer);document.removeEventListener("visibilitychange",visible);};
 },[base,selected,busy,draftKey]);
 async function action(path:string,data:unknown,created=false){if(busy)return;setBusy(true);setError(null);try{const r=await api<Battle>(base+path,{method:"POST",data});if(created)setSelected(r.id);else{setBattle(r);setOffset(r.server_ms-Date.now());}}catch(e){setError(e);}finally{setBusy(false);}}
 function selectAnswer(q:Question,option:string){setAnswers(old=>{const next=old.map(a=>[...a]);const p=next[q.position];next[q.position]=q.kind==="multiple"?(p.includes(option)?p.filter(x=>x!==option):[...p,option]):p.includes(option)?[]:[option];try{sessionStorage.setItem(draftKey,JSON.stringify(next));}catch{/* optional */}return next;});}
 async function toggleCreation(){if(busy)return;setBusy(true);try{const r=await api<{student_creation_enabled:boolean}>(base+"/settings",{method:"POST",data:{student_creation_enabled:!creationEnabled}});setCreationEnabled(r.student_creation_enabled);}catch(e){setError(e);}finally{setBusy(false);}}
 async function loadChat(){setBusy(true);setError(null);try{const r=teacher?await api<{enabled:boolean;rooms:Room[];me:{id:string}}>("/api/v2/chat/studio-access"):await api<{enabled:boolean;rooms:Room[];me:{id:string}}>("/api/v2/chat/public-access",{method:"POST",data:{cabinet_only:true}});if(!r.enabled||!r.me)throw Error("Chat mavjud emas");const eligible=r.rooms.filter(x=>!x.channel||x.channel==="group");setChatRooms(eligible);setChatIdentity(r.me.id);setChatRoom(eligible[0]?.id||"");}catch(e){setError(e);}finally{setBusy(false);}}
 async function share(){if(!battle||!chatRoom||busy)return;setBusy(true);setError(null);try{await api("/api/v2/chat/rooms/"+encodeURIComponent(chatRoom)+"/messages",{method:"POST",headers:{"X-Chat-Mode":teacher?"studio":"public","X-Chat-Identity":chatIdentity},data:{text:"Team Battle",battleId:battle.id}});setShared(true);}catch(e){setError(e);}finally{setBusy(false);}}
 async function loadInvitees(){if(!battle||inviting)return;setInviteError(null);try{const r=await api<{items:Invitee[]}>(base+"/"+encodeURIComponent(battle.id)+"/invitees");setInvitees(r.items);}catch(e){setInviteError(e);}}
 async function sendInvite(student:string){if(!battle||inviting)return;setInviting(student);setInviteError(null);try{await api(base+"/"+encodeURIComponent(battle.id)+"/invite",{method:"POST",data:{student_id:student}});setInvitees(old=>old?.map(p=>p.id===student?{...p,status:"invited"}:p)||null);}catch(e){setInviteError(e);}finally{setInviting("");}}
 const me=battle?.members.find(m=>m.student_id===battle.my_id);
 const ready=battle?.members.filter(m=>m.ready).length||0;
 const seconds=battle?Math.max(0,Math.ceil((battle.expires_ms-now-offset)/1000)):0;
 const time=String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
 const pendingStart=battle?.started_ms?Math.max(0,Math.ceil((battle.started_ms-now-offset)/1000)):0;
 const canStart=!!battle&&battle.members.length===battle.team_size*2&&ready===battle.team_size*2;
 const invalidPool=teacher&&((!xp&&!coins)||xp%size!==0||coins%size!==0||(xp>0&&xp/size<lx)||(coins>0&&coins/size<lc));
 return <section className="battle-arena" aria-label={teacher?"Tournament Center":"Team Battle"}>
  <header className="battle-heading"><div><small>BILIMUZ BATTLE ARENA</small><h2>{teacher?"Tournament Center":"Team Battle"}</h2><p>Ikki jamoa. Bitta bilim maydoni. Yagona XP va Coin.</p></div>{selected&&<button className="btn secondary" onClick={()=>setSelected("")}>← Barcha janglar</button>}</header>
  {error!=null&&<ErrorBox error={error}/>}
  {!selected?<>{teacher&&<div className="battle-actions"><span>O‘quvchilar yangi jamoaviy jang yarata oladi</span><button type="button" className="btn secondary" aria-pressed={creationEnabled} disabled={busy} onClick={()=>void toggleCreation()}>{creationEnabled?"Yoqilgan":"O‘chirilgan"}</button></div>}{!teacher&&!creationEnabled&&<p>O‘qituvchi yangi jang yaratishni o‘chirgan. Mavjud turnirlarga qo‘shilishingiz mumkin.</p>}<form className="battle-form" onSubmit={e=>{e.preventDefault();void action("",{title,group_id:teacher?group||null:null,team_size:size,question_count:count,subject,topic,difficulty,xp_pool:teacher?xp:0,coin_pool:teacher?coins:0,loser_xp:teacher&&xp?lx:0,loser_coins:teacher&&coins?lc:0},true);}}>
   <h3>{teacher?"Turnir yaratish":"Jang yaratish"}</h3>
   <label>Nomi<input value={title} maxLength={100} required onChange={e=>setTitle(e.target.value)}/></label>
   <div className="battle-fields"><label>Jamoa hajmi<select value={size} onChange={e=>setSize(Number(e.target.value))}>{(teacher?[2,3,4,5,6,8,10,15,20]:[2,3,4,5,6,8,10]).map(n=><option key={n} value={n}>{n} v {n}</option>)}</select></label>
   <label>Savollar<select value={count} onChange={e=>setCount(Number(e.target.value))}>{[5,10,15,20,25,30].map(n=><option key={n}>{n}</option>)}</select></label>
   <label>Fan (bo‘sh — Random)<input value={subject} onChange={e=>{setSubject(e.target.value);if(!e.target.value)setTopic("");}} maxLength={100}/></label>
   <label>Mavzu<input disabled={!subject} value={topic} onChange={e=>setTopic(e.target.value)} maxLength={120}/></label>
   <label>Qiyinlik<select value={difficulty} onChange={e=>setDifficulty(e.target.value)}>{[["any","Aralash"],["easy","Oson"],["medium","O‘rtacha"],["hard","Qiyin"],["expert","Ekspert"]].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
   {teacher&&<label>Ishtirokchilar<select value={group} onChange={e=>setGroup(e.target.value)}><option value="">Barcha guruhlar</option>{groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}</div>
   {teacher&&<><div className="battle-fields"><label>G‘olib jamoa XP fondi<input type="number" min="0" max="100000" required value={xp} onChange={e=>setXp(Number(e.target.value))}/></label><label>G‘olib jamoa Coin fondi<input type="number" min="0" max="100000" required value={coins} onChange={e=>setCoins(Number(e.target.value))}/></label><label>Mag‘lub maksimal XP<input type="number" min="0" max="50" disabled={!xp} value={lx} onChange={e=>setLx(Number(e.target.value))}/></label><label>Mag‘lub maksimal Coin<input type="number" min="0" max="50" disabled={!coins} value={lc} onChange={e=>setLc(Number(e.target.value))}/></label></div><p>Har bir g‘olibga: {Math.floor(xp/size)} XP · {Math.floor(coins/size)} Coin. Fond teng bo‘linishi kerak.</p></>}
   <button type="submit" className="btn primary" disabled={busy||invalidPool||(!teacher&&!creationEnabled)}>Yaratish</button>
  </form><div className="battle-list"><h3>Janglar</h3>{items.length===0&&<p>Hozircha jang yo‘q.</p>}{items.map(b=><button key={b.id} className="battle-list-item" onClick={()=>setSelected(b.id)}><strong>{b.title}</strong><span>{b.team_size}v{b.team_size} · {b.member_count||0}/{b.team_size*2} · {stateLabel[b.status]}</span></button>)}</div></>:!battle?<p>Jang yuklanmoqda...</p>:<>
  <div className="battle-status"><strong>{battle.title} · {battle.team_size}v{battle.team_size}</strong><span>{stateLabel[battle.status]} · {battle.status==="running"?time:ready+"/"+battle.team_size*2+" READY"}</span></div>
  {battle.status==="completed"&&<div className="battle-victory">{battle.winner==="draw"?"DURANG":(battle.winner==="red"?"RED":"BLUE")+" TEAM — VICTORY"}</div>}
  {(battle.status==="running"||battle.status==="completed")&&battle.score&&<div className="battle-scoreboard">{(["red","blue"] as const).map(side=><div key={side} className={"battle-score "+side}><small>{side.toUpperCase()} TEAM</small><strong>{battle.score![side].correct}</strong><span>{battle.score![side].submitted}/{battle.team_size} yakunladi</span><progress max={battle.team_size*battle.question_count} value={battle.score![side].correct}/></div>)}</div>}
  <div className="battle-teams">{(["red","blue"] as const).map(side=><article key={side} className={"battle-team "+side}><h3>{side.toUpperCase()} TEAM <small>{battle.members.filter(m=>m.team===side).length}/{battle.team_size}</small></h3>
   {battle.status==="completed"&&<p>Jami: {battle.members.filter(m=>m.team===side).reduce((n,m)=>n+(m.correct||0),0)} / {battle.team_size*battle.question_count}</p>}
   {battle.members.filter(m=>m.team===side).map(m=><div className="battle-member" key={m.student_id}><strong>{m.name}{battle.mvp?.includes(m.student_id)&&<small className="battle-mvp"> MVP</small>}</strong><span>{battle.status==="completed"?((m.correct||0)+"/"+battle.question_count+" · +"+(m.reward_xp||0)+" XP · +"+(m.reward_coins||0)+" Coin"):battle.status==="running"?(m.submitted?"Yakunladi":"Javob bermoqda"):(m.ready?"READY":"Kutilmoqda")}</span></div>)}
   {!teacher&&battle.status==="lobby"&&<button disabled={busy||me?.team===side||battle.members.filter(m=>m.team===side).length>=battle.team_size} className="btn secondary" onClick={()=>void action("/"+battle.id+"/join",{team:side})}>{me?.team===side?"Siz shu jamoadasiz":battle.members.filter(m=>m.team===side).length>=battle.team_size?"Jamoa to‘lgan":"Jamoaga qo‘shilish"}</button>}
  </article>)}</div>
  {battle.status==="lobby"&&<div className="battle-actions">{me&&<button className="btn primary" disabled={busy} onClick={()=>void action("/"+battle.id+"/ready",{ready:!me.ready})}>{me.ready?"Tayyorlikni bekor qilish":"READY"}</button>}
   {me&&!battle.is_host&&<button className="btn secondary" disabled={busy} onClick={()=>void action("/"+battle.id+"/leave",{})}>Chiqish</button>}
   {battle.is_host&&<><button className="btn primary" disabled={busy||!canStart} onClick={()=>void action("/"+battle.id+"/start",{})}>Jangni boshlash</button><button className="btn secondary" disabled={busy} onClick={()=>void action("/"+battle.id+"/cancel",{})}>Bekor qilish</button><button className="btn secondary" disabled={busy} onClick={()=>void loadChat()}>Chatga taklif yuborish</button><button className="btn primary" disabled={busy} onClick={()=>void loadInvitees()}>O‘quvchini taklif qilish</button></>}
  </div>}
  {battle.status==="lobby"&&battle.is_host&&invitees!==null&&<section className="battle-invite-panel"><header><h3>O‘quvchini taklif qilish</h3><button className="btn secondary tiny" onClick={()=>setInvitees(null)}>Yopish</button></header><div className="battle-actions"><input aria-label="O‘quvchi qidirish" placeholder="Ism yoki guruh..." value={inviteSearch} onChange={e=>setInviteSearch(e.target.value)}/><button className="btn secondary" disabled={!!inviting} onClick={()=>void loadInvitees()}>Yangilash</button></div>{inviteError!=null&&<ErrorBox error={inviteError}/>}<div className="battle-invite-list">{invitees.filter(p=>(p.name+" "+p.group_name).toLocaleLowerCase().includes(inviteSearch.toLocaleLowerCase())).map(p=>{const status=battle.members.some(m=>m.student_id===p.id)?"joined":p.status;return <div key={p.id}><span><strong>{p.name}</strong><small>{p.group_name}</small></span><button className="btn secondary tiny" disabled={!!inviting||status!=="available"||battle.members.length>=battle.team_size*2} onClick={()=>void sendInvite(p.id)}>{status==="joined"?"Qo‘shildi":status==="declined"?"Rad etildi":status==="invited"?"Yuborildi":inviting===p.id?"Yuborilmoqda...":"Taklif qilish"}</button></div>})}</div></section>}
  {invitees===null&&inviteError!=null&&<ErrorBox error={inviteError}/>}
  {battle.status==="lobby"&&battle.is_host&&chatRooms.length>0&&<div className="battle-actions"><select aria-label="Taklif yuboriladigan chat" value={chatRoom} onChange={e=>{setChatRoom(e.target.value);setShared(false);}}>{chatRooms.map(r=><option key={r.id} value={r.id}>{r.title}</option>)}</select><button className="btn primary" disabled={busy||!chatRoom||shared} onClick={()=>void share()}>{shared?"Yuborildi":"Taklifni yuborish"}</button></div>}
  {battle.status==="running"&&pendingStart>0&&<div className="battle-victory">{pendingStart}</div>}
  {battle.status==="running"&&!teacher&&me&&!me.submitted&&battle.questions.length>0&&<form onSubmit={e=>{e.preventDefault();void action("/"+battle.id+"/submit",{answers:answers.slice(0,battle.question_count)});}} className="battle-questions">{battle.questions.map(q=><article key={q.position}><h3>{q.position+1}. {q.title}</h3>{q.code&&<pre>{q.code}</pre>}<div className="battle-options">{q.options.map(o=><button key={o.id} type="button" aria-pressed={answers[q.position].includes(o.id)} className={answers[q.position].includes(o.id)?"selected":""} onClick={()=>selectAnswer(q,o.id)}>{o.text}</button>)}</div></article>)}<button type="submit" className="btn primary" disabled={busy||seconds===0}>Javoblarni topshirish</button></form>}
  {battle.status==="running"&&me?.submitted&&<p>Javoblar qabul qilindi. Boshqa ishtirokchilar kutilmoqda.</p>}
 </>}
 </section>;
}
