import {useState} from "react";
import {Users,MessageCircle,CreditCard,FolderOpen,Search,Link2,AlertCircle} from "lucide-react";
import {ChatPage} from "./pages-chat";
import {TeacherParentChatDialog} from "./teacher-parent-chat";
import {TeacherTuitionDialog} from "./teacher-tuition";
import {Busy,ErrorBox,useData} from "./ui";
import {useConfig} from "./app-context";
import "./teacher-parent-center.css";
type Student={id:string;name:string;group_id:string|null;group_name:string|null;parent_count:number;tuition_status:string;balance_uzs:number};
type Overview={summary:{total:number;linked:number;unlinked:number;pending:number;overdue:number;exempt:number};items:Student[];month:string;offset:number;limit:number};
type Group={id:string;name:string;student_count:number};
const statusLabel:Record<string,string>={unset:"Belgilanmagan",exempt:"Ozod qilingan",paid:"To‘langan",overdue:"Kechikkan",partial:"Qisman to‘langan",unpaid:"To‘lanmagan"};
export function TeacherParentCenter(){
 const cfg=useConfig();
 const [tab,setTab]=useState<"chat"|"parents"|"groups"|"tuition">("chat");
 const [offset,setOffset]=useState(0),[search,setSearch]=useState("");
 const [target,setTarget]=useState<{id:string;name:string;student:boolean}|null>(null);
 const [tuition,setTuition]=useState<{id:string;name:string}|null>(null);
 const data=useData<Overview>("/api/v2/teacher/parent-center/overview?offset="+offset);
 const groups=useData<{items:Group[]}>("/api/v2/teacher/groups?limit=100");
 const s=data.data?.summary;
 const filter=(name:string)=>name.toLocaleLowerCase("uz").includes(search.trim().toLocaleLowerCase("uz"));
 const select=(value:typeof tab)=>{setTab(value);setSearch("");setOffset(0);};
 return <section className="parent-center" data-tab={tab}>
 <header className="pc-header"><div><span className="pc-kicker">BILIMUZ · PARENT CENTER</span><h1>Ota-onalar</h1><p>Farzandlar ta’limi, suhbatlar va oylik to‘lovlar.</p></div><button className="btn secondary" onClick={data.reload}>Yangilash</button></header>
 {data.error!=null&&<ErrorBox error={data.error} retry={data.reload}/>}
 <div className="pc-stats">{([{name:"O‘quvchilar",value:s?.total,Icon:Users},{name:"Bog‘langan",value:s?.linked,Icon:Link2},{name:"Bog‘lanmagan",value:s?.unlinked,Icon:Users},{name:"Kutilayotgan",value:s?.pending,Icon:CreditCard},{name:"Kechikkan",value:s?.overdue,Icon:AlertCircle},{name:"Imtiyozli",value:s?.exempt,Icon:CreditCard}]).map(({name,value,Icon})=><div className="pc-stat" key={name}><Icon size={19}/><span>{name}</span><strong>{data.loading?"…":value??"—"}</strong></div>)}</div>
 <div className="pc-workspace"><aside className="pc-navigation" aria-label="Ota-onalar menyusi">{([{id:"chat",label:"Chatlar",Icon:MessageCircle},{id:"parents",label:"Ota-onalar",Icon:Users},{id:"groups",label:"Guruhlar",Icon:FolderOpen},{id:"tuition",label:"To‘lovlar",Icon:CreditCard}] as const).map(({id,label,Icon})=><button type="button" key={id} aria-pressed={tab===id} onClick={()=>select(id)}><Icon size={18}/>{label}</button>)}</aside>
 <div className="pc-main">
 {tab==="chat"?cfg.chat_enabled?<ChatPage studioMode parentMode/>:<div className="pc-empty">Chat vaqtincha o‘chirilgan.</div>:<>
 <div className="pc-list-head"><h2>{tab==="groups"?"Guruh ruxsatlari":tab==="tuition"?"Oylik to‘lovlar · "+(data.data?.month||""):"O‘quvchilar va ota-onalar"}</h2><label className="pc-search"><Search size={17}/><input aria-label="Qidirish" placeholder="Qidirish…" value={search} onChange={e=>setSearch(e.target.value)}/></label></div>
 {tab==="groups"?groups.loading?<Busy/>:groups.error!=null?<ErrorBox error={groups.error} retry={groups.reload}/>:<div className="pc-roster">{(groups.data?.items||[]).filter(g=>filter(g.name)).map(g=><div className="pc-roster-row" key={g.id}><span className="pc-avatar"><Users size={21}/></span><div><strong>{g.name}</strong><small>{g.student_count} o‘quvchi</small></div><button className="btn secondary tiny" onClick={()=>setTarget({...g,student:false})}>Chat ruxsatlari</button></div>)}</div>:data.loading?<Busy/>:<><div className="pc-roster">{(data.data?.items||[]).filter(r=>filter(r.name+" "+(r.group_name||""))).map(r=><div className="pc-roster-row" key={r.id}><span className="pc-avatar">{r.name.slice(0,2).toUpperCase()}</span><div><strong>{r.name}</strong><small>{r.group_name||"Guruhsiz"} · {r.parent_count?r.parent_count+" ota-ona":"Bog‘lanmagan"}</small></div>{tab==="tuition"?<><span className="pc-status">{statusLabel[r.tuition_status]||r.tuition_status} · {r.balance_uzs.toLocaleString("uz-UZ")} so‘m</span><button className="btn secondary tiny" onClick={()=>setTuition(r)}>Boshqarish</button></>:<button className="btn secondary tiny" onClick={()=>setTarget({...r,student:true})}>Chat ruxsatlari</button>}</div>)}</div><div className="pc-pagination"><button className="btn secondary tiny" disabled={offset===0} onClick={()=>setOffset(Math.max(0,offset-50))}>Oldingi</button><span>{s?.total?Math.min(offset+1,s.total):0}–{Math.min(offset+50,s?.total||0)} / {s?.total||0}</span><button className="btn secondary tiny" disabled={offset+50>=(s?.total||0)} onClick={()=>setOffset(offset+50)}>Keyingi</button></div><small className="muted">Qidiruv joriy sahifadagi ro‘yxat bo‘yicha.</small></>}
 </>}
 </div></div>
 {target&&<TeacherParentChatDialog key={target.id} target={target} student={target.student} close={()=>setTarget(null)}/>}
 {tuition&&<TeacherTuitionDialog key={tuition.id} student={tuition} close={()=>{setTuition(null);data.reload();}}/>}
 </section>;
}
