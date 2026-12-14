import { afterEach, beforeEach, expect, it } from "vitest";
import { harness, sample, createQuestion, tick } from "./harness.mjs";
let h,a,b,owner,alice,bob,outsider;
const root="/api/v2/student-duels";
const base="/api/v2/student-cabinet";
const codeA="ABCDEF0123456789ABCDEF0123456789";
const codeB="ABCDEF0123456789ABCDEF012345678A";
const codeC="ABCDEF0123456789ABCDEF012345678B";
const req=(who,path="",method="GET",data)=>h.request(root+path,{...who,method,data});
async function login(code){
  const r=await h.request(base+"/login",{method:"POST",data:{code}});
  expect(r.status,r.text).toBe(200);
  return {cookie:/bilimuz_student_cabinet=[^;]+/.exec(r.headers.get("set-cookie"))[0]};
}
beforeEach(async()=>{
  h=await harness();
  a=await h.seedTeacher("Duel A");b=await h.seedTeacher("Duel B");owner=await h.seedTeacher("Duel Owner","platform_owner");
  for(const [tid,gid] of [[a.tid,"duel-group"],[b.tid,"other-group"]]) {
    await h.db.prepare("INSERT INTO groups(id,tenant_id,name,normalized_name,created_at) VALUES(?,?,?,?,?)").bind(gid,tid,gid,gid,tick()).run();
  }
  for(const [id,tid,group,code] of [["duel-alice",a.tid,"duel-group",codeA],["duel-bob",a.tid,"duel-group",codeB],["duel-outsider",b.tid,"other-group",codeC]]) {
    await h.db.prepare("INSERT INTO students(id,tenant_id,group_id,student_code,name,created_at) VALUES(?,?,?,?,?,?)").bind(id,tid,group,code,id,tick()).run();
  }
  // Give both students identical positive XP without writing new XP/coin columns.
  for(const student of ["duel-alice","duel-bob"]){
    const asg="fixture-"+student;
    await h.db.prepare("INSERT INTO assignments(id,tenant_id,title,created_at,updated_at) VALUES(?,?,?,?,?)").bind(asg,a.tid,asg,tick(),tick()).run();
    await h.db.prepare("INSERT INTO assignment_submissions(id,tenant_id,assignment_id,student_id,status,score,submitted_at,graded_at) VALUES(?,?,?,?,'graded',100,?,?)").bind("sub-"+student,a.tid,asg,student,tick(),tick()).run();
  }
  for(let n=1;n<=10;n++){
    const r=await h.request("/api/v2/owner/store-items",{...owner,method:"POST",data:{question:sample(n),publication_rights:true,license:"CC-BY-4.0"}});
    expect(r.status,r.text).toBe(201);
  }
  await createQuestion(h,b,100,{category:"Private bank",topic:"Not available"});
  alice=await login(codeA);bob=await login(codeB);outsider=await login(codeC);
},60000);
afterEach(async()=>{if(h)await h.close();},30000);

