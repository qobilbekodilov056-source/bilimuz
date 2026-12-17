import { TeamBattlePanel } from "./team-battle-panel";
import {useEffect,useState,useRef,useId,type CSSProperties,type FormEvent,type ReactNode} from "react";
import {Camera,Crown,Medal,Gift,Trophy,ArrowUpRight,ArrowDownRight,Swords,RefreshCw,ChevronRight,History} from "lucide-react";
import {api} from "./api";
import {Busy,ErrorBox,Empty,Field,useData,useToast} from "./ui";
import {avatarDisplay} from "./shop-catalog";
import {rankTiers,rankProgress,orderedPositions,rankMovement,rankIconKey,tierDivisionXp} from "./ranked-presentation";
import {rankIconFiles} from "./rank-icon-pack";
import "./lesson-ranking.css";

type RankRow={id:string;name:string;rank:number;rankEnd?:number;position?:number;xp:number;manual_xp?:number;day_points?:number;day_coins?:number;group_id?:string;group_name?:string;photo_version?:string|null;pending?:boolean;duel_pending?:boolean;stage_key?:string|null;played_ids?:string[];is_me?:boolean;cosmetics?:{avatar?:string}};
type Season={id:string;group_id:string;title:string;starts_on:string;ends_on:string;minimum_points:number;rewards:{rank:number;title:string}[];finalized_at:number|null};
type Event={id:string;student_id:string;name?:string;points:number;coins?:number;kind?:"xp"|"coin";topic:string;reason:string;lesson_date:string;revoked_at:number|null};
type Board={items:RankRow[];groups:{id:string;name:string}[];events:Event[];seasons:Season[];today:string};
type StudentBoard={items:RankRow[];me:RankRow|null;active:Season|null;history:Event[];awards:{title:string;ends_on:string;rank:number;points:number;reward:string;tied:number;delivered_at:number|null}[]};
const base="/api/v2/teacher/lesson-points";
const today=()=>new Date(Date.now()+5*3600000).toISOString().slice(0,10);
const signed=(n:number)=>(n>0?"+":"")+n;
function rankStyle(index:number):CSSProperties{
 const t=rankTiers[index];
 return {"--rk-color":t.color,"--rk-shade":t.shade,"--rk-light":t.light} as CSSProperties;
}
export function RankEmblem({xp,large=false,pack=true}:{xp:number;large?:boolean;pack?:boolean}){
 const r=rankProgress(xp),uid=useId(),metal=uid+"-metal",gem=uid+"-gem";
 const key=rankIconKey(xp),src=pack?rankIconFiles[key]:undefined;
 const [failed,setFailed]=useState("");
 if(src&&src!==failed)return <img className={"rk-emblem rk-pack-emblem"+(large?" rk-emblem-large":"")} src={src} alt={r.label} data-rank-key={key} width={100} height={100} decoding="async" onError={()=>setFailed(src)} style={rankStyle(r.index)}/>;
 return <svg className={"rk-emblem"+(large?" rk-emblem-large":"")} viewBox="0 0 120 120" role="img" aria-label={r.label} style={rankStyle(r.index)}>
  <defs><linearGradient id={metal} x1="0" y1="0" x2="1" y2="1"><stop stopColor={r.light}/><stop offset=".36" stopColor={r.color}/><stop offset=".64" stopColor={r.shade}/><stop offset="1" stopColor={r.color}/></linearGradient><linearGradient id={gem} x1="0" y1="0" x2=".8" y2="1"><stop stopColor={r.light}/><stop offset=".48" stopColor={r.color}/><stop offset="1" stopColor={r.shade}/></linearGradient></defs>
  {r.index>=3&&<g fill={"url(#"+metal+")"} stroke={r.color} strokeWidth=".8"><path d="M12 29 39 45 25 10 50 31 60 52 70 31 95 10 81 45 108 29 101 65 83 83 60 100 37 83 19 65Z"/><path d="M7 55 34 69 27 91 48 94 60 115 72 94 93 91 86 69 113 55 100 91 78 105 60 118 42 105 20 91Z" opacity=".7"/></g>}
  {r.index>=5&&<g fill={"url(#"+metal+")"} stroke={r.light} strokeWidth=".8"><path d="M33 21 24 3 47 12 60 0 73 12 96 3 87 21 60 31Z"/><path d="M9 18 27 28 17 46 2 36Z M111 18 93 28 103 46 118 36Z"/></g>}
  <path d={r.index===0?"M60 12 94 30 100 69 60 107 20 69 26 30Z":r.index===1?"M60 7 99 26 95 75 60 110 25 75 21 26Z":"M60 5 102 34 95 78 60 112 25 78 18 34Z"} fill={"url(#"+metal+")"} stroke={r.light} strokeWidth="1.3"/>
  <path d="M60 17 87 37 83 73 60 96 37 73 33 37Z" fill="#14213f" stroke={r.shade} strokeWidth="2"/>
  <path d="M60 24 82 45 76 72 60 87 44 72 38 45Z" fill={"url(#"+gem+")"} stroke={r.light} strokeWidth="1.2"/>
  <path d="M60 24 60 57 38 45Z M60 57 82 45 76 72 60 87Z" fill={r.light} opacity=".35"/>
  <path d="M60 57 44 72 60 87Z" fill={r.shade} opacity=".65"/>
  {r.count===3&&Array.from({length:3},(_,i)=><rect key={i} x={47+i*10} y="99" width="6" height="4" rx="1" fill={i<r.division?r.light:r.shade}/>)}
 </svg>;
}
function Avatar({row,studentId,ownVersion}:{row:RankRow;studentId:string;ownVersion:string|null}){
 const version=row.id===studentId?ownVersion:row.photo_version;
 const url=version?"/api/v2/student-cabinet/"+(row.id===studentId?"photo/":"group-photo/")+encodeURIComponent(row.id)+"?v="+encodeURIComponent(version):"";
 const [failed,setFailed]=useState("");
 return <span className="lp-avatar">{url&&url!==failed?<img alt="" src={url} loading="lazy" onError={()=>setFailed(url)}/>:avatarDisplay(row.cosmetics?.avatar||"initials",row.name)}</span>;
}
function Badge({xp}:{xp:number}){const t=rankProgress(xp);return <span className="rk-badge" style={rankStyle(t.index)}><RankEmblem xp={xp} pack={false}/>{t.label}</span>}
export function GamingRanking({studentId,photoVersion,xpRows,onPhoto,onDuel,children}:{studentId:string;photoVersion:string|null;xpRows:RankRow[];onPhoto:()=>void;onDuel?:(id:string)=>void;children:ReactNode}){
 const [d,setD]=useState<StudentBoard|null>(null),[error,setError]=useState<unknown>(null),[refresh,setRefresh]=useState(0);
 const [view,setView]=useState<"board"|"ranks"|"history">("board");
 const [movement,setMovement]=useState<ReturnType<typeof rankMovement>>(null);
 const last=useRef<{xp:number;position:number}|null>(null);
 useEffect(()=>{let stopped=false,failures=0,nextPoll=0;let active:AbortController|null=null;async function poll(){if(stopped||active||document.hidden||Date.now()<nextPoll)return;const ctrl=new AbortController();active=ctrl;try{const result=await api<StudentBoard>("/api/v2/student-cabinet/lesson-points",{signal:ctrl.signal});if(!stopped){
 const me=orderedPositions(result.items).find(r=>r.id===studentId);
 if(me){const current={xp:me.xp,position:me.position};const change=rankMovement(last.current,current);if(change)setMovement(change);last.current=current;}
 setD(result);setError(null);failures=0;nextPoll=0;}}catch(e){if(!stopped){setError(e);failures++;nextPoll=Date.now()+Math.min(180000,60000*2**Math.min(failures,2));}}finally{active=null;}}void poll();const timer=window.setInterval(()=>void poll(),60000);const visible=()=>{if(!document.hidden)void poll();};document.addEventListener("visibilitychange",visible);return()=>{stopped=true;active?.abort();clearInterval(timer);document.removeEventListener("visibilitychange",visible);};},[studentId,photoVersion,refresh]);
 const items=orderedPositions(d?.items||xpRows);
 const me=items.find(r=>r.id===studentId)||d?.me;
 const level=rankProgress(me?.xp||0),active=d?.active;

 const ownPosition=me?.position??me?.rank;
 const canDuel=(peer:RankRow)=>!!onDuel&&peer.id!==studentId&&peer.xp===me?.xp&&!!me?.stage_key&&peer.stage_key===me.stage_key&&!me.played_ids?.includes(peer.id);
 function prizeFor(r:RankRow){
 if(!active||r.xp<active.minimum_points)return "";
 return active.rewards.find(a=>a.rank===r.rank)?.title||"";
 }
 return <section className="rk-arena" aria-label="BilimUZ Ranked Arena">
 <header className="rk-header"><div><span className="rk-eyebrow"><span className="rk-live-dot"/> BILIM.UZ · RANKED</span><h2>RANKED ARENA</h2><p>Guruh reytingi · Yagona XP</p></div><div className="rk-header-actions"><button type="button" className="rk-icon-button" aria-label="Reytingni yangilash" title="Yangilash" onClick={()=>setRefresh(v=>v+1)}><RefreshCw size={17}/></button><button type="button" className="rk-action" onClick={onPhoto}><Camera size={16}/> Avatar</button></div></header>
 {me?<div className="rk-hero" style={rankStyle(level.index)}>
  <div className="rk-hero-art" aria-hidden="true"><div className="rk-orbit"/><RankEmblem xp={me.xp} large/></div>
  <div className="rk-hero-info"><span className="rk-eyebrow">JORIY DARAJANGIZ</span><h3>{level.label}</h3><div className="rk-hero-xp"><strong>{me.xp.toLocaleString("uz-UZ")}</strong><span> XP</span>{!!movement?.delta&&<span className={"rk-change "+(movement.delta>0?"rk-up":"rk-down")}>{movement.delta>0?"+":""}{movement.delta} XP</span>}</div>
  <div className="rk-progress-label"><strong>{level.percent}%</strong><span>{level.nextLabel?level.nextLabel+" gacha "+level.remaining+" XP":"Eng yuqori daraja"}</span></div>
  <div className="rk-progress" role="progressbar" aria-label="Rank rivojlanishi" aria-valuemin={0} aria-valuemax={100} aria-valuenow={level.percent}><span style={{width:level.percent+"%"}}/></div>
  {level.count===3&&<div className="rk-divisions">{["I","II","III"].map((name,i)=><span key={name} className={i<level.division?"is-reached":""}>{name}</span>)}</div>}
  </div>
  <div className="rk-personal-place"><Avatar row={me} studentId={studentId} ownVersion={photoVersion}/><small>GURUHDA</small><strong>#{ownPosition}</strong><span>{items.length} o‘quvchi</span>{!!movement?.places&&<b className={movement.places>0?"rk-up":"rk-down"}>{movement.places>0?"↑":"↓"} {Math.abs(movement.places)}</b>}{me.duel_pending&&<small>Bilim Duel mavjud</small>}</div>
  {movement&&movement.promotion!==0&&<div key={level.label} className={"rk-promotion "+(movement.promotion>0?"rk-up":"rk-down")} role="status">{movement.promotion>0?<ArrowUpRight size={18}/>:<ArrowDownRight size={18}/>} {movement.promotion>0?"RANK UP":"RANK DOWN"} · {level.label}</div>}
 </div>:<div className="rk-empty">{error?"Reyting yuklanmadi":"Reyting yuklanmoqda…"}</div>}
 {error!=null&&<ErrorBox error={error} retry={()=>setRefresh(v=>v+1)}/>}
 {active&&<div className="rk-event"><Gift size={25}/><div><span className="rk-eyebrow">MAXSUS MUSOBAQA</span><h3>{active.title}</h3><span>{active.starts_on} — {active.ends_on} · o‘qituvchi tasdig‘i bilan</span></div><div className="rk-event-prizes">{active.rewards.map(r=><span key={r.rank}>#{r.rank} · {r.title}</span>)}</div></div>}
 <nav className="rk-tabs" aria-label="Reyting bo‘limlari">{([{key:"board",label:"Reyting",icon:Trophy},{key:"ranks",label:"Darajalar",icon:Medal},{key:"history",label:"XP tarixi",icon:History}] as const).map(t=><button key={t.key} type="button" aria-pressed={view===t.key} onClick={()=>setView(t.key)}><t.icon size={17}/>{t.label}</button>)}</nav>
 {view==="board"&&<>
 <div className="rk-section-title"><h3>TOP 3</h3><span>Guruh yetakchilari</span></div>
 <div className="rk-podium">{[2,1,3].map(position=>{const peer=items.find(r=>r.position===position);const prize=peer?prizeFor(peer):"";return <article key={position} className={"rk-podium-card rk-place-"+position} data-position={position}><div className="rk-place-number">0{position}</div>{position===1?<Crown size={23}/>:<Medal size={20}/>}
 {peer?<><div className="rk-podium-portrait"><Avatar row={peer} studentId={studentId} ownVersion={photoVersion}/><RankEmblem xp={peer.xp}/></div><strong className="rk-player-name">{peer.name}</strong><span className="rk-player-rank" style={rankStyle(rankProgress(peer.xp).index)}>{rankProgress(peer.xp).label}</span><b>{peer.xp.toLocaleString("uz-UZ")} <small>XP</small></b>{peer.duel_pending&&<span className="rk-tied">Teng XP · Duel mumkin</span>}{prize&&<span className="rk-prize">{prize}</span>}</>:<span className="rk-tied">O‘quvchi yetarli emas</span>}</article>})}</div>
 <div className="rk-section-title"><h3>LEADERBOARD</h3><span>{items.length} o‘quvchi</span></div>
 <div className="rk-list" role="list" aria-label="Guruhdagi barcha o‘quvchilar">{items.map(r=>{const rank=rankProgress(r.xp),prize=prizeFor(r);return <article role="listitem" key={r.id} className={"rk-player"+(r.id===studentId?" is-me":"")} style={rankStyle(rank.index)}>
 <div className="rk-player-position"><strong>{String(r.position).padStart(2,"0")}</strong></div><Avatar row={r} studentId={studentId} ownVersion={photoVersion}/><div className="rk-player-info"><strong>{r.name} {r.id===studentId&&<small className="rk-you">SIZ</small>}</strong><span className="rk-player-rank">{rank.label}{r.duel_pending?" · Duel mumkin":""}</span>{prize&&<small className="rk-prize">{prize}</small>}</div><RankEmblem xp={r.xp}/><div className="rk-player-xp"><strong>{r.xp.toLocaleString("uz-UZ")}</strong><small>XP</small></div>{canDuel(r)&&<button type="button" className="rk-duel-button" onClick={()=>onDuel?.(r.id)} title="Bilim Duel"><Swords size={17}/><span>Duel</span></button>}
 </article>})}</div>
 <p className="rk-note">Har bir o‘rin yagona. Teng XP: yakunlangan Bilim Duel, test, baholangan vazifa, davomat va barqaror qur’a. Sovrin o‘qituvchi tasdig‘i bilan.</p>
 <details className="lp-details rk-legacy"><summary>Test, vazifa va Bilim Duel tafsilotlari</summary>{children}</details>
 </>}
 {view==="ranks"&&<div className="rk-rank-roadmap">{rankTiers.map((t,i)=><article key={t.name} className={"rk-roadmap-card"+(i===level.index?" is-current":"")} style={rankStyle(i)}><div className="rk-roadmap-emblems">{tierDivisionXp(i).map(x=><div key={x}><RankEmblem xp={x} large={i>=5}/>{i<5&&<small>{["I","II","III"][rankProgress(x).division-1]}</small>}</div>)}</div><strong>{t.name}</strong><span>{t.start.toLocaleString("uz-UZ")} XP{rankTiers[i+1]?" — "+(rankTiers[i+1].start-1).toLocaleString("uz-UZ"):"+"}</span><small>{i<5?"I · II · III":"Yuqori daraja"}</small>{i===level.index&&<b>JORIY</b>}</article>)}</div>}
 {view==="history"&&<div className="rk-history"><h3>O‘qituvchi bergan XP va Coin</h3>{!d?.history.length?<p>Hozircha mukofot amallari yo‘q.</p>:d.history.map(e=><div className="rk-history-row" key={e.id}><div><strong>{e.reason||e.topic||"Darsdagi faollik"}</strong><small>{e.lesson_date}</small></div><b className={e.revoked_at?"":(e.points>0||!!e.coins)?"rk-up":"rk-down"}>{e.revoked_at?"Bekor qilingan":e.kind==="coin"?signed(e.coins||0)+" Coin":signed(e.points)+" XP"}</b></div>)}</div>}
 {!!d?.awards.length&&<div className="rk-history"><h3>Yutuqlarim</h3>{d.awards.map((a,i)=><div className="rk-history-row" key={i}><div><strong><Gift size={16}/> {a.title} · #{a.rank}</strong><small>{a.reward}</small></div><span>{a.delivered_at?"Berildi":"Tasdiqlangan"}</span></div>)}</div>}
 <div className="rk-footer"><span>Ballar yagona XP tizimidan olinadi.</span><button type="button" onClick={()=>setView("ranks")}>Darajalar <ChevronRight size={14}/></button></div>
 </section>;
}

export function LessonPointsPanel({analytics=false,initialGroup=""}:{analytics?:boolean;initialGroup?:string}){
 const [group,setGroup]=useState(initialGroup),[date,setDate]=useState(today),[topic,setTopic]=useState(""),[reason,setReason]=useState(""),[amount,setAmount]=useState(5),[coinAmount,setCoinAmount]=useState(5),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
 const [seasonTitle,setSeasonTitle]=useState(""),[start,setStart]=useState(today),[end,setEnd]=useState(today),[min,setMin]=useState(1),[rewards,setRewards]=useState(["","",""]);
 const [seasonId,setSeasonId]=useState(""),[seasonData,setSeasonData]=useState<{season:Season;items:{student_id?:string;student_name?:string;id?:string;name?:string;rank:number;points:number;reward?:string;tied?:number;delivered_at?:number|null}[]}|null>(null);
 const requestRef=useRef<{key:string;id:string}|null>(null),lock=useRef(false),toast=useToast();
 const d=useData<Board>(base+"?group_id="+encodeURIComponent(group)+"&date="+encodeURIComponent(date));
 useEffect(()=>{if(!group&&!analytics&&d.data?.groups.length)setGroup(d.data.groups[0].id);},[d.data,group,analytics]);
 async function action(fn:()=>Promise<unknown>){if(lock.current)return;lock.current=true;setBusy(true);setError(null);try{await fn();d.reload();}catch(e){setError(e);}finally{lock.current=false;setBusy(false);}}
 function award(row:RankRow,points:number,kind:"xp"|"coin"="xp"){
  if(!group||!Number.isInteger(points)||!points||Math.abs(points)>1000){setError(new Error("1–1000 XP oralig‘ida butun son kiriting."));return;}
  if(kind==="xp"&&points<0&&!reason.trim()){setError(new Error("XP ayirish sababini kiriting."));return;}
  const payload={student_id:row.id,group_id:group,lesson_date:date,...(kind==="coin"?{coins:points}:{points}),topic,reason};
  const key=JSON.stringify(payload);
  if(requestRef.current&&requestRef.current.key!==key){setError(new Error("Oldingi so‘rov natijasi noaniq. Avval aynan o‘sha amalni qayta yuboring yoki sahifani yangilab tarixni tekshiring."));return;}
  const requestId=requestRef.current?.id||crypto.randomUUID();requestRef.current={key,id:requestId};
  void action(async()=>{await api(base+(kind==="coin"?"/coins":"/award"),{method:"POST",data:{...payload,request_id:requestId}});requestRef.current=null;toast(signed(points)+(kind==="coin"?" Coin":" XP")+" saqlandi");});
 }
 async function loadSeason(id:string){setSeasonId(id);setSeasonData(null);if(!id)return;try{setSeasonData(await api(base+"/seasons/"+encodeURIComponent(id)));}catch(e){setError(e);}}
 function createSeason(e:FormEvent){e.preventDefault();if(!group){setError(new Error("Guruh tanlang"));return;}void action(async()=>{const r=await api<{id:string}>(base+"/seasons",{method:"POST",data:{group_id:group,title:seasonTitle,starts_on:start,ends_on:end,minimum_points:min,rewards:rewards.flatMap((title,i)=>title.trim()?[{rank:i+1,title:title.trim()}]:[])}});setSeasonTitle("");setRewards(["","",""]);await loadSeason(r.id);toast("Musobaqa yaratildi");});}
 const rows=d.data?.items||[];
 return <section className="panel lp-teacher"><div className="lp-heading"><div><small>YAGONA XP TIZIMI</small><h2><Trophy size={21}/> {analytics?"Umumiy reyting va yutuqlar":"Dars davomida XP va Coin berish"}</h2><p>XP umumiy reytingga, Coin mavjud hamyonga qo‘shiladi.</p></div></div>
 <div className="lp-controls"><Field label="Guruh"><select value={group} disabled={busy} onChange={e=>{setGroup(e.target.value);setSeasonId("");setSeasonData(null);}}>{analytics&&<option value="">Barcha guruhlar</option>}{d.data?.groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></Field><Field label="Dars sanasi"><input type="date" value={date} max={today()} disabled={busy} onChange={e=>setDate(e.target.value)}/></Field>
 {!analytics&&<><Field label="Dars mavzusi"><input value={topic} maxLength={160} onChange={e=>setTopic(e.target.value)} disabled={busy}/></Field><Field label="Sabab (ayirishda majburiy)"><input value={reason} maxLength={160} onChange={e=>setReason(e.target.value)} disabled={busy}/></Field><Field label="Maxsus XP"><input type="number" min="1" max="1000" value={amount} onChange={e=>setAmount(Number(e.target.value))} disabled={busy}/></Field><Field label="Maxsus Coin"><input type="number" min="1" max="1000" value={coinAmount} onChange={e=>setCoinAmount(Number(e.target.value))} disabled={busy}/></Field></>}
 </div>
 {error!=null&&<ErrorBox error={error}/>}
 {d.error!=null&&<ErrorBox error={d.error} retry={d.reload}/>}
 {d.loading&&!d.data?<Busy/>:!rows.length?<Empty title="O‘quvchilar yo‘q" text="Guruh va o‘quvchilarni yarating."/>:<div className="table-scroll"><table className="lp-table"><thead><tr><th>O‘rin</th><th>O‘quvchi</th><th>Tanlangan kun XP</th><th>Kunlik Coin</th><th>Qo‘l XP</th><th>Jami XP</th>{!analytics&&<th>XP berish / ayirish</th>}{!analytics&&<th>Coin berish</th>}</tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>#{r.position??r.rank}{r.duel_pending&&<small className="lp-sub">Duel mumkin</small>}</td><td><strong>{r.name}</strong><small className="lp-sub">{r.group_name}</small></td><td>{signed(r.day_points||0)}</td><td>{signed(r.day_coins||0)}</td><td>{signed(r.manual_xp||0)}</td><td><b>{r.xp}</b> <Badge xp={r.xp}/></td>{!analytics&&<td><div className="lp-buttons">{[1,5,10].map(n=><button key={n} type="button" className="btn secondary tiny" disabled={busy||d.loading||r.group_id!==group} onClick={()=>award(r,n)}>+{n}</button>)}<button type="button" className="btn primary tiny" disabled={busy||d.loading||r.group_id!==group} onClick={()=>award(r,amount)}>+{amount}</button><button type="button" className="btn secondary tiny lp-minus" disabled={busy||d.loading||r.group_id!==group} onClick={()=>award(r,-amount)}>−{amount}</button></div></td>}{!analytics&&<td><div className="lp-buttons">{[1,5,10].map(n=><button key={n} type="button" className="btn secondary tiny" disabled={busy||d.loading||r.group_id!==group} onClick={()=>award(r,n,"coin")}>+{n}</button>)}<button type="button" className="btn primary tiny" disabled={busy||d.loading||r.group_id!==group||!Number.isInteger(coinAmount)||coinAmount<1||coinAmount>1000} onClick={()=>award(r,coinAmount,"coin")}>+{coinAmount} Coin</button></div></td>}</tr>)}</tbody></table></div>}
 <details className="lp-details"><summary>Tanlangan kundagi XP va Coin amallari</summary>{d.data?.events.map(e=><div className="lp-history" key={e.id}><span>{e.name} · {e.reason||e.topic||"Dars"} · {e.kind==="coin"?signed(e.coins||0)+" Coin":signed(e.points)+" XP"}</span>{e.revoked_at?<small>Bekor qilingan</small>:<button className="btn secondary tiny" type="button" disabled={busy} onClick={()=>void action(async()=>{await api(base+(e.kind==="coin"?"/coins/":"/events/")+encodeURIComponent(e.id)+"/revoke",{method:"POST",data:{}});toast("Amal bekor qilindi");})}>Bekor qilish</button>}</div>)}</details>
 {analytics&&<><DuelQuestionPermissions/><TeamBattlePanel teacher/></>}{analytics&&<TestPrizeApproval/>}
 {analytics&&<div className="lp-seasons"><h3><Gift size={19}/> Ixtiyoriy musobaqa va yutuqlar</h3><p>Yutuqlar yagona XP reytingidagi o‘rinlarga biriktiriladi. Natija o‘qituvchi tasdiqlagan paytda saqlanadi; teng o‘rinlar yechilmaguncha sovrin tayinlanmaydi. Coin yoki to‘lov avtomatik o‘zgarmaydi.</p>
 <form className="lp-controls" onSubmit={createSeason}><Field label="Nomi"><input required maxLength={120} value={seasonTitle} onChange={e=>setSeasonTitle(e.target.value)}/></Field><Field label="Boshlanish"><input type="date" required value={start} onChange={e=>setStart(e.target.value)}/></Field><Field label="Yakun"><input type="date" required value={end} min={start} onChange={e=>setEnd(e.target.value)}/></Field><Field label="Minimal XP"><input type="number" min="1" max="1000000" value={min} onChange={e=>setMin(Number(e.target.value))}/></Field>{rewards.map((v,i)=><Field key={i} label={(i+1)+"-o‘rin yutug‘i (ixtiyoriy)"}><input maxLength={160} value={v} onChange={e=>setRewards(old=>old.map((r,j)=>j===i?e.target.value:r))}/></Field>)}<button type="submit" className="btn primary" disabled={busy||!group}>Musobaqa yaratish</button></form>
 <Field label="Musobaqalar"><select value={seasonId} onChange={e=>void loadSeason(e.target.value)}><option value="">Tanlang</option>{d.data?.seasons.map(s=><option key={s.id} value={s.id}>{s.title} · {s.finalized_at?"Yakunlangan":s.ends_on}</option>)}</select></Field>
 {seasonData&&<><div className="lp-history"><strong>{seasonData.season.title}</strong>{!seasonData.season.finalized_at&&<button className="btn primary tiny" type="button" disabled={busy||seasonData.season.ends_on>=today()} onClick={()=>{if(window.confirm("Joriy XP natijalarini yakuniy deb saqlaysizmi?"))void action(async()=>{await api(base+"/seasons/"+seasonId+"/finalize",{method:"POST",data:{}});await loadSeason(seasonId);});}}>Natijani tasdiqlash</button>}</div>{seasonData.items.map(r=><div className="lp-history" key={r.student_id||r.id}><span>#{r.rank} · {r.student_name||r.name} · {r.points} XP {r.reward?"· "+r.reward:""}{r.tied?" · Teng natija":""}</span>{r.reward&&r.student_id&&(r.delivered_at?<small>Berildi</small>:<button type="button" className="btn secondary tiny" disabled={busy} onClick={()=>{if(window.confirm("Yutuq haqiqatda topshirildimi?"))void action(async()=>{await api(base+"/seasons/"+seasonId+"/deliver/"+r.student_id,{method:"POST",data:{}});await loadSeason(seasonId);});}}>Berildi deb belgilash</button>)}</div>)}</>}
 </div>}
 </section>;
}

type TestPrize={card_id:string;card_title:string;student_name:string|null;percent:number;billing_month:string;status:string;approved_at:number|null;applied_uzs:number};
function TestPrizeApproval(){
 const data=useData<{items:TestPrize[]}>("/api/v2/teacher/tuition-prizes");
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
 async function approve(p:TestPrize){
  if(busy||!window.confirm(p.student_name+" uchun "+p.percent+"% chegirmani tasdiqlaysizmi?"))return;
  setBusy(true);setError(null);
  try{await api("/api/v2/teacher/tuition-prizes/"+encodeURIComponent(p.card_id)+"/approve",{method:"POST",data:{}});data.reload();}catch(e){setError(e);}finally{setBusy(false);}
 }
 return <div className="lp-seasons"><h3><Gift size={19}/> Maxsus test yutuqlari</h3><p>Oddiy XP va Coin avtomatik hisoblanadi. Faqat e’lon qilingan maxsus chegirma sovrini tasdiqlanadi.</p>{error!=null&&<ErrorBox error={error}/>} {data.error!=null&&<ErrorBox error={data.error} retry={data.reload}/>} {data.loading&&!data.data?<Busy/>:!data.data?.items.length?<Empty title="Maxsus test yutuqlari yo‘q" text="Test yakunida munosib nomzod shu yerda chiqadi."/>:data.data.items.map(p=><div className="lp-history" key={p.card_id}><span><strong>{p.card_title}</strong> · {p.student_name||"G‘olib yo‘q"} · {p.percent}% · {p.billing_month}</span>{p.status==="pending"&&!p.approved_at?<button type="button" className="btn primary tiny" disabled={busy} onClick={()=>void approve(p)}>Yutuqni tasdiqlash</button>:<small>{p.status==="applied"?"Qo‘llandi":p.status==="expired"?"Muddati o‘tgan":p.status==="no_winner"?"G‘olib yo‘q":"Tasdiqlangan"}</small>}</div>)}</div>;
}

function DuelQuestionPermissions(){
 const d=useData<{eligible:number;enabled:number}>(base+"/duel-questions");
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
 async function change(enabled:boolean){if(busy||!window.confirm(enabled?"Joriy imtihonga biriktirilmagan matnli savollarni shu workspace o‘quvchilarining duellarida ishlatishga ruxsat berasizmi?":"Workspace savollarini dueldan olib tashlaysizmi?"))return;setBusy(true);setError(null);try{await api(base+"/duel-questions",{method:"POST",data:{enabled}});d.reload();}catch(e){setError(e);}finally{setBusy(false);}}
 return <div className="lp-seasons"><h3><Swords size={19}/> Duel savollar bazasi</h3><p>Tasdiqlangan umumiy savollar har doim mavjud. Imtihonga biriktirilmagan workspace savollarini alohida tasdiqlang. Yangi yoki tahrirlangan savollar qayta tasdiqlanadi.</p>{error!=null&&<ErrorBox error={error}/>} {d.error!=null&&<ErrorBox error={d.error} retry={d.reload}/>}<p>Ruxsat berilgan: {d.data?.enabled??0}/{d.data?.eligible??0}</p><div className="lp-buttons"><button type="button" className="btn primary" disabled={busy||d.loading||!d.data?.eligible} onClick={()=>void change(true)}>Barcha mos savollarga ruxsat berish</button><button type="button" className="btn secondary" disabled={busy||d.loading} onClick={()=>void change(false)}>Workspace ruxsatini bekor qilish</button></div></div>;
}
