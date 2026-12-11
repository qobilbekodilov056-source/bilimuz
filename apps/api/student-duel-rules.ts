export const DUEL_QUESTION_COUNT = 10;
export const DUEL_DURATION_MS = 300_000;

export type DuelPerformance = { correct: number; elapsedMs: number };
export type DuelOutcome = "left" | "right" | "draw";

// Both timestamps must come from the server, never the submitted client body.
export function duelPerformance(correct: number, startedAt: number, submittedAt: number): DuelPerformance {
  if (!Number.isInteger(correct) || correct < 0 || correct > DUEL_QUESTION_COUNT ||
      !Number.isSafeInteger(startedAt) || !Number.isSafeInteger(submittedAt) ||
      submittedAt < startedAt || submittedAt - startedAt > DUEL_DURATION_MS) {
    throw new Error("Invalid or expired duel result");
  }
  return { correct, elapsedMs: submittedAt - startedAt };
}

export function duelOutcome(left: DuelPerformance, right: DuelPerformance): DuelOutcome {
  for (const p of [left, right]) duelPerformance(p.correct, 0, p.elapsedMs);
  if (left.correct !== right.correct) return left.correct > right.correct ? "left" : "right";
  // A zero-correct round cannot award a competitive title for clicking faster.
  if (left.correct === 0 || left.elapsedMs === right.elapsedMs) return "draw";
  return left.elapsedMs < right.elapsedMs ? "left" : "right";
}

export type DuelPeer = { id: string; xp: number };
export type OfficialDuel = { leftId: string; rightId: string; xp: number; outcome: DuelOutcome };

// Only one official completed result per unordered pair and XP snapshot is used.
// A complete round robin is required before resolving groups of 3 or more.
// Pending or still-tied participants share the first slot of their occupied range.
export function duelStandings<T extends DuelPeer>(peers: readonly T[], official: readonly OfficialDuel[]) {
  if (new Set(peers.map(p => p.id)).size !== peers.length) throw new Error("Duplicate peer");
  const sorted = [...peers].sort((a,b) => b.xp-a.xp || a.id.localeCompare(b.id));
  const result: Array<T & { rank: number; rankEnd: number; pending: boolean; champion: boolean }> = [];
  for (let start=0; start<sorted.length;) {
    let end=start+1;
    while (end<sorted.length && sorted[end].xp===sorted[start].xp) end++;
    const group=sorted.slice(start,end);
    const ids=new Set(group.map(p=>p.id));
    const points=new Map(group.map(p=>[p.id,0]));
    const seen=new Set<string>();
    for (const match of official) {
      if (match.xp!==group[0].xp || match.leftId===match.rightId || !ids.has(match.leftId) || !ids.has(match.rightId)) continue;
      const key=JSON.stringify([match.leftId,match.rightId].sort());
      if (seen.has(key)) throw new Error("Duplicate official duel");
      seen.add(key);
      if (match.outcome==="draw") {
        points.set(match.leftId,points.get(match.leftId)!+1);
        points.set(match.rightId,points.get(match.rightId)!+1);
      } else {
        const winner=match.outcome==="left" ? match.leftId : match.rightId;
        points.set(winner,points.get(winner)!+3);
      }
    }
    const complete=seen.size===group.length*(group.length-1)/2;
    if (complete) group.sort((a,b)=>points.get(b.id)!-points.get(a.id)! || a.id.localeCompare(b.id));
    for (let i=0; i<group.length;) {
      let j=i+1;
      while(j<group.length && (!complete || points.get(group[j].id)===points.get(group[i].id))) j++;
      for(const peer of group.slice(i,j)) {
        result.push({...peer,rank:start+i+1,rankEnd:start+j,pending:j-i>1,champion:start+i===0 && j-i===1 && peer.xp>0});
      }
      i=j;
    }
    start=end;
  }
  return result;
}