it("authorizes same-stage invitations, protects answers, and finalizes exactly once",async()=>{
  expect((await req({},"/topics")).status).toBe(401);
  const catalog=await req(alice,"/topics");expect(catalog.status,catalog.text).toBe(200);
  expect(catalog.data.items).toEqual([{subject:"Python",topic:"Asoslar",count:10}]);
  expect(catalog.text).not.toContain("Private bank");
  const peers=await req(alice,"/peers");expect(peers.data.items.map(p=>p.id)).toEqual(["duel-bob"]);
  const before=await h.request("/api/v2/public/assignments/leaderboard/"+codeA);
  expect(before.data.top10.map(r=>r.rank)).toEqual([1,2]);expect(before.data.my_rank_end).toBe(before.data.my_rank);expect(before.data.me.duel_pending).toBe(true);expect(before.data.champion_id).toBe(before.data.top10[0].id);
  const proposal={opponent_id:"duel-bob",subject:"Python",topic:"Asoslar"};
  expect((await req(alice,"/invite","POST",{...proposal,opponent_id:"duel-outsider"})).status).toBe(409);
  const invites=await Promise.all([req(alice,"/invite","POST",proposal),req(bob,"/invite","POST",{...proposal,opponent_id:"duel-alice"})]);
  expect(invites.map(r=>r.status).sort()).toEqual([201,409]);
  const created=invites.find(r=>r.status===201).data;
  const challenger=invites[0].status===201?alice:bob,receiver=challenger===alice?bob:alice;
  const path="/"+created.id;
  expect((await req(outsider,path)).status).toBe(404);
  expect((await req(challenger,path+"/accept","POST",{})).status).toBe(409);
  expect((await h.request(base+"/notifications",receiver)).data.items.some(n=>n.id==="duel:"+created.id+":invited")).toBe(true);
  expect((await req(receiver,path+"/accept","POST",{})).status).toBe(200);
  expect((await req(alice,path)).data.questions).toEqual([]);
  const ready=await Promise.all([req(alice,path+"/ready","POST",{}),req(bob,path+"/ready","POST",{})]);
  expect(ready.map(r=>r.status)).toEqual([200,200]);
  const started=await req(alice,path);expect(started.data.status).toBe("running");
  expect((await req(alice,path+"/submit","POST",{answers:Array.from({length:10},()=>["A"])})).status).toBe(409);
  // Shift the server start in this isolated fixture instead of sleeping through countdown.
  const ts=Date.now()-1000;
  await h.db.prepare("UPDATE student_duels SET started_ms=?,expires_ms=? WHERE id=?").bind(ts,ts+300000,created.id).run();
  const qa=await req(alice,path),qb=await req(bob,path);
  expect(qa.data.questions).toHaveLength(10);expect(qa.data.questions).toEqual(qb.data.questions);
  expect(qa.data.questions.every(q=>!Object.hasOwn(q,"correct")&&!Object.hasOwn(q,"explanation"))).toBe(true);
  const correct=Array.from({length:10},()=>["A"]),incorrect=Array.from({length:10},()=>["B"]);
  expect((await req(alice,path+"/submit","POST",{answers:correct,elapsed_ms:1})).status).toBe(422);
  const invalid=correct.map((x,i)=>i===0?["A","A"]:x);
  expect((await req(alice,path+"/submit","POST",{answers:invalid})).status).toBe(422);
  const sent=await Promise.all([req(alice,path+"/submit","POST",{answers:correct}),req(alice,path+"/submit","POST",{answers:correct}),req(bob,path+"/submit","POST",{answers:incorrect})]);
  expect(sent.every(r=>r.status===200)).toBe(true);
  const result=await req(alice,path);
  expect(result.data.result).toMatchObject({my_correct:10,opponent_correct:0,outcome:"win"});
  expect(result.data.result.my_elapsed_ms).toBeGreaterThanOrEqual(1000);
  expect(result.data.questions).toEqual([]);
  const after=await h.request("/api/v2/public/assignments/leaderboard/"+codeA);
  expect(after.data.my_rank).toBe(1);expect(after.data.my_rank_end).toBe(1);expect(after.data.champion_id).toBe("duel-alice");
  expect(after.data.me.xp).toBe(before.data.me.xp);
  expect(after.data.top10.find(r=>r.id==="duel-bob").rank).toBe(2);
  expect((await req(alice,"/invite","POST",proposal)).status).toBe(409);
  expect((await req(alice,"/peers")).data.items).toEqual([]);
  expect((await h.db.prepare("SELECT student_code FROM students WHERE id='duel-alice'").first()).student_code).toBe(codeA);
},60000);

it("declines and expires without awarding a title; changing the cohort invalidates a match",async()=>{
  const p={opponent_id:"duel-bob",subject:"Python",topic:"Asoslar"};
  const a1=await req(alice,"/invite","POST",p);expect(a1.status,a1.text).toBe(201);
  expect((await req(bob,"/"+a1.data.id+"/decline","POST",{})).status).toBe(200);
  const a2=await req(alice,"/invite","POST",p);expect(a2.status,a2.text).toBe(201);
  await h.db.prepare("UPDATE student_duels SET expires_ms=1 WHERE id=?").bind(a2.data.id).run();
  expect((await req(bob,"/"+a2.data.id)).data.status).toBe("cancelled");
  const a3=await req(alice,"/invite","POST",p);expect(a3.status,a3.text).toBe(201);
  await h.db.prepare("UPDATE assignment_submissions SET score=80 WHERE student_id='duel-bob'").run();
  expect((await req(bob,"/"+a3.data.id)).data.status).toBe("cancelled");
  const r=await h.db.prepare("SELECT COUNT(*) n FROM student_duels WHERE status='completed'").first();
  expect(r.n).toBe(0);
},60000);

