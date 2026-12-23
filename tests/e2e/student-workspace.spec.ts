import {test,expect} from "@playwright/test";

test("student instructions preserve line breaks and chat stays inside cabinet",async({page})=>{
  const code="ABCDEF0123456789ABCDEF0123456789";
  const now=Math.floor(Date.now()/1000);
  const description="1-topshiriq. Nazariy bilimlar\n\n1. Birinchi savol\n2. Ikkinchi savol\n    - Ichki band";
  const student={id:"ui-student",name:"UI Student",student_code:code,group_name:"UI Group"};
  const assignment={id:"ui-assignment",title:"Tartibli vazifa",description,kind:"text",status:"active",max_score:100,submission:null};
  await page.route("**/api/v2/student-cabinet/session",r=>r.fulfill({json:{student_id:student.id,code,expires_at:now+7200}}));
  await page.route("**/api/v2/student-cabinet/notifications",r=>r.fulfill({json:{items:[],chat_available:true}}));
  await page.route("**/api/v2/public/assignments/student/"+code,r=>r.fulfill({json:{student,items:[assignment],summary:{total:1,submitted:0,pending:1}}}));
  await page.route("**/api/v2/public/parent/"+code+"?*",r=>r.fulfill({json:{student,tests:[],attendance:[],summary:{}}}));
  await page.route("**/api/v2/public/assignments/leaderboard/"+code,r=>r.fulfill({json:null}));
  await page.route("**/api/v2/public/assignments/shop/"+code,r=>r.fulfill({json:null}));
  await page.route("**/api/v2/config",async r=>{
    const response=await r.fetch();
    await r.fulfill({response,json:{...(await response.json()),chat_enabled:true}});
  });
  const chatRequests:boolean[]=[];
  await page.route("**/api/v2/chat/public-access",async r=>{
    const body=r.request().postDataJSON();
    chatRequests.push(body.cabinet_only===true);
    await r.fulfill({json:{enabled:true,gateway_url:"/api/v2/chat",cabinet:true,me:{id:"stu_ui-student",name:"UI Student",role:"student",badge:"UI Group",code},rooms:[{id:"grp_ui",title:"UI Group",subtitle:"Yopiq guruh",type:"group",canModerate:false}]}});
  });
  await page.route("**/api/v2/chat/rooms/grp_ui",r=>r.fulfill({json:{messages:{},pin:null,mutes:{}}}));
  await page.goto("/student");
  await page.getByRole("button",{name:/Vazifalarim/}).click();
  const instructions=page.locator(".mg-card-desc.hw-instructions");
  await expect(instructions).toHaveCount(1);
  expect(await instructions.textContent()).toBe(description);
  await expect(instructions).toHaveCSS("white-space","pre-wrap");
  await page.getByRole("button",{name:"Topshirish",exact:true}).click();
  const modal=page.getByRole("dialog");
  expect(await modal.locator(".hw-instructions").textContent()).toBe(description);
  await expect(modal.locator(".hw-instructions")).toHaveCSS("white-space","pre-wrap");
  await modal.getByRole("button",{name:"Oynani yopish"}).click();
  await page.getByRole("button",{name:/Guruh chati/}).click();
  await expect(page.locator(".chat-page-cabinet .chat-shell")).toBeVisible();
  await expect(page.locator(".mg-sidebar")).toBeVisible();
  await expect(page.locator(".student-session-clock")).toBeVisible();
  await expect(page.locator(".chat-page-cabinet .chat-code-box")).toHaveCount(0);
  await expect(page).toHaveURL(/\/student$/);
  expect(chatRequests).toContain(true);
  await page.getByRole("button",{name:/Vazifalarim/}).click();
  await expect(page.locator(".chat-page-cabinet")).toHaveCount(0);
  await page.goto("/chat");
  await expect(page.locator(".chat-page-public .chat-topbar")).toBeVisible();
  await expect(page.locator(".student-chat-workspace")).toHaveCount(0);
  expect(chatRequests).toContain(false);
});


test("public exam exchanges short student code only after human challenge",async({page})=>{
  const alias="W12345";
  const canonical="ABCDEF0123456789ABCDEF0123456789";
  const calls:{kind:string;code:string;token?:string}[]=[];
  let allowLogin=false;
  // A fixture-only Turnstile widget. The real server still verifies every token.
  await page.addInitScript(()=>{
    Object.defineProperty(window,"turnstile",{configurable:true,value:{
      render:(element:HTMLElement,options:{callback:(token:string)=>void})=>{
        const button=document.createElement("button");
        button.type="button";button.textContent="Fixture challenge";
        button.onclick=()=>options.callback("fixture-token");
        element.appendChild(button);return "fixture-widget";
      },
      remove:()=>document.querySelector(".challenge button")?.remove(),
    }});
  });
  await page.route("**/api/v2/config",async route=>{
    const response=await route.fetch();
    await route.fulfill({response,json:{...(await response.json()),turnstile_site_key:"fixture-key"}});
  });
  await page.route("**/api/v2/public/cards/TEST-10000",route=>route.fulfill({json:{card:{title:"Fixture exam",description:"",status:"active",access_mode:"open",roster_required:true,question_count:5,duration_minutes:10,pass_percent:60}}}));
  await page.route("**/api/v2/student-cabinet/login",async route=>{
    const body=route.request().postDataJSON();
    calls.push({kind:"login",code:body.code,token:body.turnstile_token});
    if(!allowLogin) return route.fulfill({status:401,json:{error:"Fixture invalid challenge"}});
    return route.fulfill({json:{student_id:"fixture-student",code:canonical,expires_at:Math.floor(Date.now()/1000)+7200}});
  });
  await page.route("**/api/v2/public/cards/TEST-10000/attempts",async route=>{
    const body=route.request().postDataJSON();
    calls.push({kind:"attempt",code:body.student_code});
    // Stop before entering an actual attempt; this is a UI contract test.
    return route.fulfill({status:409,json:{error:"Fixture attempt endpoint reached"}});
  });
  await page.goto("/t/TEST-10000");
  await page.locator('input[name="name"]').fill("Fixture Student");
  await page.locator('input[name="student_code"]').fill(alias.toLowerCase());
  await page.locator('form input[type="checkbox"]').check();
  const start=page.getByRole("button",{name:"Testni boshlash",exact:true});
  await expect(start).toBeDisabled();
  await page.getByRole("button",{name:"Fixture challenge"}).click();
  await start.click();
  await expect(page.getByText("Fixture invalid challenge")).toBeVisible();
  expect(calls).toEqual([{kind:"login",code:alias,token:"fixture-token"}]);
  await expect(start).toBeDisabled();
  allowLogin=true;
  await page.getByRole("button",{name:"Fixture challenge"}).click();
  await start.click();
  await expect(page.getByText("Fixture attempt endpoint reached")).toBeVisible();
  expect(calls.slice(1)).toEqual([{kind:"login",code:alias,token:"fixture-token"},{kind:"attempt",code:canonical}]);
  await page.locator('input[name="student_code"]').fill(canonical);
  await expect(page.getByRole("button",{name:"Fixture challenge"})).toHaveCount(0);
  await expect(start).toBeEnabled();
  await start.click();
  await expect.poll(()=>calls.length).toBe(4);
  expect(calls[3]).toEqual({kind:"attempt",code:canonical});
});
