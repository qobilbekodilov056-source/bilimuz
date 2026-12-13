import {expect,it} from "vitest";
import {rankProgress,rankTiers,orderedPositions,rankMovement,rankIconKey,tierDivisionXp} from "../apps/web/src/ranked-presentation";
it("preserves all XP tier boundaries and fills divisions with exact integer progress",()=>{
 expect(rankTiers.map(t=>t.start)).toEqual([0,100,250,500,1000,2000,3500,5000]);
 expect(rankProgress(0)).toMatchObject({label:"Bronze I",percent:0,remaining:34});
 expect(rankProgress(34)).toMatchObject({label:"Bronze II",percent:0});
 expect(rankProgress(66)).toMatchObject({label:"Bronze II",percent:96,remaining:1});
 expect(rankProgress(67)).toMatchObject({label:"Bronze III",percent:0});
 expect(rankProgress(100)).toMatchObject({label:"Silver I",percent:0});
 expect(rankProgress(250)).toMatchObject({label:"Gold I",percent:0});
 expect(rankProgress(5000)).toMatchObject({label:"Unreal",percent:100,remaining:0});
 expect(rankProgress(-10)).toMatchObject({label:"Bronze I",percent:0});
 for(let n=0;n<6000;n++){const p=rankProgress(n);expect(p.percent>=0&&p.percent<=100).toBe(true);}
});
it("uses each official display position, including tied and zero XP",()=>{
 const a=[{id:"a",xp:263,rank:1,rankEnd:2,pending:true},{id:"b",xp:263,rank:1,rankEnd:2,pending:true},{id:"c",xp:0,rank:3}];
 expect(orderedPositions(a).map(r=>[r.id,r.position,r.rank])).toEqual([["a",1,1],["b",2,1],["c",3,3]]);
 expect(orderedPositions([{...a[1],position:2},{...a[0],position:1}]).map(r=>r.id)).toEqual(["a","b"]);
 expect(rankMovement(null,{xp:34,position:1})).toBeNull();
 expect(rankMovement({xp:33,position:3},{xp:34,position:2})).toEqual({delta:1,places:1,promotion:1});
 expect(rankMovement({xp:34,position:2},{xp:33,position:3})).toEqual({delta:-1,places:-1,promotion:-1});
});

it("maps all eighteen tiers and divisions to stable supplied asset keys",()=>{
 const keys=rankTiers.flatMap((_,i)=>tierDivisionXp(i).map(rankIconKey));
 expect(keys).toEqual(["bronze-i","bronze-ii","bronze-iii","silver-i","silver-ii","silver-iii","gold-i","gold-ii","gold-iii","platinum-i","platinum-ii","platinum-iii","diamond-i","diamond-ii","diamond-iii","elite","champion","unreal"]);
 expect(new Set(keys).size).toBe(18);
 expect(rankIconKey(334)).toBe("gold-ii");
});
