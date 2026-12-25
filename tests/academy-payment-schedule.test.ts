import {beforeAll,afterAll,beforeEach,describe,it,expect,vi} from 'vitest';
import {dueSlots,localClock} from '../supabase/functions/academy-bot/logic';
const secret='test-secret-at-least-thirty-two-characters';
const env:Record<string,string>={ACADEMY_TELEGRAM_TOKEN:'fake-token',ACADEMY_TELEGRAM_WEBHOOK_SECRET:secret,ACADEMY_CRON_SECRET:secret,ACADEMY_BRIDGE_SECRET:secret,BILIMUZ_ORIGIN:'https://bilimuz.dpdns.org',ACADEMY_CHAT_ID:'-1005845083504',ACADEMY_ASSIGNMENTS_TOPIC:'72',ACADEMY_RANKING_TOPIC:'74',ACADEMY_QUESTIONS_TOPIC:'75',ACADEMY_PAYMENTS_TOPIC:'76',ACADEMY_REVIEW_HOUR:'18',ACADEMY_ADMIN_TELEGRAM_ID:'8762959789',SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake-key'};
let handler:(r:Request)=>Promise<Response>,reportMonth='2027-01';
const state=new Map<string,any>(),calls:Array<{path:string,body:any}>=[];
beforeAll(async()=>{
 vi.stubGlobal('Deno',{env:{get:(k:string)=>env[k]},serve:(h:typeof handler)=>{handler=h;}});
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
  const u=new URL(url),path=u.pathname,body=JSON.parse(String(init?.body||'{}'));calls.push({path,body});let data:any={ok:true,result:true};
  if(path.endsWith('/academy_bot_state')){
   if(init.method==='POST'){if(state.has(body.key))data=[];else{state.set(body.key,{...body,value:{}});data=[body];}}
   else{const key=(u.searchParams.get('key')||'').slice(3);if(init.method==='PATCH'){state.set(key,{key,...body});data=[body];}else data=state.has(key)?[state.get(key)]:[];}
  }else if(path.endsWith('/assignments'))data={items:[]};
  else if(path.endsWith('/payments'))data={month:reportMonth,total:22,paid:20,partial:1,unpaid:1,not_set:0};
  return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
 }));
 await import('../supabase/functions/academy-bot/index');
});
beforeEach(()=>{state.clear();calls.length=0;reportMonth='2027-01';});
afterAll(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
const at=(iso:string)=>vi.setSystemTime(new Date(iso));
const cron=()=>handler(new Request('https://example.invalid/cron',{method:'POST',headers:{Authorization:'Bearer '+secret},body:'{}'}));
const payments=()=>calls.filter(x=>x.path.endsWith('/payments'));
const posts=()=>calls.filter(x=>x.path.endsWith('/sendMessage')&&x.body.message_thread_id===76);
describe('Academy temporary December payment pause',()=>{
 it('suppresses December reports through Tashkent midnight, resumes January 10:00',()=>{
  for(const t of ['2026-12-25T05:00:00Z','2026-12-31T05:00:00Z','2026-12-31T18:59:59Z','2026-12-31T19:00:00Z'])expect(dueSlots(Date.parse(t)).payments).toBe(false);
  expect(localClock(Date.parse('2026-12-31T19:00:00Z')).day).toBe('2027-01-01');
  expect(dueSlots(Date.parse('2027-01-01T05:00:00Z')).payments).toBe(true);
  expect(dueSlots(Date.parse('2027-01-01T05:59:59Z')).payments).toBe(true);
  expect(dueSlots(Date.parse('2027-01-01T06:00:00Z')).payments).toBe(false);
  expect(dueSlots(Date.parse('2026-12-25T03:00:00Z')).daily).toEqual([0]);
  expect(dueSlots(Date.parse('2026-12-25T13:00:00Z')).review).toBe(true);
 });
 it('December cron does not query payment data, create payment state, or send payment notices; assignments remain active',async()=>{
  at('2026-12-25T05:00:00Z');expect((await cron()).status).toBe(200);
  expect(payments()).toHaveLength(0);expect(posts()).toHaveLength(0);expect([...state.keys()].filter(k=>k.startsWith('pay:'))).toHaveLength(0);
  expect(calls.some(x=>x.path.endsWith('/assignments'))).toBe(true);
 });
 it('January cron posts once, same-day repeated ticks do not duplicate',async()=>{
  at('2027-01-01T05:00:00Z');expect((await cron()).status).toBe(200);
  at('2027-01-01T05:15:00Z');await cron();at('2027-01-01T05:30:00Z');await cron();
  expect(payments()).toHaveLength(1);expect(posts()).toHaveLength(1);expect(posts()[0].body.text).toContain('2027-01');
 });
 it('January rejects mismatched/stale December report without claiming date, can retry correct month',async()=>{
  reportMonth='2026-12';at('2027-01-01T05:00:00Z');await cron();expect(posts()).toHaveLength(0);expect(state.has('pay:2027-01-01')).toBe(false);
  reportMonth='2027-01';at('2027-01-01T05:15:00Z');await cron();expect(posts()).toHaveLength(1);
 });
});
