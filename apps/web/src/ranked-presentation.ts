// BilimUZ rank presentation: preserve lifetime XP and the existing tier thresholds.
export const rankTiers=[
 {name:"Bronze",start:0,color:"#e4a477",shade:"#713a27",light:"#ffe0bb"},
 {name:"Silver",start:100,color:"#c0d5ee",shade:"#475f89",light:"#ffffff"},
 {name:"Gold",start:250,color:"#ffcf54",shade:"#916013",light:"#fff6b3"},
 {name:"Platinum",start:500,color:"#60f1ce",shade:"#167e85",light:"#dcfff5"},
 {name:"Diamond",start:1000,color:"#79c9ff",shade:"#3053bb",light:"#e7faff"},
 {name:"Elite",start:2000,color:"#a8ee75",shade:"#3e803f",light:"#edffcc"},
 {name:"Champion",start:3500,color:"#ff785d",shade:"#a02659",light:"#ffe0ba"},
 {name:"Unreal",start:5000,color:"#d2a1ff",shade:"#5730c7",light:"#f6e7ff"},
] as const;
export function rankProgress(value:number){
 const xp=Number.isFinite(value)?Math.max(0,Math.floor(value)):0;
 let index=0;
 while(index+1<rankTiers.length&&xp>=rankTiers[index+1].start)index++;
 const tier=rankTiers[index],next=rankTiers[index+1];
 // Split the first five ranks into three divisions, without moving tier thresholds.
 const count=index<5?3:1;
 const width=next?next.start-tier.start:0;
 let division=1;
 while(division<count&&xp>=tier.start+Math.ceil(width*division/count))division++;
 const lower=tier.start+Math.ceil(width*(division-1)/count);
 const upper=next?tier.start+Math.ceil(width*division/count):null;
 const percent=upper===null?100:Math.floor((xp-lower)*100/(upper-lower));
 const roman=["I","II","III"][division-1];
 const label=tier.name+(count===3?" "+roman:"");
 const nextLabel=!next?null:division<count?tier.name+" "+["I","II","III"][division]:next.name+(index+1<5?" I":"");
 return {...tier,index,division,count,label,lower,upper,percent,nextLabel,remaining:upper===null?0:upper-xp};
}
export type RankedPosition={id:string;xp:number;rank:number;rankEnd?:number;position?:number;pending?:boolean};
export function orderedPositions<T extends RankedPosition>(rows:readonly T[]){
 // The server's position is authoritative. Legacy responses already arrive in official order.
 return rows.map((row,i)=>({...row,position:row.position??i+1})).sort((a,b)=>a.position-b.position);
}
export function rankMovement(previous:{xp:number;position:number}|null,current:{xp:number;position:number}){
 if(!previous)return null;
 const delta=current.xp-previous.xp,places=previous.position-current.position;
 const before=rankProgress(previous.xp),after=rankProgress(current.xp);
 const oldLevel=before.index*3+before.division,newLevel=after.index*3+after.division;
 if(!delta&&!places)return null;
 return {delta,places,promotion:Math.sign(newLevel-oldLevel)};
}

export function rankIconKey(xp:number):string {
 const r=rankProgress(xp);
 return r.label.toLowerCase().replace(/ /g,"-");
}
export function tierDivisionXp(index:number):number[]{
 const t=rankTiers[index],next=rankTiers[index+1];
 if(!t)return [];
 if(index>=5||!next)return [t.start];
 return [0,1,2].map(i=>t.start+Math.ceil((next.start-t.start)*i/3));
}
