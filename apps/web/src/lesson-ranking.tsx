import {useEffect,useState,useRef,type FormEvent,type ReactNode} from "react";
import {Camera,Crown,Medal,Gift,Shield,Trophy} from "lucide-react";
import {api} from "./api";
import {Busy,ErrorBox,Empty,Field,useData,useToast} from "./ui";
import {avatarDisplay} from "./shop-catalog";
import "./lesson-ranking.css";

type RankRow={id:string;name:string;rank:number;rankEnd?:number;position?:number;xp:number;manual_xp?:number;day_points?:number;group_id?:string;group_name?:string;photo_version?:string|null;pending?:boolean;is_me?:boolean;cosmetics?:{avatar?:string}};
type Season={id:string;group_id:string;title:string;starts_on:string;ends_on:string;minimum_points:number;rewards:{rank:number;title:string}[];finalized_at:number|null};
type Event={id:string;student_id:string;name?:string;points:number;topic:string;reason:string;lesson_date:string;revoked_at:number|null};
type Board={items:RankRow[];groups:{id:string;name:string}[];events:Event[];seasons:Season[];today:string};
type StudentBoard={items:RankRow[];me:RankRow|null;active:Season|null;history:Event[];awards:{title:string;ends_on:string;rank:number;points:number;reward:string;tied:number;delivered_at:number|null}[]};
const base="/api/v2/teacher/lesson-points";
const today=()=>new Date(Date.now()+5*3600000).toISOString().slice(0,10);
const signed=(n:number)=>(n>0?"+":"")+n;
const tiers=[["Bronze",0],["Silver",100],["Gold",250],["Platinum",500],["Diamond",1000],["Master",2000],["Elite",3500],["Legendary",5000]] as const;
function tier(xp:number){let i=0;while(i+1<tiers.length&&xp>=tiers[i+1][1])i++;return {index:i,name:tiers[i][0],start:tiers[i][1],next:tiers[i+1]?.[1]};}
function Avatar({row,studentId,ownVersion}:{row:RankRow;studentId:string;ownVersion:string|null}){
 const version=row.id===studentId?ownVersion:row.photo_version;
 const url=version?"/api/v2/student-cabinet/"+(row.id===studentId?"photo/":"group-photo/")+encodeURIComponent(row.id)+"?v="+encodeURIComponent(version):"";
 const [failed,setFailed]=useState("");
 return <span className="lp-avatar">{url&&url!==failed?<img alt="" src={url} loading="lazy" onError={()=>setFailed(url)}/>:avatarDisplay(row.cosmetics?.avatar||"initials",row.name)}</span>;
}
function Badge({xp}:{xp:number}){const t=tier(xp);return <span className={"lp-tier lp-tier-"+t.index}><Shield size={13}/>{t.name}</span>}
export function GamingRanking({studentId,photoVersion,xpRows,onPhoto,children}:{studentId:string;photoVersion:string|null;xpRows:RankRow[];onPhoto:()=>void;children:ReactNode}){
 const [d,setD]=useState<StudentBoard|null>(null),[error,setError]=useState<unknown>(null),[refresh,setRefresh]=useState(0);
 useEffect(()=>{let stopped=false;let active:AbortController|null=null;async function poll(){if(stopped||active||document.hidden)return;const ctrl=new AbortController();active=ctrl;try{const result=await api<StudentBoard>("/api/v2/student-cabinet/lesson-points",{signal:ctrl.signal});if(!stopped){setD(result);setError(null);}}catch(e){if(!stopped)setError(e);}finally{active=null;}}void poll();const timer=window.setInterval(()=>void poll(),15000);return()=>{stopped=true;active?.abort();clearInterval(timer);};},[studentId,photoVersion,refresh]);
 const items=(d?.items||xpRows).map((r,i)=>({...r,position:r.position??i+1}));
 const me=items.find(r=>r.id===studentId)||d?.me;
 const level=tier(me?.xp||0);
 const next=me?Math.min(...items.filter(r=>r.xp>me.xp).map(r=>r.xp-me.xp)):Infinity;
 const active=d?.active;
 return <section className="lp-arena">
 <div className="lp-heading"><div><small>CLASSROOM ARENA · YAGONA XP</small><h2><Trophy size={23}/> Guruh reytingi</h2><p>Testlar, o‘yinlar, vazifalar, davomat va o‘qituvchi bergan XP</p></div><button className="btn secondary tiny" type="button" onClick={onPhoto}><Camera size={16}/> Avatar yuklash</button></div>
 {me&&<div className={"lp-personal lp-tier-"+level.index}><Avatar row={me} studentId={studentId} ownVersion={photoVersion}/><div><strong>#{me.position??me.rank} · {me.xp} XP</strong>{me.pending&&<small>{me.rank}–{me.rankEnd} teng o‘rin · Duel kutilmoqda</small>}<Badge xp={me.xp}/>{Number.isFinite(next)&&<small>Yuqoridagi XP natijasigacha: {next} XP</small>}</div><div className="lp-progress"><small>{level.next?level.next-me.xp+" XP keyingi darajagacha":"Maksimal daraja"}</small><progress value={level.next?me.xp-level.start:1} max={level.next?level.next-level.start:1}/></div></div>}
 {active&&<div className="lp-reward-banner"><Gift size={23}/><div><strong>{active.title}</strong><small>{active.starts_on} — {active.ends_on} · yakuniy natija o‘qituvchi tasdig‘ida</small>{active.rewards.map(r=><span key={r.rank}>{r.rank}-o‘rin: {r.title}</span>)}</div></div>}
 <div className="lp-podium">{[2,1,3].map(position=>{const peer=items.find(r=>r.position===position);const prize=active?.rewards.find(r=>r.rank===position);return <div key={position} className={"lp-podium-card lp-place-"+position} data-position={position}>{position===1?<Crown size={25}/>:<Medal size={21}/>}<small>{position}-o‘rin</small>{peer?<><Avatar row={peer} studentId={studentId} ownVersion={photoVersion}/><strong>{peer.name}</strong><b>{peer.xp} XP</b>{peer.pending&&<span className="lp-pending">{peer.rank}–{peer.rankEnd} teng · Vaqtinchalik</span>}{prize&&peer.xp>=active!.minimum_points&&<span className="lp-prize">{peer.pending?"Yutuq duelga bog‘liq":prize.title}</span>}</>:<small>O‘quvchi yetarli emas</small>}</div>})}</div>
 {items.some(r=>r.pending)&&<p className="lp-tie-note">XP teng bo‘lsa, joylashuv vaqtinchalik. Yakuniy o‘rin va yutuq Bilim Duel orqali aniqlanadi.</p>}
 {error!=null&&<ErrorBox error={error} retry={()=>setRefresh(v=>v+1)}/>}
 {d?<div className="table-scroll"><table className="mg-table lp-table"><thead><tr><th>O‘rin</th><th>O‘quvchi</th><th>Daraja</th><th>XP</th>{!!active?.rewards.length&&<th>Yutuq</th>}</tr></thead><tbody>{items.map(r=><tr key={r.id} className={(r.id===studentId?"mg-row-me ":"")+(r.position<=3?"lp-row-"+r.position:"")}><td><b>#{r.position}</b>{r.pending&&<small className="lp-sub lp-pending">{r.rank}–{r.rankEnd} teng</small>}</td><td><div className="lp-name"><Avatar row={r} studentId={studentId} ownVersion={photoVersion}/><strong>{r.name}{r.id===studentId?" · Siz":""}</strong></div></td><td><Badge xp={r.xp}/></td><td><b>{r.xp}</b></td>{!!active?.rewards.length&&<td>{r.xp>=active.minimum_points?(r.pending?(active.rewards.some(a=>a.rank>=r.rank&&a.rank<=(r.rankEnd??r.rank))?"Duel kutilmoqda":"—"):active.rewards.find(a=>a.rank===r.rank)?.title||"—"):"—"}</td>}</tr>)}</tbody></table></div>:null}
 <details className="lp-details"><summary>Test, vazifa va Bilim Duel tafsilotlari</summary>{children}</details>
 {!!d?.history.length&&<details className="lp-details"><summary>O‘qituvchi bergan XP tarixi</summary>{d.history.map(e=><div className="lp-history" key={e.id}><span>{e.lesson_date} · {e.reason||e.topic||"Darsdagi faollik"}</span><b>{e.revoked_at?"Bekor qilingan":signed(e.points)+" XP"}</b></div>)}</details>}
 {!!d?.awards.length&&<div className="lp-awards"><h3>Yutuqlarim</h3>{d.awards.map((a,i)=><div className="lp-history" key={i}><span><Gift size={16}/> {a.title} · #{a.rank} · {a.reward}</span><small>{a.delivered_at?"Berildi":"Tasdiqlangan · topshirilishi kutilmoqda"}</small></div>)}</div>}
 </section>;
}

export function LessonPointsPanel({analytics=false,initialGroup=""}:{analytics?:boolean;initialGroup?:string}){
 const [group,setGroup]=useState(initialGroup),[date,setDate]=useState(today),[topic,setTopic]=useState(""),[reason,setReason]=useState(""),[amount,setAmount]=useState(5),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
 const [seasonTitle,setSeasonTitle]=useState(""),[start,setStart]=useState(today),[end,setEnd]=useState(today),[min,setMin]=useState(1),[rewards,setRewards]=useState(["","",""]);
 const [seasonId,setSeasonId]=useState(""),[seasonData,setSeasonData]=useState<{season:Season;items:{student_id?:string;student_name?:string;id?:string;name?:string;rank:number;points:number;reward?:string;tied?:number;delivered_at?:number|null}[]}|null>(null);
 const requestRef=useRef<{key:string;id:string}|null>(null),lock=useRef(false),toast=useToast();
 const d=useData<Board>(base+"?group_id="+encodeURIComponent(group)+"&date="+encodeURIComponent(date));
 useEffect(()=>{if(!group&&!analytics&&d.data?.groups.length)setGroup(d.data.groups[0].id);},[d.data,group,analytics]);
 async function action(fn:()=>Promise<unknown>){if(lock.current)return;lock.current=true;setBusy(true);setError(null);try{await fn();d.reload();}catch(e){setError(e);}finally{lock.current=false;setBusy(false);}}
 function award(row:RankRow,points:number){
  if(!group||!Number.isInteger(points)||!points||Math.abs(points)>1000){setError(new Error("1–1000 XP oralig‘ida butun son kiriting."));return;}
  if(points<0&&!reason.trim()){setError(new Error("XP ayirish sababini kiriting."));return;}
  const payload={student_id:row.id,group_id:group,lesson_date:date,points,topic,reason};
  const key=JSON.stringify(payload);
  if(requestRef.current&&requestRef.current.key!==key){setError(new Error("Oldingi so‘rov natijasi noaniq. Avval aynan o‘sha amalni qayta yuboring yoki sahifani yangilab tarixni tekshiring."));return;}
  const requestId=requestRef.current?.id||crypto.randomUUID();requestRef.current={key,id:requestId};
  void action(async()=>{await api(base+"/award",{method:"POST",data:{...payload,request_id:requestId}});requestRef.current=null;toast(signed(points)+" XP saqlandi");});
 }
 async function loadSeason(id:string){setSeasonId(id);setSeasonData(null);if(!id)return;try{setSeasonData(await api(base+"/seasons/"+encodeURIComponent(id)));}catch(e){setError(e);}}
 function createSeason(e:FormEvent){e.preventDefault();if(!group){setError(new Error("Guruh tanlang"));return;}void action(async()=>{const r=await api<{id:string}>(base+"/seasons",{method:"POST",data:{group_id:group,title:seasonTitle,starts_on:start,ends_on:end,minimum_points:min,rewards:rewards.flatMap((title,i)=>title.trim()?[{rank:i+1,title:title.trim()}]:[])}});setSeasonTitle("");setRewards(["","",""]);await loadSeason(r.id);toast("Musobaqa yaratildi");});}
 const rows=d.data?.items||[];
 return <section className="panel lp-teacher"><div className="lp-heading"><div><small>YAGONA XP TIZIMI</small><h2><Trophy size={21}/> {analytics?"Umumiy reyting va yutuqlar":"Dars davomida XP berish"}</h2><p>Ballar mavjud reytingga qo‘shiladi. Coin hisobiga ta’sir qilmaydi.</p></div></div>
 <div className="lp-controls"><Field label="Guruh"><select value={group} disabled={busy} onChange={e=>{setGroup(e.target.value);setSeasonId("");setSeasonData(null);}}>{analytics&&<option value="">Barcha guruhlar</option>}{d.data?.groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></Field><Field label="Dars sanasi"><input type="date" value={date} max={today()} disabled={busy} onChange={e=>setDate(e.target.value)}/></Field>
 {!analytics&&<><Field label="Dars mavzusi"><input value={topic} maxLength={160} onChange={e=>setTopic(e.target.value)} disabled={busy}/></Field><Field label="Sabab (ayirishda majburiy)"><input value={reason} maxLength={160} onChange={e=>setReason(e.target.value)} disabled={busy}/></Field><Field label="Maxsus XP"><input type="number" min="1" max="1000" value={amount} onChange={e=>setAmount(Number(e.target.value))} disabled={busy}/></Field></>}
 </div>
 {error!=null&&<ErrorBox error={error}/>}
 {d.error!=null&&<ErrorBox error={d.error} retry={d.reload}/>}
 {d.loading&&!d.data?<Busy/>:!rows.length?<Empty title="O‘quvchilar yo‘q" text="Guruh va o‘quvchilarni yarating."/>:<div className="table-scroll"><table className="lp-table"><thead><tr><th>O‘rin</th><th>O‘quvchi</th><th>Tanlangan kun</th><th>Qo‘l XP</th><th>Jami XP</th>{!analytics&&<th>XP berish / ayirish</th>}</tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>#{r.position??r.rank}{r.pending&&<small className="lp-sub">{r.rank}–{r.rankEnd} teng</small>}</td><td><strong>{r.name}</strong><small className="lp-sub">{r.group_name}</small></td><td>{signed(r.day_points||0)}</td><td>{signed(r.manual_xp||0)}</td><td><b>{r.xp}</b> <Badge xp={r.xp}/></td>{!analytics&&<td><div className="lp-buttons">{[1,5,10].map(n=><button key={n} type="button" className="btn secondary tiny" disabled={busy||d.loading||r.group_id!==group} onClick={()=>award(r,n)}>+{n}</button>)}<button type="button" className="btn primary tiny" disabled={busy||d.loading||r.group_id!==group} onClick={()=>award(r,amount)}>+{amount}</button><button type="button" className="btn secondary tiny lp-minus" disabled={busy||d.loading||r.group_id!==group} onClick={()=>award(r,-amount)}>−{amount}</button></div></td>}</tr>)}</tbody></table></div>}
 <details className="lp-details"><summary>Tanlangan kundagi XP amallari</summary>{d.data?.events.map(e=><div className="lp-history" key={e.id}><span>{e.name} · {e.reason||e.topic||"Dars"} · {signed(e.points)} XP</span>{e.revoked_at?<small>Bekor qilingan</small>:<button className="btn secondary tiny" type="button" disabled={busy} onClick={()=>void action(async()=>{await api(base+"/events/"+encodeURIComponent(e.id)+"/revoke",{method:"POST",data:{}});toast("Amal bekor qilindi");})}>Bekor qilish</button>}</div>)}</details>
 {analytics&&<TestPrizeApproval/>}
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
