import {useState,type FormEvent} from "react";
import {api} from "./api";
import {Busy,ErrorBox,Field,Modal,Pill,useData,useToast} from "./ui";
type Tuition={billing_month:string;due_date:string;amount_uzs:number;discount_uzs:number;discount_reason:string;paid_uzs:number;exempt:boolean;exemption_reason:string;revision:number;total_uzs:number;balance_uzs:number;status:string};
type Draft={due_date:string;amount_uzs:number;discount_uzs:number;discount_reason:string;paid_uzs:number;exempt:boolean;exemption_reason:string;expected_revision:number};
const money=(v:number)=>v.toLocaleString("uz-UZ")+" so‘m";
const label=(s:string)=>({paid:"To‘langan",partial:"Qisman to‘langan",overdue:"Muddati o‘tgan",unpaid:"To‘lanmagan",exempt:"To‘lovdan ozod"}[s]||s);
function TuitionEditor({path,month,row,onSave}:{path:string;month:string;row:Tuition|undefined;onSave:()=>void}){
 const [d,setD]=useState<Draft>({due_date:row?.due_date||month+"-01",amount_uzs:row?.amount_uzs||0,discount_uzs:row?.discount_uzs||0,discount_reason:row?.discount_reason||"",paid_uzs:row?.paid_uzs||0,exempt:row?.exempt||false,exemption_reason:row?.exemption_reason||"",expected_revision:row?.revision||0});
 const [busy,setBusy]=useState(false),[error,setError]=useState<unknown>(null);
 const toast=useToast();
 const total=d.exempt?0:Math.max(0,d.amount_uzs-d.discount_uzs);
 async function save(e:FormEvent){e.preventDefault();setBusy(true);setError(null);try{await api(path+"/"+month,{method:"PUT",data:d});toast("Oylik to‘lov ma’lumoti saqlandi");onSave();}catch(err){setError(err);}finally{setBusy(false);}}
 return <form className="tuition-editor" onSubmit={save}>
 {error!=null&&<ErrorBox error={error}/>}
 <div className="tuition-summary">
 <div><small>Yakuniy to‘lov</small><strong>{money(total)}</strong></div>
 <div><small>Qoldiq</small><strong>{money(Math.max(0,total-d.paid_uzs))}</strong></div>
 {d.exempt&&<Pill tone="green">To‘lovdan ozod</Pill>}
 </div>
 <Field label="To‘lov muddati"><input type="date" required value={d.due_date} onChange={e=>setD({...d,due_date:e.target.value})}/></Field>
 <Field label="Oylik kurs narxi (so‘m)"><input type="number" min="0" max="1000000000" step="1" required value={d.amount_uzs} onChange={e=>setD({...d,amount_uzs:Number(e.target.value)})}/></Field>
 <Field label="Yutuq yoki boshqa chegirma (so‘m)"><input type="number" min="0" max={d.amount_uzs} step="1" required value={d.discount_uzs} onChange={e=>setD({...d,discount_uzs:Number(e.target.value)})}/></Field>
 {d.discount_uzs>0&&<Field label="Chegirma sababi"><input required maxLength={300} value={d.discount_reason} onChange={e=>setD({...d,discount_reason:e.target.value})}/></Field>}
 <label className="tuition-check"><input type="checkbox" checked={d.exempt} disabled={d.paid_uzs>0} onChange={e=>setD({...d,exempt:e.target.checked,paid_uzs:0})}/> Bu oy to‘lovdan ozod qilingan</label>
 {d.exempt?<Field label="Imtiyoz sababi (ota-onaga ko‘rinadi)"><input required maxLength={300} value={d.exemption_reason} onChange={e=>setD({...d,exemption_reason:e.target.value})}/></Field>:<>
 <Field label="Jami to‘langan summa (so‘m)"><input type="number" min="0" max={total} step="1" required value={d.paid_uzs} onChange={e=>setD({...d,paid_uzs:Number(e.target.value)})}/></Field>
 <button type="button" className="btn secondary" disabled={busy||d.discount_uzs>d.amount_uzs} onClick={()=>setD({...d,paid_uzs:total})}>To‘liq to‘langan deb belgilash</button>
 </>}
 <small className="muted">Belgilangan ma’lumotlar Saqlash tugmasidan keyin yangilanadi. To‘lov qayd qilinadi, pul yechib olinmaydi.</small>
 <button className="btn primary" disabled={busy}>{busy?"Saqlanmoqda…":"Saqlash"}</button>
 </form>;
}
export function TeacherTuitionDialog({student,close}:{student:{id:string;name:string};close:()=>void}){
 const path="/api/v2/teacher/parent-center/students/"+encodeURIComponent(student.id)+"/tuition";
 const data=useData<{items:Tuition[];today:string}>(path);
 const [month,setMonth]=useState(new Date(Date.now()+5*3600000).toISOString().slice(0,7));
 const items=data.data?.items||[],row=items.find(x=>x.billing_month===month);
 return <Modal title={"Oylik to‘lovlar · "+student.name} close={close} className="tuition-modal">
 {data.loading?<Busy/>:data.error?<ErrorBox error={data.error} retry={data.reload}/>:<>
 <Field label="To‘lov oyi"><input type="month" min="2000-01" max="2099-12" value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value);}}/></Field>
 <TuitionEditor key={month+":"+(row?.revision||0)} path={path} month={month} row={row} onSave={data.reload}/>
 {items.length>0&&<div className="tuition-history"><h3>To‘lovlar tarixi</h3>{items.map(r=><button key={r.billing_month} type="button" className="tuition-history-row" onClick={()=>setMonth(r.billing_month)}><strong>{r.billing_month}</strong><span>{label(r.status)}</span><span>{money(r.balance_uzs)}</span></button>)}</div>}
 </>}
 </Modal>;
}
