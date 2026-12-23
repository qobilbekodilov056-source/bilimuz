import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFile } from "node:fs/promises";
// The health endpoint may respond before the database fixtures are ready.
const fixture = async () => {
  let value: any;
  await expect.poll(async () => {
    try {
      value = JSON.parse(await readFile("tmp/e2e.json", "utf8"));
      return value.origin === "http://127.0.0.1:8789" && value.ready === true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }, { timeout: 20000, message: "Isolated E2E fixture readiness" }).toBe(true);
  return value;
};
test.beforeAll(async () => { await fixture(); });
async function login(page: any, which = "a") {
  const f = await fixture(),
    u = f[which];
  const cookies = u.cookie.split("; ").map((x: string) => {
    const [name, value] = x.split("=");
    return {
      name,
      value,
      url: f.origin,
      httpOnly: name === "testlab_session",
      sameSite: "Lax" as const,
    };
  });
  await page.context().addCookies(cookies);
  const me = await page.request.get(f.origin + "/api/v2/auth/me");
  expect(me.status(), "Seeded fixture session: " + which).toBe(200);
  expect((await me.json()).user.scope).toBe(which === "owner" ? "owner" : "teacher");
  return f;
}
test("landing, registration and public store render without page errors", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const toolsHeading=page.getByRole("heading",{name:"Barcha ta’lim vositalari — bir joyda",level:1});
  await expect(toolsHeading).toBeInViewport();
  await expect(page.locator(".lp-screen").first().locator(".lp-header")).toBeVisible();
  await expect(page.locator(".lp-screen").first().locator(".lp-bento-row")).toBeVisible();
  await expect(page.locator(".lp-screen").first().locator(".lp-spotlight-row")).toBeVisible();
  await expect(page.locator(".lp-screen").nth(1).getByLabel("Test kodi",{exact:true})).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Bilimni baholang. Imkoniyatni oching.",
    }),
  ).toBeVisible();
  await page.locator(".lp-hero-actions").getByRole("link", { name: "Bepul boshlash" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("link", { name: "Yangi hisob yaratish" }).click();
  await expect(page.getByRole("heading", { name: "Siz kim sifatida ro‘yxatdan o‘tasiz?" })).toBeVisible();
  await page.getByRole("button", { name: /O‘qituvchi sifatida davom etish/ }).click();
  await expect(
    page.getByRole("heading", { name: "Yangi imkoniyatlar shu yerdan." }),
  ).toBeVisible();
  await expect(page.getByLabel("Email manzil")).toBeVisible();
  await expect(page.getByLabel("Ism va familiya")).toBeVisible();
  await page.goto("/store");
  await expect(
    page.getByRole("heading", { name: "Umumiy savollar bazasi", exact: true }),
  ).toBeVisible();
  expect(errors).toEqual([]);
});
test("mobile landing fits narrow screens and preserves navigation and education tools", async ({page}) => {
  for (const width of [320, 360, 390, 430, 768]) {
    await page.setViewportSize({width,height:800});
    await page.goto("/");
    const header=page.locator(".lp-header");
    const menu=header.getByRole("button",{name:"Menyu"});
    await expect(menu).toBeInViewport({ratio:1});
    await expect(header.getByRole("link",{name:"Kabinetim"})).toBeInViewport({ratio:1});
    await expect(header.locator(".lp-brand")).toBeInViewport({ratio:1});
    await expect(header.getByRole("link",{name:"Upgrade"})).toBeHidden();
    await expect(page.locator(".lp-bento-card")).toHaveCount(2);
    await expect(page.locator(".lp-mosaic .lp-tile")).toHaveCount(8);
    const academy=page.locator(".lp-academy-telegram");
    await expect(academy).toHaveCount(1);
    await expect(academy).toBeVisible();
    await expect(academy).toHaveAttribute("href","https://t.me/BILIMUZ_DPDNS_ORG");
    await expect(academy.locator("svg").first()).toBeVisible();
    await expect(page.locator(".lp-footer-card a[href=\"https://t.me/BILIMUZ_DPDNS_ORG\"]")).toHaveCount(1);
    const geometry=await page.evaluate(()=>{
      const a=document.querySelector(".lp-header .lp-brand")!.getBoundingClientRect();
      const b=document.querySelector(".lp-header-right")!.getBoundingClientRect();
      const cards=Array.from(document.querySelectorAll(".lp-bento-card")).map(el=>el.getBoundingClientRect());
      return {headerFits:a.right<=b.left+1&&b.right<=innerWidth+1,
        twoColumns:Math.abs(cards[0].top-cards[1].top)<2&&cards[0].right<=cards[1].left+1,
        pageFits:document.documentElement.scrollWidth<=innerWidth+1};
    });
    const overflow=await page.evaluate(()=>Array.from(document.querySelectorAll(".lp-3screen *")).filter(el=>{
      const r=el.getBoundingClientRect();
      return r.width>0&&(r.right>innerWidth+1||r.left< -1);
    }).map(el=>({tag:el.tagName,className:el.getAttribute("class"),right:Math.round(el.getBoundingClientRect().right)})).slice(0,20));
    expect(geometry, "viewport "+width+"; overflow: "+JSON.stringify(overflow)).toEqual({headerFits:true,twoColumns:true,pageFits:true});
    await menu.click();
    await expect(menu).toHaveAttribute("aria-expanded","true");
    const nav=page.getByRole("navigation",{name:"Mobil navigatsiya"});
    await expect(nav.getByRole("link",{name:"Upgrade"})).toHaveAttribute("href","/pricing");
    await expect(nav.getByRole("link",{name:"O‘quvchi kabineti"})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"expanded mobile menu "+width).toBe(true);
    await menu.click();
    await expect(nav).toHaveCount(0);
    await expect(page.locator("#test-access").getByLabel("Test kodi",{exact:true})).toBeVisible();
  }
  await page.setViewportSize({width:1440,height:900});
  await page.goto("/");
  await expect(page.locator(".lp-header").getByRole("link",{name:"Upgrade"})).toBeVisible();
  await expect(page.locator(".lp-header").getByRole("button",{name:"Menyu"})).toBeHidden();
});

