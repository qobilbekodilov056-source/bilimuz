import { afterEach, beforeEach, expect, it } from "vitest";
import { harness, sample, tick } from "./harness.mjs";
let h,teacher,other,players,outsider;
const root="/api/v2/team-battles",staff="/api/v2/teacher/team-battles";
const call=(who,path,method="GET",data)=>h.request(path,{...who,method,data});
async function pupil(tid,gid,n){
 const id="battle-"+n,code=n.toString(16).padStart(32,"A");
 await h.db.prepare("INSERT INTO students(id,tenant_id,group_id,student_code,name,created_at) VALUES(?,?,?,?,?,?)").bind(id,tid,gid,code,id,tick()).run();
 const r=await call({},"/api/v2/student-cabinet/login","POST",{code});
 expect(r.status,r.text).toBe(200);return {id,code,cookie:/bilimuz_student_cabinet=[^;]+/.exec(r.headers.get("set-cookie"))[0]};
}
beforeEach(async()=>{
 h=await harness();teacher=await h.seedTeacher("Battle A");other=await h.seedTeacher("Battle B");const owner=await h.seedTeacher("Battle Owner","platform_owner");
 for(const [tid,gid] of [[teacher.tid,"battle-group"],[other.tid,"outside-group"]])await h.db.prepare("INSERT INTO groups(id,tenant_id,name,normalized_name,created_at) VALUES(?,?,?,?,?)").bind(gid,tid,gid,gid,tick()).run();
 players=[];for(let i=1;i<=11;i++)players.push(await pupil(teacher.tid,"battle-group",i));outsider=await pupil(other.tid,"outside-group",12);
 for(let i=1;i<=5;i++){const r=await call(owner,"/api/v2/owner/store-items","POST",{question:sample(i),publication_rights:true,license:"CC-BY-4.0"});expect(r.status,r.text).toBe(201);}
},60000);
afterEach(async()=>{if(h)await h.close();},30000);
it("settles teacher 5v5 exactly once, preserves tenant boundary and shares the existing wallet/rank",async()=>{
 const before=await call(players[0],"/api/v2/public/assignments/shop/"+players[0].code);
 const proposal={title:"IT Champions",team_size:5,question_count:5,xp_pool:0,coin_pool:1000,loser_coins:50};
 expect((await call(players[0],root,"POST",proposal)).status).toBe(403);
 expect((await call(teacher,staff,"POST",{...proposal,coin_pool:1001})).status).toBe(422);
 const created=await call(teacher,staff,"POST",proposal);expect(created.status,created.text).toBe(201);const p=root+"/"+created.data.id,t=staff+"/"+created.data.id;
 expect((await call(outsider,p)).status).toBe(404);
 expect((await call(other,t)).status).toBe(404);
 expect((await call(teacher,t+"/start","POST",{})).status).toBe(409);
 for(let i=0;i<10;i++){const r=await call(players[i],p+"/join","POST",{team:i<5?"red":"blue"});expect(r.status,r.text).toBe(200);}
 expect((await call(players[10],p+"/join","POST",{team:"red"})).status).toBe(409);
 expect((await call(players[0],p+"/start","POST",{})).status).toBe(403);
 for(let i=0;i<10;i++)expect((await call(players[i],p+"/ready","POST",{ready:true})).status).toBe(200);
 const started=await call(teacher,t+"/start","POST",{});expect(started.status,started.text).toBe(200);
 expect(started.data.questions).toEqual([]);
 const ts=Date.now()-1000;await h.db.prepare("UPDATE team_battles SET started_ms=?,expires_ms=? WHERE id=?").bind(ts,ts+180000,created.data.id).run();
 const q=await call(players[0],p);expect(q.data.questions).toHaveLength(5);expect(q.data.questions.every(x=>!Object.hasOwn(x,"correct"))).toBe(true);
 expect((await call(players[10],p)).data.questions).toEqual([]);
 for(let i=0;i<10;i++){
  const answers=Array.from({length:5},(_,j)=>[i<5||j<4?"A":"B"]);
  const r=await call(players[i],p+"/submit","POST",{answers});expect(r.status,r.text).toBe(200);
 }
 const done=await call(players[0],p);expect(done.data.status).toBe("completed");expect(done.data.winner).toBe("red");expect(done.data.score.red.correct).toBe(25);expect(done.data.score.blue.correct).toBe(20);expect(done.data.mvp.length).toBeGreaterThan(0);
 expect(done.data.members.filter(m=>m.team==="red").map(m=>m.reward_coins)).toEqual([200,200,200,200,200]);
 expect(done.data.members.filter(m=>m.team==="blue").map(m=>m.reward_coins)).toEqual([40,40,40,40,40]);
 expect(done.data.members.every(m=>m.reward_xp===0)).toBe(true);
 await call(players[0],p+"/submit","POST",{answers:Array.from({length:5},()=>["A"])});
 const after=await call(players[0],"/api/v2/public/assignments/shop/"+players[0].code);expect(after.data.balance).toBe(before.data.balance+200);
 expect((await call(players[0],"/api/v2/student-cabinet/notifications")).data.items.some(n=>n.id==="team-battle-reward:"+created.data.id)).toBe(true);
},60000);

