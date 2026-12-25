import {describe,it,expect,vi} from 'vitest';
import {financeDispatch} from '../supabase/functions/academy-bot/finance';
const owner='8762959789',collector='400001',student='s-a',key='A'.repeat(22);
function setup(id:string,role:string){
 const calls:any[]=[],messages:any[]=[];let prompt:any;
 const io={id,owner,group:'-1005845083504',
 bridge:vi.fn(async(path:string,data:any)=>{calls.push({path,data});if(path==='finance/role')return {role,active:true,month:'2027-01'};if(path==='finance/access_request')return {ok:true,requested:true};if(path==='finance/student')return {student_id:student,name:'Demo Student',expected:200000,paid:0,remaining:200000,month:'2027-01'};if(path==='finance/preview')return {intent_id:key,preview:{name:'Demo Student',month:'2027-01',amount:data.amount||200000,paid:0,collector:id,base:200000,percent:15,before_discount:0,after_discount:30000,new_remaining:170000}};if(path==='finance/confirm')return {ok:true,receipt:{id:key,student_name:'Demo Student',month:'2027-01',amount:200000,paid:200000,remaining:0,status:'paid'}};if(path==='finance/history')return {items:[],more:false};if(path==='finance/report')return {totals:[],reconciliation:null};return {items:[],more:false};}),
 tg:vi.fn(async(method:string,data:any)=>{calls.push({method,data});return {status:'member',user:{id:Number(data.user_id),first_name:'Demo',is_bot:false}};}),
 send:vi.fn(async(chat:string,text:string,extra:any)=>{messages.push({chat,text,extra});return {message_id:100};}),
 getPrompt:async()=>prompt,putPrompt:async(v:any)=>{prompt=v;}};
 return {io,calls,messages};
}
const message=(text:string)=>({message:{text}});
const callback=(data:string)=>({callback_query:{id:'mock',data}});
describe('Finance private UI',()=>{
 it('collector has finance-only menu and non-finance commands cannot reach existing recovery',async()=>{
  const t=setup(collector,'collector');expect(await financeDispatch(t.io,message('/support'))).toBe(true);const p=t.messages[0];expect(p.chat).toBe(collector);expect(p.extra.protect_content).toBe(true);expect(p.text).toContain('To‘lov qabul qiluvchi');
  const actions=p.extra.reply_markup.inline_keyboard.flat().map((x:any)=>x.callback_data);expect(actions).not.toContain('f:staff');expect(actions).not.toContain('f:history:audit:0');expect(actions).not.toContain('f:bonuslist:0');expect(actions).toContain('f:list:0');
 });
 it('owner start shows finance dashboard without student linking and ordinary start stays intact',async()=>{const o=setup(owner,'owner');expect(await financeDispatch(o.io,message('/start'))).toBe(true);expect(o.messages[0].text).toContain('Egasi');expect(o.messages[0].extra.reply_markup.inline_keyboard[0][0].callback_data).toBe('f:menu');const student=setup('444444','none');expect(await financeDispatch(student.io,message('/start'))).toBe(false);});
 it('unknown student does not see finance; owner sees bonus and staff menus',async()=>{
  const guest=setup('400002','none');expect(await financeDispatch(guest.io,message('/support'))).toBe(false);expect(await financeDispatch(guest.io,message('/finance'))).toBe(true);expect(guest.messages[0].text).toContain('ruxsati yo‘q');
  const o=setup(owner,'owner');await financeDispatch(o.io,message('/finance'));const actions=o.messages[0].extra.reply_markup.inline_keyboard.flat().map((x:any)=>x.callback_data);expect(actions).toContain('f:staff');expect(actions).toContain('f:bonuslist:0');
 });
 it('full payment button only previews, explicit confirm records and sends internal receipt',async()=>{
  const t=setup(collector,'collector');await financeDispatch(t.io,callback('f:full:'+student));expect(t.calls.some(x=>x.path==='finance/confirm')).toBe(false);expect(t.messages[0].text).toContain('tasdiqlang');await financeDispatch(t.io,callback('f:confirm:'+key));expect(t.calls.some(x=>x.path==='finance/confirm')).toBe(true);expect(t.messages.at(-1).text).toContain('fiskal chek emas');
 });
 it('employee can request access without manual ID or self-grant',async()=>{const t=setup('400002','none');await financeDispatch(t.io,callback('f:access'));expect(t.calls.some(x=>x.path==='finance/access_request')).toBe(true);expect(t.messages[0].chat).toBe(owner);expect(t.messages[0].extra.reply_markup.inline_keyboard[0][0].callback_data).toBe('f:reqinvite:400002');expect(t.calls.some(x=>x.path==='finance/confirm')).toBe(false);});
 it('owner confirmation verifies exactly target Telegram member and no group-admin call',async()=>{
  const o=setup(owner,'owner');await financeDispatch(o.io,message('/finance_invite '+collector));const req=o.calls.find(x=>x.path==='finance/preview');expect(req.data).toMatchObject({actor_telegram_id:owner,target:collector,target_member:true,operation:'invite'});expect(o.calls.some(x=>x.method==='promoteChatMember')).toBe(false);
 });
});
