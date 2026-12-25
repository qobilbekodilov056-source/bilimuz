import {beforeAll,afterAll,beforeEach,describe,it,expect,vi} from 'vitest';
import {parseAnswer} from '../supabase/functions/academy-bot/logic';
const secret='test-secret-at-least-thirty-two-characters',group=-1005845083504;
const env:Record<string,string>={ACADEMY_TELEGRAM_TOKEN:'fake-token',ACADEMY_TELEGRAM_WEBHOOK_SECRET:secret,ACADEMY_CRON_SECRET:secret,ACADEMY_BRIDGE_SECRET:secret,BILIMUZ_ORIGIN:'https://bilimuz.dpdns.org',ACADEMY_CHAT_ID:String(group),ACADEMY_ASSIGNMENTS_TOPIC:'72',ACADEMY_RANKING_TOPIC:'74',ACADEMY_QUESTIONS_TOPIC:'75',ACADEMY_PAYMENTS_TOPIC:'76',ACADEMY_REVIEW_HOUR:'18',ACADEMY_ADMIN_TELEGRAM_ID:'8762959789',SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake-key'};
let handler:(r:Request)=>Promise<Response>;
const state=new Map<string,any>(),calls:Array<{path:string,body:any}>=[];
beforeAll(async()=>{
 vi.stubGlobal('Deno',{env:{get:(k:string)=>env[k]},serve:(h:typeof handler)=>{handler=h;}});
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
  const u=new URL(url),path=u.pathname,body=JSON.parse(String(init?.body||'{}'));if(path.endsWith('/finance/role'))return new Response(JSON.stringify({role:'none'}),{status:200,headers:{'content-type':'application/json'}});calls.push({path,body});let data:any={ok:true,result:true};
  if(path.endsWith('/academy_bot_state')){
   if(init.method==='POST'){if(state.has(body.key))data=[];else{state.set(body.key,{...body,value:{}});data=[body];}}
   else{const key=(u.searchParams.get('key')||'').slice(3);if(init.method==='PATCH'){state.set(key,{key,...body});data=[body];}else data=state.has(key)?[state.get(key)]:[];}
  }else if(path.endsWith('/assignments')||path.endsWith('/ranking'))data={items:[]};
  else if(path.endsWith('/questions'))data={items:[{day:'2026-12-25',phase:body.phase,slot:0,title:'Synthetic question',options:[{id:'a',text:'Option A'},{id:'b',text:'Option B'}]}]};
  else if(path.endsWith('/answer'))return new Response(JSON.stringify({error:'not linked'}),{status:401,headers:{'content-type':'application/json'}});
  return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
 }));
 await import('../supabase/functions/academy-bot/index');
});
beforeEach(()=>{state.clear();calls.length=0;});
afterAll(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
const cron=()=>handler(new Request('https://example.invalid/cron',{method:'POST',headers:{Authorization:'Bearer '+secret},body:'{}'}));
const webhook=(u:any)=>handler(new Request('https://example.invalid/webhook',{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},body:JSON.stringify(u)}));
const posts=()=>calls.filter(x=>x.path.endsWith('/sendMessage'));
describe('Quiz support button and secure deep link',()=>{
 it.each([['2026-12-25T03:00:00Z','daily'],['2026-12-25T13:00:00Z','review']])('future scheduled question/review has original choices and both account routes: %s',async(iso,phase)=>{
  vi.setSystemTime(new Date(iso));expect((await cron()).status).toBe(200);
  const p=posts().find(x=>x.body.message_thread_id===75)!;const keyboard=p.body.reply_markup.inline_keyboard;
  expect(keyboard).toHaveLength(4);expect(keyboard.slice(0,2).map((row:any)=>parseAnswer(row[0].callback_data)?.option_id).sort()).toEqual(['a','b']);
  expect(keyboard.slice(0,2).every((row:any)=>parseAnswer(row[0].callback_data)?.phase===phase)).toBe(true);
  expect(keyboard[2][0].url).toBe('https://bilimuz.dpdns.org/student?academy=link');expect(keyboard[3][0]).toEqual({text:'🆔 Kodimni olish',url:'https://t.me/BilimUZAcademyBot?start=support'});
 });
 it('unlinked quiz callback offers both safe routes and does not disclose credentials',async()=>{
  expect((await webhook({callback_query:{id:'mock',from:{id:12345},data:'a|2026-12-25|0|d|a',message:{chat:{id:group},message_thread_id:75}}})).status).toBe(200);
  const a=calls.find(x=>x.path.endsWith('/answerCallbackQuery'))!.body;expect(a.text).toContain('Botni ulash');expect(a.text).toContain('Kodimni olish');expect(a.show_alert).toBe(true);expect(posts()).toHaveLength(0);
 });
 it('private start quiz returns both account-link and support buttons',async()=>{
  expect((await webhook({message:{chat:{id:12345,type:'private'},from:{id:12345},text:'/start quiz'}})).status).toBe(200);
  const keyboard=posts()[0].body.reply_markup.inline_keyboard.flat();expect(keyboard.some((x:any)=>x.url==='https://bilimuz.dpdns.org/student?academy=link')).toBe(true);expect(keyboard.some((x:any)=>x.url==='https://t.me/BilimUZAcademyBot?start=support')).toBe(true);
 });
});
