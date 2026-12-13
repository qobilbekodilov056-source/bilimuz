import {it,expect} from "vitest";
import {compareAcademicRank} from "../apps/api/rank-order";
it("orders XP, knowledge, graded work, attendance, then a stable lot",()=>{
 const base={id:"a",xp:263,avg_test:90,avg_homework:80,att_pct:95,lot:"b"};
 const better=(patch)=>({...base,id:"b",...patch});
 for(const p of [{xp:264,avg_test:0},{avg_test:91,avg_homework:0},{avg_homework:81,att_pct:0},{att_pct:96,lot:"z"},{lot:"a"}])expect(compareAcademicRank(better(p),base)).toBeLessThan(0);
 expect(compareAcademicRank(better({avg_test:null}),base)).toBeGreaterThan(0);
 expect(compareAcademicRank(better({avg_homework:null}),base)).toBeGreaterThan(0);
 const rows=[base,better({lot:"a"}),{...base,id:"c",lot:"c"}];
 expect([...rows].sort(compareAcademicRank).map(p=>p.id)).toEqual([...rows].reverse().sort(compareAcademicRank).map(p=>p.id));
});
