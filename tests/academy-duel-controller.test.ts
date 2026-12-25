import {describe,it,expect,vi} from 'vitest';
import {duelOwner,duelCallback,duelClock} from '../supabase/functions/academy-bot/duel-controller';
import {fresh} from '../supabase/functions/academy-bot/duel';
const questions=Array.from({length:5},(_,i)=>({title:'Test Savol '+i,correct:['a'],options:[{id:'a',text:'A'},{id:'b',text:'B'}]}));
function fixture(available=10){
 let state=fresh(),lease:string|null=null;const calls:any[]=[];const group='-1005845083504',owner='8762959789';
 const io={group,owner,rankCache:async()=>[],rpc:async(name:string,d:any)=>{
  if(name.endsWith('acquire')){if(lease)return [];lease=d.p_token;return [{state:structuredClone(state)}];}
  if(lease!==d.p_token)return false;state=structuredClone(d.p_state);if(name.endsWith('release'))lease=null;return true;
 },bridge:async(name:string,d:any)=>{calls.push({name,d});if(name.endsWith('availability'))return {available};if(name.endsWith('profile'))return {name:'Test '+d.telegram_id,alias:'test'};if(name.endsWith('start'))return {questions};if(name.endsWith('settle'))return {outcome:'left',left:{correct:5,xp:10},right:{correct:0,xp:0}};throw Error('unexpected');},
 tg:async(name:string,d:any)=>{calls.push({name,d});if(name==='createForumTopic')return {message_thread_id:123};if(name==='sendMessage')return {message_id:456};if(name==='getChatMember')return {status:'member'};return true;},
 send:async(id:string,text:string)=>{calls.push({name:'private',id,text});}};
 const cb=(id:string,data:string,topic=123)=>duelCallback(io,{id:'cb',data,from:{id},message:{chat:{id:group},message_thread_id:topic,message_id:456}});
 return {io,state:()=>state,calls,cb,group,owner};
}
describe('Duel Telegram integration using isolated mocked transport',()=>{
 it('owner creates one topic, one pinned post, repeated setup never duplicates',async()=>{const f=fixture();expect(await duelOwner(f.io,'123','/duel_setup')).toBe(false);expect(await duelOwner(f.io,f.owner,'/duel_setup')).toBe(true);expect(await duelOwner(f.io,f.owner,'/duel_setup')).toBe(true);expect(f.calls.filter(x=>x.name==='createForumTopic')).toHaveLength(1);expect(f.calls.filter(x=>x.name==='sendMessage')).toHaveLength(1);expect(f.state().available).toBe(10);});
 it('does not offer or accept a duel while approved question bank is empty',async()=>{const f=fixture(0);await duelOwner(f.io,f.owner,'/duel_setup');await f.cb('100','d:j:5');expect(f.state().queue).toEqual([]);expect(f.calls.some(x=>x.name==='duel/profile')).toBe(false);expect(JSON.stringify(f.calls.find(x=>x.name==='sendMessage').d.reply_markup)).not.toContain('d:j:5');});
 it('rejects wrong topics; joins, prepares, answers, advances and settles linked pupils exactly once; no separate XP',async()=>{
  const f=fixture();await duelOwner(f.io,f.owner,'/duel_setup');await f.cb('100','d:j:5',999);expect(f.state().queue).toEqual([]);
  await f.cb('100','d:j:5');await f.cb('101','d:j:5');await f.cb('102','d:j:5');const m=f.state().game!.id.replaceAll('-','');await f.cb('100','d:r:'+m);await f.cb('101','d:r:'+m);
  expect(f.state().game!.phase).toBe('question');for(let i=0;i<5;i++){await f.cb('102','d:a:'+m+':'+i+':0');await f.cb('100','d:a:'+m+':'+i+':0');await f.cb('101','d:a:'+m+':'+i+':1');}
  expect(f.calls.filter(x=>x.name==='duel/start')).toHaveLength(1);expect(f.calls.filter(x=>x.name==='duel/settle')).toHaveLength(1);expect(f.state().game).toBeUndefined();expect(f.state().queue.map(x=>x.id)).toEqual(['102']);expect(f.state().last).toContain('+10 XP');expect(f.calls.filter(x=>x.name==='private'&&x.id==='101')).toHaveLength(1);await duelClock(f.io);expect(f.calls.filter(x=>x.name==='duel/settle')).toHaveLength(1);
 });
 it('lease prevents two joined updates from activating simultaneous matches',async()=>{const f=fixture();await duelOwner(f.io,f.owner,'/duel_setup');await Promise.all([f.cb('100','d:j:5'),f.cb('101','d:j:5')]);await f.cb('100','d:j:5');await f.cb('101','d:j:5');expect(f.state().game?.players.map(x=>x.id).sort()).toEqual(['100','101']);expect(f.state().queue).toEqual([]);});
});
