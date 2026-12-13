import {expect,test} from "@playwright/test";
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";

test("Ranked Arena fills all podium slots and responds to XP changes on desktop and mobile",async({page,request},testInfo)=>{
 const {a,origin}=JSON.parse(readFileSync("tmp/e2e.json","utf8"));
 const sameOrigin={origin,"x-requested-with":"XMLHttpRequest"};
 const headers={...sameOrigin,cookie:a.cookie,"x-csrf-token":a.csrf};
 const group=await request.post("/api/v2/teacher/groups",{headers,data:{name:"Ranked UI "+randomUUID().slice(0,8)}});
 expect(group.status(),await group.text()).toBe(201);
 const {id:group_id}=await group.json();
 const students:{id:string;student_code:string}[]=[];
 for(const [i,points] of [263,263,200].entries()){
  const s=await request.post("/api/v2/teacher/students",{headers,data:{group_id,name:"Ranked Player "+(i+1)}});
  expect(s.status()).toBe(201);
  const student=await s.json();students.push(student);
  const award=await request.post("/api/v2/teacher/lesson-points/award",{headers,data:{request_id:randomUUID(),student_id:student.id,group_id,lesson_date:new Date(Date.now()+5*3600000).toISOString().slice(0,10),points,topic:"Rank test",reason:"Fixture"}});
  expect(award.status()).toBe(200);
 }
 const login=await page.request.post("/api/v2/student-cabinet/login",{headers:sameOrigin,data:{code:students[0].student_code}});
 expect(login.status(),await login.text()).toBe(200);
 await page.goto("/student");
 const live=page.waitForResponse(r=>r.url().endsWith("/api/v2/student-cabinet/lesson-points")&&r.status()===200);
 await page.locator(".mg-nav").getByRole("button",{name:"Reyting",exact:true}).click();
 await live;
 const arena=page.getByRole("region",{name:"BilimUZ Ranked Arena"});
 await expect(arena.locator(".rk-hero h3")).toHaveText("Gold I");
 await expect(arena.locator(".rk-podium-card .rk-player-name")).toHaveCount(3);
 await expect(arena.locator('.rk-podium-card[data-position="2"]')).toContainText("263");
 await expect(arena.locator('.rk-podium-card[data-position="3"]')).toContainText("200");
 await expect(arena.locator(".rk-list [role=listitem]")).toHaveCount(3);
 await testInfo.attach("ranked-desktop",{body:await arena.screenshot(),contentType:"image/png"});
 const plus=await request.post("/api/v2/teacher/lesson-points/award",{headers,data:{request_id:randomUUID(),student_id:students[0].id,group_id,lesson_date:new Date(Date.now()+5*3600000).toISOString().slice(0,10),points:71,topic:"Rank test",reason:"Promotion"}});
 expect(plus.status()).toBe(200);
 await arena.getByRole("button",{name:"Reytingni yangilash"}).click();
 await expect(arena.locator(".rk-hero h3")).toHaveText("Gold II");
 await expect(arena.locator(".rk-promotion")).toContainText("RANK UP");
 await expect(arena.locator('.rk-podium-card[data-position="1"]')).toContainText("334");
 await arena.getByRole("button",{name:"Darajalar",exact:true}).first().click();
 await expect(arena.locator(".rk-roadmap-card")).toHaveCount(8);
 await arena.getByRole("button",{name:"XP tarixi"}).click();
 await expect(arena.locator(".rk-history")).toContainText("Promotion");
 await arena.getByRole("button",{name:"Reyting",exact:true}).click();
 await page.setViewportSize({width:390,height:844});
 await expect(arena.locator(".rk-podium-card .rk-player-name")).toHaveCount(3);
 expect(await arena.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await testInfo.attach("ranked-mobile",{body:await arena.screenshot(),contentType:"image/png"});
});
