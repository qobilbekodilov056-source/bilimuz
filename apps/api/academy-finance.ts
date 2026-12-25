import type { Hono } from "hono";
import {z} from "zod";
import type {AppEnv,Ctx} from "./types";
import {body,digest,fail,first,now,rate,rows,stmt,token} from "./core";
const TENANT="ef2e64d5-735f-4953-815e-f54c41c1c137",OWNER="8762959789";
const tg=z.string().regex(/^[1-9][0-9]{0,18}$/), opaque=z.string().regex(/^[A-Za-z0-9_-]{22}$/),student=z.string().regex(/^[A-Za-z0-9_-]{1,48}$/);
const actor=z.object({actor_telegram_id:tg,member:z.boolean()});
const amount=z.number().int().min(1).max(1000000000);
const date=()=>new Date(Date.now()+5*3600000).toISOString().slice(0,10);
const month=()=>date().slice(0,7);
function enabled(c:Ctx){c.header("Cache-Control","private, no-store");if(c.env.ACADEMY_TENANT_ID!==TENANT)fail("Finance sozlanmagan",503);return TENANT;}
function active(){if(date()<"2027-01-01")fail("To‘lov qabul qilish 2027-yil 1-yanvardan boshlanadi.",409);}
async function role(c:Ctx,id:string){const t=enabled(c);if(id===OWNER)return "owner";return await first(c.env.DB,"SELECT 1 ok FROM academy_finance_staff WHERE tenant_id=? AND telegram_id=? AND status='active'",t,id)?"collector":"none";}
async function authorized(c:Ctx,v:z.infer<typeof actor>,ownerOnly=false){const r=await role(c,v.actor_telegram_id);if(!v.member||r==="none"||(ownerOnly&&r!=="owner"))fail("Finance ruxsati yo‘q",403);return r;}
const receiptTotal="COALESCE(SUM(CASE WHEN kind='payment' THEN amount_uzs ELSE -amount_uzs END),0)";
const depositTotal="COALESCE(SUM(CASE WHEN kind='deposit' THEN amount_uzs WHEN kind='deposit_reversal' THEN -amount_uzs ELSE 0 END),0)";
const returnTotal="COALESCE(SUM(CASE WHEN kind='return' THEN amount_uzs WHEN kind='return_reversal' THEN -amount_uzs ELSE 0 END),0)";
async function totals(c:Ctx,id:string){const [r,b]=await Promise.all([first(c.env.DB,"SELECT "+receiptTotal+" collected FROM academy_finance_receipts WHERE tenant_id=? AND collector_telegram_id=?",TENANT,id),first(c.env.DB,"SELECT "+depositTotal+" deposited,"+returnTotal+" returned FROM academy_finance_bank WHERE tenant_id=? AND collector_telegram_id=?",TENANT,id)]);const collected=Number(r?.collected||0),deposited=Number(b?.deposited||0),returned=Number(b?.returned||0);return {collected,deposited,returned,custody:collected-deposited,pending_bank:deposited-returned};}
async function audit(c:Ctx,id:string,action:string,target:string|null,outcome:string){await stmt(c.env.DB,"INSERT INTO academy_finance_audit(tenant_id,id,actor_telegram_id,action,target_id,outcome,created_at) VALUES(?,?,?,?,?,?,?)",TENANT,token(16),id,action,target,outcome,now()).run();}
async function delegated(c:Ctx){const x=await first(c.env.DB,"SELECT t.owner_user_id FROM tenants t JOIN tenant_memberships m ON m.tenant_id=t.id AND m.user_id=t.owner_user_id JOIN users u ON u.id=t.owner_user_id WHERE t.id=? AND t.status='active' AND m.status='active' AND m.role='tenant_owner'",TENANT);if(!x)fail("Platforma egasi tasdiqlanmadi",503);return String(x.owner_user_id);}
async function invoice(c:Ctx,id:string,m=month()){return first(c.env.DB,"SELECT p.student_id,p.billing_month,p.amount_uzs,p.discount_uzs,p.discount_reason,p.exempt,p.paid_uzs,p.revision,s.name FROM parent_tuition p JOIN students s ON s.tenant_id=p.tenant_id AND s.id=p.student_id JOIN tenants t ON t.id=s.tenant_id WHERE p.tenant_id=? AND p.student_id=? AND p.billing_month=? AND s.status='active' AND t.status='active'",TENANT,id,m);}
const expected=(p:any)=>p.exempt?0:Number(p.amount_uzs)-Number(p.discount_uzs);
const view=(p:any)=>({student_id:p.student_id,name:p.name,month:p.billing_month,expected:expected(p),paid:Number(p.paid_uzs),remaining:expected(p)-Number(p.paid_uzs),revision:Number(p.revision)});
const field=z.object({operation:z.enum(['invite','revoke','payment','payment_reversal','deposit','return','bank_reversal','bonus','bonus_reversal']),target:z.string().min(1).max(48),amount:amount.optional(),reference:z.string().trim().max(120).default(''),entry_date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),target_member:z.boolean().optional(),billing_month:z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).optional(),percent:z.number().int().min(1).max(100).optional()});
const request=actor.extend(field.shape).strict();
async function intent(c:Ctx,id:string,op:string,p:any){const key=token(16),ts=now();await stmt(c.env.DB,"INSERT INTO academy_finance_intents(tenant_id,id,actor_telegram_id,operation,payload_json,created_at,expires_at,status) VALUES(?,?,?,?,?,?,?,'pending')",TENANT,key,id,op,JSON.stringify(p),ts,ts+300).run();return {intent_id:key,operation:op,expires_at:ts+300,preview:p};}
async function entry(c:Ctx,id:string){return first(c.env.DB,"SELECT * FROM academy_finance_bank WHERE tenant_id=? AND id=?",TENANT,id);}
async function bonus(c:Ctx,id:string){return first(c.env.DB,"SELECT * FROM academy_finance_discounts WHERE tenant_id=? AND id=?",TENANT,id);}
function bonusView(r:any){return {id:r.id,kind:r.kind,student_name:r.student_name,month:r.billing_month,percent:r.percent,amount:r.amount_uzs,before_discount:r.before_discount,after_discount:r.after_discount,reason:r.contest_reason,actor:r.actor_telegram_id,created_at:r.created_at};}
async function receipt(c:Ctx,id:string){return first(c.env.DB,"SELECT * FROM academy_finance_receipts WHERE tenant_id=? AND id=?",TENANT,id);}
function bankDate(input:string|undefined){const d=input||date(),parsed=new Date(d+'T00:00:00Z');if(d<'2027-01-01'||d>date()||!Number.isFinite(parsed.valueOf())||parsed.toISOString().slice(0,10)!==d)fail("Sana noto‘g‘ri",422);return d;}
async function depositOutstanding(c:Ctx,id:string){const r=await first(c.env.DB,"SELECT COALESCE(SUM(CASE WHEN kind='return' THEN amount_uzs WHEN kind='return_reversal' THEN -amount_uzs ELSE 0 END),0) returned FROM academy_finance_bank WHERE tenant_id=? AND deposit_id=?",TENANT,id);return Number(r?.returned||0);}
async function collectorExists(c:Ctx,id:string){return id===OWNER||!!await first(c.env.DB,"SELECT 1 ok FROM academy_finance_staff WHERE tenant_id=? AND telegram_id=? AND status IN('active','revoked')",TENANT,id);}
function receiptView(r:any){return {id:r.id,kind:r.kind,student_name:r.student_name,month:r.billing_month,amount:r.amount_uzs,paid:r.after_paid,expected:r.expected_uzs,remaining:Number(r.expected_uzs)-Number(r.after_paid),status:Number(r.after_paid)===Number(r.expected_uzs)?'paid':Number(r.after_paid)>0?'partial':'unpaid',collector:r.collector_telegram_id,actor:r.actor_telegram_id,reference:r.reference,created_at:r.created_at,revision:r.invoice_revision,original_id:r.original_id};}
function bankView(r:any){return {id:r.id,kind:r.kind,collector:r.collector_telegram_id,actor:r.actor_telegram_id,amount:r.amount_uzs,date:r.entry_date,deposit_id:r.deposit_id,original_id:r.original_id,reference:r.reference,created_at:r.created_at};}
export function mountAcademyFinance(router:Hono<AppEnv>){
 router.post('/finance/role',async c=>{const v=await body(c,z.object({actor_telegram_id:tg}).strict());return c.json({role:await role(c,v.actor_telegram_id),active:date()>='2027-01-01',month:month()});});
 router.post('/finance/access_request',async c=>{const v=await body(c,actor.strict());const r=await role(c,v.actor_telegram_id);if(!v.member||r!=='none'||await first(c.env.DB,"SELECT 1 ok FROM academy_telegram_links WHERE tenant_id=? AND telegram_id=?",TENANT,v.actor_telegram_id))fail("Xodim ruxsati so‘rovi tasdiqlanmadi",403);
  await rate(c,"finance-access-request",2,86400,v.actor_telegram_id);await rate(c,"finance-access-request-global",20,86400,TENANT);await audit(c,v.actor_telegram_id,"access_request",v.actor_telegram_id,"requested");return c.json({ok:true,requested:true});
 });
 router.post('/finance/staff',async c=>{const v=await body(c,actor.strict());await authorized(c,v,true);await rate(c,"finance-staff",20,60,v.actor_telegram_id);return c.json({items:await rows(c.env.DB,"SELECT telegram_id,status,created_at,activated_at,revoked_at,invite_expires FROM academy_finance_staff WHERE tenant_id=? ORDER BY created_at DESC LIMIT 20",TENANT)});});
 router.post('/finance/accept',async c=>{enabled(c);const v=await body(c,actor.extend({invite:opaque}).strict());if(!v.member||v.actor_telegram_id===OWNER)fail("Taklif tasdiqlanmadi",403);await rate(c,"finance-accept",5,300,v.actor_telegram_id);
  const r=await stmt(c.env.DB,"UPDATE academy_finance_staff SET status='active',activated_at=?,invite_hash=NULL,invite_expires=NULL WHERE tenant_id=? AND telegram_id=? AND status='invited' AND invite_hash=? AND invite_expires>=? AND NOT EXISTS(SELECT 1 FROM academy_telegram_links WHERE tenant_id=? AND telegram_id=?)",now(),TENANT,v.actor_telegram_id,await digest(v.invite),now(),TENANT,v.actor_telegram_id).run();
  await audit(c,v.actor_telegram_id,"accept",v.actor_telegram_id,r.meta.changes?"accepted":"denied");if(!r.meta.changes)fail("Taklif yaroqsiz",409);return c.json({ok:true});
 });
 router.post('/finance/students',async c=>{const v=await body(c,actor.extend({page:z.number().int().min(0).max(100).default(0),search:z.string().trim().max(80).default('')}).strict());await authorized(c,v);active();await rate(c,"finance-list",30,60,v.actor_telegram_id);
  const list=await rows(c.env.DB,"SELECT s.id student_id,s.name,p.billing_month,p.amount_uzs,p.discount_uzs,p.exempt,p.paid_uzs,p.revision FROM students s JOIN tenants t ON t.id=s.tenant_id LEFT JOIN parent_tuition p ON p.tenant_id=s.tenant_id AND p.student_id=s.id AND p.billing_month=? WHERE s.tenant_id=? AND s.status='active' AND t.status='active' AND (?='' OR instr(lower(s.name),lower(?))>0) ORDER BY s.name,s.id LIMIT 11 OFFSET ?",month(),TENANT,v.search,v.search,v.page*10);
  return c.json({month:month(),items:list.slice(0,10).map(p=>p.billing_month?view(p):{student_id:p.student_id,name:p.name,month:month(),expected:null,paid:null,remaining:null}),more:list.length>10,page:v.page});
 });
 router.post('/finance/student',async c=>{const v=await body(c,actor.extend({student_id:student}).strict());await authorized(c,v);active();await rate(c,"finance-detail",30,60,v.actor_telegram_id);const p=await invoice(c,v.student_id);if(!p)fail("Bu oy uchun hisob belgilanmagan",404); return c.json(view(p));});
 router.post('/finance/preview',async c=>{
  const v=await body(c,request);const r=await authorized(c,v,['invite','revoke','payment_reversal','return','bank_reversal','bonus','bonus_reversal'].includes(v.operation));await rate(c,"finance-preview",25,60,v.actor_telegram_id);
  const id=v.actor_telegram_id;let p:any;
  if(v.operation==='invite'){
   if(!tg.safeParse(v.target).success||v.target===OWNER||!v.target_member||await first(c.env.DB,"SELECT 1 ok FROM academy_telegram_links WHERE tenant_id=? AND telegram_id=?",TENANT,v.target))fail("Xodim guruhdagi haqiqiy a’zo bo‘lishi kerak",422);
   const other=await first(c.env.DB,"SELECT telegram_id FROM academy_finance_staff WHERE tenant_id=? AND (status='active' OR (status='invited' AND invite_expires>=?))",TENANT,now());
   if(other)fail("Avval mavjud xodim yoki taklifni bekor qiling",409);p={target:v.target};
  }else if(v.operation==='revoke'){
   const s=await first(c.env.DB,"SELECT status FROM academy_finance_staff WHERE tenant_id=? AND telegram_id=? AND status IN ('invited','active')",TENANT,v.target);if(!s)fail("Xodim topilmadi",404);p={target:v.target};
  }else{
   active();
   if(v.operation==='payment'){
    const x=await invoice(c,v.target);if(!x)fail("Joriy oy uchun hisob belgilanmagan",404);const rem=expected(x)-Number(x.paid_uzs),a=v.amount??rem;if(a<=0||a>rem)fail("Summa qoldiqdan oshmasligi kerak",422);p={...view(x),amount:a,collector:id,reference:v.reference};
   }else if(v.operation==='payment_reversal'){
    const old=await receipt(c,v.target);if(!old||old.kind!=='payment'||await first(c.env.DB,"SELECT 1 ok FROM academy_finance_receipts WHERE tenant_id=? AND original_id=?",TENANT,v.target))fail("Chek bekor qilingan yoki topilmadi",409);
    const x=await invoice(c,old.student_id,old.billing_month);if(!x||Number(x.paid_uzs)<Number(old.amount_uzs))fail("Hisobni qo‘lda tekshiring",409);
    if(await first(c.env.DB,"SELECT 1 ok FROM tuition_payment_audit a WHERE a.tenant_id=? AND a.student_id=? AND a.billing_month=? AND a.revision>? AND a.paid_uzs<a.previous_paid_uzs AND NOT EXISTS(SELECT 1 FROM academy_finance_receipts r WHERE r.tenant_id=a.tenant_id AND r.student_id=a.student_id AND r.billing_month=a.billing_month AND r.invoice_revision=a.revision AND r.kind='payment_reversal') LIMIT 1",TENANT,old.student_id,old.billing_month,old.invoice_revision))fail("Oldingi qo‘lda tuzatish bor, avval solishtiring",409);
    if((await totals(c,old.collector_telegram_id)).custody<Number(old.amount_uzs))fail("Bankka topshirilgan mablag‘ni avval solishtiring",409);
    p={...view(x),amount:Number(old.amount_uzs),collector:old.collector_telegram_id,original_id:old.id,reference:v.reference||'Owner reversal'};
   }else if(v.operation==='bonus'){
    const m=v.billing_month||month();if(m<'2027-01'||!v.percent||v.reference.length<3)fail("Oy, foiz va tanlov sababi kerak",422);
    const x=await invoice(c,v.target,m);if(!x||x.exempt||!Number(x.amount_uzs))fail("Faol to‘lov hisobi topilmadi",404);
    const base=Number(x.amount_uzs),before=Number(x.discount_uzs),a=Math.floor(base*v.percent/100),after=before+a;
    if(a<=0||after>base||Number(x.paid_uzs)>base-after)fail("Yangi chegirma 100% dan oshadi yoki to‘langan summa yangi hisobdan katta; avval solishtiring",409);
    const hash=await digest(v.reference.normalize('NFKC').trim().toLocaleLowerCase('uz').replace(/\s+/g,' '));if(await first(c.env.DB,"SELECT 1 ok FROM academy_finance_discounts WHERE tenant_id=? AND student_id=? AND billing_month=? AND contest_hash=? AND kind='bonus'",TENANT,v.target,m,hash))fail("Bu tanlov uchun bonus avval qayd qilingan",409);
    const old=String(x.discount_reason||''),next=[old,'Bonus: '+v.reference].filter(Boolean).join(' | ');if(next.length>300)fail("Chegirma izohini avval solishtiring",409);
    p={...view(x),base,percent:v.percent,amount:a,before_discount:before,after_discount:after,before_reason:old,after_reason:next,contest_reason:v.reference,contest_hash:hash,new_remaining:base-after-Number(x.paid_uzs)};
   }else if(v.operation==='bonus_reversal'){
    const old=await bonus(c,v.target);if(!old||old.kind!=='bonus'||await first(c.env.DB,"SELECT 1 ok FROM academy_finance_discounts WHERE tenant_id=? AND original_id=?",TENANT,v.target))fail("Bonus bekor qilingan yoki topilmadi",409);
    const x=await invoice(c,old.student_id,old.billing_month);if(!x||Number(x.discount_uzs)!==Number(old.after_discount)||String(x.discount_reason)!==String(old.after_reason)||Number(x.amount_uzs)!==Number(old.base_uzs))fail("Keyingi chegirmalar mavjud, avval solishtiring",409);
    p={...view(x),base:Number(old.base_uzs),percent:Number(old.percent),amount:Number(old.amount_uzs),before_discount:Number(old.after_discount),after_discount:Number(old.before_discount),before_reason:old.after_reason,after_reason:old.before_reason,contest_reason:v.reference||'Owner reversal',contest_hash:old.contest_hash,original_id:old.id,new_remaining:Number(old.base_uzs)-Number(old.before_discount)-Number(x.paid_uzs)};
   }else if(v.operation==='deposit'){
    const collector=r==='owner'?v.target:id;if(r!=='owner'&&v.target!==id||!await collectorExists(c,collector))fail("Xodim ruxsati yo‘q",403);if(!v.amount||v.amount>(await totals(c,collector)).custody)fail("Summa topshirilmagan qoldiqdan oshmasin",422);p={collector,amount:v.amount,date:bankDate(v.entry_date),reference:v.reference};if(r==='collector'&&p.date.slice(0,7)!==month())fail("Faqat joriy oy yozuvi",409);
   }else if(v.operation==='return'){
    const d=await entry(c,v.target);if(!d||d.kind!=='deposit'||await first(c.env.DB,"SELECT 1 ok FROM academy_finance_bank WHERE tenant_id=? AND original_id=?",TENANT,d.id))fail("Topshirish yozuvi topilmadi",404);const rem=Number(d.amount_uzs)-await depositOutstanding(c,d.id);if(!v.amount||v.amount>rem)fail("Qaytgan summa bankdagi qoldiqdan oshmasin",422);p={collector:d.collector_telegram_id,deposit_id:d.id,amount:v.amount,date:bankDate(v.entry_date),reference:v.reference};if(p.date<d.entry_date)fail("Qaytim sanasi topshirilgan kundan oldin bo‘lmaydi",422);
   }else{
    const d=await entry(c,v.target);if(!d||!['deposit','return'].includes(d.kind)||await first(c.env.DB,"SELECT 1 ok FROM academy_finance_bank WHERE tenant_id=? AND original_id=?",TENANT,d.id))fail("Yozuv bekor qilingan yoki topilmadi",409);
    if(d.kind==='deposit'&&await depositOutstanding(c,d.id)>0)fail("Avval bog‘langan qaytimlarni bekor qiling",409);
    p={collector:d.collector_telegram_id,kind:d.kind+'_reversal',amount:Number(d.amount_uzs),date:date(),deposit_id:d.deposit_id,original_id:d.id,reference:v.reference||'Owner reversal'};
   }
  }
  return c.json(await intent(c,id,v.operation,p));
 });
 router.post('/finance/cancel',async c=>{const v=await body(c,actor.extend({intent_id:opaque}).strict());await authorized(c,v);const r=await stmt(c.env.DB,"UPDATE academy_finance_intents SET status='cancelled' WHERE tenant_id=? AND id=? AND actor_telegram_id=? AND status='pending'",TENANT,v.intent_id,v.actor_telegram_id).run();return c.json({ok:!!r.meta.changes});});
 router.post('/finance/confirm',async c=>{
  const v=await body(c,actor.extend({intent_id:opaque,target_member:z.boolean().optional(),target_telegram_id:tg.optional()}).strict());const r=await authorized(c,v);await rate(c,"finance-confirm",30,60,v.actor_telegram_id);
  const id=v.actor_telegram_id,x=await first(c.env.DB,"SELECT * FROM academy_finance_intents WHERE tenant_id=? AND id=? AND actor_telegram_id=?",TENANT,v.intent_id,id);
  if(!x)fail("Tasdiqlash topilmadi",404);const p=JSON.parse(x.payload_json),op=String(x.operation);
  if(['invite','revoke','payment_reversal','return','bank_reversal','bonus','bonus_reversal'].includes(op)&&r!=='owner')fail("Faqat egasi",403);
  if(x.status==='used'){const prior=await receipt(c,v.intent_id),bank=await entry(c,v.intent_id),discount=await bonus(c,v.intent_id);return c.json({ok:true,replayed:true,receipt:prior?receiptView(prior):undefined,bank:bank?bankView(bank):undefined,bonus:discount?bonusView(discount):undefined});}
  if(x.status!=='pending'||Number(x.expires_at)<now())fail("Tasdiqlash muddati tugagan",409);
  const ts=now(),key=v.intent_id,guard="EXISTS(SELECT 1 FROM academy_finance_intents WHERE tenant_id=? AND id=? AND actor_telegram_id=? AND status='pending' AND expires_at>=?)";
  const roleGuard=id===OWNER?"1=1":"EXISTS(SELECT 1 FROM academy_finance_staff WHERE tenant_id='"+TENANT+"' AND telegram_id='"+id+"' AND status='active')";
  if(op==='invite'){
   if(!v.target_member||v.target_telegram_id!==p.target)fail("Xodim a’zoligini qayta tekshiring",403);
   const raw=token(16);
   const [_,grant]=await c.env.DB.batch([stmt(c.env.DB,"UPDATE academy_finance_staff SET status='revoked',revoked_at=?,invite_hash=NULL,invite_expires=NULL WHERE tenant_id=? AND status='invited' AND invite_expires<?",ts,TENANT,ts),stmt(c.env.DB,`INSERT INTO academy_finance_staff(tenant_id,telegram_id,status,invite_hash,invite_expires,created_at,invited_by) SELECT ?,?,'invited',?,?,?,? WHERE ${guard} AND NOT EXISTS(SELECT 1 FROM academy_finance_staff WHERE tenant_id=? AND status IN ('active','invited')) ON CONFLICT(tenant_id,telegram_id) DO UPDATE SET status='invited',invite_hash=excluded.invite_hash,invite_expires=excluded.invite_expires,created_at=excluded.created_at,invited_by=excluded.invited_by,activated_at=NULL,revoked_at=NULL`,TENANT,p.target,await digest(raw),ts+86400,ts,OWNER,TENANT,key,id,ts,TENANT)]);
   if(!grant.meta.changes)fail("Taklif band",409);
   await stmt(c.env.DB,"UPDATE academy_finance_intents SET status='used' WHERE tenant_id=? AND id=? AND actor_telegram_id=?",TENANT,key,id).run();await audit(c,id,op,p.target,"invited");return c.json({ok:true,invite:raw,target:p.target});
  }
  if(op==='revoke'){
   const u=await stmt(c.env.DB,`UPDATE academy_finance_staff SET status='revoked',revoked_at=?,invite_hash=NULL,invite_expires=NULL WHERE tenant_id=? AND telegram_id=? AND status IN ('active','invited') AND ${guard}`,ts,TENANT,p.target,TENANT,key,id,ts).run();
   if(!u.meta.changes)fail("Xodim topilmadi",409);await stmt(c.env.DB,"UPDATE academy_finance_intents SET status='used' WHERE tenant_id=? AND id=?",TENANT,key).run();await audit(c,id,op,p.target,"revoked");return c.json({ok:true,revoked_target:p.target});
  }
  active();
  if(op==='payment'||op==='payment_reversal'){
   const owner=await delegated(c),isReverse=op==='payment_reversal';if(op==='payment'&&p.month!==month())fail("Oy o‘zgardi",409);
   if(isReverse&&(await totals(c,p.collector)).custody<p.amount)fail("Bank qoldig‘ini tekshiring",409);
   const copy=await invoice(c,p.student_id,p.month);if(!copy||Number(copy.revision)!==p.revision||Number(copy.paid_uzs)!==p.paid||copy.name!==p.name)fail("Hisob o‘zgardi, qayta tanlang",409);
   const after=p.paid+(isReverse?-p.amount:p.amount);
   const [ins]=await c.env.DB.batch([stmt(c.env.DB,`INSERT OR IGNORE INTO academy_finance_receipts(tenant_id,id,student_id,student_name,billing_month,kind,amount_uzs,before_paid,after_paid,expected_uzs,invoice_revision,actor_telegram_id,collector_telegram_id,delegated_owner_user_id,original_id,reference,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard} AND ${roleGuard} AND EXISTS(SELECT 1 FROM parent_tuition t WHERE t.tenant_id=? AND t.student_id=? AND t.billing_month=? AND t.revision=? AND t.paid_uzs=? AND t.exempt=0 AND ? BETWEEN 0 AND t.amount_uzs-t.discount_uzs) AND (?!='payment_reversal' OR (SELECT ${receiptTotal} FROM academy_finance_receipts WHERE tenant_id=? AND collector_telegram_id=?)-(SELECT ${depositTotal} FROM academy_finance_bank WHERE tenant_id=? AND collector_telegram_id=?)>=?) RETURNING id`,TENANT,key,p.student_id,p.name,p.month,op,p.amount,p.paid,after,p.expected,p.revision+1,id,p.collector,owner,p.original_id||null,p.reference||'',ts,TENANT,key,id,ts,TENANT,p.student_id,p.month,p.revision,p.paid,after,op,TENANT,p.collector,TENANT,p.collector,p.amount),
    stmt(c.env.DB,"UPDATE academy_finance_intents SET status='used' WHERE tenant_id=? AND id=? AND EXISTS(SELECT 1 FROM academy_finance_receipts WHERE tenant_id=? AND id=?)",TENANT,key,TENANT,key)]);
   if(!ins.results.length){const prior=await receipt(c,key);if(prior)return c.json({ok:true,replayed:true,receipt:receiptView(prior)});fail("Hisob o‘zgardi yoki qoldiq yetmaydi",409);}
   await audit(c,id,op,key,"recorded");return c.json({ok:true,receipt:receiptView(await receipt(c,key))});
  }
  if(op==='bonus'||op==='bonus_reversal'){
   const owner=await delegated(c);
   const [ins]=await c.env.DB.batch([stmt(c.env.DB,`INSERT OR IGNORE INTO academy_finance_discounts(tenant_id,id,student_id,student_name,billing_month,kind,percent,amount_uzs,base_uzs,before_discount,after_discount,before_reason,after_reason,contest_reason,contest_hash,original_id,invoice_revision,actor_telegram_id,delegated_owner_user_id,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE ${guard} AND EXISTS(SELECT 1 FROM parent_tuition WHERE tenant_id=? AND student_id=? AND billing_month=? AND revision=? AND amount_uzs=? AND discount_uzs=? AND discount_reason=? AND exempt=0 AND paid_uzs<=amount_uzs-?) RETURNING id`,TENANT,key,p.student_id,p.name,p.month,op,p.percent,p.amount,p.base,p.before_discount,p.after_discount,p.before_reason,p.after_reason,p.contest_reason,p.contest_hash,p.original_id||null,p.revision+1,id,owner,ts,TENANT,key,id,ts,TENANT,p.student_id,p.month,p.revision,p.base,p.before_discount,p.before_reason,p.after_discount),
    stmt(c.env.DB,"UPDATE academy_finance_intents SET status='used' WHERE tenant_id=? AND id=? AND EXISTS(SELECT 1 FROM academy_finance_discounts WHERE tenant_id=? AND id=?)",TENANT,key,TENANT,key)]);
   if(!ins.results.length){const prior=await bonus(c,key);if(prior)return c.json({ok:true,replayed:true,bonus:bonusView(prior)});fail("Chegirma yoki hisob o‘zgardi",409);}
   await audit(c,id,op,key,"recorded");return c.json({ok:true,bonus:bonusView(await bonus(c,key))});
  }
  const kind=op==='bank_reversal'?p.kind:op;if(r==='collector'&&p.date.slice(0,7)!==month())fail("Oy o‘zgardi",409);
  const bankGuard=kind==='deposit'? `(SELECT ${receiptTotal} FROM academy_finance_receipts WHERE tenant_id=? AND collector_telegram_id=?)-(SELECT ${depositTotal} FROM academy_finance_bank WHERE tenant_id=? AND collector_telegram_id=?)>=?`:
   kind==='return'?`EXISTS(SELECT 1 FROM academy_finance_bank b WHERE b.tenant_id=? AND b.id=? AND b.kind='deposit' AND NOT EXISTS(SELECT 1 FROM academy_finance_bank z WHERE z.tenant_id=b.tenant_id AND z.original_id=b.id) AND b.amount_uzs-(SELECT ${returnTotal} FROM academy_finance_bank WHERE tenant_id=b.tenant_id AND deposit_id=b.id)>=?)`:
   kind==='deposit_reversal'?`NOT EXISTS(SELECT 1 FROM academy_finance_bank WHERE tenant_id=? AND original_id=?) AND (SELECT ${returnTotal} FROM academy_finance_bank WHERE tenant_id=? AND deposit_id=?)=0`:"NOT EXISTS(SELECT 1 FROM academy_finance_bank WHERE tenant_id=? AND original_id=?)";
  const args=kind==='deposit'?[TENANT,p.collector,TENANT,p.collector,p.amount]:kind==='return'?[TENANT,p.deposit_id,p.amount]:kind==='deposit_reversal'?[TENANT,p.original_id,TENANT,p.original_id]:[TENANT,p.original_id];
  const [ins]=await c.env.DB.batch([stmt(c.env.DB,`INSERT OR IGNORE INTO academy_finance_bank(tenant_id,id,kind,collector_telegram_id,actor_telegram_id,amount_uzs,entry_date,deposit_id,original_id,reference,created_at) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE ${guard} AND ${roleGuard} AND ${bankGuard} RETURNING id`,TENANT,key,kind,p.collector,id,p.amount,p.date,p.deposit_id||null,p.original_id||null,p.reference||'',ts,TENANT,key,id,ts,...args),
   stmt(c.env.DB,"UPDATE academy_finance_intents SET status='used' WHERE tenant_id=? AND id=? AND EXISTS(SELECT 1 FROM academy_finance_bank WHERE tenant_id=? AND id=?)",TENANT,key,TENANT,key)]);
  if(!ins.results.length){const prior=await entry(c,key);if(prior)return c.json({ok:true,replayed:true,bank:bankView(prior)});fail("Qoldiq yoki yozuv o‘zgardi",409);}
  await audit(c,id,op,key,"recorded");return c.json({ok:true,bank:bankView(await entry(c,key))});
 });
 router.post('/finance/report',async c=>{const v=await body(c,actor.strict());const r=await authorized(c,v);await rate(c,"finance-report",20,60,v.actor_telegram_id);const ids=r==='owner'?[OWNER,...(await rows(c.env.DB,"SELECT DISTINCT telegram_id FROM academy_finance_staff WHERE tenant_id=?",TENANT)).map(a=>String(a.telegram_id))]:[v.actor_telegram_id];const totalsBy=await Promise.all(ids.map(async id=>({collector:id,...await totals(c,id)})));
  let reconciliation=null;if(r==='owner'){const q=await first(c.env.DB,"SELECT COALESCE(SUM(paid_uzs),0) canonical_paid FROM parent_tuition WHERE tenant_id=? AND billing_month=?",TENANT,month());const f=await first(c.env.DB,"SELECT "+receiptTotal+" net FROM academy_finance_receipts WHERE tenant_id=? AND billing_month=?",TENANT,month());const m=await first(c.env.DB,"SELECT COUNT(*) n FROM academy_finance_receipts r WHERE r.tenant_id=? AND NOT EXISTS(SELECT 1 FROM tuition_payment_audit a WHERE a.tenant_id=r.tenant_id AND a.student_id=r.student_id AND a.billing_month=r.billing_month AND a.revision=r.invoice_revision AND a.previous_paid_uzs=r.before_paid AND a.paid_uzs=r.after_paid AND a.actor_user_id=r.delegated_owner_user_id)",TENANT);reconciliation={month:month(),canonical_paid:Number(q?.canonical_paid||0),bot_net:Number(f?.net||0),other_platform:Number(q?.canonical_paid||0)-Number(f?.net||0),unmatched_audit:Number(m?.n||0)};}
  return c.json({month:month(),active:date()>='2027-01-01',totals:totalsBy,reconciliation});});
 router.post('/finance/history',async c=>{const v=await body(c,actor.extend({kind:z.enum(['receipts','bank','audit','bonuses']),page:z.number().int().min(0).max(100).default(0),month:z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).optional()}).strict());const r=await authorized(c,v,v.kind==='audit'||v.kind==='bonuses');await rate(c,"finance-history",30,60,v.actor_telegram_id);const own=r==='collector'?v.actor_telegram_id:null,m=r==='owner'?(v.month||null):month();
  const items=v.kind==='receipts'?await rows(c.env.DB,"SELECT * FROM academy_finance_receipts WHERE tenant_id=? AND (? IS NULL OR collector_telegram_id=?) AND (? IS NULL OR billing_month=?) ORDER BY created_at DESC,id LIMIT 11 OFFSET ?",TENANT,own,own,m,m,v.page*10):v.kind==='bonuses'?await rows(c.env.DB,"SELECT * FROM academy_finance_discounts WHERE tenant_id=? AND (? IS NULL OR billing_month=?) ORDER BY created_at DESC,id LIMIT 11 OFFSET ?",TENANT,m,m,v.page*10):v.kind==='bank'?await rows(c.env.DB,"SELECT * FROM academy_finance_bank WHERE tenant_id=? AND (? IS NULL OR collector_telegram_id=?) AND (? IS NULL OR substr(entry_date,1,7)=?) ORDER BY created_at DESC,id LIMIT 11 OFFSET ?",TENANT,own,own,m,m,v.page*10):await rows(c.env.DB,"SELECT actor_telegram_id,action,target_id,outcome,created_at FROM academy_finance_audit WHERE tenant_id=? ORDER BY created_at DESC,id LIMIT 11 OFFSET ?",TENANT,v.page*10);
  return c.json({items:items.slice(0,10).map(v.kind==='receipts'?receiptView:v.kind==='bank'?bankView:v.kind==='bonuses'?bonusView:x=>x),more:items.length>10,page:v.page});
 });
}