it("honors teacher creation toggle, keeps teacher tournaments available and prevents overlapping duels",async()=>{
 const prop={title:"Practice",team_size:2,question_count:5};
 expect((await call(teacher,staff+"/settings","POST",{student_creation_enabled:false})).status).toBe(200);
 expect((await call(players[0],root,"POST",prop)).status).toBe(403);
 expect((await call(teacher,staff+"/settings","POST",{student_creation_enabled:true})).status).toBe(200);
 const created=await call(players[0],root,"POST",prop);expect(created.status,created.text).toBe(201);
 const duel=await call(players[0],"/api/v2/student-duels/invite","POST",{mode:"friendly",opponent_id:players[1].id,subject:"",topic:"",question_count:5});expect(duel.status,duel.text).toBe(409);
 expect((await call(players[0],root+"/"+created.data.id+"/cancel","POST",{})).status).toBe(200);
 const next=await call(players[0],"/api/v2/student-duels/invite","POST",{mode:"friendly",opponent_id:players[1].id,subject:"",topic:"",question_count:5});expect(next.status,next.text).toBe(201);
 const room=await call(teacher,staff,"POST",{...prop,coin_pool:100,loser_coins:50});expect(room.status,room.text).toBe(201);
 expect((await call(players[1],root+"/"+room.data.id+"/join","POST",{team:"blue"})).status).toBe(409);
},60000);

it("delivers individual lobby invitations only to intended students and lets them decline or join",async()=>{
 const room=await call(teacher,staff,"POST",{title:"Private invitation",team_size:2,question_count:5,coin_pool:100,loser_coins:25});expect(room.status,room.text).toBe(201);
 const p=root+"/"+room.data.id,t=staff+"/"+room.data.id;
 const list=await call(teacher,t+"/invitees");expect(list.status,list.text).toBe(200);expect(list.data.items.map(x=>x.id)).toContain(players[1].id);expect(list.data.items.map(x=>x.id)).not.toContain(outsider.id);
 expect((await call(players[0],p+"/invite","POST",{student_id:players[1].id})).status).toBe(403);
 expect((await call(teacher,t+"/invite","POST",{student_id:outsider.id})).status).toBe(409);
 expect((await call(teacher,t+"/invite","POST",{student_id:players[1].id})).status).toBe(201);
 expect((await call(teacher,t+"/invite","POST",{student_id:players[1].id})).status).toBe(409);
 const notice="team-battle-invite:"+room.data.id;
 expect((await call(players[1],"/api/v2/student-cabinet/notifications")).data.items.some(n=>n.id===notice)).toBe(true);
 expect((await call(players[2],"/api/v2/student-cabinet/notifications")).data.items.some(n=>n.id===notice)).toBe(false);
 expect((await call(players[1],p+"/decline-invite","POST",{})).status).toBe(200);
 expect((await call(players[1],"/api/v2/student-cabinet/notifications")).data.items.some(n=>n.id===notice)).toBe(false);
 expect((await call(teacher,t+"/invite","POST",{student_id:players[2].id})).status).toBe(201);
 expect((await call(players[2],p+"/join","POST",{team:"red"})).status).toBe(200);
 expect((await call(players[2],"/api/v2/student-cabinet/notifications")).data.items.some(n=>n.id===notice)).toBe(false);
},60000);