it("friendly duels allow cross-group peers in the same tenant, protect membership and award unified XP and coins",async()=>{
  await h.db.prepare("INSERT INTO groups(id,tenant_id,name,normalized_name,created_at) VALUES(?,?,?,?,?)").bind("duel-group-2",a.tid,"Group 2","group 2",tick()).run();
  await h.db.prepare("UPDATE students SET group_id=? WHERE id='duel-bob'").bind("duel-group-2").run();
  await h.db.prepare("UPDATE assignment_submissions SET score=80 WHERE student_id='duel-bob'").run();
  const peers=await req(alice,"/peers?mode=friendly");
  expect(peers.status,peers.text).toBe(200);
  expect(peers.data.items).toEqual([{id:"duel-bob",name:"duel-bob",group_id:"duel-group-2",group_name:"Group 2",busy:0}]);
  expect((await req(alice,"/peers")).data.items).toEqual([]);
  const topics=await req(alice,"/topics?mode=friendly");
  expect(topics.data.items).toContainEqual({subject:"Python",topic:"Asoslar",difficulty:"any",count:10});
  const proposal={mode:"friendly",opponent_id:"duel-bob",subject:"Python",topic:"Asoslar",question_count:5,difficulty:"any"};
  expect((await req(alice,"/invite","POST",{...proposal,opponent_id:"duel-outsider"})).status).toBe(409);
  expect((await req(alice,"/invite","POST",{...proposal,opponent_id:"duel-alice"})).status).toBe(409);
  const before=await h.request("/api/v2/public/assignments/leaderboard/"+codeA);
  const invite=await req(alice,"/invite","POST",proposal);
  expect(invite.status,invite.text).toBe(201);
  expect(invite.data).toMatchObject({mode:"friendly",question_count:5,difficulty:"any",xp:0});
  const p="/"+invite.data.id;
  expect((await req(outsider,p)).status).toBe(404);
  expect((await req(bob)).data.items.map(d=>d.id)).toContain(invite.data.id);
  expect((await h.request(base+"/notifications",bob)).data.items.some(n=>n.id==="duel:"+invite.data.id+":invited")).toBe(true);
  expect((await req(alice,p+"/accept","POST",{})).status).toBe(409);
  expect((await req(bob,p+"/accept","POST",{})).status).toBe(200);
  expect((await req(alice,p+"/ready","POST",{})).status).toBe(200);
  expect((await req(bob,p+"/ready","POST",{})).status).toBe(200);
  const ts=Date.now()-1000;
  await h.db.prepare("UPDATE student_duels SET started_ms=?,expires_ms=? WHERE id=?").bind(ts,ts+300000,invite.data.id).run();
  const qa=await req(alice,p),qb=await req(bob,p);
  expect(qa.data.questions).toHaveLength(5);expect(qa.data.questions).toEqual(qb.data.questions);
  expect(qa.data.questions.every(q=>!Object.hasOwn(q,"correct"))).toBe(true);
  // Academic progress changes during friendly play must not invalidate the round.
  await h.db.prepare("UPDATE assignment_submissions SET score=90 WHERE student_id='duel-bob'").run();
  expect((await req(alice,p+"/submit","POST",{answers:Array.from({length:10},()=>["A"])})).status).toBe(422);
  expect((await req(alice,p+"/submit","POST",{answers:Array.from({length:5},()=>["A"])})).status).toBe(200);
  expect((await req(bob,p+"/submit","POST",{answers:Array.from({length:5},()=>["B"])})).status).toBe(200);
  expect((await req(alice,p)).data.result).toMatchObject({my_correct:5,opponent_correct:0,outcome:"win"});
  expect((await req(alice)).data.stats).toEqual({played:1,wins:1,draws:0,losses:0});
  expect((await req(bob)).data.stats).toEqual({played:1,wins:0,draws:0,losses:1});
  const after=await h.request("/api/v2/public/assignments/leaderboard/"+codeA);
  expect(after.data.me.xp).toBe(before.data.me.xp+10);
  expect((await req(alice,p)).data.result).toMatchObject({reward_xp:10,reward_coins:5});
  const shop=await h.request("/api/v2/public/assignments/shop/"+codeA);
  expect(shop.data.xp).toBe(after.data.me.xp);expect(shop.data.balance).toBe(40);
  expect(after.data.my_rank).toBe(before.data.my_rank);
  const again=await req(alice,"/invite","POST",proposal);
  expect(again.status,again.text).toBe(201);expect(again.data.id).not.toBe(invite.data.id);
},60000);

