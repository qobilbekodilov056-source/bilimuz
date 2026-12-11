import { describe, expect, it } from "vitest";
import { duelPerformance as p, duelOutcome as o, duelStandings as s, type OfficialDuel } from "../apps/api/student-duel-rules";
describe("Bilim Duel: score, server timing and reserved rank slots",()=>{
  it("prioritizes correct answers over completion time",()=>expect(o(p(9,0,180000),p(8,0,60000))).toBe("left"));
  it("uses completion time only for equal correct counts",()=>expect(o(p(9,0,180000),p(9,0,60000))).toBe("right"));
  it("draws on identical performance",()=>expect(o(p(9,0,60000),p(9,0,60000))).toBe("draw"));
  it("never awards a winner for zero correct answers",()=>expect(o(p(0,0,60000),p(0,0,10000))).toBe("draw"));
  it("rejects out-of-range answers and invalid or expired times",()=>{
    expect(()=>p(11,0,10)).toThrow(); expect(()=>p(9,0,300001)).toThrow(); expect(()=>p(9,10,9)).toThrow();
  });
  const peers=[{id:"a",xp:850},{id:"b",xp:850},{id:"c",xp:800}];
  it("reserves the first and second positions without promoting third",()=>{
    expect(s(peers,[]).map(x=>[x.rank,x.rankEnd,x.champion])).toEqual([[1,2,false],[1,2,false],[3,3,false]]);
  });
  it("resolves exact rank slots and at most one champion",()=>{
    expect(s(peers,[{leftId:"a",rightId:"b",xp:850,outcome:"right"}]).map(x=>[x.id,x.rank,x.champion])).toEqual([["b",1,true],["a",2,false],["c",3,false]]);
  });
  const three=["a","b","c"].map(id=>({id,xp:850}));
  it("does not rank an unfinished three-way tournament",()=>{
    expect(s(three,[{leftId:"a",rightId:"b",xp:850,outcome:"left"}]).every(x=>x.pending&&!x.champion)).toBe(true);
  });
  it("resolves a complete three-way tournament",()=>{
    const matches:OfficialDuel[]=[{leftId:"a",rightId:"b",xp:850,outcome:"left"},{leftId:"a",rightId:"c",xp:850,outcome:"left"},{leftId:"b",rightId:"c",xp:850,outcome:"left"}];
    expect(s(three,matches).map(x=>x.rank)).toEqual([1,2,3]);
  });
  it("ignores results from a different XP snapshot",()=>{
    expect(s([{id:"a",xp:851},{id:"b",xp:851}],[{leftId:"a",rightId:"b",xp:850,outcome:"left"}]).every(x=>x.pending)).toBe(true);
  });
  it("rejects duplicated official pair results",()=>{
    const match:OfficialDuel={leftId:"a",rightId:"b",xp:850,outcome:"left"};
    expect(()=>s(peers,[match,match])).toThrow();
  });
});
