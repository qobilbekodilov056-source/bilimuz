import { useState } from "react";
import { Busy, ErrorBox, useData } from "./ui";

type Order = {kind:string;paid_count:number;paid_amount:number;free_count:number;pending_count:number;pending_amount:number;expired_count:number;rejected_count:number};
type Settlement = {kind:string;event_count:number;event_amount:number};
type Finance = {days:number;as_of:number;orders:Order[];settlement:Settlement[];workspaces:{plan:string;source:string;total:number}[];promos:{total:number;used:number;usable:number}};
type Content = {days:number;as_of:number;submissions:{status:string;total:number}[];tests:{total:number;published:number};books:{total:number;published:number};purchases:{kind:string;paid_count:number;paid_amount:number}[]};
const labels:Record<string,string> = {billing_orders:"O‘qituvchi tariflari",learner_billing_orders:"Learner tariflari",library_book_orders:"Kitoblar",test_card_orders:"Testlar",book:"Kitob",test:"Test",free:"FREE",pro:"PRO",center:"ULTRA",trial:"Sinov",subscription:"Obuna yoki grant",pending:"Kutilmoqda",approved:"Tasdiqlangan",rejected:"Rad etilgan",changes_requested:"Qayta ko‘rib chiqish",revoked:"Bekor qilingan"};
const n=(v:number)=>Number(v||0).toLocaleString("uz-UZ");
const money=(v:number)=>n(v)+" so‘m";
function Period({days,onChange}:{days:number;onChange:(v:number)=>void}) {
  return <label>Davr <select value={days} onChange={e=>onChange(Number(e.target.value))}><option value={7}>7 kun</option><option value={30}>30 kun</option><option value={90}>90 kun</option></select></label>;
}
export function OwnerFinanceOverview() {
  const [days,setDays]=useState(30);
  const r=useData<Finance>("/api/v2/owner/billing/overview?days="+days);
  const d=r.data;
  return <section className="panel" style={{margin:"14px 0"}}><h3>Moliyaviy monitoring</h3><Period days={days} onChange={setDays}/> <button className="btn secondary tiny" type="button" onClick={r.reload}>Yangilash</button>
    {r.loading?<Busy/>:r.error?<ErrorBox error={r.error} retry={r.reload}/>:d&&<>
      <p className="muted">Saqlangan buyurtmalar va bank orqali moslashtirilgan to‘lov yozuvlari. Bu sof foyda, bank balansi yoki to‘liq buxgalteriya hisoboti emas.</p>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(180px,1fr))",gap:8}}>
        {[["Davrdagi pulli va bepul buyurtmalar",n(d.orders.reduce((sum,x)=>sum+x.paid_count,0))],["Davrdagi paid buyurtmalar summasi",money(d.orders.reduce((sum,x)=>sum+x.paid_amount,0))],["Bank bilan moslashtirilgan yozuvlar",money(d.settlement.reduce((sum,x)=>sum+x.event_amount,0))],["Hozir faol kutilayotgan summa",money(d.orders.reduce((sum,x)=>sum+x.pending_amount,0))]].map(([k,v])=><div key={k} className="metric"><small>{k}</small><strong>{v}</strong></div>)}
      </div>
      <div className="table-scroll"><table><thead><tr><th>Tur</th><th>Tasdiqlangan (bepul)</th><th>Paid summa</th><th>Bank yozuvlari</th><th>Faol kutilmoqda</th><th>Muddati o‘tgan</th><th>Rad etilgan</th></tr></thead><tbody>{d.orders.map(x=><tr key={x.kind}><td>{labels[x.kind]}</td><td>{n(x.paid_count)} ({n(x.free_count)})</td><td>{money(x.paid_amount)}</td><td>{money(d.settlement.find(y=>y.kind===x.kind)?.event_amount||0)}</td><td>{n(x.pending_count)} / {money(x.pending_amount)}</td><td>{n(x.expired_count)}</td><td>{n(x.rejected_count)}</td></tr>)}</tbody></table></div>
      <p className="muted">Paid summa va bank yozuvlari bir-biriga qo‘shilmaydi. Eski/o‘chirilgan buyurtmalar tufayli ular farqlanishi mumkin. Davr paid_at/settled_at bo‘yicha, kutilayotganlar esa joriy holat bo‘yicha.</p>
      <h4>Faol workspacelar</h4><div style={{display:"flex",gap:12,flexWrap:"wrap"}}>{d.workspaces.map(w=><span key={w.plan+":"+w.source}>{labels[w.plan]||w.plan} {w.source!=="free"?labels[w.source]:""}: <b>{n(w.total)}</b></span>)}</div>
      <p>Promokodlar: {n(d.promos.total)} ta / foydalanish mumkin: {n(d.promos.usable)} ta / ishlatilgan limitlar: {n(d.promos.used)}.</p>
      <small className="muted">Hisob vaqti: {new Date(d.as_of*1000).toLocaleString("uz-UZ",{timeZone:"Asia/Tashkent"})}</small>
    </>}
  </section>;
}
export function TeacherContentOverview() {
  const [days,setDays]=useState(30);
  const r=useData<Content>("/api/v2/teacher/billing/content-overview?days="+days);
  const d=r.data;
  return <section className="panel" style={{marginBottom:14}}><h3>Mening kontentim</h3><Period days={days} onChange={setDays}/>
    {r.loading?<Busy/>:r.error?<ErrorBox error={r.error} retry={r.reload}/>:d&&<>
      <p>Market testlari: {n(d.tests.published)} / {n(d.tests.total)}. Nashrdagi kitoblar: {n(d.books.published)} / {n(d.books.total)}.</p>
      <p>Moderatsiya: {d.submissions.length?d.submissions.map(s=>`${labels[s.status]||s.status}: ${n(s.total)}`).join(" · "):"hali nashr topshirilmagan"}.</p>
      <div className="table-scroll"><table><thead><tr><th>Kontent</th><th>Davrdagi paid buyurtmalar</th><th>Buyurtma summasi</th></tr></thead><tbody>{d.purchases.map(x=><tr key={x.kind}><td>{labels[x.kind]}</td><td>{n(x.paid_count)}</td><td>{money(x.paid_amount)}</td></tr>)}</tbody></table></div>
      <p className="muted">Faqat sizning workspace’ingizdagi kontent. Summalar platformadagi buyurtmalar hisobidir, sotuvchiga to‘lanadigan balans yoki yechib olinadigan daromad emas.</p>
    </>}
  </section>;
}
