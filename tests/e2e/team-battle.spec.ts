import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

test("Team Battle student lobby and teacher tournament complete in browser",async({page,request,browser})=>{
 test.setTimeout(90000);
 const {a,origin}=JSON.parse(readFileSync("tmp/e2e.json","utf8"));
 const same={origin,"x-requested-with":"XMLHttpRequest"};
 const staff={...same,cookie:a.cookie,"x-csrf-token":a.csrf};
 const suffix=randomUUID().slice(0,8);
 const g=await request.post("/api/v2/teacher/groups",{headers:staff,data:{name:"Battle "+suffix}});expect(g.status(),await g.text()).toBe(201);
 const {id:group_id}=await g.json();
 const students:{id:string;student_code:string}[]=[];
 for(let i=0;i<4;i++){const r=await request.post("/api/v2/teacher/students",{headers:staff,data:{group_id,name:"Battle Player "+(i+1)}});expect(r.status(),await r.text()).toBe(201);students.push(await r.json());}
 const subject="Battle "+suffix;
 for(let i=0;i<5;i++){const r=await request.post("/api/v2/teacher/questions",{headers:staff,data:{title:"Battle "+suffix+" test "+i+"?",category:subject,topic:"Basics",level:"easy",kind:"single",code:"",options:[{id:"A",text:"Correct"},{id:"B",text:"Wrong"},{id:"C",text:"Other"},{id:"D",text:"Another"}],correct:["A"],explanation:"Fixture",points:1}});expect(r.status(),await r.text()).toBe(201);}
 const opt=await request.post("/api/v2/teacher/lesson-points/duel-questions",{headers:staff,data:{enabled:true}});expect(opt.status()).toBe(200);
 const create=await request.post("/api/v2/teacher/team-battles",{headers:staff,data:{title:"Browser battle "+suffix,group_id,team_size:2,question_count:5,subject,coin_pool:100,loser_coins:25}});expect(create.status(),await create.text()).toBe(201);const {id}=await create.json();
 const root="/api/v2/team-battles/"+id;
 const invited=await request.post("/api/v2/teacher/team-battles/"+id+"/invite",{headers:staff,data:{student_id:students[0].id}});expect(invited.status(),await invited.text()).toBe(201);
 const contexts=await Promise.all(students.slice(1).map(()=>browser.newContext({baseURL:origin})));
 try{
  const clients=[page.request,...contexts.map(c=>c.request)];
  for(let i=0;i<4;i++){const r=await clients[i].post("/api/v2/student-cabinet/login",{headers:same,data:{code:students[i].student_code}});expect(r.status(),await r.text()).toBe(200);}
  await page.goto("/student");
  const invite=page.locator(".battle-incoming-notice");
  await expect(invite).toContainText("Browser battle "+suffix,{timeout:20000});
  await invite.getByRole("button",{name:"Qabul qilish",exact:true}).click();
  const arena=page.getByRole("region",{name:"Team Battle"});
  await expect(arena.locator(".battle-team.red")).toBeVisible();
  await page.goto("/student?battle="+encodeURIComponent(id));
  await expect(arena.locator(".battle-team.red")).toBeVisible();
  await arena.locator(".battle-team.red").getByRole("button",{name:"Jamoaga qo‘shilish"}).click();
  await arena.getByRole("button",{name:"READY",exact:true}).click();
  for(let i=1;i<4;i++){const j=await clients[i].post(root+"/join",{headers:same,data:{team:i<2?"red":"blue"}});expect(j.status(),await j.text()).toBe(200);const r=await clients[i].post(root+"/ready",{headers:same,data:{ready:true}});expect(r.status(),await r.text()).toBe(200);}
  await expect(arena.locator(".battle-status")).toContainText("4/4 READY",{timeout:15000});
  const start=await request.post("/api/v2/teacher/team-battles/"+id+"/start",{headers:staff,data:{}});expect(start.status(),await start.text()).toBe(200);
  await expect(arena.locator(".battle-questions article")).toHaveCount(5,{timeout:15000});
  await page.setViewportSize({width:390,height:844});
  expect(await arena.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  for(const option of await arena.getByRole("button",{name:"Correct",exact:true}).all())await option.click();
  await arena.getByRole("button",{name:"Javoblarni topshirish"}).click();
  for(let i=1;i<4;i++){const r=await clients[i].post(root+"/submit",{headers:same,data:{answers:Array.from({length:5},()=>[i===1?"A":"B"])}});expect(r.status(),await r.text()).toBe(200);}
  await expect(arena.locator(".battle-victory")).toHaveText("RED TEAM — VICTORY",{timeout:15000});
  await expect(arena.locator(".battle-team.red")).toContainText("+50 Coin");
  await expect(arena.locator(".battle-scoreboard")).toContainText("RED TEAM");
  // Completed results must not keep spending D1 quota.
  let repeatReads=0;
  const countRead=(r:import("@playwright/test").Request)=>{if(r.method()==="GET"&&new URL(r.url()).pathname===root)repeatReads++;};
  page.on("request",countRead);
  await page.waitForTimeout(9000);
  page.off("request",countRead);
  expect(repeatReads).toBe(0);
 }finally{for(const ctx of contexts)await ctx.close();}
});
