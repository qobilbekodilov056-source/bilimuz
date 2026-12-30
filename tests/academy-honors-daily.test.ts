import {describe,it,expect} from 'vitest';
import {renderHonors} from '../supabase/functions/academy-bot/honors';
describe('daily honors',()=>{
 it('shows daily activity instead of general ranking',()=>{
  const text=renderHonors([{rank:1,name:'Test Student',xp:35}],'2026-12-30','19:00',true);
  expect(text).toContain('35 XP');expect(text).toContain('00:00–19:00');expect(text).not.toContain('umumiy reyting natijasi');
 });
 it('empty day has no fabricated winners',()=>{
  const text=renderHonors([],'2026-12-30','19:00',true);
  expect(text).toContain('XP to‘plagan o‘quvchilar yo‘q');expect(text).not.toContain('🥇');
 });
});