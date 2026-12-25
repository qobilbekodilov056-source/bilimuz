import {describe,it,expect} from "vitest";
import {protectedForumMessage} from "../supabase/functions/academy-bot/logic";
const c={group:"-1001234567890",openTopic:99,owner:"111",bot:"222",activateAt:1000},time=1100;
const base={chat:{id:-1001234567890,type:"supergroup",is_forum:true},message_id:456,date:1100,from:{id:333},is_topic_message:true,message_thread_id:72};
const decision=(m:Record<string,unknown>)=>protectedForumMessage({message:{...base,...m}},c,time);
describe("Academy topic moderation",()=>{
 it.each(["text","animation","audio","document","paid_media","photo","sticker","story","video","video_note","voice","contact","dice","game","poll","venue","location","checklist","invoice","giveaway","giveaway_winners"] as const)("deletes ordinary member %s only in protected forum",key=>expect(decision({[key]:{}})).toBe(456));
 it("never deletes messages in chat topic or callbacks",()=>{
  expect(decision({message_thread_id:99,text:"hello"})).toBeNull();
  expect(protectedForumMessage({callback_query:{message:base}},c,time)).toBeNull();
  expect(protectedForumMessage({edited_message:{...base,text:"old"}},c,time)).toBeNull();
 });
 it("protects General despite a thread-ID collision",()=>expect(decision({is_topic_message:false,message_thread_id:99,text:"hello"})).toBe(456));
 it("only permits the owner, explicit bot, and anonymous group administrator",()=>{
  expect(decision({from:{id:111},text:"owner"})).toBeNull();
  expect(decision({from:{id:222,is_bot:true},text:"bot"})).toBeNull();
  expect(decision({sender_chat:{id:-1001234567890},from:{id:999},text:"anonymous admin"})).toBeNull();
  expect(decision({sender_chat:{id:-1008765432100},from:{id:111},text:"outside channel"})).toBe(456);
  expect(decision({from:{id:999,is_bot:true},text:"other bot"})).toBe(456);
 });
 it("ignores private/other groups and service messages",()=>{
  expect(decision({chat:{id:333,type:"private"},text:"private"})).toBeNull();
  expect(decision({chat:{id:-1009876543210,type:"supergroup",is_forum:true},text:"other"})).toBeNull();
  expect(decision({chat:{id:-1001234567890,type:"supergroup",is_forum:false},text:"not forum"})).toBeNull();
  expect(decision({forum_topic_created:{name:"topic"}})).toBeNull();
  expect(decision({new_chat_members:[{id:999}]})).toBeNull();
  expect(decision({is_automatic_forward:true,sender_chat:{id:-1008765432100},text:"linked channel auto-forward"})).toBeNull();
 });
 it("never moderates prior, stale, malformed, or future updates",()=>{
  expect(decision({date:999,text:"prior"})).toBeNull();
  expect(protectedForumMessage({message:{...base,date:1000,text:"stale"}},c,1400)).toBeNull();
  expect(decision({date:1200,text:"future"})).toBeNull();
  expect(decision({message_id:0,text:"invalid"})).toBeNull();
  expect(decision({from:undefined,text:"no sender"})).toBeNull();
  expect(protectedForumMessage({message:{...base,text:"disabled"}},{...c,openTopic:0},time)).toBeNull();
 });
});