it("friendly XP updates the one ranking, repeated pairs cannot farm rewards",async()=>{
  const before=await h.request("/api/v2/public/assignments/leaderboard/"+codeA);
  const proposal={mode:"friendly",opponent_id:"duel-bob",subject:"Python",topic:"Asoslar",question_count:10};
  const invite=await req(alice,"/invite","POST",proposal);expect(invite.status,invite.text).toBe(201);
  const p="/"+invite.data.id;
  expect((await req(bob,p+"/accept","POST",{})).status).toBe(200);
  await req(alice,p+"/ready","POST",{});await req(bob,p+"/ready","POST",{});
  const ts=Date.now()-1000;
  await h.db.prepare("UPDATE student_duels SET started_ms=?,expires_ms=? WHERE id=?").bind(ts,ts+300000,invite.data.id).run();
  expect((await req(alice,p+"/submit","POST",{answers:Array.from({length:10},()=>["A"])})).status).toBe(200);
  expect((await req(bob,p+"/submit","POST",{answers:Array.from({length:10},()=>["B"])})).status).toBe(200);
  const after=await h.request("/api/v2/public/assignments/leaderboard/"+codeA);
  expect(after.data.me.xp).toBe(before.data.me.xp+20);
  expect(after.data.top10.find(r=>r.id==="duel-bob").xp).toBe(before.data.top10.find(r=>r.id==="duel-bob").xp);
  expect((await req(alice,"/peers")).data.items).toEqual([]);
  const rematch=await req(alice,"/invite","POST",proposal);expect(rematch.status,rematch.text).toBe(201);
  const p2="/"+rematch.data.id;
  await req(bob,p2+"/accept","POST",{});await req(alice,p2+"/ready","POST",{});await req(bob,p2+"/ready","POST",{});
  await h.db.prepare("UPDATE student_duels SET started_ms=?,expires_ms=? WHERE id=?").bind(ts,ts+300000,rematch.data.id).run();
  await req(alice,p2+"/submit","POST",{answers:Array.from({length:10},()=>["A"])});await req(bob,p2+"/submit","POST",{answers:Array.from({length:10},()=>["A"])});
  expect((await req(alice,p2)).data.result).toMatchObject({reward_xp:0,reward_coins:0});
  expect((await h.request("/api/v2/public/assignments/leaderboard/"+codeA)).data.me.xp).toBe(after.data.me.xp);
},60000);

it("supports thirty random questions from approved public and opted-in workspace sources",async()=>{
 const admin="/api/v2/teacher/lesson-points/duel-questions";
 for(let i=11;i<=30;i++)await createQuestion(h,a,i,{category:"Workspace IT"});
 const enable=await h.request(admin,{...a,method:"POST",data:{enabled:true}});expect(enable.status,enable.text).toBe(200);
 expect((await h.request(admin,a)).data).toEqual({eligible:20,enabled:20});
 const topics=await req(alice,"/topics?mode=friendly");
 expect(topics.data.items).toContainEqual({subject:"",topic:"",difficulty:"any",count:30});
 expect(topics.text).not.toContain("Private bank");
 const invite=await req(alice,"/invite","POST",{mode:"friendly",opponent_id:"duel-bob",subject:"",topic:"",question_count:30});
 expect(invite.status,invite.text).toBe(201);
 const p="/"+invite.data.id;
 expect((await req(bob,p+"/accept","POST",{})).status).toBe(200);
 await req(alice,p+"/ready","POST",{});await req(bob,p+"/ready","POST",{});
 const run=await req(alice,p);expect(run.data.expires_ms-run.data.started_ms).toBe(900000);
 const ts=Date.now()-1000;
 await h.db.prepare("UPDATE student_duels SET started_ms=?,expires_ms=? WHERE id=?").bind(ts,ts+900000,invite.data.id).run();
 const questions=await req(alice,p);expect(questions.data.questions).toHaveLength(30);
 expect(questions.data.questions.every(q=>!Object.hasOwn(q,"correct"))).toBe(true);
 const correct=Array.from({length:30},()=>["A"]),incorrect=Array.from({length:30},()=>["B"]);
 expect((await req(alice,p+"/submit","POST",{answers:correct})).status).toBe(200);
 expect((await req(bob,p+"/submit","POST",{answers:incorrect})).status).toBe(200);
 expect((await req(alice,p)).data.result).toMatchObject({my_correct:30,reward_xp:60,reward_coins:30});
 expect((await req(alice,p+"/submit","POST",{answers:correct})).status).toBe(200);
 expect((await h.db.prepare("SELECT COUNT(*) n FROM duel_reward_ledger WHERE match_id=?").bind(invite.data.id).first()).n).toBe(2);
},60000);
