import {beforeAll,beforeEach,afterAll,describe,it,expect,vi} from 'vitest';
const group=-1005845083504,owner=8762959789,bot=9186250748,user=400001,rid='a'.repeat(22),secret='fake-secret-at-least-thirty-two-characters';
const env:Record<string,string>={ACADEMY_TELEGRAM_TOKEN:'fake-token',ACADEMY_TELEGRAM_WEBHOOK_SECRET:secret,ACADEMY_CRON_SECRET:secret,ACADEMY_BRIDGE_SECRET:secret,BILIMUZ_ORIGIN:'https://bilimuz.dpdns.org',ACADEMY_CHAT_ID:String(group),ACADEMY_ASSIGNMENTS_TOPIC:'72',ACADEMY_RANKING_TOPIC:'74',ACADEMY_QUESTIONS_TOPIC:'75',ACADEMY_PAYMENTS_TOPIC:'76',ACADEMY_REVIEW_HOUR:'18',ACADEMY_ADMIN_TELEGRAM_ID:String(owner),SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'fake-key'};
let handler:(r:Request)=>Promise<Response>;
let boundMode=false;
const state=new Map<string,any>();
const calls:Array<{path:string,body:any}>=[];
beforeAll(async()=>{
 vi.stubGlobal('Deno',{env:{get:(k:string)=>env[k]},serve:(h:typeof handler)=>{handler=h;}});
 vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
  const path=new URL(url).pathname,body=JSON.parse(String(init?.body||'{}'));if(path.endsWith('/finance/role'))return new Response(JSON.stringify({role:'none'}),{status:200,headers:{'content-type':'application/json'}});calls.push({path,body});
  let data:any={ok:true,result:true};
  if(path.endsWith('/academy_bot_state')){
   const u=new URL(url),key=(u.searchParams.get('key')||'').slice(3);
   if(init.method==='POST'){if(state.has(body.key))data=[];else{state.set(body.key,{...body,value:{}});data=[body];}}
   else if(init.method==='PATCH'){state.set(key,{key,...body});data=[body];}
   else if(init.method==='DELETE'){state.delete(key);data=[];}
   else if(u.searchParams.get('key')?.startsWith('like.recovery-photo:'))data=[...state.values()];
   else data=state.has(key)?[state.get(key)]:[];
  }
  if(path.endsWith('/sendPhoto'))data={ok:true,result:{message_id:12}};
  if(path.endsWith('/recover/delivery'))data={ok:true,linked:body.delivery_event?.startsWith('review:')};
  if(path.endsWith('/assignments')||path.endsWith('/ranking')||path.endsWith('/questions'))data={items:[]};
  if(path.endsWith('/me'))return new Response(JSON.stringify(boundMode?{alias:'own'}:{error:'unlinked'}),{status:boundMode?200:401,headers:{'content-type':'application/json'}});
  if(path.endsWith('/getChatMember'))data={ok:true,result:{status:'member'}};
  if(path.endsWith('/recover/request')){
   data=body.full_name==='Bound Person'||(boundMode&&body.full_name==='')?{status:'released',login_code:'A12345',delivery_event:'request:1'}:body.full_name==='Unbound Person'?{status:'received',review_request:{request_id:rid,caller_telegram_id:String(user)}}:{status:'received'};
  }
  if(path.endsWith('/recover/review'))data=body.actor_telegram_id===String(owner)?{status:'released',login_code:'B23456',caller_telegram_id:String(user),delivery_event:'review:1'}:{status:'received'};
  return new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}});
 }));
 await import('../supabase/functions/academy-bot/index');
});
beforeEach(()=>{calls.length=0;boundMode=false;state.clear()});afterAll(()=>vi.unstubAllGlobals());
const req=(text:string,id=user,extra:any={})=>handler(new Request('https://example.invalid/webhook',{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},body:JSON.stringify({update_id:1,message:{chat:{id,type:'private'},from:{id},text,...extra}})}));
const sent=()=>calls.filter(c=>c.path.endsWith('/sendMessage')).map(c=>c.body);
const photo=async(name:string)=>{await req('/code');const prompt=sent()[0].text;calls.length=0;return req('',user,{photo:[{file_id:'photo-test'}],caption:name,message_id:7,reply_to_message:{from:{id:bot},text:prompt}});};
describe('Private recovery webhook IO',()=>{
 it('prompts via private ForceReply from either command or direct start support without retrieving code',async()=>{for(const cmd of ['/support','/start support']){calls.length=0;expect((await req(cmd)).status).toBe(200);expect(sent()[0].reply_markup.force_reply).toBe(true);expect(calls.filter(c=>c.path.endsWith('/recover/request'))).toHaveLength(0);}});
 it('verified linked member can retrieve own code with one tap',async()=>{boundMode=true;await req('/code');expect(sent()).toHaveLength(1);expect(sent()[0].chat_id).toBe(String(user));expect(sent()[0].protect_content).toBe(true);expect(sent()[0].text).toContain('A12345');expect(sent()[0].reply_markup.inline_keyboard[0][0].text).toContain('Savollarga');});
 it('generic acknowledgment is identical for unknown and pending request; owner alert stays private',async()=>{
  await photo('Unknown Person');const generic=sent()[0].text;expect(sent()).toHaveLength(1);
  calls.length=0;await photo('Unbound Person');expect(sent()[0].text).toBe(generic);expect(sent()[0].chat_id).toBe(String(user));const ownerPhoto=calls.find(c=>c.path.endsWith('/sendPhoto'))!.body;expect(ownerPhoto.chat_id).toBe(String(owner));expect(ownerPhoto.protect_content).toBe(true);expect(ownerPhoto.caption).toContain('TASDIQLAYMAN');expect(ownerPhoto.caption).not.toContain('A12345');expect(ownerPhoto.reply_markup.inline_keyboard[0][0].callback_data).toBe('r:a:'+rid+':'+user);expect(state.get('recovery-photo:'+rid).value).not.toHaveProperty('file_id');expect(calls.some(c=>c.path.endsWith('/deleteMessage')&&c.body.chat_id===String(user)&&c.body.message_id===7)).toBe(true);
 });
 it('bound code goes only to requester, protected, and delivery audited',async()=>{
  boundMode=true;await req('/support Bound Person');expect(sent()).toHaveLength(1);expect(sent()[0].chat_id).toBe(String(user));expect(sent()[0].protect_content).toBe(true);expect(sent()[0].text).toContain('A12345');expect(calls.some(c=>c.path.endsWith('/recover/delivery')&&c.body.delivered)).toBe(true);
 });
 it('owner explicit approval sends code only to original user, owner receives status not credential',async()=>{
  await req('/approve_recovery '+rid+' '+user,owner);expect(calls.some(c=>c.path.endsWith('/recover/review'))).toBe(false);
  calls.length=0;await req('/approve_recovery '+rid+' '+user+' TASDIQLAYMAN',owner);expect(sent()[0].chat_id).toBe(String(user));expect(sent()[0].text).toContain('B23456');expect(sent()[1].chat_id).toBe(String(owner));expect(sent()[1].text).not.toContain('B23456');
 });
 it('unauthorized approval is audited but sends no code or identifying result',async()=>{
  await req('/approve_recovery '+rid+' '+user+' TASDIQLAYMAN',400002);expect(calls.some(c=>c.path.endsWith('/recover/review')&&!c.body.member)).toBe(true);expect(sent()).toHaveLength(0);
 });
 it('unlinked text and unrelated photos cannot request credentials',async()=>{await req('/support Unbound Person');expect(calls.some(c=>c.path.endsWith('/recover/request'))).toBe(false);calls.length=0;await req('',user,{photo:[{file_id:'photo-test'}],caption:'Unbound Person'});expect(calls.some(c=>c.path.endsWith('/recover/request'))).toBe(false);});
 it('owner button is private and one step, other account cannot invoke review',async()=>{const cb=(actor:number,chat:number)=>handler(new Request('https://example.invalid/webhook',{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},body:JSON.stringify({update_id:12,callback_query:{id:'7',data:'r:a:'+rid+':'+user,from:{id:actor},message:{chat:{id:chat,type:'private'},message_id:8}}})}));await cb(user,user);expect(calls.some(c=>c.path.endsWith('/recover/review'))).toBe(false);await cb(owner,owner);expect(calls.some(c=>c.path.endsWith('/recover/review'))).toBe(true);expect(sent()[0].chat_id).toBe(String(user));expect(calls.some(c=>c.path.endsWith('/deleteMessage'))).toBe(true);});
 it('periodic cleanup deletes expired teacher review messages without reading photos',async()=>{
 const key='recovery-photo:'+rid;state.set(key,{key,value:{message_id:99,expires_at:1},status:'sent'});await handler(new Request('https://example.invalid/cron',{method:'POST',headers:{Authorization:'Bearer '+secret},body:'{}'}));expect(calls.some(c=>c.path.endsWith('/deleteMessage')&&c.body.chat_id===String(owner)&&c.body.message_id===99)).toBe(true);expect(state.has(key)).toBe(false);
 });
 it('ordinary group support messages cannot reach recovery',async()=>{
  await req('/support Bound Person',user,{chat:{id:group,type:'supergroup',is_forum:true},message_id:555,date:Math.floor(Date.now()/1000),is_topic_message:true,message_thread_id:26});
  expect(calls).toHaveLength(0);
 });
});
