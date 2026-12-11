import { useState, type FormEvent } from "react";
import { api } from "./api";
import { Link } from "react-router-dom";
import { Busy, ErrorBox, useData } from "./ui";
import { usePlan } from "./app-context";
import { teacherFeatureAllowed } from "../../../packages/shared/teacher-plans";

const base = "/api/v2/teacher/education";
type Rank = { id:string; name:string; group_name:string|null; attempts:number; average:number|null; best:number|null };
type Topic = {category:string|null; topic:string; observations:number; correct:number; accuracy:number; level:string};
const levelName: Record<string,string> = {insufficient:"Dalil kam",support:"Takrorlash kerak",developing:"Rivojlanmoqda",strong:"Kuchli"};
const percent = (n: number | null | undefined) => n == null ? "—" : `${n}%`;
function Knowledge({student,days,homework}:{student:Rank;days:number;homework:boolean}) {
  const [draft,setDraft] = useState<string|null>(null), [sending,setSending] = useState(false), [saved,setSaved] = useState(false), [error,setError] = useState<unknown>(null);
  const result = useData<{topics:Topic[];truncated:boolean}>(`${base}/students/${encodeURIComponent(student.id)}/knowledge?days=${days}`);
  if (result.loading) return <Busy/>;
  if (result.error) return <ErrorBox error={result.error} retry={result.reload}/>;
  const topics = result.data?.topics || [];
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (sending) return;
    const data=new FormData(e.currentTarget); setSending(true);setError(null);
    try { await api(`${base}/students/${encodeURIComponent(student.id)}/homework`,{method:"POST",data:{title:String(data.get("title")||""),description:String(data.get("description")||""),due_at:null}});setSaved(true);setDraft(null); }
    catch(e){setError(e);} finally {setSending(false);}
  }
  return <section className="panel" style={{marginTop:12}}>
    <h3>{student.name} — bilim xaritasi</h3>
    <p className="muted">Yakunlangan testlarning tarixiy savol versiyalari asosida. Kamida 5 ta kuzatuv bo‘lmasa, xulosa chiqarilmaydi. Javobsiz savollar ham hisobga olinadi.</p>
    {!topics.length && <p>Hozircha yetarli test natijalari mavjud emas.</p>}
    {result.data?.truncated && <p>Faqat dastlabki 200 mavzu ko‘rsatilgan.</p>}
    <div style={{overflowX:"auto"}}><table><thead><tr><th>Fan / mavzu</th><th>To‘g‘ri / jami</th><th>Aniqlik</th><th>Holat</th></tr></thead><tbody>
      {topics.map((t,i)=><tr key={i}><td>{t.category || "Fan belgilanmagan"} / {t.topic || "Mavzu belgilanmagan"}</td><td>{t.correct}/{t.observations}</td><td>{percent(t.accuracy)}</td><td>{levelName[t.level]}</td></tr>)}
    </tbody></table></div>
    {homework && topics.some(t=>t.level==="support" && t.topic) && <div><h4>Individual mashq tavsiyasi</h4><p>Quyidagi mavzularni qayta tushuntiring va mustaqil mashq bering. Bu avtomatik tayinlangan vazifa emas.</p><ul>{topics.filter(t=>t.level==="support" && t.topic).slice(0,5).map((t,i)=><li key={i}>{t.category} — {t.topic}</li>)}</ul><button className="btn secondary tiny" type="button" onClick={()=>{setSaved(false);setDraft(topics.filter(t=>t.level==="support"&&t.topic).slice(0,5).map(t=>`${t.category||""}: ${t.topic} — mavzuni takrorlang, asosiy tushunchalarni izohlang va misol keltiring.`).join("\n"));}}>Individual vazifa tayyorlash</button></div>}
    {homework&&draft!==null&&<form onSubmit={submit}><label>Vazifa nomi <input name="title" defaultValue="Individual takrorlash" required maxLength={160}/></label><label>Ko‘rsatma <textarea name="description" value={draft} onChange={e=>setDraft(e.target.value)} required minLength={10} maxLength={4000} rows={5}/></label><p className="muted">Faqat {student.name} uchun. Tasdiqlagandan keyin vazifa faollashadi. Muddatni Vazifalar bo‘limida o‘zgartirish mumkin.</p><button className="btn primary tiny" disabled={sending}>Tasdiqlash va tayinlash</button> <button type="button" className="btn secondary tiny" onClick={()=>setDraft(null)}>Bekor qilish</button></form>}
    {error!=null&&<ErrorBox error={error}/>}{saved&&<p role="status">Individual vazifa tayinlandi. <Link to="/studio/assignments">Vazifalar bo‘limi</Link></p>}
  </section>;
}
export function EducationStudio() {
  const {plan,loading:planLoading} = usePlan();
  const pro = teacherFeatureAllowed(plan.id,"education_analytics",plan.disabled_features);
  const [days,setDays] = useState(30), [group,setGroup] = useState(""), [selected,setSelected] = useState<Rank|null>(null);
  const query = `?days=${pro?days:30}&group=${encodeURIComponent(pro?group:"")}`;
  const r = useData<{students:number;attendance:{marked:number;attended:number|null};attempts:{completed:number;average:number|null};pending:number;groups:{id:string;name:string}[];ranking:Rank[];truncated:boolean;trend:{day:string;attempts:number;average:number|null}[];pro:boolean;ultra:boolean;homework:boolean;days:number}>(base+"/overview"+query);
  if (planLoading || r.loading) return <Busy/>;
  if (r.error) return <ErrorBox error={r.error} retry={r.reload}/>;
  if (!r.data) return null;
  const d = r.data;
  const attendance = d.attendance.marked ? Math.round(1000*Number(d.attendance.attended||0)/d.attendance.marked)/10 : null;
  return <section className="panel" style={{marginBottom:16}} aria-label="Teacher Studio ta’lim tahlili">
    <h2>Teacher Studio — ta’lim tahlili</h2>
    <p className="muted">Faol o‘quvchilar, joriy guruh a’zoligi va so‘nggi {d.days} kunlik yakunlangan testlar. Arxiv va mehmon testlari hisobga olinmaydi.</p>
    {d.pro && <div style={{display:"flex",gap:12,flexWrap:"wrap",alignItems:"end"}}><label>Davr <select value={days} onChange={e=>{setDays(Number(e.target.value));setSelected(null);}}><option value={7}>7 kun</option><option value={30}>30 kun</option><option value={90}>90 kun</option></select></label><label>Guruh <select value={group} onChange={e=>{setGroup(e.target.value);setSelected(null);}}><option value="">Barchasi</option>{d.groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label><a className="btn secondary tiny" href={base+"/report.csv"+query}>CSV hisobot</a></div>}
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:12,marginTop:12}}>
      {[["Faol o‘quvchi",d.students],["Davomat",percent(attendance)],["Yakunlangan test",d.attempts.completed],["O‘rtacha natija",percent(d.attempts.average)],["Tekshirilmagan vazifa",d.pending]].map(([label,value])=><div className="metric" key={label}><small>{label}</small><strong>{value}</strong></div>)}
    </div>
    {!d.pro && <p className="muted">Guruh filtri, reyting, dinamika va CSV hisobot PRO/ULTRA tariflarida. <Link to="/pricing">Tariflar</Link></p>}
    {d.pro && <><h3>O‘quvchilar natijalari</h3>{d.truncated && <p>2500 tagacha yozuv. Bitta guruhni tanlang.</p>}{!d.ranking.length && <p>Faol o‘quvchilar yo‘q.</p>}<div style={{overflowX:"auto",maxHeight:400}}><table><thead><tr><th>O‘quvchi</th><th>Guruh</th><th>Testlar</th><th>O‘rtacha</th><th>Eng yuqori</th>{d.ultra&&<th>Bilim xaritasi</th>}</tr></thead><tbody>{d.ranking.map(s=><tr key={s.id}><td>{s.name}</td><td>{s.group_name||"Guruhsiz"}</td><td>{s.attempts}</td><td>{percent(s.average)}</td><td>{percent(s.best)}</td>{d.ultra&&<td><button type="button" className="btn secondary tiny" onClick={()=>setSelected(s)}>Ko‘rish</button></td>}</tr>)}</tbody></table></div><h3>Kunlik dinamika</h3>{!d.trend.length&&<p>Bu davrda yakunlangan test yo‘q.</p>}<div style={{maxHeight:240,overflowY:"auto"}}>{d.trend.map(t=><div key={t.day} style={{display:"flex",gap:8,alignItems:"center",marginBottom:5}}><span>{t.day}</span><progress max={100} value={t.average??0} aria-label={`${t.day} o‘rtacha natijasi`} style={{flex:1}}/><span>{percent(t.average)} ({t.attempts})</span></div>)}</div></>}
    {selected&&d.ultra&&<Knowledge key={`${selected.id}:${days}`} student={selected} days={days} homework={d.homework}/>}
  </section>;
}
