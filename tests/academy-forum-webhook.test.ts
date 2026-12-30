import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from 'vitest';
const group=-1005845083504,openTopic=26,owner=8762959789,bot=9186250748;
const fakeSecret='test-webhook-secret-minimum-32-characters';
const env:Record<string,string>={ACADEMY_TELEGRAM_TOKEN:'fake-token',ACADEMY_TELEGRAM_WEBHOOK_SECRET:fakeSecret,ACADEMY_CRON_SECRET:'test-cron-secret-at-least-32-characters',ACADEMY_BRIDGE_SECRET:'test-bridge-secret-at-least-32-characters',BILIMUZ_ORIGIN:'https://bilimuz.dpdns.org',ACADEMY_CHAT_ID:String(group),ACADEMY_ASSIGNMENTS_TOPIC:'72',ACADEMY_RANKING_TOPIC:'74',ACADEMY_QUESTIONS_TOPIC:'75',ACADEMY_PAYMENTS_TOPIC:'76',ACADEMY_REVIEW_HOUR:'18',ACADEMY_ADMIN_TELEGRAM_ID:String(owner),SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake-key'};
let handler:(r:Request)=>Promise<Response>;
const calls:Array<{path:string,body:any}> = [];
beforeAll(async()=>{
 vi.stubGlobal('Deno',{env:{get:(k:string)=>env[k]},serve:(h:typeof handler)=>{handler=h;}});
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
   const path=new URL(url).pathname;
   if(path.endsWith('/finance/role'))return new Response(JSON.stringify({role:'none'}),{status:200,headers:{'content-type':'application/json'}});calls.push({path,body:JSON.parse(String(init?.body||'{}'))});
   return new Response(JSON.stringify(path.endsWith('/answer')?{accepted:true}:{ok:true,result:true}),{status:200,headers:{'content-type':'application/json'}});
 }));
 await import('../supabase/functions/academy-bot/index');
});
beforeEach(()=>{calls.length=0;});
afterAll(()=>vi.unstubAllGlobals());
const msg=(extra:Record<string,unknown>={})=>({message:{chat:{id:group,type:'supergroup',is_forum:true},message_id:555,date:Math.floor(Date.now()/1000),from:{id:333},is_topic_message:true,message_thread_id:72,voice:{duration:2},...extra}});
const req=(event:any,secret=fakeSecret)=>handler(new Request('https://example.invalid/webhook',{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},body:JSON.stringify(event)}));
const deleted=()=>calls.filter(c=>c.path.endsWith('/deleteMessage'));
describe('Academy webhook moderation – all IO mocked',()=>{
 it('uses the exact chat and message ID for a new protected voice note',async()=>{expect((await req(msg())).status).toBe(200);expect(deleted()).toEqual([{path:'/botfake-token/deleteMessage',body:{chat_id:String(group),message_id:555}}]);});
 it('allows open chat, owner, and Academy bot',async()=>{
   for(const extra of [{message_thread_id:openTopic},{from:{id:owner}},{from:{id:bot,is_bot:true}},{sender_chat:{id:group}}])expect((await req(msg(extra))).status).toBe(200);
   expect(calls).toHaveLength(0);
 });
 it('ignores unrelated group, old messages, edits, missing content and bad webhook secrets',async()=>{
  const events=[msg({chat:{id:-1009999999999,type:'supergroup',is_forum:true}}),msg({date:10}),{edited_message:msg().message}, {message:{...msg().message,voice:undefined,forum_topic_created:{name:'test'}}}];
  for(const e of events)expect((await req(e)).status).toBe(200);
  expect((await req(msg(),'incorrect')).status).toBe(403);
  expect(calls).toHaveLength(0);
 });
 it('does not change existing quiz callback handling',async()=>{
  const callback_query={id:'mock-query',from:{id:333},data:'a|2026-12-25|0|d|one',message:{chat:{id:group,type:'supergroup',is_forum:true},message_thread_id:75}};
  expect((await req({callback_query})).status).toBe(200);
  expect(deleted()).toHaveLength(0);
  expect(calls.map(x=>x.path.split('/').at(-1))).toEqual(['answer','answerCallbackQuery']);
 });
 it('does not change private quiz return link handling',async()=>{
  expect((await req({message:{chat:{id:333,type:'private'},from:{id:333},text:'/start quiz'}})).status).toBe(200);
  expect(deleted()).toHaveLength(0);
  expect(calls.map(x=>x.path.split('/').at(-1))).toEqual(['me','sendMessage']);
 });
});
