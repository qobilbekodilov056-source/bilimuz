import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Ctx } from "./types";
import { body, fail, first, id, now, rows, stmt } from "./core";

export const lessonTeacher = new Hono<AppEnv>();
export const lessonToday = () => new Date(Date.now()+5*3600000).toISOString().slice(0,10);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;});
const ident = z.string().min(1).max(80);
const rewardSchema=z.object({rank:z.number().int().min(1).max(10),title:z.string().trim().min(1).max(160)}).strict();
const seasonSchema=z.object({group_id:ident,title:z.string().trim().min(1).max(120),starts_on:day,ends_on:day,minimum_points:z.number().int().min(1).max(1000000),rewards:z.array(rewardSchema).max(10)}).strict().refine(v=>v.starts_on<=v.ends_on&&new Set(v.rewards.map(r=>r.rank)).size===v.rewards.length);
type Period="all"|"today"|"week"|"month";
function bounds(period:string){
 const today=lessonToday(), d=new Date(today+"T00:00:00Z");
 if(period==="today")return [today,today];
 if(period==="month")return [today.slice(0,7)+"-01",today];
 if(period==="week"){d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return [d.toISOString().slice(0,10),today];}
 return ["0000-01-01",today];
}
async function ranking(c:Ctx,tid:string,group:string|null,period:Period,selectedDay=lessonToday(),from?:string,to?:string){
 const [start,end]=from&&to?[from,to]:bounds(period);
 return rows(c.env.DB,`WITH totals AS (
 SELECT student_id,COALESCE(SUM(CASE WHEN lesson_date BETWEEN ? AND ? THEN points ELSE 0 END),0) points,
 COALESCE(SUM(CASE WHEN lesson_date=? THEN points ELSE 0 END),0) day_points,
 SUM(points) lifetime_points
 FROM lesson_points WHERE tenant_id=? AND revoked_at IS NULL AND (? IS NULL OR group_id=?) GROUP BY student_id
 ), roster AS (
 SELECT s.id,s.name,s.group_id,g.name group_name,COALESCE(t.points,0) points,
 COALESCE(t.day_points,0) day_points,COALESCE(t.lifetime_points,0) lifetime_points,
 CASE WHEN p.share_group=1 THEN p.version ELSE NULL END photo_version
 FROM students s LEFT JOIN groups g ON g.id=s.group_id AND g.tenant_id=s.tenant_id
 LEFT JOIN totals t ON t.student_id=s.id LEFT JOIN student_profile_photos p ON p.tenant_id=s.tenant_id AND p.student_id=s.id
 WHERE s.tenant_id=? AND s.status='active' AND (? IS NULL OR s.group_id=?)
 ) SELECT *,RANK() OVER(ORDER BY points DESC) rank,COUNT(*) OVER(PARTITION BY points) tied_count FROM roster ORDER BY points DESC,name,id`,
 start,end,selectedDay,tid,group,group,tid,group,group);
}
const periodSchema=z.enum(["all","today","week","month"]).catch("all");
async function seasonList(c:Ctx,tid:string,group:string|null){
 const list=await rows(c.env.DB,"SELECT id,group_id,title,starts_on,ends_on,minimum_points,rewards_json,finalized_at FROM lesson_seasons WHERE tenant_id=? AND (? IS NULL OR group_id=?) ORDER BY starts_on DESC,created_at DESC LIMIT 30",tid,group,group);
 return list.map(s=>({...s,rewards:JSON.parse(s.rewards_json)}));
}
lessonTeacher.get("/",async c=>{
 const tid=c.get("principal").tenantId!;
 const group=c.req.query("group_id")||null;
 const period=periodSchema.parse(c.req.query("period"));
 const parsed=day.safeParse(c.req.query("date")||lessonToday());
 if(!parsed.success)fail("Sana noto‘g‘ri",422);
 const selectedDay=parsed.data;
 const groups=await rows(c.env.DB,"SELECT id,name FROM groups WHERE tenant_id=? ORDER BY name",tid);
 if(group&&!groups.some(g=>g.id===group))fail("Guruh topilmadi",404);
 const [items,seasons,events]=await Promise.all([ranking(c,tid,group,period,selectedDay),seasonList(c,tid,group),rows(c.env.DB,`SELECT p.id,p.student_id,s.name,p.lesson_date,p.points,p.topic,p.reason,p.created_at,p.revoked_at FROM lesson_points p JOIN students s ON s.tenant_id=p.tenant_id AND s.id=p.student_id WHERE p.tenant_id=? AND (? IS NULL OR p.group_id=?) AND p.lesson_date=? ORDER BY p.created_at DESC,p.id DESC LIMIT 200`,tid,group,group,selectedDay)]);
 return c.json({items,groups,seasons,events,today:lessonToday()});
});
lessonTeacher.post("/award",async c=>{
 const p=c.get("principal"),tid=p.tenantId!;
 const d=await body(c,z.object({request_id:z.string().uuid(),student_id:ident,group_id:ident,lesson_date:day,points:z.number().int().min(1).max(1000),topic:z.string().trim().max(160),reason:z.string().trim().max(160)}).strict());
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
 const items=s.finalized_at?await rows(c.env.DB,"SELECT * FROM lesson_season_results WHERE tenant_id=? AND season_id=? ORDER BY rank,student_name",tid,sid):await ranking(c,tid,s.group_id,"all",lessonToday(),s.starts_on,s.ends_on);
 return c.json({season:{...s,rewards:JSON.parse(s.rewards_json)},items});
});
lessonTeacher.post("/seasons/:id/finalize",async c=>{
 const p=c.get("principal"),tid=p.tenantId!,sid=c.req.param("id");
 const s=await first(c.env.DB,"SELECT * FROM lesson_seasons WHERE tenant_id=? AND id=?",tid,sid);
 if(!s)fail("Musobaqa topilmadi",404);
 if(s.finalized_at)return c.json({ok:true});
 if(s.ends_on>=lessonToday())fail("Musobaqa yakunlanganidan keyin tasdiqlanadi",409);
 const token=id();
 await c.env.DB.batch([
  stmt(c.env.DB,"UPDATE lesson_seasons SET finalized_at=?,finalized_by=?,finalize_token=? WHERE tenant_id=? AND id=? AND finalized_at IS NULL",now(),p.userId,token,tid,sid),
  stmt(c.env.DB,`INSERT INTO lesson_season_results(tenant_id,season_id,student_id,student_name,rank,points,reward,tied)
 WITH scored AS (
 SELECT st.id,st.name,COALESCE(SUM(lp.points),0) points
 FROM lesson_seasons se JOIN students st ON st.tenant_id=se.tenant_id AND st.group_id=se.group_id AND st.status='active'
 LEFT JOIN lesson_points lp ON lp.tenant_id=st.tenant_id AND lp.student_id=st.id AND lp.group_id=se.group_id AND lp.lesson_date BETWEEN se.starts_on AND se.ends_on AND lp.revoked_at IS NULL
 WHERE se.tenant_id=? AND se.id=? AND se.finalize_token=? GROUP BY st.id,st.name
 ), ranked AS (SELECT *,RANK() OVER(ORDER BY points DESC) rank,COUNT(*) OVER(PARTITION BY points) ties FROM scored)
 SELECT se.tenant_id,se.id,r.id,r.name,r.rank,r.points,
 CASE WHEN r.points>=se.minimum_points THEN COALESCE((SELECT json_extract(value,'$.title') FROM json_each(se.rewards_json) WHERE json_extract(value,'$.rank')=r.rank LIMIT 1),'') ELSE '' END,
 CASE WHEN r.ties>1 THEN 1 ELSE 0 END
 FROM ranked r CROSS JOIN lesson_seasons se WHERE se.tenant_id=? AND se.id=? AND se.finalize_token=?`,tid,sid,token,tid,sid,token)
 ]);
 return c.json({ok:true});
});
lessonTeacher.post("/seasons/:id/deliver/:student",async c=>{
 const p=c.get("principal"),tid=p.tenantId!;
 const result=await first(c.env.DB,"UPDATE lesson_season_results SET delivered_at=COALESCE(delivered_at,?),delivered_by=COALESCE(delivered_by,?) WHERE tenant_id=? AND season_id=? AND student_id=? AND reward!='' RETURNING student_id",now(),p.userId,tid,c.req.param("id"),c.req.param("student"));
 if(!result)fail("Yutuq topilmadi",404);
 return c.json({ok:true});
});
export async function studentLessonRanking(c:Ctx,st:{id:string;tenant_id:string;group_id:string|null}){
 const period=periodSchema.parse(c.req.query("period"));
 if(!st.group_id)return c.json({items:[],me:null,seasons:[],history:[]});
 const items=await ranking(c,st.tenant_id,st.group_id,period);
 const seasons=await seasonList(c,st.tenant_id,st.group_id);
 const active=seasons.find(s=>!s.finalized_at&&s.starts_on<=lessonToday()&&s.ends_on>=lessonToday());
 const season_items=active?await ranking(c,st.tenant_id,st.group_id,"all",lessonToday(),active.starts_on,active.ends_on):[];
 const history=await rows(c.env.DB,"SELECT id,lesson_date,points,topic,reason,created_at,revoked_at FROM lesson_points WHERE tenant_id=? AND student_id=? ORDER BY created_at DESC,id DESC LIMIT 50",st.tenant_id,st.id);
 const awards=await rows(c.env.DB,"SELECT se.title,se.ends_on,r.rank,r.points,r.reward,r.tied,r.delivered_at FROM lesson_season_results r JOIN lesson_seasons se ON se.tenant_id=r.tenant_id AND se.id=r.season_id WHERE r.tenant_id=? AND r.student_id=? AND r.reward!='' ORDER BY se.ends_on DESC LIMIT 30",st.tenant_id,st.id);
 return c.json({items,me:items.find(r=>r.id===st.id)||null,active:active||null,season_items,history,awards});
}
