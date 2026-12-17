import type { Ctx } from "./types";
import { digest, rows } from "./core";
import { studentXp, homeworkGradeBonus } from "./student-progress";
import { compareAcademicRank } from "./rank-order";
import { duelStandings, type OfficialDuel, type DuelOutcome } from "./student-duel-rules";

export async function groupProgress(c:Ctx,st:{id:string;tenant_id:string;group_id:string|null},allGroups=false) {
  const peers = await rows(
    c.env.DB,
    `SELECT s.id,s.name,COALESCE(s.note,'') note,s.group_id,g.name group_name,CASE WHEN p.share_group=1 THEN p.version ELSE NULL END photo_version
     FROM students s LEFT JOIN groups g ON g.tenant_id=s.tenant_id AND g.id=s.group_id LEFT JOIN student_profile_photos p ON p.tenant_id=s.tenant_id AND p.student_id=s.id
     WHERE s.tenant_id=? AND s.status='active' AND (?=1 OR s.group_id IS ?)`,
    st.tenant_id,
    allGroups?1:0,
    st.group_id,
  );

  if (!peers.length) return [];
  // Aggregate only active students actually present on this board. One JSON bind avoids D1 parameter limits.
  const peerIds=JSON.stringify(peers.map(p=>p.id));

  const attStats = await rows(
    c.env.DB,
    `SELECT student_id,
      COUNT(*) total_days,
      SUM(CASE WHEN status IN ('present','late') THEN 1 ELSE 0 END) good_days
     FROM attendance_records
     WHERE tenant_id=? AND student_id IN (SELECT value FROM json_each(?))
     GROUP BY student_id`,
    st.tenant_id,peerIds,
  );
  const attMap = new Map<string, { total: number; good: number }>();
  for (const r of attStats) {
    attMap.set(r.student_id, { total: Number(r.total_days || 0), good: Number(r.good_days || 0) });
  }

  const testStats = await rows(
    c.env.DB,
    `SELECT student_id,
      COUNT(*) tests_taken,
      ROUND(AVG(percentage), 1) avg_pct
     FROM attempts WHERE tenant_id=? AND status='submitted' AND student_id IN (SELECT value FROM json_each(?))
     GROUP BY student_id`,
    st.tenant_id,peerIds,
  );
  const testMap = new Map<string, { taken: number; avg: number }>();
  for (const r of testStats) {
    testMap.set(r.student_id, { taken: Number(r.tests_taken || 0), avg: Number(r.avg_pct || 0) });
  }

  const practiceStats = await rows(c.env.DB, `SELECT student_id,COUNT(*) taken,COALESCE(SUM(percentage),0) pct_sum,COALESCE(SUM(10+ROUND(percentage*0.5)),0) bonus FROM student_practice_results WHERE tenant_id=? AND student_id IN (SELECT value FROM json_each(?)) GROUP BY student_id`,st.tenant_id,peerIds);
  const practiceMap = new Map(practiceStats.map(r=>[r.student_id,{taken:Number(r.taken),sum:Number(r.pct_sum),bonus:Number(r.bonus)}]));

  const hwStats = await rows(
    c.env.DB,
    `SELECT s.student_id, COUNT(*) hw_done, ${homeworkGradeBonus} grade_bonus,
       AVG(CASE WHEN s.status='graded' AND s.score IS NOT NULL AND a.max_score>0 THEN 100.0*MIN(1.0,MAX(0.0,s.score*1.0/a.max_score)) END) avg_homework
     FROM assignment_submissions s JOIN assignments a ON a.id=s.assignment_id AND a.tenant_id=s.tenant_id
     WHERE s.tenant_id=? AND s.student_id IN (SELECT value FROM json_each(?))
     GROUP BY s.student_id`,
    st.tenant_id,peerIds,
  );
  const hwMap = new Map<string, {done:number; bonus:number; avg:number|null}>();
  for (const r of hwStats) {
    hwMap.set(r.student_id, {done:Number(r.hw_done || 0),bonus:Number(r.grade_bonus || 0),avg:r.avg_homework==null?null:Number(r.avg_homework)});
  }

  const cosMap = new Map<string, { banner: string; frame: string; avatar: string; title: string }>();
  try {
    const cosRows = await rows(
      c.env.DB,
      `SELECT sc.student_id, sc.equipped_banner, sc.equipped_frame, sc.equipped_avatar, sc.equipped_title
       FROM student_cosmetics sc
       JOIN students s ON s.id = sc.student_id AND s.tenant_id=sc.tenant_id
       WHERE sc.tenant_id=? AND sc.student_id IN (SELECT value FROM json_each(?))`,
      st.tenant_id,peerIds,
    );
    for (const r of cosRows) {
      cosMap.set(r.student_id, {
        banner: r.equipped_banner || "default_navy",
        frame: r.equipped_frame || "none",
        avatar: r.equipped_avatar || "initials",
        title: r.equipped_title || "",
      });
    }
  } catch { /* Optional cosmetic decorations unavailable; keep default peer display. */ }

  const adjustments=await rows(c.env.DB,"SELECT student_id,SUM(points) points FROM lesson_points WHERE tenant_id=? AND revoked_at IS NULL AND student_id IN (SELECT value FROM json_each(?)) GROUP BY student_id",st.tenant_id,peerIds);
  const manual=new Map(adjustments.map(r=>[r.student_id,Number(r.points)]));
  const games=await rows(c.env.DB,"SELECT student_id,SUM(xp) xp FROM game_reward_ledger WHERE tenant_id=? AND student_id IN (SELECT value FROM json_each(?)) GROUP BY student_id",st.tenant_id,peerIds);
  const gameXp=new Map(games.map(r=>[r.student_id,Number(r.xp)]));
  const duelRewards=await rows(c.env.DB,"SELECT student_id,SUM(xp) xp FROM duel_reward_ledger WHERE tenant_id=? AND student_id IN (SELECT value FROM json_each(?)) GROUP BY student_id",st.tenant_id,peerIds);
  const duelXp=new Map(duelRewards.map(r=>[r.student_id,Number(r.xp)]));
  const battleRewards=await rows(c.env.DB,"SELECT m.student_id,SUM(m.reward_xp) xp FROM team_battle_members m JOIN team_battles b ON b.tenant_id=m.tenant_id AND b.id=m.battle_id WHERE m.tenant_id=? AND b.status='completed' AND m.student_id IN (SELECT value FROM json_each(?)) GROUP BY m.student_id",st.tenant_id,peerIds);
  for(const r of battleRewards)duelXp.set(r.student_id,(duelXp.get(r.student_id)||0)+Number(r.xp));
  return peers.map((p: any) => {
      const a = attMap.get(p.id) || { total: 0, good: 0 };
      const t = testMap.get(p.id) || { taken: 0, avg: 0 };
      const hw = hwMap.get(p.id) || {done:0,bonus:0,avg:null};
      const attPct = a.total ? Math.round((a.good / a.total) * 100) : 0;
      const practice = practiceMap.get(p.id) || {taken:0,sum:0,bonus:0};
      const totalTests = t.taken + practice.taken;
      const avgAll = totalTests ? Math.round((t.avg * t.taken + practice.sum) / totalTests * 10) / 10 : null;
      const manual_xp=manual.get(p.id)||0;
      const game_xp=gameXp.get(p.id)||0;
      const duel_xp=duelXp.get(p.id)||0;
      const xp = studentXp(t.avg,t.taken,attPct,hw.done,hw.bonus,practice.bonus,manual_xp+game_xp+duel_xp);
      return {
        id: p.id,
        name: p.name,
        note: p.note,
        is_me: p.id === st.id,
        avg_test: avgAll,
        tests_taken: totalTests,
        att_pct: a.total ? attPct : null,
        hw_done: hw.done, avg_homework:hw.avg,
        xp, manual_xp, game_xp, duel_xp, group_id:p.group_id, group_name:p.group_name, photo_version:p.photo_version,
        cosmetics: cosMap.get(p.id) || { banner: "default_navy", frame: "none", avatar: "initials", title: "" },
      };
    });


}
type Progress = Awaited<ReturnType<typeof groupProgress>>[number];
export type LadderRow = Progress & {rank:number;rankEnd:number;pending:boolean;champion:boolean;stage_key:string|null;played_ids:string[];duel_pending:boolean;position:number};
type Completed = {stage_key:string;left_id:string;right_id:string;xp:number;outcome:DuelOutcome};
export async function groupLadder(c:Ctx,st:{id:string;tenant_id:string;group_id:string|null},allGroups=false):Promise<LadderRow[]> {
  const peers=await groupProgress(c,st,allGroups);
  const lots=new Map(await Promise.all(peers.map(async p=>[String(p.id),await digest(JSON.stringify(["bilimuz-rank-lot-v1",st.tenant_id,p.id]))] as const)));
  const compare=(a:Progress,b:Progress)=>compareAcademicRank({...a,id:String(a.id),lot:lots.get(String(a.id))!},{...b,id:String(b.id),lot:lots.get(String(b.id))!});
  const sorted=peers.sort(compare);
  const completed=!allGroups&&st.group_id ? await rows<Completed>(c.env.DB,"SELECT stage_key,left_id,right_id,xp,outcome FROM student_duels WHERE tenant_id=? AND group_id=? AND status='completed' AND stage_key NOT LIKE 'friendly:%'",st.tenant_id,st.group_id) : [];
  const byStage=new Map<string,Completed[]>();
  for(const match of completed){const list=byStage.get(match.stage_key)||[];list.push(match);byStage.set(match.stage_key,list);}
  const result:LadderRow[]=[];
  async function stage(group:Progress[], offset:number, parent:string, depth:number):Promise<void>{
    if(group.length===1){
      result.push({...group[0],rank:offset+1,rankEnd:offset+1,position:offset+1,pending:false,duel_pending:false,champion:offset===0&&group[0].xp>0,stage_key:null,played_ids:[]});
      return;
    }
    // Bind official results to this cohort and its activity snapshot, not the XP number alone.
    const ordered=[...group].sort((a,b)=>String(a.id).localeCompare(String(b.id)));
    const key=await digest(JSON.stringify([st.tenant_id,st.group_id,parent,ordered.map(p=>[p.id,p.xp,p.avg_test,p.tests_taken,p.att_pct,p.hw_done])]));
    const matches=byStage.get(key)||[];
    const official:OfficialDuel[]=matches.map(m=>({leftId:m.left_id,rightId:m.right_id,xp:m.xp,outcome:m.outcome}));
    const ids=new Set(group.map(p=>p.id));
    const valid=official.filter(m=>ids.has(m.leftId)&&ids.has(m.rightId)&&m.xp===group[0].xp);
    const complete=valid.length===group.length*(group.length-1)/2;
    const ranked=duelStandings(group,valid);
    if(complete && depth<32){
      for(let i=0;i<ranked.length;){
        let j=i+1;
        while(j<ranked.length&&ranked[j].rank===ranked[i].rank)j++;
        await stage(ranked.slice(i,j),offset+i,key,depth+1);
        i=j;
      }
      return;
    }
    // Completed round-robin results take precedence; academic criteria fill every slot.
    const orderedByResult=[...ranked].sort((a,b)=>a.rank-b.rank||compare(a,b));
    for(const [i,p] of orderedByResult.entries()){
      const rank=offset+i+1;
      const duel_pending=!!st.group_id&&!allGroups&&p.pending&&!complete;
      result.push({...p,rank,rankEnd:rank,position:rank,pending:false,duel_pending,champion:rank===1&&p.xp>0,
        stage_key:duel_pending?key:null,
        played_ids:valid.flatMap(m=>m.leftId===p.id?[m.rightId]:m.rightId===p.id?[m.leftId]:[])});
    }
  }
  if(allGroups||!st.group_id)return sorted.map((p,i)=>({...p,rank:i+1,rankEnd:i+1,position:i+1,pending:false,duel_pending:false,champion:i===0&&p.xp>0,stage_key:null,played_ids:[]}));
  for(let i=0;i<sorted.length;){
    let j=i+1;while(j<sorted.length&&sorted[j].xp===sorted[i].xp)j++;
    await stage(sorted.slice(i,j),i,"root",0);i=j;
  }
  return result;
}
