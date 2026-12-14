import {describe,it,expect} from "vitest";
import {passSeason,passProgress,PASS_TIERS} from "../apps/api/bilim-pass-progress";
const start=1800000000;
const season=passSeason(start);
const event=(sourceId,xp,earnedAt=start)=>({source:"test",sourceId,xp,earnedAt});
describe("Bilim Pass progression",()=>{
  it("has exactly 30 days, excludes out-of-window and future events",()=>{
    expect(season.endsAt-start).toBe(30*86400);
    expect(passProgress(season,[event("before",999,start-1),event("first",100),event("future",999,start+1),event("end",999,season.endsAt)],start)).toMatchObject({status:"active",tier:1,xp:100,xpRemaining:100});
    expect(passProgress(season,[],start-1).status).toBe("scheduled");
    expect(passProgress(season,[event("last",100,season.endsAt-1),event("end",100,season.endsAt)],season.endsAt)).toMatchObject({status:"ended",xp:100,tier:1});
  });
  it("counts each source event only once and rejects conflicts",()=>{
    const a=event("one",75);
    expect(passProgress(season,[a,a,{...a,source:"homework"}],start)).toMatchObject({xp:150,tier:1,xpRemaining:50,earnedTiers:[1]});
    expect(()=>passProgress(season,[a,{...a,xp:100}],start)).toThrow("Conflicting evidence");
  });
  it("handles tier boundaries and caps tiers, not recorded evidence",()=>{
    expect(passProgress(season,[event("a",99)],start)).toMatchObject({tier:0,xpRemaining:1,earnedTiers:[]});
    expect(passProgress(season,[event("b",1200)],start)).toMatchObject({tier:12,nextTierXp:1300});
    const result=passProgress(season,[event("c",4500)],start);
    expect(result).toMatchObject({xp:4500,tier:PASS_TIERS,nextTierXp:null,xpRemaining:0});
    expect(result.earnedTiers).toEqual(Array.from({length:30},(_,i)=>i+1));
  });
  it("rejects malformed values and invalid periods",()=>{
    for(const xp of [-1,1.5,NaN,Infinity])expect(()=>passProgress(season,[event("bad",xp)],start)).toThrow();
    expect(()=>passProgress({...season,endsAt:season.endsAt+1},[],start)).toThrow();
    expect(()=>passProgress(season,[event("",100)],start)).toThrow();
    expect(()=>passSeason(-1)).toThrow();
  });
});
