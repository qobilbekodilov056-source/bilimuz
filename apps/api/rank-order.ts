// Deterministic tie-breaker. Never fabricate XP or historical timestamps.
export type AcademicRankPeer={id:string;xp:number;avg_test:number|null;avg_homework:number|null;att_pct:number|null;lot:string};
function descending(a:number|null,b:number|null){return (b??-1)-(a??-1);}
export function compareAcademicRank(a:AcademicRankPeer,b:AcademicRankPeer){
 return b.xp-a.xp||descending(a.avg_test,b.avg_test)||descending(a.avg_homework,b.avg_homework)||descending(a.att_pct,b.att_pct)||a.lot.localeCompare(b.lot)||a.id.localeCompare(b.id);
}