test("teacher dashboard, question editor, groups and student form work against real API", async ({
  page,
}) => {
  const f = await fixture();

  // Only use the isolated local test server.
  expect(f.origin).toBe("http://127.0.0.1:8789");

  const response = await page.request.post(
    f.origin + "/api/v2/auth/login",
    {
      headers: {
        Origin: f.origin,
        "X-Requested-With": "XMLHttpRequest",
      },
      data: {
        email: f.a.email,
        password: "Correct horse battery staple",
        turnstile_token: "test:login",
      },
      maxRedirects: 0,
    },
  );

  expect(response.status(), "Teacher login API").toBe(200);

  const me = await page.request.get(
    f.origin + "/api/v2/auth/me"
  );

  expect(me.status(), "Teacher session validation").toBe(200);
  expect((await me.json()).user.scope).toBe("teacher");

  console.log("QA03: TEACHER SESSION VERIFIED");

  page.on("response", (r) => {
    if (new URL(r.url()).pathname === "/api/v2/auth/me") {
      console.log("QA03: BROWSER AUTH STATUS", r.status());
    }
  });

  await page.goto("/studio");

  await expect(
    page.getByRole("heading", { name: "Bilim sari navbatdagi qadam." }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Bilim UZ Support/ }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Savollar bazasi", exact: true })
    .click();
  await page.getByRole("button", { name: "Savol qo‘shish" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Savol matni", { exact: true })
    .fill("Brauzer orqali qo‘shilgan savol qanday?");
  await dialog.getByLabel("Fan / kategoriya (Pack)", { exact: true }).fill("Brauzer Fan");
  for (const [letter, text] of [
    ["A", "To‘g‘ri"],
    ["B", "Xato"],
    ["C", "Variant uch"],
    ["D", "Variant to‘rt"],
  ])
    await dialog.getByLabel(letter + " varianti", { exact: true }).fill(text);
  const questionSaved = page.waitForResponse((r) =>
    new URL(r.url()).pathname === "/api/v2/teacher/questions" && r.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "Savolni saqlash" }).click();
  expect((await questionSaved).status(), "Question creation API").toBe(201);
  await expect(dialog).not.toBeVisible();
  await page.getByLabel("Savol qidirish", { exact: true }).fill("Brauzer orqali qo‘shilgan savol qanday?");
  await expect(
    page.getByRole("heading", {
      name: "Brauzer orqali qo‘shilgan savol qanday?",
    }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Guruhlar", exact: true }).click();
  await page.getByRole("button", { name: "Guruh yaratish" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Guruh nomi")
    .fill("Brauzer guruhi");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Saqlash", exact: true })
    .click();
  await expect(page.getByText("Brauzer guruhi", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "O‘quvchilar", exact: true }).click();
  await page.getByRole("button", { name: "O‘quvchi qo‘shish" }).click();
  await page
    .getByRole("dialog")
    .getByLabel("Ism va familiya")
    .fill("Brauzer Student");
  // The server generates the authoritative code when creating a student.
  await expect(page.getByRole("dialog").getByLabel("O‘quvchi kodi", { exact: false })).toBeVisible();
  await page
    .getByRole("dialog")
    .getByLabel("Guruh", { exact: true })
    .selectOption({ label: "Brauzer guruhi" });
  const studentSaved = page.waitForResponse((r) =>
    new URL(r.url()).pathname === "/api/v2/teacher/students" && r.request().method() === "POST",
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Saqlash", exact: true })
    .click();
  const createdStudent = await studentSaved;
  expect(createdStudent.status(), "Student creation API").toBe(201);
  const { student_code, login_code } = await createdStudent.json();
  expect(student_code).toMatch(/^[A-F0-9]{32}$/);
  expect(login_code).toMatch(/^[A-Z][0-9]{5}$/);
  const row = page.getByRole("row").filter({ hasText: "Brauzer Student" });
  await expect(row).toBeVisible();
  const codeCell = row.getByRole("cell").filter({hasText:login_code});
  await expect(codeCell).toBeVisible();
  await expect(codeCell.getByRole("button",{name:"Nusxa",exact:true})).toBeVisible();
  await expect(row).not.toContainText(student_code);
  await expect(row.getByRole("cell", { name: "Brauzer guruhi", exact: true })).toBeVisible();
});
test("Uzbek import file uploads, previews and commits in three steps", async ({
  page,
}) => {
  // A free fixture must remain gated; a separate Pro fixture may import.
  await login(page, "b");
  await page.goto("/studio/imports");
  await expect(page.getByRole("heading", { name: "Import markazi (Excel / CSV) qulflangan" })).toBeVisible();
  await page.context().clearCookies();
  await login(page);
  await page.goto("/studio/imports");
  await expect(page.getByRole("heading", { name: "Import markazi", exact: true })).toBeVisible();
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "browser.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "Savol matni,Fan / kategoriya,Qiyinchilik darajasi,Savol turi,A varianti,B varianti,To‘g‘ri javob\nBrauzer import savoli qaysi?,Import,Oson,Bitta javob,Ha,Yo‘q,A\n",
      ),
    });
  await page.getByRole("button", { name: "Faylni tekshirish" }).click();
  await expect(
    page.getByRole("heading", { name: "Tekshiruv natijasi" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Importni tasdiqlash" }).click();
  await expect(
    page.getByRole("heading", { name: "1 ta savol saqlandi" }),
  ).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "Excel shabloni" }).click();
  expect((await downloadPromise).suggestedFilename()).toContain("Shablon");
});
test("student autosave survives reload and temporary network loss, then grades and displays results", async ({
  page,
}) => {
  const f = await fixture();
  await page.goto("/t/" + f.card.slug);
  await page.getByLabel("Ism va familiya").fill("Browser Exam Student");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Testni boshlash" }).click();
  await expect(
    page.getByRole("heading", { name: /Python savoli/ }),
  ).toBeVisible();
  await page.getByLabel("A. To‘g‘ri").check();
  await expect(page.getByText("Barcha javoblar saqlangan")).toBeVisible({
    timeout: 15000,
  });
  const before = await page.getByRole("timer").innerText();
  await page.reload();
  await expect(page.getByLabel("A. To‘g‘ri")).toBeChecked();
  expect((await page.getByRole("timer").innerText()) <= before).toBeTruthy();
  await page.getByRole("button", { name: "Keyingi", exact: true }).click();
  await page.context().setOffline(true);
  await page.getByLabel("A. To‘g‘ri").check();
  await expect(page.getByText("Ulanish uzildi.", { exact: false })).toBeVisible(
    { timeout: 15000 },
  );
  await page.context().setOffline(false);
  await expect(page.getByText("Barcha javoblar saqlangan")).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole("button", { name: "Keyingi", exact: true }).click();
  await page.getByLabel("A. To‘g‘ri").check();
  await page.getByRole("button", { name: "Yakunlash", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Ha, yakunlash" })
    .click();
  await expect(
    page.getByText("Browser Exam Student, natijangiz tayyor."),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("100%", { exact: true }).first()).toBeVisible();
});
test("owner moderation uses a separate protected console and blocks teacher sessions", async ({
  page,
}) => {
  await login(page);
  await page.goto("/owner");
  await expect(
    page.getByRole("heading", { name: "Owner OS — xavfsiz kirish." }),
  ).toBeVisible();
  await page.context().clearCookies();
  await login(page, "owner");
  await page.goto("/owner");
  await expect(
    page.getByRole("heading", { name: "Owner OS", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "To‘lovlar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tariflar katalogi" })).toBeVisible();
  const proPlan = page.locator("form").filter({ has: page.getByRole("heading", { name: "Ustoz Pro", exact: true }) });
  await expect(proPlan.getByLabel("Oylik narx (so‘m)")).toHaveValue("49000");
  await expect(proPlan.getByLabel("Guruhlar", { exact: true })).toHaveValue("20");
  await expect(proPlan.getByRole("button", { name: "Tarifni saqlash" })).toBeEnabled();
  await page.getByRole("link", { name: "Moderatsiya navbati", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Store moderatsiyasi" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Python savoli raqam 20000 qanday?",
      exact: true,
    }),
  ).toBeVisible();
});
test("mobile dock, keyboard navigation, responsive overflow and WCAG checks", async ({
  page,
}) => {
  await login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");
  await expect(
    page.getByRole("heading", { name: "Bilim sari navbatdagi qadam." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Menyuni ochish" }).click();
  await page
    .getByRole("link", { name: "Savollar bazasi", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Savollar bazasi", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Savol qo‘shish" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  const scan = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(scan.violations).toEqual([]);
});
test("desktop dashboard and public landing pass accessibility checks", async ({
  page,
}) => {
  await login(page);
  for (const path of [
    "/studio",
    "/",
    "/studio/imports",
    "/studio/cards",
    "/studio/settings",
  ]) {
    await page.goto(path);
    await page.locator("h1").waitFor();
    const scan = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(scan.violations, path).toEqual([]);
  }
});

// RC07: the hidden mobile drawer cannot receive keyboard focus.
test("RC07 mobile drawer focus, Escape and dialog accessible name", async ({ page }) => {
  await login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio/questions");
  const trigger = page.getByRole("button", { name: "Menyuni ochish" });
  await expect(trigger).toBeVisible();
  const dock = page.locator("#studio-navigation");
  await expect(dock).toHaveAttribute("inert", "");
  await trigger.click();
  await expect(page.getByRole("dialog", { name: "Asosiy navigatsiya" })).toBeVisible();
  await expect(dock.getByRole("button", { name: "Menyuni yopish" })).toBeFocused();
  await expect(page.locator(".studio")).toHaveAttribute("inert", "");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(dock).toHaveAttribute("inert", "");
  await page.getByRole("button", { name: "Savol qo‘shish" }).click();
  const modal = page.locator("dialog.modal");
  await expect(modal).toBeVisible();
  await expect(modal).toHaveAttribute("aria-labelledby", /.+/);
  await page.keyboard.press("Escape");
  await expect(modal).not.toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(dock).toBeVisible();
  await expect(dock).not.toHaveAttribute("inert", "");
});


test("homework review shows a compact roster and opens only the selected answer",async({page})=>{
  await login(page);
  const ts=Math.floor(Date.now()/1000);
  const assignment={id:"ui-roster",title:"UI roster regression",description:"1. First task\n\n2. Second task",kind:"text",status:"active",max_score:100,student_count:3,submitted_count:2,graded_count:1};
  const items=[
    {student:{id:"one",name:"First Student"},submission:{id:"sub-one",status:"graded",score:70,feedback:"Old grade",answer_text:"FIRST ANSWER",submitted_at:ts},test_attempt:null},
    {student:{id:"two",name:"Second Student"},submission:{id:"sub-two",status:"submitted",score:null,feedback:"",answer_text:"SECOND ANSWER",submitted_at:ts},test_attempt:null},
    {student:{id:"three",name:"Missing Student"},submission:null,test_attempt:null},
  ];
  await page.route("**/api/v2/teacher/assignments",route=>route.fulfill({json:{items:[assignment],groups:[],cards:[]}}));
  await page.route("**/api/v2/teacher/assignments/ui-roster/submissions",route=>route.fulfill({json:{assignment,items}}));
  await page.goto("/studio/assignments");
  await page.getByRole("button",{name:"Tekshirish",exact:true}).click();
  const dialog=page.getByRole("dialog");
  await expect(dialog.getByRole("button",{name:/First Student/})).toBeVisible();
  await expect(dialog.getByRole("button",{name:/Second Student/})).toBeVisible();
  await expect(dialog.getByRole("button",{name:/Missing Student/})).toHaveCount(0);
  await expect(dialog.locator(".hw-answer-text")).toHaveCount(0);
  await dialog.getByRole("button",{name:/Second Student/}).click();
  await expect(dialog.getByRole("heading",{name:"Second Student",exact:true})).toBeVisible();
  await expect(dialog.locator(".hw-answer-text")).toHaveText("SECOND ANSWER");
  await expect(dialog.getByText("FIRST ANSWER",{exact:true})).toHaveCount(0);
  await dialog.getByLabel("Ball (maksimal 100)").fill("95");
  await dialog.getByRole("button",{name:"Ro‘yxatga qaytish"}).click();
  await expect(dialog.locator(".hw-answer-text")).toHaveCount(0);
  await dialog.getByRole("button",{name:/Second Student/}).click();
  await expect(dialog.getByLabel("Ball (maksimal 100)")).toHaveValue("95");
  await dialog.getByRole("button",{name:"Ro‘yxatga qaytish"}).click();
  await dialog.getByRole("button",{name:/Topshirmagan/}).click();
  await expect(dialog.getByRole("button",{name:/Missing Student/})).toBeVisible();
  await dialog.getByRole("button",{name:/Missing Student/}).click();
  await expect(dialog.getByText("Topshiriq topshirilmagan",{exact:true})).toBeVisible();
});
