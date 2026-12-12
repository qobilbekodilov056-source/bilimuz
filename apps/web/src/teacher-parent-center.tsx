import {useEffect,useRef,useState,type FormEvent} from "react";
import {api} from "./api";
import {Users,MessageCircle,CreditCard,FolderOpen,Search,Link2,AlertCircle} from "lucide-react";
import {ChatPage} from "./pages-chat";
import {TeacherParentChatDialog} from "./teacher-parent-chat";
import {TeacherTuitionDialog,TuitionPeriod} from "./teacher-tuition";
import {Busy,ErrorBox,Field,Modal,useData,useToast} from "./ui";
import {useConfig} from "./app-context";
import "./teacher-parent-center.css";
type Student={id:string;name:string;group_id:string|null;group_name:string|null;parent_count:number;tuition_status:string;balance_uzs:number;amount_uzs:number;discount_uzs:number;paid_uzs:number;exempt:number;revision:number};
type Overview={summary:{total:number;linked:number;unlinked:number;pending:number;overdue:number;exempt:number;gross_uzs:number;discounts_uzs:number;collected_uzs:number;outstanding_uzs:number};items:Student[];month:string;offset:number;limit:number};
type Group={id:string;name:string;student_count:number};
const statusLabel:Record<string,string>={unset:"Belgilanmagan",exempt:"Ozod qilingan",paid:"To‘langan",overdue:"Kechikkan",partial:"Qisman to‘langan",unpaid:"To‘lanmagan"};
const uzs=(n:number)=>n.toLocaleString("uz-UZ")+" so‘m";
function QuickPayment({student,month,onSaved}:{student:Student;month:string;onSaved:()=>void}){
 const [amount,setAmount]=useState(String(student.balance_uzs)),[busy,setBusy]=useState(false);
 const lock=useRef(false),toast=useToast();
 async function receive(){
  if(lock.current||!/^\d+$/.test(amount)||Number(amount)<=0||Number(amount)>student.balance_uzs)return;
  lock.current=true;setBusy(true);
  try{await api("/api/v2/teacher/parent-center/students/"+encodeURIComponent(student.id)+"/tuition/"+month+"/receive",{method:"POST",data:{amount_uzs:Number(amount),expected_revision:student.revision}});toast("To‘lov qayd qilindi");onSaved();}
  catch(e){toast(e instanceof Error?e.message:"To‘lov saqlanmadi");onSaved();}
  finally{lock.current=false;setBusy(false);}
 }
 if(student.exempt||student.balance_uzs<=0||!student.revision)return null;
 return <div className="pc-quick-pay"><input aria-label={student.name+" to‘lov summasi"} inputMode="numeric" value={amount} onChange={e=>{if(/^\d{0,10}$/.test(e.target.value))setAmount(e.target.value);}} disabled={busy}/><button type="button" className="btn primary tiny" disabled={busy||Number(amount)<=0||Number(amount)>student.balance_uzs} onClick={()=>void receive()}>{busy?"…":Number(amount)===student.balance_uzs?"To‘ladi":"Qabul qilish"}</button></div>;
}
function BulkTuitionDialog({month,groups,total,close,onSaved}:{month:string;groups:Group[];total:number;close:()=>void;onSaved:()=>void}){
 const [amount,setAmount]=useState(""),[due,setDue]=useState(""),[group,setGroup]=useState(""),[update,setUpdate]=useState(false),[confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
 const toast=useToast();
 async function save(e:FormEvent){
  e.preventDefault();if(busy||!confirmed)return;
  setError(null);
  if(!/^[0-9]+$/.test(amount)||Number(amount)<1||Number(amount)>1000000000){setError(new Error("Kurs narxini 1–1 000 000 000 so‘m oralig‘ida kiriting."));return;}
  setBusy(true);
  try{
   const r=await api<{total:number;changed:number;unchanged:number}>("/api/v2/teacher/parent-center/tuition/bulk",{method:"POST",data:{billing_month:month,due_date:due,amount_uzs:Number(amount),group_id:group||null,update_unpaid:update}});
   toast(r.total+" o‘quvchidan "+r.changed+" ta yangilandi, "+r.unchanged+" ta o‘zgarishsiz qoldi.");
   onSaved();close();
  }catch(err){setError(err);}finally{setBusy(false);}
 }
 return <Modal title="Ommaviy oylik to‘lov" close={()=>{if(!busy)close();}} className="pc-bulk-modal">
 <form className="pc-bulk-form" onSubmit={save}>
 {error!=null&&<ErrorBox error={error}/>}
 <p className="pc-bulk-period">To‘lov oyi: <strong>{month}</strong></p>
 <Field label="Qamrov"><select value={group} onChange={e=>{setGroup(e.target.value);setConfirmed(false);}}><option value="">Barcha faol o‘quvchilar ({total})</option>{groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
 <div className="pc-bulk-grid">
 <Field label="Oylik kurs narxi (so‘m)"><input type="text" inputMode="numeric" pattern="[0-9]+" required placeholder="200000" value={amount} onChange={e=>{if(/^[0-9]{0,10}$/.test(e.target.value)){setAmount(e.target.value);setConfirmed(false);}}}/></Field>
 <Field label="To‘lov muddati"><input type="date" required min="2000-01-01" max="2099-12-31" value={due} onChange={e=>{setDue(e.target.value);setConfirmed(false);}}/></Field>
 </div>
 <label className="pc-bulk-check"><input type="checkbox" checked={update} onChange={e=>{setUpdate(e.target.checked);setConfirmed(false);}}/> Avval belgilangan, lekin to‘lanmagan va chegirmasiz narxlarni ham yangilash</label>
 <p className="pc-bulk-note">To‘langan summalar, chegirmalar, imtiyozlar va nol narxli yozuvlar saqlanadi. Belgilanmagan oylar boshqa oylarning tarixiga ta’sir qilmaydi.</p>
 <label className="pc-bulk-check"><input type="checkbox" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Tanlangan qamrovga ushbu narxni qo‘llashni tasdiqlayman.</label>
 <div className="modal-actions"><button type="button" className="btn secondary" disabled={busy} onClick={close}>Bekor qilish</button><button type="submit" className="btn primary" disabled={busy||!confirmed}>{busy?"Saqlanmoqda…":"Narxni qo‘llash"}</button></div>
 </form></Modal>;
}
export function TeacherParentCenter(){
 const cfg=useConfig();
 const [tab,setTab]=useState<"chat"|"parents"|"groups"|"tuition">("chat");
 const [offset,setOffset]=useState(0),[search,setSearch]=useState("");
 const [month,setMonth]=useState(new Date(Date.now()+5*3600000).toISOString().slice(0,7));
 const [bulk,setBulk]=useState(false);
 const mainRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{mainRef.current?.querySelector(".pc-roster")?.scrollTo({top:0});},[tab,offset,search,month]);
 const [target,setTarget]=useState<{id:string;name:string;student:boolean}|null>(null);
 const [tuition,setTuition]=useState<{id:string;name:string}|null>(null);
 const data=useData<Overview>("/api/v2/teacher/parent-center/overview?offset="+offset+"&month="+month);
 const groups=useData<{items:Group[]}>("/api/v2/teacher/groups?limit=100");
 const s=data.data?.summary;
 const filter=(name:string)=>name.toLocaleLowerCase("uz").includes(search.trim().toLocaleLowerCase("uz"));
 const select=(value:typeof tab)=>{setTab(value);setSearch("");setOffset(0);};
 return <section className="parent-center" data-tab={tab}>
 <header className="pc-header"><div className="pc-heading"><h1>Ota-onalar</h1><p>Ta’lim, suhbatlar va oylik to‘lovlar</p></div><button className="btn secondary tiny" onClick={()=>{data.reload();groups.reload();}}>Yangilash</button></header>
 {data.error!=null&&<ErrorBox error={data.error} retry={data.reload}/>}
 <div className="pc-stats">{([{name:"O‘quvchilar",value:s?.total,Icon:Users},{name:"Bog‘langan",value:s?.linked,Icon:Link2},{name:"Bog‘lanmagan",value:s?.unlinked,Icon:Users},{name:"Kutilayotgan",value:s?.pending,Icon:CreditCard},{name:"Kechikkan",value:s?.overdue,Icon:AlertCircle},{name:"Imtiyozli",value:s?.exempt,Icon:CreditCard}]).map(({name,value,Icon})=><div className="pc-stat" key={name}><Icon size={19}/><span>{name}</span><strong>{data.loading?"…":value??"—"}</strong></div>)}</div>
 <div className="pc-workspace"><aside className="pc-navigation" aria-label="Ota-onalar menyusi">{([{id:"chat",label:"Chatlar",Icon:MessageCircle},{id:"parents",label:"Ota-onalar",Icon:Users},{id:"groups",label:"Guruhlar",Icon:FolderOpen},{id:"tuition",label:"To‘lovlar",Icon:CreditCard}] as const).map(({id,label,Icon})=><button type="button" key={id} aria-pressed={tab===id} onClick={()=>select(id)}><Icon size={18}/>{label}</button>)}</aside>
 <div className="pc-main" ref={mainRef}>
 {tab==="chat"?cfg.chat_enabled?<ChatPage studioMode parentMode/>:<div className="pc-empty">Chat vaqtincha o‘chirilgan.</div>:<>
 <div className="pc-list-head"><h2>{tab==="groups"?"Guruh ruxsatlari":tab==="tuition"?"Oylik to‘lovlar":"O‘quvchilar va ota-onalar"}</h2><div className="pc-list-tools">{tab==="tuition"&&<><TuitionPeriod month={month} onChange={m=>{setMonth(m);setOffset(0);}}/><button type="button" className="btn primary tiny" disabled={data.loading||!s?.total||data.error!=null} onClick={()=>setBulk(true)}>Barchasiga narx qo‘yish</button></>}<label className="pc-search"><Search size={17}/><input aria-label="Qidirish" placeholder="Qidirish…" value={search} onChange={e=>setSearch(e.target.value)}/></label></div></div>
 {tab==="tuition"&&data.data?.month===month&&s&&<div className="pc-finance">{[["Jami hisob",s.gross_uzs],["Chegirmalar",s.discounts_uzs],["Sof hisob",s.gross_uzs-s.discounts_uzs],["Qabul qilindi",s.collected_uzs],["Qoldiq",s.outstanding_uzs]].map(([label,value])=><div key={label}><small>{label}</small><strong>{uzs(Number(value))}</strong></div>)}</div>}
 {tab==="groups"?groups.loading?<Busy/>:groups.error!=null?<ErrorBox error={groups.error} retry={groups.reload}/>:<div className="pc-roster">{(groups.data?.items||[]).filter(g=>filter(g.name)).map(g=><div className="pc-roster-row" key={g.id}><span className="pc-avatar"><Users size={21}/></span><div><strong>{g.name}</strong><small>{g.student_count} o‘quvchi</small></div><button className="btn secondary tiny" onClick={()=>setTarget({...g,student:false})}>Chat ruxsatlari</button></div>)}</div>:data.loading?<Busy/>:<><div className="pc-roster">{(data.data?.items||[]).filter(r=>filter(r.name+" "+(r.group_name||""))).map(r=><div className="pc-roster-row" key={r.id}><span className="pc-avatar">{r.name.slice(0,2).toUpperCase()}</span><div><strong>{r.name}</strong><small>{r.group_name||"Guruhsiz"} · {r.parent_count?r.parent_count+" ota-ona":"Bog‘lanmagan"}</small></div>{tab==="tuition"?<><span className="pc-status">{statusLabel[r.tuition_status]||r.tuition_status} · {uzs(r.balance_uzs)}<small>Narx: {uzs(r.amount_uzs)} · Chegirma: {uzs(r.discount_uzs)} · To‘langan: {uzs(r.paid_uzs)}</small></span>{data.data?.month===month&&!data.loading&&<QuickPayment key={month+":"+r.id+":"+r.revision} student={r} month={month} onSaved={data.reload}/>}<button className="btn secondary tiny" disabled={data.loading||data.data?.month!==month} onClick={()=>setTuition(r)}>Boshqarish</button></>:<button className="btn secondary tiny" onClick={()=>setTarget({...r,student:true})}>Chat ruxsatlari</button>}</div>)}</div><div className="pc-pagination"><button className="btn secondary tiny" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-50))}>Oldingi</button><span>{s?.total?Math.min(offset+1,s.total):0}–{Math.min(offset+50,s?.total||0)} / {s?.total||0}</span><button className="btn secondary tiny" disabled={offset+50>=(s?.total||0)} onClick={()=>setOffset(offset+50)}>Keyingi</button></div></>}
 </>}
 </div></div>
 {target&&<TeacherParentChatDialog key={target.id} target={target} student={target.student} close={()=>setTarget(null)}/>}
 {tuition&&<TeacherTuitionDialog key={tuition.id} student={tuition} initialMonth={month} close={()=>{setTuition(null);data.reload();}}/>}
 {bulk&&<BulkTuitionDialog month={month} groups={groups.data?.items||[]} total={s?.total||0} close={()=>setBulk(false)} onSaved={data.reload}/>}
 </section>;
}
