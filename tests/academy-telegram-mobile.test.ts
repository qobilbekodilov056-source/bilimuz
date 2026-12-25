import {describe,it,expect} from 'vitest';
import {ACADEMY_LINK_PATH,academyLinkMode,cabinetEntryPath,safeBotLink} from '../apps/web/src/academy-link-flow';
import {quizTopicUrl,answerData,parseAnswer} from '../supabase/functions/academy-bot/logic';

describe('Academy Telegram mobile one-time pairing',()=>{
 it('preserves only the intended pairing route through login',()=>{
  const p=new URLSearchParams('academy=link&next=https://evil.invalid/');
  expect(academyLinkMode(p)).toBe(true);
  expect(cabinetEntryPath(p)).toBe(ACADEMY_LINK_PATH);
  expect(cabinetEntryPath(new URLSearchParams('academy=other'))).toBe('/student');
 });
 it('keeps the existing assignment and battle destinations',()=>{
  expect(cabinetEntryPath(new URLSearchParams('tab=hw&assignment=lesson%2F1'))).toBe('/student?tab=hw&assignment=lesson%2F1');
  expect(cabinetEntryPath(new URLSearchParams('academy=link'),'battle_01')).toBe('/student?battle=battle_01');
  expect(cabinetEntryPath(new URLSearchParams(), 'https://evil.invalid/')).toBe('/student');
 });
 it('accepts only valid secure bot deep links; rejects other origins, credentials and query injection',()=>{
  const token='a'.repeat(32);
  expect(safeBotLink('https://t.me/BilimUZAcademyBot?start=link_'+token,'link')).toBe('https://t.me/BilimUZAcademyBot?start=link_'+token);
  expect(safeBotLink('https://t.me/BilimUZAcademyBot?start=quiz','quiz')).toBe('https://t.me/BilimUZAcademyBot?start=quiz');
  for(const u of ['https://t.me.evil.invalid/BilimUZAcademyBot?start=link_'+token,'https://t.me@evil.invalid/BilimUZAcademyBot?start=link_'+token,'http://t.me/BilimUZAcademyBot?start=link_'+token,'https://t.me/BilimUZAcademyBot?start=link_'+token+'&next=bad','https://t.me/BilimUZAcademyBot?start=link_short',null])expect(safeBotLink(u,'link')).toBeNull();
 });
 it('links directly back to configured forum topic and keeps callback identity format',()=>{
  expect(quizTopicUrl('-1005845083504',75)).toBe('https://t.me/c/5845083504/75');
  expect(quizTopicUrl('-123',75)).toBeNull();
  expect(quizTopicUrl('-1005845083504',0)).toBeNull();
  expect(quizTopicUrl('-1005845083504',75.5)).toBeNull();
  const callback=answerData('2026-12-25',0,'daily','option-a');
  expect(parseAnswer(callback)).toEqual({day:'2026-12-25',slot:0,phase:'daily',option_id:'option-a'});
 });
});
