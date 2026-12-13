import {Hono} from "hono";
import type {Bindings,AppEnv} from "./types";
import {stmt,rows,first,fail,now} from "./core";
import {tashkentDate} from "./parent-tuition";

// Final ranking, never the first request to finish. The immutable release is the source of the rules.
// Five-minute grace + no active attempts prevents awarding while timeout finalization is pending.
export async function settleTuitionPrizes(env:Bindings,at=Date.now()){
 const ts=Math.floor(at/1000);
 const cards=await rows<{tenant_id:string;id:string;version:number}>(env.DB,`SELECT c.tenant_id,c.id,r.version FROM cards c
 JOIN card_releases r ON r.tenant_id=c.tenant_id AND r.card_id=c.id AND r.version=c.published_version
 JOIN tenants t ON t.id=c.tenant_id AND t.status='active'
 WHERE json_type(r.settings_json,'$.tuition_reward')='object' AND json_extract(r.settings_json,'$.ends_at')<=?
 AND NOT EXISTS(SELECT 1 FROM tuition_prizes p WHERE p.tenant_id=c.tenant_id AND p.card_id=c.id)
 AND NOT EXISTS(SELECT 1 FROM attempts a WHERE a.tenant_id=c.tenant_id AND a.card_id=c.id AND a.status='active')
 ORDER BY json_extract(r.settings_json,'$.ends_at'),c.id LIMIT 30`,ts-300);
 for(const c of cards){
  await stmt(env.DB,`WITH rule AS MATERIALIZED (
   SELECT r.tenant_id,r.card_id,r.version,r.settings_json,cc.title,
     json_extract(r.settings_json,'$.tuition_reward.percent') percent,
     json_extract(r.settings_json,'$.ends_at') deadline
   FROM card_releases r JOIN cards cc ON cc.tenant_id=r.tenant_id AND cc.id=r.card_id
   WHERE r.tenant_id=? AND r.card_id=? AND r.version=? AND json_type(r.settings_json,'$.tuition_reward')='object'
   AND json_extract(r.settings_json,'$.ends_at')<=?
   AND NOT EXISTS(SELECT 1 FROM attempts x WHERE x.tenant_id=r.tenant_id AND x.card_id=r.card_id AND x.status='active')
  ), winner AS MATERIALIZED (
   SELECT a.id,a.student_id FROM attempts a JOIN rule r ON a.tenant_id=r.tenant_id AND a.card_id=r.card_id AND a.card_version=r.version
   JOIN students s ON s.tenant_id=a.tenant_id AND s.id=a.student_id AND s.status='active'
   WHERE a.status='submitted' AND a.submitted_at<=r.deadline AND a.submitted_at<a.expires_at
   AND a.percentage>=MAX(json_extract(r.settings_json,'$.pass_percent'),json_extract(r.settings_json,'$.tuition_reward.min_percent'))
   AND a.submitted_at-a.started_at<=60*json_extract(r.settings_json,'$.tuition_reward.max_minutes')
   AND COALESCE(a.violations_count,0)=0 AND COALESCE(a.multi_screen,0)=0 AND COALESCE(a.auto_submitted,0)=0
   ORDER BY a.percentage DESC,a.submitted_at-a.started_at ASC,a.submitted_at ASC,a.id ASC LIMIT 1
  )
  INSERT INTO tuition_prizes(tenant_id,card_id,attempt_id,student_id,card_title,percent,billing_month,status,decided_at)
  SELECT r.tenant_id,r.card_id,w.id,w.student_id,r.title,r.percent,strftime('%Y-%m',r.deadline,'unixepoch','+5 hours','start of month','+1 month'),
  CASE WHEN w.id IS NULL THEN 'no_winner' ELSE 'pending' END,?
  FROM rule r LEFT JOIN winner w ON 1=1 WHERE 1=1
  ON CONFLICT(tenant_id,card_id) DO NOTHING`,c.tenant_id,c.id,c.version,ts-300,ts).run();
 }
 return cards.length;
}
// Apply once to the designated month; leave payments and exemptions untouched.
export async function applyTuitionPrizes(env:Bindings,tenant?:string,at=Date.now()){
 const ts=Math.floor(at/1000),month=tashkentDate(at).slice(0,7);
 const eligible=await rows<{tenant_id:string;card_id:string}>(env.DB,`SELECT p.tenant_id,p.card_id FROM tuition_prizes p JOIN parent_tuition t
 ON t.tenant_id=p.tenant_id AND t.student_id=p.student_id AND t.billing_month=p.billing_month
 JOIN tenants a ON a.id=p.tenant_id AND a.status='active'
 WHERE p.status='pending' AND p.approved_at IS NOT NULL AND p.billing_month>=? AND t.exempt=0 AND t.amount_uzs-t.discount_uzs-t.paid_uzs>0
 AND (? IS NULL OR p.tenant_id=?) ORDER BY p.decided_at,p.card_id LIMIT 100`,month,tenant??null,tenant??null);
 for(const p of eligible){
  await stmt(env.DB,`WITH credit AS MATERIALIZED (
    SELECT MIN(CAST(ROUND(t.amount_uzs*p.percent/100.0) AS INTEGER),t.amount_uzs-t.discount_uzs-t.paid_uzs) amount
    FROM tuition_prizes p JOIN parent_tuition t ON t.tenant_id=p.tenant_id AND t.student_id=p.student_id AND t.billing_month=p.billing_month
    WHERE p.tenant_id=? AND p.card_id=? AND p.status='pending' AND p.approved_at IS NOT NULL AND t.exempt=0
  )
  UPDATE tuition_prizes SET applied_uzs=credit.amount,status='applied',applied_at=?
  FROM credit WHERE tenant_id=? AND card_id=? AND status='pending' AND approved_at IS NOT NULL AND billing_month>=? AND credit.amount>0`,p.tenant_id,p.card_id,ts,p.tenant_id,p.card_id,month).run();
 }
 await stmt(env.DB,"UPDATE tuition_prizes SET status='expired' WHERE status='pending' AND billing_month<? AND (? IS NULL OR tenant_id=?)",month,tenant??null,tenant??null).run();
 return eligible.length;
}

