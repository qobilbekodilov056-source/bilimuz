import {expect,test} from "@playwright/test";
import {readFileSync,existsSync} from "node:fs";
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
 const workspace=page.locator(".student-workspace.mg-backdrop");
 await expect(workspace.locator(".student-overview")).toBeVisible();
 await expect(workspace).toHaveCSS("color-scheme","dark");
 await expect(workspace.locator(".mg-nav-item.is-active")).toHaveCSS("background-color","rgb(248, 229, 93)");
 await expect(workspace.locator(".mg-nav .mg-nav-label")).toHaveText(["Umumiy ko‘rinish","Darsliklarim","Vazifalarim","Natijalarim","Davomatim","Reyting","Bilim Duel","Do‘kon","Guruh chati"]);
 await expect(workspace.locator(".arena-profile-banner")).toBeVisible();
 await expect(workspace.locator(".arena-profile-rank")).toContainText("Gold I");
 await workspace.getByRole("button",{name:"Banner tanlash",exact:true}).click();
 await expect(workspace.locator(".shop-cat-btn.is-active")).toContainText("Banner");
 await workspace.locator(".mg-nav").getByRole("button",{name:"Umumiy ko‘rinish",exact:true}).click();
 await expect(workspace.locator(".arena-profile-banner")).toBeVisible();
 await testInfo.attach("arena-dashboard",{body:await workspace.screenshot(),contentType:"image/png"});
 const live=page.waitForResponse(r=>r.url().endsWith("/api/v2/student-cabinet/lesson-points")&&r.status()===200);
 await page.locator(".mg-nav").getByRole("button",{name:"Reyting",exact:true}).click();
 await live;
 const arena=page.getByRole("region",{name:"BilimUZ Ranked Arena"});
 await expect(arena.locator(".rk-hero h3")).toHaveText("Gold I");
 const installed=existsSync("apps/web/public/rank-icons/gold-i.webp");
 if(installed){await expect(arena.locator(".rk-hero-art img[data-rank-key=gold-i]")).toBeVisible();await expect.poll(()=>arena.locator(".rk-hero-art img").evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth>0)).toBe(true);}
 await expect(arena.locator(".rk-podium-card .rk-player-name")).toHaveCount(3);
 await expect(arena.locator('.rk-podium-card[data-position="2"]')).toContainText("263");
 await expect(arena.locator('.rk-podium-card[data-position="3"]')).toContainText("200");
 await expect(arena.locator(".rk-list [role=listitem]")).toHaveCount(3);
 await expect(arena.locator(".rk-player-position strong")).toHaveText(["01","02","03"]);
 const board=await page.request.get("/api/v2/student-cabinet/lesson-points");
 expect((await board.json()).items.map((r:{rank:number})=>r.rank)).toEqual([1,2,3]);
 await testInfo.attach("ranked-desktop",{body:await arena.screenshot(),contentType:"image/png"});
 const plus=await request.post("/api/v2/teacher/lesson-points/award",{headers,data:{request_id:randomUUID(),student_id:students[0].id,group_id,lesson_date:new Date(Date.now()+5*3600000).toISOString().slice(0,10),points:71,topic:"Rank test",reason:"Promotion"}});
 expect(plus.status()).toBe(200);
 await arena.getByRole("button",{name:"Reytingni yangilash"}).click();
 await expect(arena.locator(".rk-hero h3")).toHaveText("Gold II");
 if(installed)await expect(arena.locator(".rk-hero-art img[data-rank-key=gold-ii]")).toBeVisible();
 await expect(arena.locator(".rk-promotion")).toContainText("RANK UP");
 await expect(arena.locator('.rk-podium-card[data-position="1"]')).toContainText("334");
 await arena.getByRole("button",{name:"Darajalar",exact:true}).first().click();
 await expect(arena.locator(".rk-roadmap-card")).toHaveCount(8);
 await expect(arena.locator(".rk-roadmap-emblems .rk-emblem")).toHaveCount(18);
 if(installed){await expect(arena.locator(".rk-roadmap-emblems img")).toHaveCount(18);await expect.poll(()=>arena.locator(".rk-roadmap-emblems img").evaluateAll(imgs=>imgs.every(el=>(el as HTMLImageElement).complete&&(el as HTMLImageElement).naturalWidth>0))).toBe(true);}
 await arena.getByRole("button",{name:"XP tarixi"}).click();
 await expect(arena.locator(".rk-history")).toContainText("Promotion");
 await arena.getByRole("button",{name:"Reyting",exact:true}).click();
 await page.setViewportSize({width:390,height:844});
 await expect(arena.locator(".rk-podium-card .rk-player-name")).toHaveCount(3);
 expect(await arena.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await testInfo.attach("ranked-mobile",{body:await arena.screenshot(),contentType:"image/png"});
});
