import {useState,type FormEvent} from "react";
import {api} from "./api";
import {Busy,ErrorBox,Field,useData,useToast} from "./ui";
import {TuitionPeriod} from "./teacher-tuition";
type Scope="all"|"group"|"student";
type Rule={scope_type:Scope;scope_id:string;scope_name?:string;enabled:boolean|number;amount_uzs:number;create_day:number;due_day:number;create_time:string;include_new:boolean|number;exempt:boolean|number;effective_month:string};
const base="/api/v2/teacher/parent-center/tuition/automation";
const fresh=():Rule=>({scope_type:"all",scope_id:"",enabled:false,amount_uzs:200000,create_day:1,due_day:20,create_time:"00:00",include_new:true,exempt:false,effective_month:new Date(Date.now()+5*3600000).toISOString().slice(0,7)});
export function TuitionAutomationSettings(){
 const data=useData<{items:Rule[]}>(base),groups=useData<{items:{id:string;name:string}[]}>("/api/v2/teacher/groups?limit=100");
 const [page,setPage]=useState(0),students=useData<{items:{id:string;name:string;status:string}[]}>("/api/v2/teacher/students?limit=100&offset="+page*100);
 const [rule,setRule]=useState<Rule>(fresh),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
 const toast=useToast();
 function patch(d:Partial<Rule>){setRule(r=>({...r,...d}));}
 async function save(e:FormEvent){
  e.preventDefault();if(busy)return;setBusy(true);setError(null);
  try{const {scope_name,...d}=rule;void scope_name;await api(base,{method:"PUT",data:{...d,enabled:!!d.enabled,include_new:!!d.include_new,exempt:!!d.exempt}});toast("To‘lov avtomatizatsiyasi saqlandi");data.reload();}
  catch(e){setError(e);}finally{setBusy(false);}
 }
 async function run(){setBusy(true);setError(null);try{const r=await api<{changed:number}>(base+"/run",{method:"POST",data:{}});toast(r.changed+" ta yangi hisob yaratildi");}catch(e){setError(e);}finally{setBusy(false);}}
 return <section className="panel settings-panel"><h2>To‘lov avtomatizatsiyasi</h2>
 <p className="muted">Asia/Tashkent vaqti. Shaxsiy tarif guruh tarifidan, guruh tarifi umumiy tarifdan ustun. Mavjud hisoblar o‘zgarmaydi. O‘tgan oylar avtomatik qayta hisoblanmaydi.</p>
 {error!=null&&<ErrorBox error={error}/>}
 {data.loading?<Busy/>:data.error!=null?<ErrorBox error={data.error} retry={data.reload}/>:<div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:12}}>{data.data?.items.map(r=><button key={r.scope_type+":"+r.scope_id} type="button" className="btn secondary tiny" onClick={()=>setRule(r)}>{r.scope_name||r.scope_id} · {r.enabled?r.amount_uzs.toLocaleString("uz-UZ")+" so‘m":"O‘chiq"}</button>)}<button type="button" className="btn secondary tiny" onClick={()=>setRule(fresh())}>+ Yangi sozlama</button></div>}
 <form onSubmit={save}><div className="form-grid">
 <Field label="Qamrov"><select value={rule.scope_type} onChange={e=>patch({scope_type:e.target.value as Scope,scope_id:""})}><option value="all">Barcha o‘quvchilar</option><option value="group">Guruh</option><option value="student">Alohida o‘quvchi</option></select></Field>
 {rule.scope_type==="group"&&<Field label="Guruh"><select required value={rule.scope_id} onChange={e=>patch({scope_id:e.target.value})}><option value="">Tanlang</option>{groups.data?.items.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}
 {rule.scope_type==="student"&&<Field label="O‘quvchi"><select required value={rule.scope_id} onChange={e=>patch({scope_id:e.target.value})}><option value="">Tanlang</option>{students.data?.items.filter(s=>s.status==="active").map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select><div style={{display:"flex",gap:6}}><button type="button" className="btn secondary tiny" disabled={!page} onClick={()=>setPage(v=>v-1)}>Oldingi</button><button type="button" className="btn secondary tiny" disabled={(students.data?.items.length||0)<100} onClick={()=>setPage(v=>v+1)}>Keyingi</button></div></Field>}
 <Field label="Oylik narx (so‘m)"><input type="number" min="0" max="1000000000" step="1" required value={rule.amount_uzs} disabled={!!rule.exempt} onChange={e=>patch({amount_uzs:Number(e.target.value)})}/></Field>
 <Field label="Hisob yaratish kuni"><input type="number" min="1" max="31" required value={rule.create_day} onChange={e=>patch({create_day:Number(e.target.value)})}/></Field>
 <Field label="To‘lov muddati (oy kuni)"><input type="number" min={rule.create_day} max="31" required value={rule.due_day} onChange={e=>patch({due_day:Number(e.target.value)})}/></Field>
 <Field label="Yaratish vaqti"><input type="time" required value={rule.create_time} onChange={e=>patch({create_time:e.target.value})}/></Field>
 <div><small className="muted">Boshlanish oyi</small><TuitionPeriod month={rule.effective_month} onChange={effective_month=>patch({effective_month})}/></div>
 </div><div style={{display:"grid",gap:8,margin:"12px 0"}}>
 <label><input type="checkbox" checked={!!rule.enabled} onChange={e=>patch({enabled:e.target.checked})}/> Avtomatik hisob yaratish</label>
 <label><input type="checkbox" checked={!!rule.include_new} onChange={e=>patch({include_new:e.target.checked})}/> Oy davomida qo‘shilgan yangi o‘quvchilarni ham qamrash</label>
 <label><input type="checkbox" checked={!!rule.exempt} onChange={e=>patch({exempt:e.target.checked,...(e.target.checked?{amount_uzs:0}:{})})}/> Doimiy to‘lov imtiyozi</label></div>
 <p className="muted">Oy 31 kundan qisqa bo‘lsa, oxirgi kuni ishlatiladi. Saqlangan sozlama serverning 5 daqiqalik siklida ishlaydi.</p>
 <button className="btn primary" disabled={busy}>Saqlash</button> <button type="button" className="btn secondary" disabled={busy} onClick={()=>void run()}>Hozir tekshirish</button>
 </form></section>;
}