export const tuitionPrizeTeacher=new Hono<AppEnv>();
tuitionPrizeTeacher.get("/",async c=>{
 const tid=c.get("principal").tenantId!;
 const items=await rows(c.env.DB,`SELECT p.card_id,p.card_title,p.student_id,s.name student_name,p.percent,p.billing_month,p.status,p.approved_at,p.applied_uzs,p.decided_at
 FROM tuition_prizes p LEFT JOIN students s ON s.tenant_id=p.tenant_id AND s.id=p.student_id
 WHERE p.tenant_id=? ORDER BY CASE WHEN p.status='pending' AND p.approved_at IS NULL THEN 0 ELSE 1 END,p.decided_at DESC LIMIT 120`,tid);
 return c.json({items});
});
tuitionPrizeTeacher.post("/:id/approve",async c=>{
 const principal=c.get("principal"),tid=principal.tenantId!,card=c.req.param("id");
 const p=await first(c.env.DB,"SELECT status,approved_at,billing_month FROM tuition_prizes WHERE tenant_id=? AND card_id=?",tid,card);
 if(!p)fail("Yutuq topilmadi",404);
 if(p.status==="applied"||p.approved_at)return c.json({ok:true});
 const month=tashkentDate().slice(0,7);
 const approved=await first(c.env.DB,`UPDATE tuition_prizes SET approved_at=?,approved_by=? WHERE tenant_id=? AND card_id=? AND status='pending' AND approved_at IS NULL AND billing_month>=? AND EXISTS(SELECT 1 FROM students s WHERE s.tenant_id=tuition_prizes.tenant_id AND s.id=tuition_prizes.student_id AND s.status='active') RETURNING card_id`,now(),principal.userId,tid,card,month);
 if(!approved)fail("Yutuq tasdiqlanmaydi yoki muddati o‘tgan",409);
 await applyTuitionPrizes(c.env,tid);
 return c.json({ok:true});
});
