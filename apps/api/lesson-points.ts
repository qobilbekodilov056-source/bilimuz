import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Ctx } from "./types";
import { body, fail, first, id, now, rows, stmt } from "./core";
import {groupLadder,groupProgress} from "./student-ladder";

export const lessonTeacher = new Hono<AppEnv>();
export const lessonToday = () => new Date(Date.now()+5*3600000).toISOString().slice(0,10);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;});
const ident = z.string().min(1).max(80);
const rewardSchema=z.object({rank:z.number().int().min(1).max(10),title:z.string().trim().min(1).max(160)}).strict();
const seasonSchema=z.object({group_id:ident,title:z.string().trim().min(1).max(120),starts_on:day,ends_on:day,minimum_points:z.number().int().min(1).max(1000000),rewards:z.array(rewardSchema).max(10)}).strict().refine(v=>v.starts_on<=v.ends_on&&new Set(v.rewards.map(r=>r.rank)).size===v.rewards.length);
// One authoritative XP ranking. Period/date filters affect the adjustment history only.
async function ranking(c:Ctx,tid:string,group:string|null,selectedDay=lessonToday()){
 const st={id:"",tenant_id:tid,group_id:group};
 const ladder=group?await groupLadder(c,st):await groupProgress(c,st,true);
 const sorted=group?[...ladder]:[...ladder].sort((a,b)=>b.xp-a.xp||a.name.localeCompare(b.name)||String(a.id).localeCompare(String(b.id)));
 const dayTotals=await rows(c.env.DB,"SELECT student_id,SUM(points) points FROM lesson_points WHERE tenant_id=? AND lesson_date=? AND revoked_at IS NULL GROUP BY student_id",tid,selectedDay);
 const daily=new Map(dayTotals.map(r=>[r.student_id,Number(r.points)]));
 let rank=0;
 return sorted.map((r,i)=>{
  if(i===0||r.xp!==sorted[i-1].xp)rank=i+1;
  const actual="rank" in r?Number(r.rank):rank;
  const ties="rankEnd" in r?Number(r.rankEnd)-actual+1:sorted.filter(p=>p.xp===r.xp).length;
  return {...r,rank:actual,rankEnd:actual+ties-1,pending:ties>1,position:i+1,points:r.xp,day_points:daily.get(r.id)||0,lifetime_points:r.xp,tied_count:ties};
 });
}
async function seasonList(c:Ctx,tid:string,group:string|null){
 const list=await rows<{id:string;group_id:string;title:string;starts_on:string;ends_on:string;minimum_points:number;rewards_json:string;finalized_at:number|null}>(c.env.DB,"SELECT id,group_id,title,starts_on,ends_on,minimum_points,rewards_json,finalized_at FROM lesson_seasons WHERE tenant_id=? AND (? IS NULL OR group_id=?) ORDER BY starts_on DESC,created_at DESC LIMIT 30",tid,group,group);
 return list.map(s=>({...s,rewards:JSON.parse(s.rewards_json)}));
}
lessonTeacher.get("/",async c=>{
 const tid=c.get("principal").tenantId!;
 const group=c.req.query("group_id")||null;
 const parsed=day.safeParse(c.req.query("date")||lessonToday());
 if(!parsed.success)fail("Sana noto‘g‘ri",422);
 const selectedDay=parsed.data;
 const groups=await rows(c.env.DB,"SELECT id,name FROM groups WHERE tenant_id=? ORDER BY name",tid);
 if(group&&!groups.some(g=>g.id===group))fail("Guruh topilmadi",404);
 const [items,seasons,events]=await Promise.all([ranking(c,tid,group,selectedDay),seasonList(c,tid,group),rows(c.env.DB,`SELECT p.id,p.student_id,s.name,p.lesson_date,p.points,p.topic,p.reason,p.created_at,p.revoked_at FROM lesson_points p JOIN students s ON s.tenant_id=p.tenant_id AND s.id=p.student_id WHERE p.tenant_id=? AND (? IS NULL OR p.group_id=?) AND p.lesson_date=? ORDER BY p.created_at DESC,p.id DESC LIMIT 200`,tid,group,group,selectedDay)]);
 return c.json({items,groups,seasons,events,today:lessonToday()});
});
lessonTeacher.post("/award",async c=>{
 const p=c.get("principal"),tid=p.tenantId!;
 const d=await body(c,z.object({request_id:z.string().uuid(),student_id:ident,group_id:ident,lesson_date:day,points:z.number().int().min(-1000).max(1000).refine(v=>v!==0),topic:z.string().trim().max(160),reason:z.string().trim().max(160)}).strict());
 if(d.points<0&&!d.reason)fail("XP ayirish sababini kiriting",422);
 if(d.lesson_date>lessonToday())fail("Kelajakdagi darsga ball berib bo‘lmaydi",422);
 const existing=await first(c.env.DB,"SELECT student_id,group_id,lesson_date,points,topic,reason FROM lesson_points WHERE tenant_id=? AND id=?",tid,d.request_id);
 if(existing){
  if(existing.student_id!==d.student_id||existing.group_id!==d.group_id||existing.lesson_date!==d.lesson_date||existing.points!==d.points||existing.topic!==d.topic||existing.reason!==d.reason)fail("So‘rov identifikatori ishlatilgan",409);
  return c.json({ok:true,id:d.request_id});
 }
 const r=await stmt(c.env.DB,`INSERT INTO lesson_points(tenant_id,id,student_id,group_id,lesson_date,points,topic,reason,actor_id,created_at)
 SELECT tenant_id,?,id,group_id,?,?,?,?,?,? FROM students WHERE tenant_id=? AND id=? AND group_id=? AND status='active'
 ON CONFLICT(tenant_id,id) DO NOTHING RETURNING id`,d.request_id,d.lesson_date,d.points,d.topic,d.reason,p.userId,now(),tid,d.student_id,d.group_id).first();
 if(!r){
  const duplicate=await first(c.env.DB,"SELECT student_id,group_id,lesson_date,points,topic,reason FROM lesson_points WHERE tenant_id=? AND id=?",tid,d.request_id);
  if(!duplicate)fail("O‘quvchi guruhda topilmadi",404);
  if(duplicate.student_id!==d.student_id||duplicate.group_id!==d.group_id||duplicate.lesson_date!==d.lesson_date||duplicate.points!==d.points||duplicate.topic!==d.topic||duplicate.reason!==d.reason)fail("So‘rov identifikatori ishlatilgan",409);
 }
 return c.json({ok:true,id:d.request_id});
});
lessonTeacher.post("/events/:id/revoke",async c=>{
 const p=c.get("principal"),tid=p.tenantId!;
 const r=await first(c.env.DB,"UPDATE lesson_points SET revoked_at=COALESCE(revoked_at,?),revoked_by=COALESCE(revoked_by,?) WHERE tenant_id=? AND id=? RETURNING id",now(),p.userId,tid,c.req.param("id"));
 if(!r)fail("Ball topilmadi",404);
 return c.json({ok:true});
});
lessonTeacher.post("/seasons",async c=>{
 const tid=c.get("principal").tenantId!,d=await body(c,seasonSchema);
 if(d.ends_on<lessonToday())fail("Yakun sanasi o‘tgan",422);
 const group=await first(c.env.DB,"SELECT id FROM groups WHERE tenant_id=? AND id=?",tid,d.group_id);
 if(!group)fail("Guruh topilmadi",404);
 const sid=id();
 const saved=await first(c.env.DB,`INSERT INTO lesson_seasons(tenant_id,id,group_id,title,starts_on,ends_on,rewards_json,minimum_points,created_at)
 SELECT ?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM lesson_seasons WHERE tenant_id=? AND group_id=? AND finalized_at IS NULL AND starts_on<=? AND ends_on>=?) RETURNING id`,tid,sid,d.group_id,d.title,d.starts_on,d.ends_on,JSON.stringify(d.rewards),d.minimum_points,now(),tid,d.group_id,d.ends_on,d.starts_on);
 if(!saved)fail("Bu davrda boshqa musobaqa mavjud",409);
 return c.json({id:sid},201);
});
lessonTeacher.get("/seasons/:id",async c=>{
 const tid=c.get("principal").tenantId!,sid=c.req.param("id");
 const s=await first(c.env.DB,"SELECT * FROM lesson_seasons WHERE tenant_id=? AND id=?",tid,sid);
 if(!s)fail("Musobaqa topilmadi",404);
 const items=s.finalized_at?await rows(c.env.DB,"SELECT * FROM lesson_season_results WHERE tenant_id=? AND season_id=? ORDER BY rank,student_name",tid,sid):await ranking(c,tid,s.group_id);
 return c.json({season:{...s,rewards:JSON.parse(s.rewards_json)},items});
});
lessonTeacher.post("/seasons/:id/finalize",async c=>{
 const p=c.get("principal"),tid=p.tenantId!,sid=c.req.param("id");
 const s=await first(c.env.DB,"SELECT * FROM lesson_seasons WHERE tenant_id=? AND id=?",tid,sid);
 if(!s)fail("Musobaqa topilmadi",404);
 if(s.finalized_at)return c.json({ok:true});
 if(s.ends_on>=lessonToday())fail("Musobaqa yakunlanganidan keyin tasdiqlanadi",409);
 const token=id();
 const ranked=await ranking(c,tid,s.group_id);
 // A teacher explicitly confirms the live XP snapshot; unresolved ties are not automatically awarded.
 const rewards=JSON.parse(s.rewards_json) as {rank:number;title:string}[];
 // A displayed podium position is not a resolved competition rank.
 if(ranked.some(r=>r.pending&&r.xp>=s.minimum_points&&rewards.some(prize=>prize.rank>=r.rank&&prize.rank<=r.rankEnd)))
  fail("Yutuqli o‘rinlarda XP teng. Avval Bilim Duel orqali o‘rinni aniqlang.",409);
 const writes=ranked.map(r=>stmt(c.env.DB,`INSERT INTO lesson_season_results(tenant_id,season_id,student_id,student_name,rank,points,reward,tied)
 SELECT tenant_id,id,?,?,?,?,?,? FROM lesson_seasons WHERE tenant_id=? AND id=? AND finalize_token=?`,
 r.id,r.name,r.rank,r.xp,r.xp>=s.minimum_points&&r.tied_count===1?rewards.find(x=>x.rank===r.rank)?.title||"":"",(r.tied_count||0)>1?1:0,tid,sid,token));
 // D1 batches are atomic. Cap the snapshot to the supported group size rather than partially finalizing.
 if(writes.length>80)fail("Musobaqani yakunlash uchun guruh 80 o‘quvchidan oshmasligi kerak",422);
 await c.env.DB.batch([stmt(c.env.DB,"UPDATE lesson_seasons SET finalized_at=?,finalized_by=?,finalize_token=? WHERE tenant_id=? AND id=? AND finalized_at IS NULL",now(),p.userId,token,tid,sid),...writes]);
 return c.json({ok:true});
});
lessonTeacher.post("/seasons/:id/deliver/:student",async c=>{
 const p=c.get("principal"),tid=p.tenantId!;
 const result=await first(c.env.DB,"UPDATE lesson_season_results SET delivered_at=COALESCE(delivered_at,?),delivered_by=COALESCE(delivered_by,?) WHERE tenant_id=? AND season_id=? AND student_id=? AND reward!='' RETURNING student_id",now(),p.userId,tid,c.req.param("id"),c.req.param("student"));
 if(!result)fail("Yutuq topilmadi",404);
 return c.json({ok:true});
});
export async function studentLessonRanking(c:Ctx,st:{id:string;tenant_id:string;group_id:string|null}){
 if(!st.group_id)return c.json({items:[],me:null,active:null,season_items:[],history:[],awards:[]});
 const items=(await ranking(c,st.tenant_id,st.group_id)).map(r=>({id:r.id,name:r.name,rank:r.rank,rankEnd:r.rankEnd,pending:r.pending,position:r.position,xp:r.xp,points:r.xp,manual_xp:r.manual_xp,photo_version:r.photo_version,cosmetics:r.cosmetics,tied_count:r.tied_count,is_me:r.id===st.id}));
 const seasons=await seasonList(c,st.tenant_id,st.group_id);
 const active=seasons.find(s=>!s.finalized_at&&s.starts_on<=lessonToday()&&s.ends_on>=lessonToday());
 const season_items=active?items:[];
 const history=await rows(c.env.DB,"SELECT id,lesson_date,points,topic,reason,created_at,revoked_at FROM lesson_points WHERE tenant_id=? AND student_id=? ORDER BY created_at DESC,id DESC LIMIT 50",st.tenant_id,st.id);
 const awards=await rows(c.env.DB,"SELECT se.title,se.ends_on,r.rank,r.points,r.reward,r.tied,r.delivered_at FROM lesson_season_results r JOIN lesson_seasons se ON se.tenant_id=r.tenant_id AND se.id=r.season_id WHERE r.tenant_id=? AND r.student_id=? AND r.reward!='' ORDER BY se.ends_on DESC LIMIT 30",st.tenant_id,st.id);
 return c.json({items,me:items.find(r=>r.id===st.id)||null,active:active||null,season_items,history,awards});
}
