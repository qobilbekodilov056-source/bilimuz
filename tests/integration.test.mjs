import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDecipheriv, createCipheriv, randomBytes } from "node:crypto";
import {
  harness,
  createQuestion,
  createCard,
  randomToken,
  sample,
  tick,
  hash,
} from "./harness.mjs";
import { makeXlsx } from "../apps/api/spreadsheet.ts";
import { headers } from "../apps/api/imports.ts";
import { totp } from "../apps/api/auth.ts";
let h,
  a,
  b,
  owner,
  sequence = 0;
const q = () => ++sequence;
const request = (u, path, options = {}) =>
  h.request("/api/v2/" + path, { ...u, ...options });
const start = (card, name = "Ali Valiyev", more = {}) =>
  request({}, "public/cards/" + card.slug + "/attempts", {
    method: "POST",
    data: { name, resume_key: randomToken(), ...more },
  });
const cookieFrom = (r) =>
  ["testlab_session", "testlab_csrf"]
    .map((name) => {
      const match = new RegExp(name + "=([^;, ]+)").exec(
        r.headers.get("set-cookie") || "",
      );
      return match ? name + "=" + match[1] : "";
    })
    .filter(Boolean)
    .join("; ");
beforeEach(async () => {
  sequence = 0;
  h = await harness({ persist: false });
  a = await h.seedTeacher("Teacher A");
  b = await h.seedTeacher("Teacher B");
  owner = await h.seedTeacher("SysOne Owner", "platform_owner");
}, 30000);

afterEach(async () => {
  if (h) {
    await h.close();
    h = undefined;
  }
}, 30000);
describe("real Worker + D1 authentication", () => {
  it("registers two public teachers and provisions private workspaces; verification is required", async () => {
    for (const email of ["signup-a@example.test", "signup-b@example.test"]) {
      const r = await request({}, "auth/register", {
        method: "POST",
        data: {
          email,
          password: "Long-password-123!",
          display_name: email,
          consent: true,
          turnstile_token: "test:register",
        },
      });
      expect(r.status, r.text).toBe(202);
      const u = await h.db
        .prepare("SELECT * FROM users WHERE email=?")
        .bind(email)
        .first();
      expect(u.role).toBe("teacher");
      const tenant = await h.db
        .prepare("SELECT id FROM tenants WHERE owner_user_id=?")
        .bind(u.id)
        .first();
      expect(tenant.id).toBeTruthy();
      const noVerify = await request({}, "auth/login", {
        method: "POST",
        data: {
          email,
          password: "Long-password-123!",
          turnstile_token: "test:login",
        },
      });
      expect(noVerify.status).toBe(403);
    }
    const link = /https:\/\/\S+/.exec(h.mails[0].text)[0];
    const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
    expect(
      (await request({}, "auth/verify", { method: "POST", data: { token } }))
        .status,
    ).toBe(200);
    expect(
      (await request({}, "auth/verify", { method: "POST", data: { token } }))
        .status,
    ).toBe(400);
    const r = await request({}, "auth/login", {
      method: "POST",
      data: {
        email: "signup-a@example.test",
        password: "Long-password-123!",
        turnstile_token: "test:login",
      },
    });
    expect(r.status, r.text).toBe(200);
    expect(r.headers.get("set-cookie")).toContain("HttpOnly");
    const me = await request({ cookie: cookieFrom(r) }, "auth/me");
    expect(me.data.tenant.id).toBeTruthy();
    expect(me.data.user.scope).toBe("teacher");
    const trial = await request({ cookie: cookieFrom(r) }, "teacher/billing/status");
    expect(trial.status, trial.text).toBe(200);
    expect(trial.data.plan).toMatchObject({id:"center",source:"trial",max_questions:25000});
    const ledger = await h.db.prepare("SELECT * FROM teacher_trials WHERE tenant_id=?").bind(me.data.tenant.id).first();
    expect(ledger.expires_at-ledger.started_at).toBe(604800);
    expect(ledger.identity_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(await h.db.prepare("SELECT * FROM tenant_plans WHERE tenant_id=?").bind(me.data.tenant.id).first()).toBeNull();
  });
  it("blocks registration mass assignment, missing consent, fake Turnstile and cross-origin login", async () => {
    const form = {
      email: "attack@example.test",
      password: "Long-password-123!",
      display_name: "Attack Teacher",
      consent: true,
      turnstile_token: "test:register",
    };
    expect(
      (
        await request({}, "auth/register", {
          method: "POST",
          data: { ...form, role: "platform_owner" },
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await request({}, "auth/register", {
          method: "POST",
          data: { ...form, consent: false },
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await request({}, "auth/register", {
          method: "POST",
          data: { ...form, turnstile_token: "evil" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request({}, "auth/login", {
          method: "POST",
          data: {},
          headers: { Origin: "https://evil.test" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await request({}, "auth/login", {
          method: "POST",
          data: {},
          headers: { "X-Requested-With": "" },
        })
      ).status,
    ).toBe(403);
  });
  it("CSRF token is tied to the server session", async () => {
    const r = await request({ ...a, csrf: b.csrf }, "teacher/groups", {
      method: "POST",
      data: { name: "CSRF attempt" },
    });
    expect(r.status).toBe(403);
    expect((await request({}, "teacher/questions")).status).toBe(401);
  });
  it("revokes sessions on logout and password reset", async () => {
    const u = await h.seedTeacher("Reset User");
    const forgotten = await request({}, "auth/forgot", {
      method: "POST",
      data: { email: u.email, turnstile_token: "test:forgot" },
    });
    expect(forgotten.status).toBe(202);
    const link = /https:\/\/\S+/.exec(h.mails.at(-1).text)[0];
    const token = new URLSearchParams(new URL(link).hash.slice(1)).get("token");
    expect(
      (
        await request({}, "auth/reset", {
          method: "POST",
          data: { token, password: "Another-strong-password-123" },
        })
      ).status,
    ).toBe(200);
    expect((await request(u, "auth/me")).status).toBe(401);
    expect(
      (
        await request({}, "auth/reset", {
          method: "POST",
          data: { token, password: "Another-strong-password-123" },
        })
      ).status,
    ).toBe(400);
    const u2 = await h.seedTeacher("Logout User");
    expect(
      (await request(u2, "auth/logout", { method: "POST", data: {} })).status,
    ).toBe(200);
    expect((await request(u2, "auth/me")).status).toBe(401);
  });
  it("throttles repeated failed logins", async () => {
    let r;
    for (let n = 0; n < 11; n++)
      r = await request({}, "auth/login", {
        method: "POST",
        data: {
          email: "missing@example.test",
          password: "wrong",
          turnstile_token: "test:login",
        },
      });
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBeTruthy();
  });
  it("Telegram code flow uses state, browser binding, PKCE, nonce, verified phone consent and stable subject", async () => {
    const s = await request({}, "auth/telegram/start", {
      method: "POST",
      data: {
        consent: true,
        phone_consent: true,
        turnstile_token: "test:telegram",
      },
    });
    expect(s.status, s.text).toBe(200);
    const url = new URL(s.data.url);
    expect(url.searchParams.get("scope")).toBe("openid profile phone");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    h.telegram.nonce = url.searchParams.get("nonce");
    const cookie = /testlab_oidc=([^;]+)/.exec(s.headers.get("set-cookie"))[0];
    expect(
      (
        await request(
          {},
          "auth/telegram/callback?state=" +
            url.searchParams.get("state") +
            "&code=code",
          { cookie: "testlab_oidc=wrong" },
        )
      ).status,
    ).toBe(401);
    const login = await request(
      {},
      "auth/telegram/callback?state=" +
        url.searchParams.get("state") +
        "&code=code",
      { cookie },
    );
    expect(login.status, login.text).toBe(302);
    const u = await h.db
      .prepare("SELECT * FROM users WHERE telegram_sub=?")
      .bind(h.telegram.sub)
      .first();
    expect(u.phone_verified).toBe(1);
    expect(u.phone_e164).toBe("+998901234567");
    const trial = await h.db.prepare(`SELECT e.plan,e.source,tr.started_at,tr.expires_at
      FROM tenants t JOIN tenant_effective_limits e ON e.tenant_id=t.id
      JOIN teacher_trials tr ON tr.tenant_id=t.id WHERE t.owner_user_id=?`).bind(u.id).first();
    expect(trial).toMatchObject({plan:"center",source:"trial"});
    expect(trial.expires_at-trial.started_at).toBe(604800);
    expect(
      (
        await request(
          {},
          "auth/telegram/callback?state=" +
            url.searchParams.get("state") +
            "&code=code",
          { cookie },
        )
      ).status,
    ).toBe(401);
    h.telegram.phone = false;
    h.telegram.sub = "telegram-no-phone";
    const denied = await request({}, "auth/telegram/start", {
      method: "POST",
      data: {
        consent: true,
        phone_consent: false,
        turnstile_token: "test:telegram",
      },
    });
    const u2 = new URL(denied.data.url);
    expect(u2.searchParams.get("scope")).toBe("openid profile");
    h.telegram.nonce = u2.searchParams.get("nonce");
    const c2 = /testlab_oidc=([^;]+)/.exec(denied.headers.get("set-cookie"))[0];
    expect(
      (
        await request(
          {},
          "auth/telegram/callback?state=" +
            u2.searchParams.get("state") +
            "&code=code",
          { cookie: c2 },
        )
      ).status,
    ).toBe(302);
    expect(
      (
        await h.db
          .prepare("SELECT phone_verified FROM users WHERE telegram_sub=?")
          .bind(h.telegram.sub)
          .first()
      ).phone_verified,
    ).toBe(0);
  });
  it("Teacher cannot log in to Owner OS or grant owner membership", async () => {
    const r = await request({}, "auth/owner-login", {
      method: "POST",
      data: {
        email: a.email,
        password: "Correct horse battery staple",
        otp: "123456",
        turnstile_token: "test:owner",
      },
    });
    expect(r.status).toBe(401);
    expect((await request(a, "owner/overview")).status).toBe(403);
    expect((await request(owner, "teacher/questions")).status).toBe(403);
    expect(
      (
        await request(a, "teacher/settings", {
          method: "PUT",
          data: {
            display_name: "Teacher",
            workspace_name: "Workspace",
            role: "platform_owner",
          },
        })
      ).status,
    ).toBe(422);
  });
  it("requires valid Owner TOTP and rejects replayed MFA time steps", async () => {
    const secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
      iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", Buffer.alloc(32, 1), iv);
    const encrypted = Buffer.concat([
      cipher.update(secret),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    await h.db
      .prepare("UPDATE users SET mfa_secret=?,mfa_last_step=-1 WHERE id=?")
      .bind(
        iv.toString("base64") + "." + encrypted.toString("base64"),
        owner.uid,
      )
      .run();
    const otp = await totp(secret, Math.floor(tick() / 30));
    const data = {
      email: owner.email,
      password: "Correct horse battery staple",
      otp,
      turnstile_token: "test:owner",
    };
    expect((await request({}, "auth/owner-login", {
      method: "POST", data: {...data, otp: ""},
    })).status).toBe(401);
    const login = await request({}, "auth/owner-login", {
      method: "POST",
      data,
    });
    expect(login.status, login.text).toBe(200);
    expect(
      (await request({ cookie: cookieFrom(login) }, "owner/overview")).status,
    ).toBe(200);
    expect(
      (await request({}, "auth/owner-login", { method: "POST", data })).status,
    ).toBe(401);
  });
  it("rejects Telegram callback with a forged signature, wrong audience or wrong nonce", async () => {
    for (const broken of ["signature", "audience", "nonce"]) {
      const s = await request({}, "auth/telegram/start", {
        method: "POST",
        data: {
          consent: true,
          phone_consent: false,
          turnstile_token: "test:telegram",
        },
      });
      const url = new URL(s.data.url);
      h.telegram.nonce =
        broken === "nonce" ? "wrong-nonce" : url.searchParams.get("nonce");
      h.telegram.badSignature = broken === "signature";
      h.telegram.aud = broken === "audience" ? "wrong-client" : "123456789";
      const cookie = /testlab_oidc=([^;]+)/.exec(
        s.headers.get("set-cookie"),
      )[0];
      const r = await request(
        {},
        "auth/telegram/callback?state=" +
          url.searchParams.get("state") +
          "&code=code",
        { cookie },
      );
      expect(r.status, broken + " " + r.text).toBe(401);
    }
    h.telegram.badSignature = false;
    h.telegram.aud = "123456789";
  });
});
describe("multi-tenant resource and database boundaries", () => {
  it("enforces composite foreign keys even if the application filter is bypassed", async () => {
    const g = (
      await request(a, "teacher/groups", {
        method: "POST",
        data: { name: "Composite group" },
      })
    ).data.id;
    await expect(
      h.db
        .prepare(
          "INSERT INTO students(id,tenant_id,group_id,student_code,name,created_at) VALUES(?,?,?,?,?,?)",
        )
        .bind(crypto.randomUUID(), b.tid, g, "CMP", "Other tenant", tick())
        .run(),
    ).rejects.toThrow(/FOREIGN KEY/);
  });
  it("allows same group and student codes in different tenants", async () => {
    for (const u of [a, b]) {
      expect(
        (
          await request(u, "teacher/groups", {
            method: "POST",
            data: { name: "Same group" },
          })
        ).status,
      ).toBe(201);
      expect(
        (
          await request(u, "teacher/students", {
            method: "POST",
            data: { name: "Ali Valiyev", student_code: "SAME-001" },
          })
        ).status,
      ).toBe(201);
    }
  });
  it("prevents IDOR for question/group/student/card/analytics/export/mutation resources", async () => {
    const qid = await createQuestion(h, a, q());
    const gid = (
      await request(a, "teacher/groups", {
        method: "POST",
        data: { name: "A private group" },
      })
    ).data.id;
    const sid = (
      await request(a, "teacher/students", {
        method: "POST",
        data: {
          name: "Private Student A",
          student_code: "PRIVATE",
          group_id: gid,
        },
      })
    ).data.id;
    const card = await createCard(h, a, [qid]);
    const attempt = await start(card);
    expect(attempt.status).toBe(201);
    for (const [path, method, data] of [
      [`questions/${qid}`, "GET"],
      [`questions/${qid}`, "PUT", sample(q())],
      [`questions/${qid}`, "DELETE"],
      [
        `questions/${qid}/submit-store`,
        "POST",
        { consent: true, original: true, license: "CC-BY-4.0" },
      ],
      [`groups/${gid}`, "GET"],
      [`groups/${gid}`, "PUT", { name: "Intrusion" }],
      [`groups/${gid}`, "DELETE"],
      [`students/${sid}`, "GET"],
      [
        `students/${sid}`,
        "PUT",
        { name: "Intrusion", student_code: "PRIVATE" },
      ],
      [`students/${sid}`, "DELETE"],
      [`cards/${card.id}`, "GET"],
      [`cards/${card.id}`, "PUT", { title: "Intrusion" }],
      [`cards/${card.id}/status`, "POST", { status: "active" }],
      [`cards/${card.id}/duplicate`, "POST", {}],
      [`cards/${card.id}/analytics`, "GET"],
      [`cards/${card.id}/export`, "GET"],
      [`cards/${card.id}/export?format=xlsx`, "GET"],
      [`attempts/${attempt.data.attempt_id}`, "GET"],
    ]) {
      const r = await request(b, "teacher/" + path, { method, data });
      expect(r.status, path + " " + r.text).toBe(404);
    }
    expect(
      (
        await request(b, "teacher/students", {
          method: "POST",
          data: { name: "Intrusion", student_code: "ATTACK", group_id: gid },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(b, "teacher/cards", {
          method: "POST",
          data: {
            title: "Intrusion",
            mode: "manual",
            selected_ids: [qid],
            question_count: 1,
          },
        })
      ).status,
    ).toBe(404);
    const search = await request(
      b,
      "teacher/questions?q=" + encodeURIComponent(sample(sequence).title),
    );
    expect(search.text).not.toContain(qid);
    const overview = await request(b, "teacher/overview");
    expect(overview.text).not.toContain("Private Student A");
    const exported = await request(b, "teacher/account/export");
    expect(exported.text).not.toContain("Private Student A");
  });
  it("resists SQL injection, active HTML and forged tenant IDs", async () => {
    const s = sample(q(), { title: "<img src=x onerror=alert(1)> question?" });
    const qid = await createQuestion(h, a, q(), s);
    const r = await request(
      b,
      "teacher/questions?q=" + encodeURIComponent("' OR 1=1 --"),
    );
    expect(r.status).toBe(200);
    expect(r.text).not.toContain(qid);
    expect(
      (
        await request(a, "teacher/questions", {
          method: "POST",
          data: { ...s, tenant_id: b.tid },
        })
      ).status,
    ).toBe(422);
  });
});
describe("Uzbek XLSX/CSV preview and atomic idempotent import", () => {
  it("imports exactly 100 Uzbek XLSX rows into A only and commit is idempotent", async () => {
    await h.db.prepare(`
      INSERT INTO tenant_plans(
        tenant_id,plan,expires_at,note,updated_at
      ) VALUES(?,'pro',0,'Import test plan',unixepoch())
    `).bind(a.tid).run();

    const data = [
      headers,
      ...Array.from({ length: 100 }, (_, i) => [
        `Import savoli ${i} ${q()}`,
        "Import fan",
        "",
        "O‘rtacha",
        "Bir nechta javob",
        "A",
        "B",
        "C",
        "",
        "",
        "",
        "",
        "",
        "A|C",
        "Izoh",
        2,
        "",
      ]),
    ];
    const form = new FormData();
    form.append("file", new File([makeXlsx(data)], "savollar.xlsx"));
    const before = await h.db
      .prepare("SELECT COUNT(*) n FROM questions WHERE tenant_id=?")
      .bind(a.tid)
      .first();
    const r = await request(a, "teacher/imports/preview", {
      method: "POST",
      form,
    });
    expect(r.status, r.text).toBe(200);
    expect(r.data.summary).toEqual({ valid: 100, invalid: 0, duplicate: 0 });
    expect(
      (
        await h.db
          .prepare("SELECT COUNT(*) n FROM questions WHERE tenant_id=?")
          .bind(a.tid)
          .first()
      ).n,
    ).toBe(before.n);
    expect((await request(b, "teacher/imports/" + r.data.id)).status).toBe(404);
    expect(
      (
        await request(b, "teacher/imports/" + r.data.id + "/commit", {
          method: "POST",
          data: { policy: "fail-all" },
        })
      ).status,
    ).toBe(404);
    const results = await Promise.all([
      request(a, "teacher/imports/" + r.data.id + "/commit", {
        method: "POST",
        data: { policy: "fail-all" },
      }),
      request(a, "teacher/imports/" + r.data.id + "/commit", {
        method: "POST",
        data: { policy: "fail-all" },
      }),
    ]);
    for (const result of results) {
      expect(result.status, result.text).toBe(200);
      expect(result.data.inserted).toBe(100);
    }
    expect(
      (
        await h.db
          .prepare("SELECT COUNT(*) n FROM questions WHERE tenant_id=?")
          .bind(a.tid)
          .first()
      ).n,
    ).toBe(before.n + 100);
    expect(
      (await request(b, "teacher/questions?category=Import%20fan")).data.total,
    ).toBe(0);
  });
  it("keeps previews larger than D1's 2 MB row limit in private R2 and commits bounded SQL batches", async () => {
    await h.db.prepare(`
      INSERT INTO tenant_plans(
        tenant_id,plan,expires_at,note,updated_at
      ) VALUES(?,'pro',0,'Import test plan',unixepoch())
    `).bind(a.tid).run();

    const text = "Izoh ".repeat(998);
    const lines = [
      "Savol matni,Fan / kategoriya,A varianti,B varianti,To‘g‘ri javob,Javob izohi",
    ];
    for (let i = 0; i < 450; i++)
      lines.push(`Katta import savoli ${i}?,Large Import,Ha,Yo‘q,A,${text}`);
    const form = new FormData();
    form.append("file", new File([lines.join("\n")], "large.csv"));
    const r = await request(a, "teacher/imports/preview", {
      method: "POST",
      form,
    });
    expect(r.status, r.text).toBe(200);
    expect(r.data.summary.valid).toBe(450);
    const job = await h.db
      .prepare("SELECT preview_json,preview_key FROM import_jobs WHERE id=?")
      .bind(r.data.id)
      .first();
    expect(job.preview_json.length).toBeLessThan(500);
    expect(job.preview_key).toContain(a.tid);
    const stored = await (await h.mf.getR2Bucket("FILES")).get(job.preview_key);
    expect(stored.size).toBeGreaterThan(2000000);
    const commit = await request(
      a,
      "teacher/imports/" + r.data.id + "/commit",
      { method: "POST", data: { policy: "fail-all" } },
    );
    expect(commit.status, commit.text).toBe(200);
    expect(commit.data.inserted).toBe(450);
    expect((await request(b, "teacher/imports/" + r.data.id)).status).toBe(404);
    const imported = await h.db
      .prepare("SELECT COUNT(*) AS n FROM questions WHERE tenant_id=? AND category=?")
      .bind(a.tid, "Large Import")
      .first();

    expect(imported.n).toBe(450);

    const unverified = await h.db.prepare(
      `SELECT COUNT(*) AS n
       FROM store_submissions s
       JOIN questions q
         ON q.id=s.question_id AND q.tenant_id=s.tenant_id
       WHERE s.tenant_id=? AND q.category='Large Import'
         AND s.consent_at=0 AND s.license=''
         AND s.consent_source='unverified'
         AND s.consent_actor_id IS NULL`
    ).bind(a.tid).first();

    expect(unverified.n).toBe(450);

  });
  it("reports invalid/formula/duplicate rows; fail-all changes nothing; valid-only commits valid rows", async () => {
    const form = new FormData();
    const title = "Legacy " + q();
    form.append(
      "file",
      new File(
        [
          `\ufefftitle,category,level,kind,option_a,option_b,correct\n${title},Legacy,easy,single,Ha,Yo‘q,A\n${title},Legacy,easy,single,Ha,Yo‘q,A\n=EVIL(),Legacy,easy,single,Ha,Yo‘q,Z\n`,
        ],
        "questions.csv",
      ),
    );
    const r = await request(a, "teacher/imports/preview", {
      method: "POST",
      form,
    });
    expect(r.status, r.text).toBe(200);
    expect(r.data.summary).toEqual({ valid: 1, invalid: 1, duplicate: 1 });
    expect(
      (
        await request(a, "teacher/imports/" + r.data.id + "/commit", {
          method: "POST",
          data: { policy: "fail-all" },
        })
      ).status,
    ).toBe(422);
    const committed = await request(
      a,
      "teacher/imports/" + r.data.id + "/commit",
      { method: "POST", data: { policy: "valid-only" } },
    );
    expect(committed.status, committed.text).toBe(200);
    expect(committed.data.inserted).toBe(1);
  });
  it("rejects disguised file types and oversize requests; real templates are downloadable", async () => {
    const form = new FormData();
    form.append("file", new File(["not a zip"], "fake.xlsx"));
    expect(
      (await request(a, "teacher/imports/preview", { method: "POST", form }))
        .status,
    ).toBe(400);
    const x = await request({}, "templates/questions.xlsx");
    expect(x.status).toBe(200);
    expect(x.headers.get("content-disposition")).toContain("Shablon");
    expect((await request({}, "templates/not-a-template")).status).toBe(404);
    expect(
      (
        await request({}, "auth/login", {
          method: "POST",
          data: { padding: "x".repeat(600 * 1024) },
        })
      ).status,
    ).toBe(413);
  });
});
describe("server-authoritative examination, immutable versions and privacy", () => {
  it("RC04 restricts practice to approved tests and rejects forged grading inputs", async () => {
    const ids=[await createQuestion(h,a,q()),await createQuestion(h,a,q())];
    const card=await createCard(h,a,ids);
    const path="public/practice/"+card.slug;
    expect((await request(b,path)).status).toBe(403);
    expect((await request(b,path+"/grade",{method:"POST",data:{}})).status).toBe(403);
    await h.db.prepare("UPDATE cards SET market_status='approved' WHERE id=?").bind(card.id).run();
    const view=await request(b,path);
    expect(view.status,view.text).toBe(200);
    const order=view.data.questions.map(x=>x.version_id);
    const grade=(u,data)=>request(u,path+"/grade",{method:"POST",data});
    expect((await grade({}, {order,answers:{}})).status).toBe(401);
    for(const data of [
      {order:[order[0],order[0]],answers:{}},
      {order:[order[0]],answers:{}},
      {order:[order[0],"unknown"],answers:{}},
      {order,answers:{[order[0]]:["A","A"]}},
      {order,answers:{[order[0]]:["invalid"]}},
      {order,answers:{unknown:["A"]}},
    ]) expect((await grade(b,data)).status).toBe(422);
    const good=await grade(b,{order,answers:Object.fromEntries(order.map(x=>[x,["A"]]))});
    expect(good.status,good.text).toBe(200);
    expect(good.data.result.percentage).toBe(100);
    expect(await h.db.prepare("SELECT market_solves FROM cards WHERE id=?").bind(card.id).first("market_solves")).toBe(1);
  });
  it("RC04 records simultaneous anti-cheat events without lost increments", async () => {
    const card=await createCard(h,a,[await createQuestion(h,a,q())]);
    const key=randomToken();
    const started=await start(card,"Telemetry test",{resume_key:key});
    expect(started.status,started.text).toBe(201);
    const path="public/attempts/"+started.data.attempt_id+"/violation";
    const replies=await Promise.all(Array.from({length:6},()=>request({attempt:key},path,{method:"POST",data:{type:"tab_switch"}})));
    expect(replies.map(x=>x.status)).toEqual(Array(6).fill(200));
    const row=await h.db.prepare("SELECT violations_count,violation_log_json FROM attempts WHERE id=?").bind(started.data.attempt_id).first();
    expect(row.violations_count).toBe(6);
    expect(JSON.parse(row.violation_log_json)).toHaveLength(6);
  });
  it("RC04 serializes simultaneous first card publication", async () => {
    const qid=await createQuestion(h,a,q());
    const draft=await request(a,"teacher/cards",{method:"POST",data:{title:"Concurrent release",mode:"manual",selected_ids:[qid],question_count:1}});
    expect(draft.status,draft.text).toBe(201);
    const cid=draft.data.id;
    const results=await Promise.all(Array.from({length:2},()=>request(a,"teacher/cards/"+cid+"/status",{method:"POST",data:{status:"active"}})));
    expect(results.every(r=>[200,409].includes(r.status))).toBe(true);
    expect(results.some(r=>r.status===200)).toBe(true);
    expect(await h.db.prepare("SELECT COUNT(*) n FROM card_releases WHERE card_id=?").bind(cid).first("n")).toBe(1);
    expect(await h.db.prepare("SELECT COUNT(*) n FROM card_questions WHERE card_id=?").bind(cid).first("n")).toBe(1);
  });

  it("preserves the legacy automatic difficulty mix with per-student random selection", async () => {
    for (const [level, count] of [
      ["easy", 3],
      ["medium", 5],
      ["hard", 2],
    ])
      for (let i = 0; i < count; i++)
        await createQuestion(h, a, q(), { category: "Auto mix", level });
    const card = await createCard(h, a, [], {
      mode: "auto",
      category: "Auto mix",
      question_count: 10,
      mix: { easy: 30, medium: 50, hard: 20, expert: 0 },
    });
    const key = randomToken(),
      s = await start(card, "Auto Mix Student", { resume_key: key });
    expect(s.status, s.text).toBe(201);
    const view = await request(
      { attempt: key },
      "public/attempts/" + s.data.attempt_id,
    );
    const count = {};
    for (const question of view.data.questions)
      count[question.level] = (count[question.level] || 0) + 1;
    expect(count).toEqual({ easy: 3, medium: 5, hard: 2 });
  });
  it("grades multiple-choice exact matches with weighted points and no partial credit", async () => {
    const first = await createQuestion(h, a, q(), {
      kind: "multiple",
      points: 2,
      options: [
        { id: "A", text: "Bir" },
        { id: "B", text: "Ikki" },
        { id: "C", text: "Uch" },
      ],
      correct: ["A", "C"],
    });
    const second = await createQuestion(h, a, q(), { points: 3 });
    const card = await createCard(h, a, [first, second], {
      show_answers: true,
    });
    const key = randomToken(),
      s = await start(card, "Weighted Student", { resume_key: key }),
      uri = "public/attempts/" + s.data.attempt_id;
    await request({ attempt: key }, uri + "/answers", {
      method: "PUT",
      data: {
        answers: [
          { position: 1, selected: ["A"], revision: 1 },
          { position: 2, selected: ["A"], revision: 1 },
        ],
      },
    });
    await request({ attempt: key }, uri + "/finish", {
      method: "POST",
      data: {},
    });
    const result = await request({ attempt: key }, uri + "/result");
    expect(result.data.result.score).toBe(3);
    expect(result.data.result.max_score).toBe(5);
    expect(result.data.result.percentage).toBe(60);
    expect(result.data.result.incorrect_count).toBe(1);
  });
  it("preserves autosave on resume and grades only saved answers; concurrent finalization produces one result", async () => {
    const ids = [
        await createQuestion(h, a, q()),
        await createQuestion(h, a, q()),
      ],
      card = await createCard(h, a, ids, {
        show_answers: true,
        show_leaderboard: true,
      });
    const key = randomToken();
    const s = await start(card, "Ali Valiyev", { resume_key: key });
    expect(s.status, s.text).toBe(201);
    const aid = s.data.attempt_id;
    const uri = "public/attempts/" + aid;
    const auth = { attempt: key };
    const view = await request(auth, uri);
    expect(view.status).toBe(200);
    expect(view.text).not.toContain('"correct"');
    expect(view.text).not.toContain('"explanation"');
    expect((await request({}, uri)).status).toBe(401);
    expect((await request({ attempt: randomToken() }, uri)).status).toBe(401);
    const answer = await request(auth, uri + "/answers", {
      method: "PUT",
      data: {
        answers: [
          { position: 1, selected: ["A"], revision: 2, active_time_ms: 0 },
          { position: 2, selected: ["B"], revision: 1, active_time_ms: 0 },
        ],
      },
    });
    expect(answer.status, answer.text).toBe(200);
    expect(
      (
        await request(auth, uri + "/answers", {
          method: "PUT",
          data: {
            answers: [
              { position: 1, selected: ["B"], revision: 1, active_time_ms: 0 },
            ],
          },
        })
      ).status,
    ).toBe(200);
    const restored = await request(auth, uri);
    expect(restored.data.questions[0].answer).toEqual(["A"]);
    expect(restored.data.attempt.expires_at).toBe(s.data.expires_at);
    const replay = await start(card, "Ali Valiyev", { resume_key: key });
    expect(replay.data.attempt_id).toBe(aid);
    const finished = await Promise.all([
      request(auth, uri + "/finish", { method: "POST", data: {} }),
      request(auth, uri + "/finish", { method: "POST", data: {} }),
    ]);
    expect(finished.map((x) => x.status)).toEqual([200, 200]);
    const counters = await h.db.prepare("SELECT market_solves,market_score_sum FROM cards WHERE id=?").bind(card.id).first();
    expect(counters.market_solves).toBe(1);
    expect(counters.market_score_sum).toBe(50);
    const r = await request(auth, uri + "/result");
    expect(r.status, r.text).toBe(200);
    expect(r.data.result.percentage).toBe(50);
    expect(r.data.result.correct_count).toBe(1);
    expect(r.data.result.questions[0].correct).toEqual(["A"]);
    expect(
      (
        await request(auth, uri + "/answers", {
          method: "PUT",
          data: { answers: [{ position: 1, selected: ["B"], revision: 3 }] },
        })
      ).status,
    ).toBe(409);
    const leaderboard = await request(
      {},
      "public/cards/" + card.slug + "/leaderboard",
    );
    expect(leaderboard.data.items[0].name).toBe("Ali V.");
    expect(leaderboard.text).not.toContain("Valiyev");
  });
  it("pins the published question version when teacher edits the original", async () => {
    const qid = await createQuestion(h, a, q());
    const card = await createCard(h, a, [qid], { show_answers: true });
    const original = await request(a, "teacher/questions/" + qid);
    const modified = sample(q(), { correct: ["B"] });
    const r = await request(a, "teacher/questions/" + qid, {
      method: "PUT",
      data: modified,
      headers: { "If-Match": String(original.data.question.content_version) },
    });
    expect(r.status, r.text).toBe(200);
    const key = randomToken();
    const s = await start(card, "Snapshot Student", { resume_key: key });
    const uri = "public/attempts/" + s.data.attempt_id;
    const view = await request({ attempt: key }, uri);
    expect(view.data.questions[0].title).toBe(original.data.question.title);
    await request({ attempt: key }, uri + "/answers", {
      method: "PUT",
      data: { answers: [{ position: 1, selected: ["A"], revision: 1 }] },
    });
    await request({ attempt: key }, uri + "/finish", {
      method: "POST",
      data: {},
    });
    expect(
      (await request({ attempt: key }, uri + "/result")).data.result.percentage,
    ).toBe(100);
  });
  it("expiry auto-submits, refresh cannot restart timer and hidden results remain private", async () => {
    const card = await createCard(h, a, [await createQuestion(h, a, q())], {
      show_results: false,
      show_answers: false,
      show_leaderboard: false,
    });
    const key = randomToken(),
      s = await start(card, "Timer Student", { resume_key: key });
    await h.db
      .prepare("UPDATE attempts SET expires_at=? WHERE id=?")
      .bind(tick() - 1, s.data.attempt_id)
      .run();
    const auth = { attempt: key },
      uri = "public/attempts/" + s.data.attempt_id;
    const r = await request(auth, uri);
    expect(r.status, r.text).toBe(200);
    expect(r.data.attempt.status).toBe("submitted");
    expect((await request(auth, uri + "/result")).data.hidden).toBe(true);
    expect(
      (await request({}, "public/cards/" + card.slug + "/leaderboard")).status,
    ).toBe(403);
    expect(
      (
        await request(auth, uri + "/answers", {
          method: "PUT",
          data: { answers: [{ position: 1, selected: ["A"], revision: 1 }] },
        })
      ).status,
    ).toBe(409);
  });
  it("group roster, tenant-local student codes and PIN are enforced", async () => {
    const gid = (
      await request(a, "teacher/groups", {
        method: "POST",
        data: { name: "Roster group" },
      })
    ).data.id;
    const rosterStudent = await request(a, "teacher/students", {
      method: "POST",
      data: {
        name: "Roster Student",
        group_id: gid,
      },
    });
    expect(rosterStudent.status, rosterStudent.text).toBe(201);

    const otherStudent = await request(b, "teacher/students", {
      method: "POST",
      data: { name: "Other Student" },
    });
    expect(otherStudent.status, otherStudent.text).toBe(201);

    const rosterCode = rosterStudent.data.student_code;
    const otherCode = otherStudent.data.student_code;

    expect(rosterCode).toBeTruthy();
    expect(otherCode).toBeTruthy();
    expect(rosterCode).not.toBe(otherCode);
    const card = await createCard(h, a, [await createQuestion(h, a, q())], {
      group_id: gid,
      access_mode: "pin",
      pin: "4321",
    });
    expect((await start(card, "Not roster", { pin: "4321" })).status).toBe(403);
    expect(
      (
        await start(card, "Not roster", {
          pin: "wrong",
          student_code: rosterCode,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await start(card, "Not roster", {
          pin: "4321",
          student_code: otherCode,
        })
      ).status,
    ).toBe(403);
    const key = randomToken(),
      s = await start(card, "Spoofed Name", {
        pin: "4321",
        student_code: rosterCode,
        resume_key: key,
      });
    expect(s.status, s.text).toBe(201);
    expect(
      (await request({ attempt: key }, "public/attempts/" + s.data.attempt_id))
        .data.attempt.student_name,
    ).toBe("Roster Student");
  });
  it("atomic admission enforces attempt limits under concurrent starts", async () => {
    const card = await createCard(h, a, [await createQuestion(h, a, q())]);
    const r = await Promise.all([
      start(card, "Concurrent Student"),
      start(card, "Concurrent Student"),
    ]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
  });
  it("concurrent start retries with the same secret create only one attempt", async () => {
    const card = await createCard(h, a, [await createQuestion(h, a, q())]);
    const resume_key = randomToken();
    const r = await Promise.all([
      start(card, "Retry Student", { resume_key }),
      start(card, "Retry Student", { resume_key }),
    ]);
    expect(
      r.every((x) => [200, 201].includes(x.status)),
      JSON.stringify(r),
    ).toBe(true);
    expect(r[0].data.attempt_id).toBe(r[1].data.attempt_id);
  });
  it("conflicting answers at the same revision are rejected atomically", async () => {
    const card = await createCard(h, a, [await createQuestion(h, a, q())]);
    const key = randomToken(),
      s = await start(card, "Revision Student", { resume_key: key }),
      uri = "public/attempts/" + s.data.attempt_id;
    const r = await Promise.all(
      ["A", "B"].map((value) =>
        request({ attempt: key }, uri + "/answers", {
          method: "PUT",
          data: { answers: [{ position: 1, selected: [value], revision: 1 }] },
        }),
      ),
    );
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    const saved = await request({ attempt: key }, uri);
    const accepted = r[0].status === 200 ? "A" : "B";
    expect(saved.data.questions[0].answer).toEqual([accepted]);
  });
  it("rejects forged grades, repeated option IDs and out-of-range answer positions", async () => {
    const card = await createCard(h, a, [await createQuestion(h, a, q())]);
    const key = randomToken(),
      s = await start(card, "Tamper Student", { resume_key: key }),
      uri = "public/attempts/" + s.data.attempt_id + "/answers";
    expect(
      (
        await request({ attempt: key }, uri, {
          method: "PUT",
          data: {
            answers: [{ position: 1, selected: ["A"], revision: 1 }],
            score: 100,
          },
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await request({ attempt: key }, uri, {
          method: "PUT",
          data: {
            answers: [{ position: 1, selected: ["A", "A"], revision: 1 }],
          },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await request({ attempt: key }, uri, {
          method: "PUT",
          data: { answers: [{ position: 2, selected: ["A"], revision: 1 }] },
        })
      ).status,
    ).toBe(404);
  });
});
describe("Store consent, Owner moderation and operations", () => {
  it("RC06 fails closed before Firebase gateway activation", async () => {
    const access=await request({},"chat/public-access",{method:"POST",data:{code:""}});
    expect(access.status).toBe(200);
    expect(access.data.enabled).toBe(false);
    expect(access.data.gateway_url).toBe("");
    expect((await request(owner,"chat/rooms/public_all")).status).toBe(503);
    expect((await request({},"config")).data.chat_enabled).toBe(false);
  });

  it("RC06 enforces server identity, tenant rooms, moderation, mute and CSRF", async () => {
    await h.close(); h=undefined;
    h=await harness({chat:true});
    a=await h.seedTeacher("Chat Teacher A"); b=await h.seedTeacher("Chat Teacher B"); owner=await h.seedTeacher("Chat Owner","platform_owner");
    await h.db.prepare("UPDATE system_settings SET value_json=json_set(value_json,'$.chat_enabled',json('true'),'$.firebase_db_url',?) WHERE key='platform'").bind(h.firebaseOrigin).run();
    await h.db.prepare("INSERT INTO tenant_plans(tenant_id,plan,expires_at,note,updated_at) VALUES(?,'pro',?,'chat-fixture',?) ON CONFLICT(tenant_id) DO UPDATE SET plan=excluded.plan,expires_at=excluded.expires_at").bind(a.tid,tick()+3600,tick()).run();
    const g=await request(a,"teacher/groups",{method:"POST",data:{name:"Chat Group"}});
    expect(g.status,g.text).toBe(201);
    const group=await h.db.prepare("SELECT id FROM groups WHERE tenant_id=?").bind(a.tid).first();
    await h.db.prepare("INSERT INTO students(id,tenant_id,group_id,student_code,name,created_at) VALUES(?,?,?,?,?,?)").bind("chat-student",a.tid,group.id,"CHAT12345","Chat Student",tick()).run();
    // Cabinet-only mode must never fall back to guest or a raw-code login.
    expect((await request({},"chat/public-access",{method:"POST",data:{cabinet_only:true}})).status).toBe(401);
    expect((await request({},"chat/public-access",{method:"POST",data:{cabinet_only:true,guest:true}})).status).toBe(400);
    expect((await request({},"chat/public-access",{method:"POST",data:{cabinet_only:true,code:"CHAT12345"}})).status).toBe(400);
    const cabinCode="AC4829";
    await h.db.prepare("UPDATE students SET student_code=? WHERE id='chat-student'").bind(cabinCode).run();
    const cabin=await request({},"student-cabinet/login",{method:"POST",data:{code:cabinCode,turnstile_token:"test:student-cabinet"}});
    expect(cabin.status,cabin.text).toBe(200);
    const cabinCookie=/bilimuz_student_cabinet=[^;]+/.exec(cabin.headers.get("set-cookie"))[0];
    const embedded=await request({cookie:cabinCookie},"chat/public-access",{method:"POST",data:{cabinet_only:true}});
    expect(embedded.status,embedded.text).toBe(200);
    expect(embedded.data.cabinet).toBe(true);
    expect(embedded.data.me.id).toBe("stu_chat-student");
    const embeddedCookie=/bilimuz_chat=([^;, ]+)/.exec(embedded.headers.get("set-cookie"))[0];
    const embeddedPath="chat/rooms/"+embedded.data.rooms.find(r=>r.type==="group").id;
    const embeddedUser={cookie:cabinCookie+"; "+embeddedCookie,headers:{"X-Chat-Identity":"stu_chat-student"}};
    expect((await request(embeddedUser,embeddedPath)).status).toBe(200);
    expect((await request({...embeddedUser,cookie:embeddedCookie},embeddedPath)).status).toBe(401);
    // A verified invitation is bound to the actual host, tenant and group.
    await h.db.prepare("INSERT INTO team_battles(id,tenant_id,group_id,host_id,host_kind,title,team_size,question_count,difficulty,coin_pool,created_ms,expires_ms) VALUES(?,?,?,?, 'teacher','Chat Tournament',2,5,'any',100,?,?)").bind("chat-battle",a.tid,group.id,a.uid,Date.now(),Date.now()+60000).run();
    const battleStaff={...a,headers:{"X-Chat-Mode":"studio","X-Chat-Identity":"tch_"+a.uid}};
    const inv=await request(battleStaff,embeddedPath+"/messages",{method:"POST",data:{text:"Untrusted label",battleId:"chat-battle"}});
    expect(inv.status,inv.text).toBe(201);
    expect((await request(embeddedUser,embeddedPath+"/messages",{method:"POST",data:{text:"Not my battle",battleId:"chat-battle"}})).status).toBe(404);
    const initialInvite=await request(embeddedUser,embeddedPath);
    expect(initialInvite.data.messages[inv.data.id]).toMatchObject({verified:true,battleId:"chat-battle",text:"Chat Tournament · 2v2",battleStatus:{status:"lobby",capacity:4,count:0}});
    const joined=await request({cookie:cabinCookie},"team-battles/chat-battle/join",{method:"POST",data:{team:"red"}});
    expect(joined.status,joined.text).toBe(200);
    expect((await request(embeddedUser,embeddedPath)).data.messages[inv.data.id].battleStatus.count).toBe(1);
    expect((await request(battleStaff,"chat/rooms/public_all/messages",{method:"POST",data:{text:"Wrong room",battleId:"chat-battle"}})).status).toBe(403);
    const battleKey="/rooms/"+embedded.data.rooms.find(r=>r.type==="group").id+"/messages/"+inv.data.id;
    h.firebaseData.set(battleKey,{...h.firebaseData.get(battleKey),battleId:"forged-battle"});
    const tampered=(await request(embeddedUser,embeddedPath)).data.messages[inv.data.id];
    expect(tampered.verified).toBe(false);expect(tampered.battleStatus).toBeUndefined();
    await h.db.prepare("UPDATE students SET student_code=? WHERE id='chat-student'").bind("CHAT12345").run();
    const access=await request({},"chat/public-access",{method:"POST",data:{code:"CHAT12345"}});
    expect(access.status,access.text).toBe(200);
    expect(access.data.me.id).toBe("stu_chat-student");
    expect(access.data.firebase_db_url).toBeUndefined();
    const groupRoom=access.data.rooms.find(r=>r.type==="group").id;
    const cookie=/bilimuz_chat=([^;, ]+)/.exec(access.headers.get("set-cookie"))[0];
    const student={cookie,headers:{"X-Chat-Identity":"stu_chat-student"}};
    const staff=(u,role)=>({...u,headers:{"X-Chat-Mode":"studio","X-Chat-Identity":role+"_"+u.uid}});
    const teacher=staff(a,"tch"), outsider=staff(b,"tch"), administrator=staff(owner,"owner");
    const path="chat/rooms/"+groupRoom;
    expect((await request({},path)).status).toBe(401);
    expect((await request({...student,headers:{"X-Chat-Identity":"stu_other"}},path)).status).toBe(401);
    expect((await request(outsider,path)).status).toBe(404);
    expect((await request(administrator,path)).status).toBe(404);
    expect((await request(student,path+"/messages",{method:"POST",data:{text:"Forged",senderRole:"owner"}})).status).toBe(422);
    expect((await request({...teacher,csrf:""},path+"/messages",{method:"POST",data:{text:"No CSRF"}})).status).toBe(403);
    const sent=await request(student,path+"/messages",{method:"POST",data:{text:"Salom"}});
    expect(sent.status,sent.text).toBe(201);
    const mid=sent.data.id, key="/rooms/"+groupRoom+"/messages/"+mid;
    expect(h.firebaseData.get(key).senderRole).toBe("student");
    expect(h.firebaseData.get(key).senderName).toBe("Chat Student");
    h.firebaseData.set("/rooms/"+groupRoom+"/messages/legacy",{senderId:"stu_chat-student",senderName:"Fake Admin",senderRole:"owner",text:"Legacy",ts:1});
    const state=await request(student,path);
    expect(state.status,state.text).toBe(200);
    expect(state.data.messages[mid].verified).toBe(true);
    expect(state.data.messages[mid].proof).toBeUndefined();
    expect(state.data.messages.legacy.senderRole).toBe("legacy");
    expect((await request(student,path+"/messages/legacy",{method:"DELETE"})).status).toBe(403);
    expect((await request(student,path+"/pin",{method:"PUT",data:{id:mid}})).status).toBe(403);
    expect((await request(teacher,path+"/pin",{method:"PUT",data:{id:mid}})).status).toBe(200);
    expect((await request(teacher,path+"/mutes/stu_chat-student",{method:"PUT",data:{minutes:10}})).status).toBe(200);
    expect((await request(student,path+"/messages",{method:"POST",data:{text:"Muted"}})).status).toBe(403);
    expect((await request(student,path+"/messages/"+mid,{method:"DELETE"})).status).toBe(200);
    expect(h.firebaseData.has(key)).toBe(false);
    await h.db.prepare("UPDATE tenant_plans SET expires_at=1 WHERE tenant_id=?").bind(a.tid).run();
    expect((await request(student,path)).status).toBe(404);
    expect((await request(teacher,path)).status).toBe(404);
    await h.db.prepare("UPDATE students SET status='archived' WHERE id='chat-student'").run();
    expect((await request(student,path)).status).toBe(401);
    const guest=await request({},"chat/public-access",{method:"POST",data:{}});
    const guestCookie=/bilimuz_chat=([^;, ]+)/.exec(guest.headers.get("set-cookie"))[0];
    const guestUser={cookie:guestCookie,headers:{"X-Chat-Identity":guest.data.guest_id}};
    expect((await request(guestUser,path)).status).toBe(404);
    const publicMessage=await request(guestUser,"chat/rooms/public_all/messages",{method:"POST",data:{text:"Salom",guestName:"Guest"}});
    expect(publicMessage.status,publicMessage.text).toBe(201);
    expect((await request(teacher,"chat/rooms/public_all/pin",{method:"PUT",data:{id:publicMessage.data.id}})).status).toBe(403);
    expect((await request(administrator,"chat/rooms/public_all/pin",{method:"PUT",data:{id:publicMessage.data.id}})).status).toBe(200);
    const count=h.firebaseCalls.length;
    await h.db.prepare("UPDATE system_settings SET value_json=json_set(value_json,'$.firebase_db_url','https://other.firebaseio.com') WHERE key='platform'").run();
    expect((await request(guestUser,"chat/rooms/public_all")).status).toBe(503);
    expect(h.firebaseCalls.length).toBe(count);
  },60000);

  it("RC05 protects homework deadlines and graded submissions", async () => {
    const code = "RC05HW01";
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind("rc05-student",a.tid,code,"Student",tick()).run();
    const create = await request(a,"teacher/assignments",{method:"POST",data:{title:"Homework RC05",kind:"text",due_at:tick()+3600}});
    expect(create.status,create.text).toBe(201);
    const aid=create.data.id;
    const submit=(text)=>request({},`public/assignments/student/${code}/${aid}/submit`,{method:"POST",data:{answer_text:text}});
    expect((await submit("First answer")).status).toBe(200);
    const sub=await h.db.prepare("SELECT * FROM assignment_submissions WHERE assignment_id=?").bind(aid).first();
    const grade=(status,score)=>request(a,`teacher/assignments/${aid}/submissions/${sub.id}/grade`,{method:"PUT",data:{status,score,feedback:"Teacher feedback"}});
    const preGrade = await request({},`public/assignments/shop/${code}`);
    expect((await grade("graded",null)).status).toBe(422);
    expect((await grade("graded",90)).status).toBe(200);
    const postGrade = await request({},`public/assignments/shop/${code}`);
    expect(postGrade.data.xp-preGrade.data.xp).toBe(27);
    expect(postGrade.data.balance-preGrade.data.balance).toBe(15);
    expect((await grade("graded",90)).status).toBe(200);
    const repeatedGrade = await request({},`public/assignments/shop/${code}`);
    expect(repeatedGrade.data.xp).toBe(postGrade.data.xp);
    expect(repeatedGrade.data.balance).toBe(postGrade.data.balance);
    expect((await submit("Forbidden edit")).status).toBe(409);
    expect((await h.db.prepare("SELECT answer_text FROM assignment_submissions WHERE id=?").bind(sub.id).first()).answer_text).toBe("First answer");
    expect((await grade("returned",null)).status).toBe(200);
    expect((await submit("Corrected answer")).status).toBe(200);
    const updated=await h.db.prepare("SELECT * FROM assignment_submissions WHERE id=?").bind(sub.id).first();
    expect(updated.status).toBe("submitted");
    expect(updated.score).toBeNull();
    expect(updated.graded_at).toBeNull();
    expect(updated.feedback).toBe("");
    await h.db.prepare("UPDATE assignments SET due_at=? WHERE id=?").bind(tick()-1,aid).run();
    expect((await submit("Late answer")).status).toBe(409);
    expect((await h.db.prepare("SELECT answer_text FROM assignment_submissions WHERE id=?").bind(sub.id).first()).answer_text).toBe("Corrected answer");
  });

  it("RC05 serializes coin purchases and preserves daily reward markers", async () => {
    const code="RC05COIN";
    const student="rc05-coins";
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind(student,a.tid,code,"Coins",tick()).run();
    await h.db.prepare("INSERT INTO student_cosmetics(student_id,bonus_coins,updated_at) VALUES(?,?,?)").bind(student,100,tick()).run();
    const shop=(route,data={})=>request({},`public/assignments/shop/${code}/${route}`,{method:"POST",data});
    const purchases=await Promise.all([shop("buy",{item_id:"emerald_glow"}),shop("buy",{item_id:"astronaut"})]);
    expect(purchases.filter(r=>r.status===200)).toHaveLength(1);
    expect(purchases.every(r=>[200,400,409].includes(r.status))).toBe(true);
    let stored=await h.db.prepare("SELECT * FROM student_cosmetics WHERE student_id=?").bind(student).first();
    expect([80,90]).toContain(stored.spent_coins);
    expect(JSON.parse(stored.owned_json)).toHaveLength(1);
    const checkins=await Promise.all([shop("checkin"),shop("checkin")]);
    expect(checkins.filter(r=>r.status===200)).toHaveLength(1);
    expect((await shop("quest-visit",{quest_id:"q_book"})).status).toBe(200);
    expect((await shop("quest-visit",{quest_id:"q_game"})).status).toBe(200);
    const claims=await Promise.all([shop("quest-claim",{quest_id:"q_book"}),shop("quest-claim",{quest_id:"q_book"})]);
    expect(claims.filter(r=>r.status===200)).toHaveLength(1);
    expect((await shop("quest-claim",{quest_id:"q_game"})).status).toBe(200);
    stored=await h.db.prepare("SELECT * FROM student_cosmetics WHERE student_id=?").bind(student).first();
    expect(stored.bonus_coins).toBe(130);
    const daily=JSON.parse(stored.daily_quests_json);
    expect(daily.claimed.sort()).toEqual(["q_book","q_game"]);
    expect(daily.book_done_date).toBe(daily.date);
    expect(daily.game_done_date).toBe(daily.date);
    expect((await shop("buy",{item_id:"__proto__"})).status).toBe(404);
  });

  it("RC05 rejects mislabeled PDF uploads", async () => {
    const form=new FormData();
    form.append("file",new Blob(["not a PDF"],{type:"application/pdf"}),"bad.pdf");
    expect((await request(a,"teacher/library/import-pdf",{method:"POST",form})).status).toBe(400);
  });

  it("billing integrity serializes payment approval and blocks replay across order types", async () => {
    const { settleOrder, matchPayment } = await import("../apps/api/billing-integrity.ts");
    const ts=tick();
    const addTeacher=async (oid,amount) => h.db.prepare(`INSERT INTO billing_orders(id,tenant_id,user_id,plan,months,base_amount,unique_amount,status,created_at,expires_at) VALUES(?,?,?,'pro',1,49000,?,'pending',?,?)`).bind(oid,a.tid,a.uid,amount,ts-10,ts+1800).run();
    const webhook=(data,secret="test-only-billing-secret")=>request({},"billing/auto-webhook",{method:"POST",data,headers:{"x-webhook-secret":secret}});
    expect((await webhook({amount:49101},"invalid")).status).toBe(403);
    expect((await webhook({amount:49101})).status).toBe(409);
    await addTeacher("webhook1",49201);
    const w=await webhook({amount:49201,transaction_id:"BANK-WEBHOOK-TEST",occurred_at:ts});
    expect(w.status,w.text).toBe(200);
    expect(w.data.matched).toBe(true);
    expect((await webhook({amount:49201,transaction_id:"BANK-WEBHOOK-TEST",occurred_at:ts})).data.duplicate).toBe(true);
    // Reset only the synthetic plan fixture to isolate the following concurrency test.
    await h.db.prepare("DELETE FROM tenant_plans WHERE tenant_id=?").bind(a.tid).run();
    await addTeacher("race1",49101);
    const payment={transactionId:"BANK-TEST-RACE-1",amount:49101,occurredAt:ts};
    const results=await Promise.all([settleOrder(h.db,"billing_orders","race1",payment),settleOrder(h.db,"billing_orders","race1",payment)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const expiry=Number(await h.db.prepare("SELECT expires_at FROM tenant_plans WHERE tenant_id=?").bind(a.tid).first("expires_at"));
    expect(expiry).toBeGreaterThanOrEqual(ts+30*86400);
    expect(expiry).toBeLessThan(ts+30*86400+60);
    await h.db.prepare(`INSERT INTO learner_billing_orders(id,user_id,plan,months,base_amount,unique_amount,status,created_at,expires_at) VALUES('learner-replay',?,'learner_books',1,29000,49101,'pending',?,?)`).bind(b.uid,ts-10,ts+1800).run();
    expect(await settleOrder(h.db,"learner_billing_orders","learner-replay",{...payment,manual:true})).toBe(false);
    expect((await matchPayment(h.db,payment)).duplicate).toBe(true);
    await addTeacher("collision",49101);
    const conflict=await matchPayment(h.db,{...payment,transactionId:"BANK-TEST-COLLISION"});
    expect(conflict.ambiguous).toBe(true);
    expect((await h.db.prepare("SELECT status FROM billing_orders WHERE id='collision'").first()).status).toBe("pending");
    await h.db.prepare("UPDATE billing_orders SET status='rejected' WHERE id='collision'").run();
    expect(await settleOrder(h.db,"billing_orders","collision",{...payment,transactionId:"BANK-REJECTED-TEST",manual:true})).toBe(false);
    expect(await settleOrder(h.db,"learner_billing_orders","learner-replay",{...payment,transactionId:"BANK-OLD-TRANSACTION",occurredAt:ts-100})).toBe(false);
    expect((await request(owner,"owner/billing/orders/race1/approve",{method:"POST",data:{}})).status).toBe(200);
    expect((await request(owner,"owner/test-orders/missing/decision",{method:"POST",data:{status:"paid"}})).status).toBe(409);
  });

  it("billing integrity allocates unique amounts and consumes promo and product keys atomically", async () => {
    const { insertOrder, redeemProductKey } = await import("../apps/api/billing-integrity.ts");
    const ts=tick();
    const teacherSql=`INSERT INTO billing_orders(id,tenant_id,user_id,plan,months,base_amount,unique_amount,status,created_at,expires_at) VALUES(?,?,?,'pro',1,49000,?,'pending',?,?)`;
    const learnerSql=`INSERT INTO learner_billing_orders(id,user_id,plan,months,base_amount,unique_amount,status,created_at,expires_at) VALUES(?,?,'learner_books',1,29000,?,'pending',?,?)`;
    const results=await Promise.allSettled([
      insertOrder(h.db,"billing_orders","alloc-teacher",teacherSql,["alloc-teacher",a.tid,a.uid,49101,ts,ts+1800],49101,ts),
      insertOrder(h.db,"learner_billing_orders","alloc-learner",learnerSql,["alloc-learner",b.uid,49101,ts,ts+1800],49101,ts),
    ]);
    expect(results.filter(x=>x.status==="fulfilled")).toHaveLength(1);
    await h.db.prepare("INSERT INTO billing_keys(id,code,plan,days,max_uses,created_at) VALUES('one-key','ONE-KEY-TEST','pro',30,1,?)").bind(ts).run();
    const redemptions=await Promise.allSettled([redeemProductKey(h.db,a.tid,"one-key"),redeemProductKey(h.db,b.tid,"one-key")]);
    expect(redemptions.filter(x=>x.status==="fulfilled")).toHaveLength(1);
    expect(await h.db.prepare("SELECT used_count FROM billing_keys WHERE id='one-key'").first("used_count")).toBe(1);
    await h.db.prepare("INSERT INTO library_books(id,tenant_id,title,subject,published,moderation_status,price_uzs,created_at,updated_at) VALUES('promo-book',?,'Promo book','Math',1,'approved',12000,?,?)").bind(a.tid,ts,ts).run();
    await h.db.prepare("INSERT INTO content_promo_codes(id,code,max_uses,created_at) VALUES('one-promo','ONE-PROMO',1,?)").bind(ts).run();
    const buy=u=>request(u,"library/promo-book/buy",{method:"POST",data:{buyer_name:"Test buyer",promo_code:"ONE-PROMO"}});
    const purchases=await Promise.all([buy(a),buy(b)]);
    expect(purchases.filter(x=>x.status===201)).toHaveLength(1);
    expect(await h.db.prepare("SELECT used_count FROM content_promo_codes WHERE id='one-promo'").first("used_count")).toBe(1);
    expect(await h.db.prepare("SELECT COUNT(*) n FROM library_book_orders WHERE book_id='promo-book' AND status='paid'").first("n")).toBe(1);
  });


  it("education access verifies official licences, active student codes and revocation without bypassing purchases", async () => {
    const student = { headers: { "X-Student-Code": "A123456789ABCDEF0123456789ABCDEF" } };
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES('education-student',?,'A123456789ABCDEF0123456789ABCDEF','Student',?)").bind(a.tid,tick()).run();
    const rights = { enabled:true,publication_rights:true,reason:"Verified official education rights" };
    const publication = await request(owner,"owner/store-items",{method:"POST",data:{question:sample(q(),{category:"Education test"}),publication_rights:true,license:"CC-BY-4.0"}});
    expect(publication.status,publication.text).toBe(201);
    const created = await request(owner,"owner/paid-tests/create",{method:"POST",data:{title:"Education test",category:"Education test",question_count:1,price_uzs:15000}});
    expect(created.status,created.text).toBe(201);
    const path = "public/practice/" + created.data.slug;
    const grant = "owner/paid-tests/" + created.data.id + "/education-access";
    expect((await request(student,path)).data.questions).toEqual([]);
    expect((await request(a,grant,{method:"PUT",data:rights})).status).toBe(403);
    expect((await request(owner,grant,{method:"PUT",data:{...rights,publication_rights:false}})).status).toBe(422);
    const enabled = await request(owner,grant,{method:"PUT",data:rights});
    expect(enabled.status,enabled.text).toBe(200);
    expect((await request({},path)).data.questions).toEqual([]);
    expect((await request(b,path)).data.questions).toEqual([]);
    const pack = await request(student,path);
    expect(pack.status,pack.text).toBe(200);
    expect(pack.data.card.unlocked_via).toBe("student_education");
    expect(pack.data.questions).toHaveLength(1);
    expect(pack.data.questions[0]).not.toHaveProperty("correct");
    const order = [pack.data.questions[0].version_id];
    const grade = {method:"POST",data:{order,answers:{[order[0]]:["A"]},duration_seconds:5}};
    const firstGrade = await request(student,path+"/grade",grade);
    expect(firstGrade.status,firstGrade.text).toBe(200);
    expect(firstGrade.data.result.practice_saved).toBe(true);
    expect(firstGrade.data.result.earned_coins).toBeGreaterThan(0);
    const repeat = await request(student,path+"/grade",grade);
    expect(repeat.data.result).toMatchObject({practice_saved:false,earned_coins:0});
    const progress = await request({},"public/assignments/shop/A123456789ABCDEF0123456789ABCDEF");
    expect(progress.data.balance).toBe(firstGrade.data.result.earned_coins);
    expect(progress.data.xp).toBeGreaterThan(0);
    // Existing short code remains usable only via the verified cabinet session.
    const legacyCode="L48291";
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES('education-legacy',?,?,'Legacy Student',?)").bind(a.tid,legacyCode,tick()).run();
    expect((await request({headers:{"X-Student-Code":legacyCode}},path)).data.questions).toEqual([]);
    const legacyLogin=await request({},"student-cabinet/login",{method:"POST",data:{code:legacyCode,turnstile_token:"test:student-cabinet"}});
    expect(legacyLogin.status,legacyLogin.text).toBe(200);
    const legacySession={cookie:/bilimuz_student_cabinet=[^;]+/.exec(legacyLogin.headers.get("set-cookie"))[0]};
    const legacyPack=await request(legacySession,path);
    expect(legacyPack.data.questions).toHaveLength(1);
    const legacyGrade=await request(legacySession,path+"/grade",grade);
    expect(legacyGrade.status,legacyGrade.text).toBe(200);
    expect(legacyGrade.data.result.practice_saved).toBe(true);
    expect((await h.db.prepare("SELECT COUNT(*) n FROM student_practice_results WHERE student_id='education-legacy' AND tenant_id=?").bind(a.tid).first()).n).toBe(1);
    expect((await h.db.prepare("SELECT student_code FROM students WHERE id='education-legacy'").first()).student_code).toBe(legacyCode);
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES('education-duplicate',?,'A123456789ABCDEF0123456789ABCDEF','Duplicate',?)").bind(b.tid,tick()).run();
    expect((await request(student,path)).data.questions).toEqual([]);
    await h.db.prepare("DELETE FROM students WHERE id='education-duplicate'").run();
    await h.db.prepare("UPDATE students SET status='archived' WHERE id='education-student'").run();
    expect((await request(student,path+"/grade",grade)).status).toBe(401);
    await h.db.prepare("UPDATE students SET status='active' WHERE id='education-student'").run();
    expect((await request(owner,grant,{method:"PUT",data:{...rights,enabled:false,publication_rights:false}})).status).toBe(200);
    expect((await request(student,path)).data.questions).toEqual([]);
    expect((await request(student,path+"/grade",grade)).status).toBe(403);
    await h.db.prepare("INSERT INTO learner_plans(user_id,plan,expires_at,updated_at) VALUES(?,'learner_pro',?,?)").bind(b.uid,tick()+600,tick()).run();
    expect((await request(b,path)).data.questions).toHaveLength(1);
    const thirdParty = await createCard(h,a,[await createQuestion(h,a,q())]);
    await h.db.prepare("UPDATE cards SET price_uzs=15000,market_status='approved' WHERE id=?").bind(thirdParty.id).run();
    expect((await request(owner,"owner/paid-tests/"+thirdParty.id+"/education-access",{method:"PUT",data:rights})).status).toBe(403);
    expect((await request(student,"public/practice/"+thirdParty.slug)).data.questions).toEqual([]);
  });

  it("education book grants bind the current chapters and PDF and preserve account isolation", async () => {
    const student = { headers: { "X-Student-Code":"B123456789ABCDEF0123456789ABCDEF" } };
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES('education-reader',?,'B123456789ABCDEF0123456789ABCDEF','Reader',?)").bind(a.tid,tick()).run();
    const created = await request(owner,"owner/library-books/create",{method:"POST",data:{title:"Education book",subject:"Math",price_uzs:12000,chapter_title:"Preview",chapter_content:"Preview contents"}});
    expect(created.status,created.text).toBe(201);
    const book = created.data.id;
    const second = await request(owner,"owner/library-books/"+book+"/chapters",{method:"POST",data:{title:"Second chapter",content:"Restricted second chapter"}});
    expect(second.status,second.text).toBe(201);
    const key = "libpdf/tenant_bilimuz_official/"+book+".pdf";
    await h.db.prepare("UPDATE library_books SET pdf_key=?,pdf_name='education.pdf',pdf_size=7 WHERE id=?").bind(key,book).run();
    const bucket = await h.mf.getR2Bucket("FILES");
    await bucket.put(key,"fixture",{httpMetadata:{contentType:"application/pdf"}});
    const path = "library/"+book;
    const media = "media/"+key;
    const grant = "owner/library-books/"+book+"/education-access";
    const rights = {enabled:true,publication_rights:true,reason:"Verified education book distribution rights"};
    expect((await request(student,path)).data.chapters[1].locked).toBe(true);
    expect((await request(student,media)).status).toBe(404);
    const enabled = await request(owner,grant,{method:"PUT",data:rights});
    expect(enabled.status,enabled.text).toBe(200);
    expect((await request(student,path)).data.chapters[1].content).toBe("Restricted second chapter");
    expect((await request(student,media)).status).toBe(200);
    expect((await request({},media)).status).toBe(401);
    expect((await request(b,media)).status).toBe(404);
    expect((await request(student,"teacher/library")).status).toBe(401);
    await bucket.put(key,"changed",{httpMetadata:{contentType:"application/pdf"}});
    expect((await request(student,media)).status).toBe(404);
    expect((await request(student,path)).data.book.unlocked).toBe(false);
    expect((await request(owner,grant,{method:"PUT",data:rights})).status).toBe(200);
    await h.db.prepare("UPDATE library_chapters SET content='Changed chapter' WHERE book_id=? AND position=2").bind(book).run();
    expect((await request(student,path)).data.chapters[1].locked).toBe(true);
    expect((await request(owner,grant,{method:"PUT",data:rights})).status).toBe(200);
    await h.db.prepare("UPDATE tenants SET status='blocked' WHERE id=?").bind(a.tid).run();
    expect((await request(student,media)).status).toBe(401);
    expect((await request(owner,grant,{method:"PUT",data:{...rights,enabled:false,publication_rights:false}})).status).toBe(200);
  });

  it("blocks unpaid test admission and practice across entry points", async () => {
    const card = await createCard(h,a,[await createQuestion(h,a,q())]);
    await h.db.prepare("UPDATE cards SET price_uzs=15000,market_status='approved' WHERE id=?").bind(card.id).run();
    expect((await start(card)).status).toBe(401);
    expect((await request(b,"public/cards/"+card.slug+"/attempts",{
      method:"POST",data:{name:"Test student",resume_key:randomToken()}
    })).status).toBe(403);
    const preview = await request(b,"public/practice/"+card.slug);
    expect(preview.status).toBe(200);
    expect(preview.data.questions).toEqual([]);
    expect((await request(b,"public/practice/"+card.slug+"/grade",{method:"POST",data:{}})).status).toBe(403);
    await h.db.prepare(`INSERT INTO test_card_orders(id,card_id,card_slug,user_id,amount,unique_amount,status,unlock_token,created_at,expires_at,paid_at)
      VALUES('rc-test-order',?,?,?,15000,15101,'paid','rc-test-token',?,?,?)`).bind(card.id,card.slug,b.uid,tick(),tick()+60,tick()).run();
    expect((await request({},"public/practice/order/rc-test-order/status")).status).toBe(401);
    expect((await request(a,"public/practice/order/rc-test-order/status")).status).toBe(404);
    expect((await request(b,"public/practice/order/rc-test-order/status")).data.paid).toBe(true);
    const purchased = await request(b,"public/practice/"+card.slug);
    expect(purchased.data.questions.length).toBe(1);
    expect((await request(b,"public/cards/"+card.slug+"/attempts",{
      method:"POST",data:{name:"Paid student",resume_key:randomToken()}
    })).status).toBe(201);

  });

  it("protects private R2 documents and paid book content", async () => {
    const bucket = await h.mf.getR2Bucket("FILES");
    const book = "rc-private-book";
    const pdf = `libpdf/${a.tid}/${book}.pdf`;
    await h.db.prepare(`INSERT INTO library_books(id,tenant_id,title,subject,published,moderation_status,pdf_key,pdf_name,pdf_size,price_uzs,created_at,updated_at)
      VALUES(?,?,'Paid book','Math',1,'approved',?,'book.pdf',7,12000,?,?)`).bind(book,a.tid,pdf,tick(),tick()).run();
    await bucket.put(pdf,"fixture",{httpMetadata:{contentType:"application/pdf"}});
    const path="media/"+pdf;
    expect((await request({},path)).status).toBe(401);
    expect((await request(b,path)).status).toBe(404);
    expect((await request(b,"teacher/library/copy/"+book,{method:"POST",data:{}})).status).toBe(403);
    const own=await request(a,path);
    expect(own.status).toBe(200);
    expect(own.headers.get("cache-control")).toContain("no-store");
    expect((await request(owner,path)).status).toBe(200);
    await h.db.prepare(`INSERT INTO library_book_orders(id,book_id,user_id,amount,unique_amount,status,unlock_token,created_at,expires_at,paid_at)
      VALUES('rc-book-order',?,?,12000,12101,'paid','rc-book-token',?,?,?)`).bind(book,b.uid,tick(),tick()+60,tick()).run();
    expect((await request(a,"library/order/rc-book-order/status")).status).toBe(404);
    expect((await request(b,"library/order/rc-book-order/status")).data.paid).toBe(true);
    expect((await request(b,path)).status).toBe(200);
    await h.db.prepare("DELETE FROM library_book_orders WHERE id='rc-book-order'").run();

    await h.db.prepare("UPDATE library_books SET price_uzs=0 WHERE id=?").bind(book).run();
    expect((await request(b,path)).status).toBe(200);
    await bucket.put("receipts/rc.webp","fixture",{httpMetadata:{contentType:"image/webp"}});
    expect((await request({},"media/receipts/rc.webp")).status).toBe(401);
    expect((await request(b,"media/receipts/rc.webp")).status).toBe(404);
    await bucket.put("qimg/rc/bad.png","<html>bad</html>",{httpMetadata:{contentType:"text/html"}});
    expect((await request({},"media/qimg/rc/bad.png")).status).toBe(404);
  });

  it("rejects ambiguous global student codes and permits bounded assignment uploads", async () => {
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind("rc-student-a",a.tid,"RC12345","Student A",tick()).run();
    const file = new FormData();
    file.append("file",new Blob([new Uint8Array(600*1024)],{type:"application/pdf"}),"fixture.pdf");
    const uploaded = await request({},"public/assignments/student/RC12345/upload",{method:"POST",form:file});
    expect(uploaded.status,uploaded.text).toBe(200);
    const bucket=await h.mf.getR2Bucket("FILES");
    const object=await bucket.head(uploaded.data.file_key);
    expect(object.customMetadata.student_id).toBe("rc-student-a");
    await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,?)").bind("rc-student-b",b.tid,"RC12345","Student B",tick()).run();
    expect((await request({},"public/parent/RC12345")).status).toBe(404);
    expect((await request({},"public/assignments/student/RC12345")).status).toBe(404);
    expect((await request({},"chat/public-access?code=RC12345")).data.me).toBeNull();
  });

  it("rejects Telegram webhook without a configured secret", async () => {
    expect((await request({},"tgbot/webhook",{method:"POST",data:{}})).status).toBe(403);
  });

  it("verifies combined D1 and R2 disaster recovery", async () => {
    const { createBackup } =
      await import("../apps/api/backup.ts");

    const { backupR2 } =
      await import("../scripts/r2-backup.mjs");

    const { restoreR2Local } =
      await import("../scripts/r2-restore.mjs");

    const { createR2Inventory } =
      await import("../scripts/r2-inventory.mjs");

    const { randomBytes } =
      await import("node:crypto");

    const { spawnSync } =
      await import("node:child_process");

    const {
      mkdtemp, mkdir, writeFile, rm,
    } = await import("node:fs/promises");

    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");

    const db = await h.mf.getD1Database("DB");
    const bucket = await h.mf.getR2Bucket("FILES");

    const root = await mkdtemp(
      join(tmpdir(),"bilimuz-combined-recovery-")
    );

    const key = randomBytes(32);

    let recovered;

    try {
      const tenant = await db.prepare(
        "SELECT id FROM tenants ORDER BY id LIMIT 1"
      ).first();

      expect(tenant).toBeTruthy();

      const bookId = "recovery-book-fixture";

      const pdfKey =
        `libpdf/${tenant.id}/${bookId}.pdf`;

      const coverKey =
        `library/covers/${bookId}.webp`;

      const pdf = randomBytes(8192);
      const cover = randomBytes(1024);

      await bucket.put(pdfKey,pdf,{
        httpMetadata:{
          contentType:"application/pdf",
        },
      });

      await bucket.put(coverKey,cover,{
        httpMetadata:{
          contentType:"image/webp",
        },
      });

      await db.prepare(`
        INSERT INTO library_books(
          id,tenant_id,title,subject,summary,
          tags,author_name,linked_card_slug,
          published,moderation_status,
          pdf_key,pdf_name,pdf_size,cover_key,
          views_count,created_at,updated_at
        )
        VALUES(
          ?,?,'Recovery test','Test','',
          '','','',0,'pending',
          ?,'recovery.pdf',?,?,0,1000,1000
        )
      `).bind(
        bookId,tenant.id,
        pdfKey,pdf.length,coverKey
      ).run();

      // 1. Create encrypted D1 backup.
      const backup = await createBackup({
        DB:db,
        FILES:bucket,
        BACKUP_ENCRYPTION_KEY:
          key.toString("base64"),
      },2);

      const manifest = await db.prepare(
        "SELECT * FROM backup_manifest WHERE id=?"
      ).bind(backup.id).first();

      expect(manifest.format_version).toBe(2);

      const object = await bucket.get(
        manifest.object_key
      );

      const d1File = join(root,"database.aesgcm");

      await writeFile(
        d1File,
        Buffer.from(await object.arrayBuffer()),
        {mode:0o600,flag:"wx"}
      );

      // 2. Create encrypted R2 application backup.
      const r2Directory = join(root,"r2-backup");

      const r2Backup = await backupR2(
        bucket,r2Directory,key,{pageSize:2}
      );

      expect(r2Backup.ok).toBe(true);

      // 3. Restore D1 into a fresh local SQLite database.
      const parent = join(root,"database-restore");

      await mkdir(parent,{mode:0o700});

      const env = {
        ...process.env,
        BACKUP_ENCRYPTION_KEY:
          key.toString("base64"),
      };

      delete env.CLOUDFLARE_API_TOKEN;
      delete env.CLOUDFLARE_ACCOUNT_ID;
      delete env.GOOGLE_APPLICATION_CREDENTIALS;

      const restoredDB = spawnSync(
        process.execPath,
        [
          "scripts/restore-backup-v2.mjs",
          "--file",d1File,
          "--sha256",backup.sha256,
          "--directory",parent,
        ],
        {
          env,
          encoding:"utf8",
          timeout:60000,
        }
      );

      expect(
        restoredDB.status,
        restoredDB.stderr
      ).toBe(0);

      const databaseReport =
        JSON.parse(restoredDB.stdout);

      expect(databaseReport.ok).toBe(true);

      expect(
        databaseReport.activation_allowed
      ).toBe(false);

      const databasePath = databaseReport.database;

      expect(typeof databasePath).toBe("string");

      // 4. Restore R2 into an isolated local bucket.
      recovered = await restoreR2Local(
        r2Directory,
        join(root,"r2-restored"),
        key,
        r2Backup.manifest_sha256
      );

      expect(recovered.report.ok).toBe(true);
      expect(recovered.report.remote).toBe(false);

      expect(
        Buffer.from(
          await (
            await recovered.bucket.get(pdfKey)
          ).arrayBuffer()
        )
      ).toEqual(pdf);

      expect(
        Buffer.from(
          await (
            await recovered.bucket.get(coverKey)
          ).arrayBuffer()
        )
      ).toEqual(cover);

      // 5. Scan references against actual restored R2.
      const inventoryPath = join(root,"inventory.json");

      async function scanReferences(details=false) {
        const inventory = await createR2Inventory(
          recovered.bucket
        );

        await writeFile(
          inventoryPath,
          JSON.stringify(inventory),
          {mode:0o600}
        );

        return spawnSync(
          "python3",
          [
            "scripts/check-r2-references.py",
            "--database",databasePath,
            "--inventory",inventoryPath,
            ...(details ? ["--details"] : []),
          ],
          {
            encoding:"utf8",
            timeout:30000,
          }
        );
      }

      const result = await scanReferences();

      expect(result.status,result.stderr).toBe(0);

      const report = JSON.parse(result.stdout);

      expect(report.ok).toBe(true);
      expect(report.required_objects)
        .toBeGreaterThanOrEqual(2);

      expect(report.missing_required).toBe(0);
      expect(report.blocking_issues).toBe(0);
      expect(report.activation_allowed).toBe(false);

      console.log("COMBINED D1 AND R2 RESTORE: PASS");
      console.log("RESTORED REFERENCES: PASS");

      // 6. Simulate missing content in recovery only.
      await recovered.bucket.delete(pdfKey);

      const damaged = await scanReferences(true);

      expect(damaged.status).toBe(2);

      const damagedReport =
        JSON.parse(damaged.stdout);

      expect(damagedReport.ok).toBe(false);
      expect(damagedReport.missing_required).toBe(1);

      expect(
        damagedReport.issues.some(issue =>
          issue.type === "missing_object" &&
          issue.source ===
            "library_books.pdf_key:" + bookId
        )
      ).toBe(true);

      console.log("MISSING RECOVERY FILE DETECTION: PASS");

      // 7. Verify that the original data is unchanged.
      expect(
        Buffer.from(
          await (
            await bucket.get(pdfKey)
          ).arrayBuffer()
        )
      ).toEqual(pdf);

      expect(
        await db.prepare(
          "SELECT pdf_key FROM library_books WHERE id=?"
        ).bind(bookId).first("pdf_key")
      ).toBe(pdfKey);

      console.log("ORIGINAL SOURCE PROTECTION: PASS");

    } finally {
      try {
        if (recovered) await recovered.close();
      } finally {
        key.fill(0);

        await rm(root,{
          recursive:true,
          force:true,
        });
      }
    }
  },120000);

  it("protects retained data when daily backup verification fails", async () => {
    const { runDailyMaintenance } =
      await import("../apps/api/backup.ts");

    const { randomBytes } = await import("node:crypto");

    const db = await h.mf.getD1Database("DB");
    const bucket = await h.mf.getR2Bucket("FILES");

    let cleanupCalls = 0;

    const guardedDB = {
      prepare(sql) {
        if (/^\s*DELETE\s+FROM/i.test(sql))
          cleanupCalls++;

        return db.prepare(sql);
      },

      batch(statements) {
        return db.batch(statements);
      },
    };

    const base = {
      DB:guardedDB,
      FILES:bucket,
      BACKUP_ENCRYPTION_KEY:
        randomBytes(32).toString("base64"),
    };

    // Create a genuine backup in the isolated test bucket.
    const original = await runDailyMaintenance(base);

    const manifest = await db.prepare(
      "SELECT * FROM backup_manifest WHERE id=?"
    ).bind(original.id).first();

    expect(manifest).toBeTruthy();
    expect(manifest.format_version).toBe(2);

    await db.prepare(
      "UPDATE backup_manifest SET created_at=1 WHERE id=?"
    ).bind(original.id).run();

    const originalContent = await (
      await bucket.get(manifest.object_key)
    ).text();

    // Simulate failed R2 upload.
    cleanupCalls = 0;

    await expect(
      runDailyMaintenance({
        ...base,
        FILES:{
          async put() {
            throw Error("Injected upload failure");
          },
        },
      })
    ).rejects.toThrow("Injected upload failure");

    expect(cleanupCalls).toBe(0);

    // Simulate missing R2 readback.
    cleanupCalls = 0;

    await expect(
      runDailyMaintenance({
        ...base,
        FILES:{
          put:(...args) => bucket.put(...args),
          async get() {
            return null;
          },
        },
      })
    ).rejects.toThrow("Backup readback missing");

    expect(cleanupCalls).toBe(0);

    // Simulate corrupted R2 readback.
    cleanupCalls = 0;

    await expect(
      runDailyMaintenance({
        ...base,
        FILES:{
          put:(...args) => bucket.put(...args),
          async get() {
            return {
              text:async () => "corrupted",
            };
          },
        },
      })
    ).rejects.toThrow("Backup readback verification failed");

    expect(cleanupCalls).toBe(0);

    // Failed backups must not be registered.
    const before = await db.prepare(
      "SELECT COUNT(*) AS count FROM backup_manifest"
    ).first();

    expect(before.count).toBe(1);

    // Successful backup permits safe technical cleanup only.
    cleanupCalls = 0;

    const next = await runDailyMaintenance(base);

    expect(next.id).not.toBe(original.id);
    expect(cleanupCalls).toBeGreaterThan(0);

    // The old recovery archive remains protected.
    const retained = await db.prepare(
      "SELECT * FROM backup_manifest WHERE id=?"
    ).bind(original.id).first();

    expect(retained).toBeTruthy();

    expect(
      await (await bucket.get(manifest.object_key)).text()
    ).toBe(originalContent);

    const after = await db.prepare(
      "SELECT COUNT(*) AS count FROM backup_manifest"
    ).first();

    expect(after.count).toBe(2);

  },60000);

  it("restores encrypted R2 backups into an isolated local bucket", async () => {
    const { backupR2 } =
      await import("../scripts/r2-backup.mjs");

    const { restoreR2Local } =
      await import("../scripts/r2-restore.mjs");

    const {
      mkdtempSync,
      readFileSync,
      writeFileSync,
      rmSync,
      existsSync,
      cpSync,
      readdirSync,
    } = await import("node:fs");

    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { randomBytes } = await import("node:crypto");

    const source = await h.mf.getR2Bucket("FILES");

    const fixtures = [
      ["qimg/test/question.png",randomBytes(1024)],
      ["libpdf/test/book.pdf",randomBytes(8192)],
      ["hw/test/answer.pdf",randomBytes(2048)],
      ["receipts/test/check.png",randomBytes(1024)],
      ["app/BilimUZ.apk",randomBytes(16384)],
      ["hw/test/empty.txt",Buffer.alloc(0)],
    ];

    for (const [key,content] of fixtures) {
      await source.put(key,content,{
        httpMetadata:{
          contentType:"application/octet-stream",
          cacheControl:"private, no-store",
        },
        customMetadata:{
          fixture:"isolated-recovery",
        },
      });
    }

    await source.put(
      "backups/previous.aesgcm",
      "Old backup"
    );

    const root = mkdtempSync(
      join(tmpdir(),"bilimuz-r2-restore-test-")
    );

    const key = randomBytes(32);

    let recovered;

    try {
      const archive = join(root,"backup");

      const backup = await backupR2(
        source,archive,key,{pageSize:2}
      );

      const output = join(root,"restored");

      recovered = await restoreR2Local(
        archive,output,key,backup.manifest_sha256
      );

      expect(recovered.report.ok).toBe(true);
      expect(recovered.report.remote).toBe(false);

      expect(
        recovered.report.activation_allowed
      ).toBe(false);

      expect(
        recovered.report.content_verified
      ).toBe(true);

      expect(
        recovered.report.metadata_verified
      ).toBe(true);

      expect(
        recovered.report.object_count
      ).toBe(fixtures.length);

      for (const [name,expected] of fixtures) {
        const object = await recovered.bucket.get(name);

        expect(object).toBeTruthy();

        expect(
          Buffer.from(await object.arrayBuffer())
        ).toEqual(expected);

        expect(
          object.customMetadata.fixture
        ).toBe("isolated-recovery");

        expect(
          object.httpMetadata.cacheControl
        ).toBe("private, no-store");
      }

      expect(
        await recovered.bucket.get(
          "backups/previous.aesgcm"
        )
      ).toBeNull();

      // Existing destination must never be overwritten.
      await expect(
        restoreR2Local(
          archive,output,key,backup.manifest_sha256
        )
      ).rejects.toThrow();

      // Reject an incorrect manifest hash.
      const invalid = join(root,"invalid-manifest");

      await expect(
        restoreR2Local(
          archive,invalid,key,"0".repeat(64)
        )
      ).rejects.toThrow();

      expect(existsSync(invalid)).toBe(false);

      // Reject the wrong encryption key.
      const wrongKey = join(root,"wrong-key");

      await expect(
        restoreR2Local(
          archive,
          wrongKey,
          randomBytes(32),
          backup.manifest_sha256
        )
      ).rejects.toThrow();

      expect(existsSync(wrongKey)).toBe(false);

      // Corrupt the final encrypted object.
      const corrupted = join(root,"corrupted");

      cpSync(archive,corrupted,{recursive:true});

      const files = readdirSync(
        join(corrupted,"objects")
      ).sort();

      const target = join(
        corrupted,"objects",files.at(-1)
      );

      const bytes = readFileSync(target);

      bytes[bytes.length-1] ^= 1;

      writeFileSync(target,bytes);

      const rejected = join(root,"rejected");

      await expect(
        restoreR2Local(
          corrupted,rejected,key,
          backup.manifest_sha256
        )
      ).rejects.toThrow();

      expect(existsSync(rejected)).toBe(false);

      // The original source must remain untouched.
      for (const [name,expected] of fixtures) {
        const object = await source.get(name);

        expect(
          Buffer.from(await object.arrayBuffer())
        ).toEqual(expected);
      }

      expect(
        existsSync(join(output,"verification"))
      ).toBe(false);

    } finally {
      try {
        if (recovered) await recovered.close();
      } finally {
        key.fill(0);

        rmSync(root,{
          recursive:true,
          force:true,
        });
      }
    }
  },60000);

  it("encrypts R2 application objects and authenticates their manifest", async () => {
    const { backupR2 } =
      await import("../scripts/r2-backup.mjs");

    const {
      decryptStream,
      sha256File,
    } = await import("../scripts/streaming-crypto.mjs");

    const {
      mkdtempSync,
      readFileSync,
      readdirSync,
      rmSync,
      existsSync,
    } = await import("node:fs");

    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { randomBytes } = await import("node:crypto");

    const bucket = await h.mf.getR2Bucket("FILES");

    const fixtures = [
      ["qimg/test/image.png",randomBytes(1024)],
      ["hw/test/answer.pdf",randomBytes(4096)],
      ["libpdf/test/book.pdf",randomBytes(8192)],
      ["receipts/test/check.png",randomBytes(2048)],
      ["library/covers/test.webp",randomBytes(1024)],
      ["cosmetics/test/item.webp",randomBytes(1024)],
      ["app/BilimUZ.apk",randomBytes(16384)],
      ["hw/test/empty.txt",Buffer.alloc(0)],
    ];

    for (const [name,content] of fixtures) {
      await bucket.put(name,content,{
        httpMetadata:{
          contentType:"application/octet-stream",
        },
        customMetadata:{
          fixture:"encrypted-backup-test",
        },
      });
    }

    await bucket.put(
      "backups/old.aesgcm",
      "excluded old backup"
    );

    await bucket.put(
      "backups-stream/old.sql.aesgcm",
      "excluded streaming backup"
    );

    const root = mkdtempSync(
      join(tmpdir(),"bilimuz-r2-backup-test-")
    );

    const key = randomBytes(32);

    try {
      const directory = join(root,"backup");

      const report = await backupR2(
        bucket,directory,key,{pageSize:2}
      );

      expect(report.ok).toBe(true);
      expect(report.object_count).toBe(fixtures.length);
      expect(report.excluded_backup_objects).toBe(2);

      expect(report.total_bytes).toBe(
        fixtures.reduce(
          (sum,[,content]) => sum+content.length,0
        )
      );

      expect(report.restore_verified).toBe(false);
      expect(report.activation_allowed).toBe(false);

      const manifestFile = join(root,"manifest.json");

      await decryptStream(
        report.manifest_file,
        manifestFile,
        key,
        report.manifest_sha256
      );

      const manifest = JSON.parse(
        readFileSync(manifestFile,"utf8")
      );

      expect(manifest.format).toBe("bilimuz-r2-backup");
      expect(manifest.object_count).toBe(fixtures.length);
      expect(manifest.source_inventory_stable).toBe(true);

      const expected = new Map(fixtures);

      for (const entry of manifest.objects) {
        const encrypted = join(directory,entry.file);

        expect(
          await sha256File(encrypted)
        ).toBe(entry.encrypted_sha256);

        const plain = join(root,"restored-object");

        await decryptStream(
          encrypted,
          plain,
          key,
          entry.encrypted_sha256
        );

        expect(
          readFileSync(plain)
        ).toEqual(expected.get(entry.key));

        expect(
          await sha256File(plain)
        ).toBe(entry.content_sha256);

        expect(
          entry.custom_metadata.fixture
        ).toBe("encrypted-backup-test");

        expect(
          entry.http_metadata.contentType
        ).toBe("application/octet-stream");

        rmSync(plain);
      }

      expect(
        readdirSync(directory).sort()
      ).toEqual([
        "backup-report.json",
        "manifest.aesgcm",
        "objects",
      ]);

      // Existing backup cannot be overwritten.
      await expect(
        backupR2(bucket,directory,key)
      ).rejects.toThrow();

      // Detect a source mutation after the first inventory.
      let modified = false;

      const unstableBucket = {
        list: options => bucket.list(options),

        async get(name) {
          if (!modified) {
            modified = true;

            await bucket.put(
              name,
              "changed during backup"
            );
          }

          return bucket.get(name);
        },
      };

      const rejected = join(root,"rejected");

      await expect(
        backupR2(
          unstableBucket,rejected,key
        )
      ).rejects.toThrow("Source R2 object changed");

      expect(existsSync(rejected)).toBe(false);

    } finally {
      key.fill(0);

      rmSync(root,{
        recursive:true,
        force:true,
      });
    }
  },60000);

  it("inventories paginated R2 objects and detects missing references", async () => {
    const {
      createR2Inventory,
      compareR2References,
    } = await import("../scripts/r2-inventory.mjs");

    const bucket = await h.mf.getR2Bucket("FILES");

    const fixtures = [
      ["media/test-image.png","image"],
      ["library/test-book.pdf","book"],
      ["assignments/test-file.txt","assignment"],
      ["backups/test.aesgcm","encrypted"],
      ["app/BilimUZ.apk","apk"],
    ];

    for (const [key,value] of fixtures) {
      await bucket.put(key,value,{
        httpMetadata:{
          contentType:"application/octet-stream",
        },
        customMetadata:{
          fixture:"recovery-test",
        },
      });
    }

    const inventory = await createR2Inventory(
      bucket,{pageSize:2}
    );

    expect(inventory.object_count).toBe(5);
    expect(inventory.pages).toBe(3);

    expect(inventory.total_bytes).toBe(
      fixtures.reduce(
        (sum,[,value]) =>
          sum + Buffer.byteLength(value),0
      )
    );

    expect(inventory.content_verified).toBe(false);
    expect(inventory.activation_allowed).toBe(false);

    const objects = new Map(
      inventory.objects.map(o => [o.key,o])
    );

    for (const [key,value] of fixtures) {
      const object = objects.get(key);

      expect(object).toBeTruthy();
      expect(object.size).toBe(
        Buffer.byteLength(value)
      );

      expect(object.etag).toBeTruthy();
      expect(object.version).toBeTruthy();

      expect(
        object.http_metadata.contentType
      ).toBe("application/octet-stream");

      expect(
        object.custom_metadata.fixture
      ).toBe("recovery-test");
    }

    expect(
      objects.get("backups/test.aesgcm").category
    ).toBe("backup");

    const check = compareR2References(
      inventory,[
        "media/test-image.png",
        "library/test-book.pdf",
        "library/test-book.pdf",
        "missing/test-file.pdf",
        "",
      ]
    );

    expect(check.required_objects).toBe(3);
    expect(check.missing_count).toBe(1);
    expect(check.complete).toBe(false);

    expect(check.missing).toEqual([
      "missing/test-file.pdf"
    ]);

    await expect(
      createR2Inventory(bucket,{
        pageSize:2,
        maxObjects:3,
      })
    ).rejects.toThrow("capacity exceeded");

    // Inventory must not change stored objects.
    for (const [key,value] of fixtures) {
      const object = await bucket.get(key);
      expect(await object.text()).toBe(value);
    }
  });

  it("restores encrypted V2 backups with expired plans and historical over-quota data", async () => {
    const { createBackup } = await import("../apps/api/backup.ts");

    const {
      mkdtempSync,
      writeFileSync,
      readdirSync,
      statSync,
      rmSync,
    } = await import("node:fs");

    const { tmpdir } = await import("node:os");
    const { join, resolve } = await import("node:path");
    const { spawnSync } = await import("node:child_process");

    const key = Buffer.alloc(32,2).toString("base64");

    // Active Pro and Ultra subscriptions.
    await h.db.batch([
      h.db.prepare(`
        INSERT INTO tenant_plans(
          tenant_id,plan,expires_at,note,updated_at
        ) VALUES(?,'pro',0,'Historical plan test',unixepoch())
      `).bind(a.tid),

      h.db.prepare(`
        INSERT INTO tenant_plans(
          tenant_id,plan,expires_at,note,updated_at
        ) VALUES(?,'center',0,'Active Ultra test',unixepoch())
      `).bind(b.tid),
    ]);

    let gid;

    for (let n=0;n<3;n++) {
      const group = await request(a,"teacher/groups",{
        method:"POST",
        data:{
          name:"Restore group " + n,
          description:"",
        },
      });

      expect(group.status,group.text).toBe(201);
      gid = group.data.id;
    }

    // Create 51 active students.
    await h.db.prepare(`
      WITH RECURSIVE seq(n) AS (
        SELECT 1
        UNION ALL
        SELECT n+1 FROM seq WHERE n<51
      )
      INSERT INTO students(
        id,tenant_id,group_id,student_code,
        name,note,status,created_at
      )
      SELECT
        'restore-student-' || n,?,?,
        'Q' || printf('%05d',n),
        'Restore Student ' || n,
        '','active',unixepoch()
      FROM seq
    `).bind(a.tid,gid).run();

    // Create 301 questions and their immutable versions.
    const source = await createQuestion(h,a,q());

    await h.db.prepare(`
      WITH RECURSIVE seq(n) AS (
        SELECT 1
        UNION ALL
        SELECT n+1 FROM seq WHERE n<300
      )
      INSERT INTO questions(
        id,tenant_id,title,category,topic,level,kind,
        content_json,fingerprint,created_at,updated_at
      )
      SELECT
        'restore-question-' || n,
        q.tenant_id,
        'Restore question ' || n,
        q.category,q.topic,q.level,q.kind,
        json_set(
          q.content_json,
          '$.title','Restore question ' || n
        ),
        'restore-fingerprint-' || n,
        unixepoch(),unixepoch()
      FROM seq
      CROSS JOIN questions q
      WHERE q.id=? AND q.tenant_id=?
    `).bind(source,a.tid).run();

    await h.db.prepare(`
      INSERT INTO question_versions(
        id,tenant_id,question_id,version,
        content_json,created_at
      )
      SELECT
        'version-' || id,
        tenant_id,id,1,content_json,created_at
      FROM questions
      WHERE tenant_id=? AND id LIKE 'restore-question-%'
    `).bind(a.tid).run();

    // Preserve one verified official publication.
    const official = await request(owner,"owner/store-items",{
      method:"POST",
      data:{
        question:sample(q(),{
          title:"Backup V2 official question"
        }),
        publication_rights:true,
        license:"CC-BY-4.0",
      },
    });

    expect(official.status,official.text).toBe(201);

    // Expire Pro without deleting historical records.
    await h.db.prepare(`
      UPDATE tenant_plans
      SET expires_at=unixepoch()-1
      WHERE tenant_id=?
    `).bind(a.tid).run();

    const originalPlan = await h.db.prepare(`
      SELECT * FROM tenant_plans WHERE tenant_id=?
    `).bind(a.tid).first();


    // Financial recovery fixtures.
    const ts = tick();

    const paidCard = await createCard(h,a,[source]);

    const paidCardRow = await h.db.prepare(`
      SELECT id,slug FROM cards WHERE slug=? AND tenant_id=?
    `).bind(paidCard.slug,a.tid).first();

    expect(paidCardRow).toBeTruthy();

    await h.db.batch([
      h.db.prepare(`
        INSERT INTO billing_orders(
          id,tenant_id,user_id,plan,months,
          base_amount,unique_amount,status,
          receipt_key,tx_note,
          created_at,expires_at,paid_at
        ) VALUES(
          'restore-billing-paid',?,?,'pro',1,
          49000,49125,'paid',
          '','Test paid transaction',?,?,?
        )
      `).bind(a.tid,a.uid,ts-100,ts+600,ts-50),

      h.db.prepare(`
        INSERT INTO billing_orders(
          id,tenant_id,user_id,plan,months,
          base_amount,unique_amount,status,
          created_at,expires_at
        ) VALUES(
          'restore-billing-pending',?,?,'center',1,
          199000,199125,'pending',?,?
        )
      `).bind(b.tid,b.uid,ts,ts+600),

      h.db.prepare(`
        INSERT INTO billing_keys(
          id,code,plan,days,max_uses,
          used_count,note,created_at
        ) VALUES(
          'restore-used-key','TEST-RESTORE-KEY',
          'pro',30,1,1,'Consumed test key',?
        )
      `).bind(ts),

      h.db.prepare(`
        INSERT INTO learner_plans(
          user_id,plan,expires_at,note,updated_at
        ) VALUES(
          ?,'learner_pro',?,'Restore test',?
        )
      `).bind(b.uid,ts+86400,ts),

      h.db.prepare(`
        INSERT INTO learner_billing_orders(
          id,user_id,plan,months,
          base_amount,unique_amount,status,
          tx_note,created_at,expires_at,paid_at
        ) VALUES(
          'restore-learner-paid',?,'learner_pro',1,
          59000,59125,'paid',
          'Test learner payment',?,?,?
        )
      `).bind(b.uid,ts-100,ts+600,ts-50),

      h.db.prepare(`
        INSERT INTO test_card_orders(
          id,card_id,card_slug,user_id,
          buyer_name,buyer_phone,
          amount,unique_amount,status,
          unlock_token,tx_note,
          created_at,expires_at,paid_at
        ) VALUES(
          'restore-test-paid',?,?,?,
          'Test buyer','',
          10000,10125,'paid',
          'restore-test-token','Test purchase',
          ?,?,?
        )
      `).bind(
        paidCardRow.id,paidCardRow.slug,b.uid,
        ts-100,ts+600,ts-50
      ),

      h.db.prepare(`
        INSERT INTO content_promo_codes(
          id,code,target_type,target_id,
          discount_percent,discount_uzs,
          max_uses,used_count,expires_at,
          status,created_at
        ) VALUES(
          'restore-promo','RESTORE-TEST-PROMO',
          'all','',100,0,5,5,0,'active',?
        )
      `).bind(ts),

      h.db.prepare(`
        INSERT INTO teacher_referrals(
          id,referrer_tenant_id,referrer_user_id,
          referred_user_id,referred_email,
          ref_code,status,reward_days,
          created_at,rewarded_at
        ) VALUES(
          'restore-referral',?,?,?,
          'restore@example.test',
          'RESTORE-REF','rewarded',15,?,?
        )
      `).bind(a.tid,a.uid,b.uid,ts-100,ts-50),
    ]);


    // Library and paid purchase recovery fixtures.
    await h.db.batch([
      h.db.prepare(`
        INSERT INTO library_books(
          id,tenant_id,title,subject,summary,
          author_name,published,moderation_status,
          price_uzs,created_at,updated_at
        ) VALUES(
          'restore-library-book',?,
          'Backup V2 test book','Matematika',
          'Library recovery fixture',
          'Test author',1,'approved',
          25000,?,?
        )
      `).bind(a.tid,ts,ts),

      h.db.prepare(`
        INSERT INTO library_chapters(
          id,tenant_id,book_id,position,
          title,summary,content,
          created_at,updated_at
        ) VALUES(
          'restore-library-chapter',?,
          'restore-library-book',1,
          'Test chapter','Test summary',
          'Backup V2 chapter content',?,?
        )
      `).bind(a.tid,ts,ts),

      h.db.prepare(`
        INSERT INTO library_book_orders(
          id,book_id,user_id,
          buyer_name,buyer_phone,
          amount,unique_amount,status,
          unlock_token,tx_note,
          created_at,expires_at,paid_at
        ) VALUES(
          'restore-library-paid',
          'restore-library-book',?,
          'Test buyer','',
          25000,25125,'paid',
          'restore-library-token',
          'Library payment test',
          ?,?,?
        )
      `).bind(b.uid,ts-100,ts+600,ts-50),
    ]);

    // Durable lesson and duel rewards and question permissions must survive restore.
    await h.db.batch([
      h.db.prepare("INSERT INTO lesson_coin_awards(tenant_id,id,student_id,group_id,lesson_date,coins,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(a.tid,"restore-coin","restore-student-1",gid,"2026-12-14",25,a.uid,ts),
      h.db.prepare("INSERT INTO duel_reward_ledger(tenant_id,student_id,match_id,opponent_id,earned_date,xp,coins,created_at) VALUES(?,?,?,?,?,?,?,?)").bind(a.tid,"restore-student-1","restore-duel","restore-student-2","2026-12-14",20,10,ts),
      h.db.prepare("INSERT INTO duel_question_permissions(tenant_id,question_id,version,actor_id,created_at) SELECT tenant_id,id,content_version,?,? FROM questions WHERE tenant_id=? ORDER BY id LIMIT 1").bind(a.uid,ts,a.tid),
    ]);

    await h.db.batch([
      h.db.prepare("INSERT INTO team_battles(id,tenant_id,group_id,host_id,host_kind,title,team_size,question_count,difficulty,coin_pool,loser_coins,status,created_ms,expires_ms,started_ms,completed_ms,winner) VALUES(?,?,?,?, 'teacher','Restore tournament',2,5,'any',100,25,'completed',?,?,?,?,'red')").bind("restore-battle",a.tid,gid,a.uid,ts*1000-5000,ts*1000+1000,ts*1000-4000,ts*1000),
      h.db.prepare("INSERT INTO team_battle_members(tenant_id,battle_id,student_id,team,ready,joined_ms,submitted_ms,correct,answered,reward_coins) VALUES(?,?,?,'red',1,?,?,5,5,50)").bind(a.tid,"restore-battle","restore-student-1",ts*1000-5000,ts*1000),
      h.db.prepare("INSERT INTO team_battle_settings(tenant_id,student_creation_enabled) VALUES(?,0)").bind(a.tid),
    ]);
    const financialTables = [
      "team_battles",
      "team_battle_members",
      "team_battle_settings",
      "lesson_coin_awards",
      "duel_reward_ledger",
      "duel_question_permissions",
      "tenant_plans",
      "billing_orders",
      "billing_keys",
      "learner_plans",
      "learner_billing_orders",
      "test_card_orders",
      "content_promo_codes",
      "teacher_referrals",
      "library_books",
      "library_chapters",
      "library_book_orders",
    ];

    const financialExpected = {};

    for (const table of financialTables) {
      financialExpected[table] = (
        await h.db.prepare(
          `SELECT * FROM ${table} ORDER BY 1`
        ).all()
      ).results;

      expect(
        financialExpected[table].length
      ).toBeGreaterThan(0);
    }

    const FILES = await h.mf.getR2Bucket("FILES");

    const backup = await createBackup({
      DB:h.db,
      FILES,
      BACKUP_ENCRYPTION_KEY:key,
    },2);

    expect(Object.keys(backup.table_counts)).toHaveLength(73);
    for(const table of ["tuition_automation_rules","tuition_payment_audit","tuition_prizes","duel_reward_ledger","lesson_coin_awards","duel_question_permissions"])expect(backup.table_counts).toHaveProperty(table);
    expect(backup.table_counts.parent_notice_events).toBe(0);
    expect(backup.table_counts.tenant_plans).toBe(2);
    expect(backup.table_counts.questions).toBe(302);
    expect(backup.table_counts.students).toBe(51);
    expect(backup.table_counts.groups).toBe(3);

    const manifest = await h.db.prepare(`
      SELECT * FROM backup_manifest WHERE id=?
    `).bind(backup.id).first();

    expect(manifest.format_version).toBe(2);

    const object = await FILES.get(manifest.object_key);
    expect(object).toBeTruthy();
    expect(object.customMetadata.format_version).toBe("2");

    const encrypted = await object.text();

    expect(hash(encrypted)).toBe(manifest.sha256);
    expect(encrypted).not.toContain("Teacher A");

    const directory = mkdtempSync(
      join(tmpdir(),"bilimuz-v2-test-")
    );

    try {
      const file = join(directory,"backup.aesgcm");

      writeFileSync(file,encrypted,{
        mode:0o600,
        flag:"wx",
      });

      const restore = (sha256,restoreKey=key) => spawnSync(
        process.execPath,
        [
          resolve("scripts/restore-backup-v2.mjs"),
          "--file",file,
          "--sha256",sha256,
          "--directory",directory,
        ],
        {
          encoding:"utf8",
          env:{
            ...process.env,
            BACKUP_ENCRYPTION_KEY:restoreKey,
          },
          timeout:30000,
        }
      );

      // Reject incorrect SHA-256 and wrong encryption key.
      const initialFiles = readdirSync(directory).sort();

      expect(restore("0".repeat(64)).status).not.toBe(0);

      expect(
        restore(
          manifest.sha256,
          Buffer.alloc(32,9).toString("base64")
        ).status
      ).not.toBe(0);

      expect(readdirSync(directory).sort()).toEqual(initialFiles);

      // Restore the authentic encrypted backup.
      const result = restore(manifest.sha256);

      expect(result.status,result.stderr).toBe(0);

      const report = JSON.parse(result.stdout);

      expect(report.ok).toBe(true);
      expect(report.restored_tables).toBe(73);
      expect(report.restored_triggers).toBe(20);
      expect(report.exact_content_match).toBe(true);
      expect(report.foreign_key_errors).toBe(0);
      expect(report.activation_allowed).toBe(false);
      expect(report.unverified_approved_publications).toBe(0);
      expect(report.sessions).toBe("revoked");

      const financialCheck = spawnSync("python3",[
        "-c",
        `
import sqlite3,sys,json

db=sqlite3.connect(sys.argv[1])
db.row_factory=sqlite3.Row

expected=json.load(sys.stdin)

for table,records in expected.items():
    actual=[
        dict(row) for row in db.execute(
            f'SELECT * FROM "{table}" ORDER BY 1'
        )
    ]
    assert actual==records, table+" content mismatch"

    print(table+": EXACT MATCH")

key=db.execute("""
    SELECT max_uses,used_count
    FROM billing_keys
    WHERE id='restore-used-key'
""").fetchone()

assert tuple(key)==(1,1)

promo=db.execute("""
    SELECT max_uses,used_count
    FROM content_promo_codes
    WHERE id='restore-promo'
""").fetchone()

assert tuple(promo)==(5,5)

assert db.execute("""
    SELECT status FROM teacher_referrals
    WHERE id='restore-referral'
""").fetchone()[0]=="rewarded"

assert db.execute("""
    SELECT COUNT(*) FROM billing_orders
    WHERE status='paid'
""").fetchone()[0]==1

assert db.execute("""
    SELECT COUNT(*) FROM billing_orders
    WHERE status='pending'
""").fetchone()[0]==1

assert db.execute(
    "PRAGMA foreign_key_check"
).fetchall()==[]


book = db.execute("""
    SELECT price_uzs,moderation_status,published
    FROM library_books
    WHERE id='restore-library-book'
""").fetchone()

assert tuple(book)==(25000,"approved",1)

purchase = db.execute("""
    SELECT status,amount,unique_amount,unlock_token
    FROM library_book_orders
    WHERE id='restore-library-paid'
""").fetchone()

assert tuple(purchase)==(
    "paid",25000,25125,"restore-library-token"
)

assert db.execute("""
    SELECT COUNT(*)
    FROM library_chapters
    WHERE book_id='restore-library-book'
""").fetchone()[0]==1

db.close()

print("FINANCIAL RESTORE: PASS")
        `,
        report.database,
      ],{
        input:JSON.stringify(financialExpected),
        encoding:"utf8",
        timeout:30000,
      });

      expect(
        financialCheck.status,financialCheck.stderr
      ).toBe(0);

      expect(financialCheck.stdout).toContain(
        "FINANCIAL RESTORE: PASS"
      );


      expect(
        statSync(report.database).mode & 0o777
      ).toBe(0o600);

      // Independently verify the restored database and quota guards.
      const verification = spawnSync("python3",[
        "-c",
        `
import sqlite3,sys,json

db=sqlite3.connect(sys.argv[1])
tid=sys.argv[2]
other=sys.argv[3]
expiry=int(sys.argv[4])

db.execute("PRAGMA foreign_keys=ON")

assert db.execute(
    "PRAGMA integrity_check"
).fetchall()==[("ok",)]

assert db.execute(
    "PRAGMA foreign_key_check"
).fetchall()==[]

for table,expected in [
    ("questions",301),
    ("question_versions",301),
    ("groups",3),
    ("students",51),
]:
    assert db.execute(
        f"SELECT COUNT(*) FROM {table} WHERE tenant_id=?",
        (tid,)
    ).fetchone()[0]==expected

assert db.execute(
    "SELECT plan,expires_at FROM tenant_plans WHERE tenant_id=?",
    (tid,)
).fetchone()==("pro",expiry)

assert db.execute(
    "SELECT plan FROM tenant_effective_limits WHERE tenant_id=?",
    (tid,)
).fetchone()[0]=="free"

assert db.execute(
    "SELECT plan FROM tenant_effective_limits WHERE tenant_id=?",
    (other,)
).fetchone()[0]=="center"

checks=[
    (
      """
      INSERT INTO questions(
        id,tenant_id,title,category,topic,level,kind,
        content_json,fingerprint,created_at,updated_at
      )
      SELECT
        'blocked-restore-question',tenant_id,title,
        category,topic,level,kind,content_json,
        'blocked-restore-fingerprint',created_at,updated_at
      FROM questions WHERE tenant_id=? LIMIT 1
      """,
      "question_quota_exceeded"
    ),
    (
      """
      INSERT INTO groups
      VALUES('blocked-group',?,'Blocked','blocked','',unixepoch())
      """,
      "group_quota_exceeded"
    ),
    (
      """
      INSERT INTO students(
        id,tenant_id,group_id,student_code,
        name,note,status,created_at
      )
      SELECT
        'blocked-restore-student',tenant_id,group_id,
        'Z99999','Blocked','','active',unixepoch()
      FROM students WHERE tenant_id=? LIMIT 1
      """,
      "student_quota_exceeded"
    ),
]

for sql,error in checks:
    try:
        db.execute(sql,(tid,))
    except sqlite3.IntegrityError as exc:
        assert error in str(exc)
        db.rollback()
    else:
        raise AssertionError(error+" was bypassed")

assert db.execute(
    "SELECT COUNT(*) FROM sessions"
).fetchone()[0]==0

db.close()

print("RESTORED DATA AND QUOTA GUARDS: PASS")
        `,
        report.database,
        a.tid,
        b.tid,
        String(originalPlan.expires_at),
      ],{
        encoding:"utf8",
        timeout:30000,
      });

      expect(
        verification.status,verification.stderr
      ).toBe(0);

      expect(verification.stdout).toContain(
        "RESTORED DATA AND QUOTA GUARDS: PASS"
      );

    } finally {
      rmSync(directory,{
        recursive:true,
        force:true,
      });
    }
  },60000);

  it("copies exact historical market snapshots without unsafe title matching", async () => {
    await h.db.prepare(`
      INSERT INTO tenant_plans(
        tenant_id,plan,expires_at,note,updated_at
      ) VALUES(?,'pro',0,'Market snapshot test',unixepoch())
    `).bind(b.tid).run();

    const title = "Historical market question " + q();

    const originalId = await createQuestion(h,a,q(),{
      title,
      correct:["A"],
    });

    const original = await h.db.prepare(`
      SELECT * FROM questions WHERE tenant_id=? AND id=?
    `).bind(a.tid,originalId).first();

    const card = await createCard(h,a,[originalId]);

    await h.db.prepare(`
      UPDATE cards SET market_status='approved'
      WHERE tenant_id=? AND slug=?
    `).bind(a.tid,card.slug).run();

    // Recipient owns a same-title question with different content.
    const differentId = await createQuestion(h,b,q(),{
      title,
      correct:["B"],
    });

    const different = await h.db.prepare(`
      SELECT * FROM questions WHERE tenant_id=? AND id=?
    `).bind(b.tid,differentId).first();

    expect(different.fingerprint).not.toBe(
      original.fingerprint
    );

    // Simulate source editing after publication.
    await h.db.batch([
      h.db.prepare(`
        UPDATE questions SET
          content_json=?,fingerprint=?,
          content_version=2,updated_at=unixepoch()
        WHERE tenant_id=? AND id=?
      `).bind(
        different.content_json,
        different.fingerprint,
        a.tid,originalId
      ),

      h.db.prepare(`
        INSERT INTO question_versions(
          id,tenant_id,question_id,version,
          content_json,created_at
        ) VALUES(?,?,?,2,?,unixepoch())
      `).bind(
        "market-history-version",
        a.tid,originalId,different.content_json
      ),
    ]);

    const copy = () => request(
      b,"teacher/market-cards/" + card.slug + "/copy",{
        method:"POST",
        data:{},
      }
    );

    const result = await copy();

    expect(result.status,result.text).toBe(201);
    expect(result.data.questions_total).toBe(1);
    expect(result.data.questions_added).toBe(1);

    const copiedCard = await h.db.prepare(`
      SELECT settings_json FROM cards
      WHERE tenant_id=? AND id=?
    `).bind(b.tid,result.data.id).first();

    const ids = JSON.parse(
      copiedCard.settings_json
    ).selected_ids;

    expect(ids).toHaveLength(1);
    expect(ids[0]).not.toBe(differentId);

    const copied = await h.db.prepare(`
      SELECT * FROM questions WHERE tenant_id=? AND id=?
    `).bind(b.tid,ids[0]).first();

    expect(copied.fingerprint).toBe(original.fingerprint);
    expect(copied.content_json).toBe(original.content_json);

    expect(
      JSON.parse(copied.content_json).correct
    ).toEqual(["A"]);

    const repeated = await copy();

    expect(repeated.status,repeated.text).toBe(201);
    expect(repeated.data.questions_added).toBe(0);

    const repeatedCard = await h.db.prepare(`
      SELECT settings_json FROM cards
      WHERE tenant_id=? AND id=?
    `).bind(b.tid,repeated.data.id).first();

    expect(
      JSON.parse(repeatedCard.settings_json).selected_ids
    ).toEqual(ids);

    const total = await h.db.prepare(`
      SELECT COUNT(*) n FROM questions WHERE tenant_id=?
    `).bind(b.tid).first();

    expect(total.n).toBe(2);
  });

  it("enforces paid store copy quotas and reports partial copies", async () => {
    await h.db.prepare(`
      INSERT INTO tenant_plans(
        tenant_id,plan,expires_at,note,updated_at
      ) VALUES(?,'pro',0,'Copy quota test',unixepoch())
    `).bind(b.tid).run();

    const source = await createQuestion(h,b,q());

    // Prepare 4998 additional test fixtures.
    await h.db.prepare(`
      WITH RECURSIVE seq(n) AS (
        SELECT 1
        UNION ALL
        SELECT n+1 FROM seq WHERE n<4998
      )
      INSERT INTO questions(
        id,tenant_id,title,category,topic,level,kind,
        content_json,fingerprint,created_at,updated_at
      )
      SELECT
        'copy-quota-' || n,
        q.tenant_id,
        'Copy quota fixture ' || n,
        q.category,q.topic,q.level,q.kind,
        json_set(
          q.content_json,
          '$.title','Copy quota fixture ' || n
        ),
        'copy-quota-fingerprint-' || n,
        unixepoch(),unixepoch()
      FROM seq
      CROSS JOIN questions q
      WHERE q.id=? AND q.tenant_id=?
    `).bind(source,b.tid).run();

    await h.db.prepare(`
      INSERT INTO question_versions(
        id,tenant_id,question_id,version,
        content_json,created_at
      )
      SELECT
        'version-' || id,
        tenant_id,id,1,content_json,created_at
      FROM questions
      WHERE tenant_id=? AND id LIKE 'copy-quota-%'
    `).bind(b.tid).run();

    const counts = () => h.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM questions
          WHERE tenant_id=?) questions,
        (SELECT COUNT(*) FROM question_versions
          WHERE tenant_id=?) versions
    `).bind(b.tid,b.tid).first();

    expect(await counts()).toEqual({
      questions:4999,
      versions:4999,
    });

    const items = [];

    for (let n=0;n<3;n++) {
      const question = sample(q(),{
        title:"Paid store quota source " + q()
      });

      const published = await request(
        owner,"owner/store-items",{
          method:"POST",
          data:{
            question,
            publication_rights:true,
            license:"CC-BY-4.0",
          },
        }
      );

      expect(
        published.status,published.text
      ).toBe(201);

      const item = await h.db.prepare(`
        SELECT id FROM store_items
        WHERE status='approved'
          AND json_extract(
            public_content_json,'$.question.title'
          )=?
      `).bind(question.title).first();

      expect(item).toBeTruthy();
      items.push(item.id);
    }

    const bulkCopy = ids => request(
      b,"teacher/store/copy-bulk",{
        method:"POST",
        data:{ids},
      }
    );


    const marketQ1 = await createQuestion(h,a,q(),{
      title:"Market quota question one " + q()
    });

    const marketQ2 = await createQuestion(h,a,q(),{
      title:"Market quota question two " + q()
    });

    const marketCard = await createCard(
      h,a,[marketQ1,marketQ2]
    );

    await h.db.prepare(`
      UPDATE cards SET market_status='approved'
      WHERE tenant_id=? AND slug=?
    `).bind(a.tid,marketCard.slug).run();

    const cardCount = async () => (
      await h.db.prepare(
        "SELECT COUNT(*) n FROM cards WHERE tenant_id=?"
      ).bind(b.tid).first()
    ).n;

    const cardsBefore = await cardCount();
    const questionsBefore = await counts();

    const marketDenied = await request(
      b,"teacher/market-cards/" + marketCard.slug + "/copy",{
        method:"POST",
        data:{},
      }
    );

    expect(
      marketDenied.status,marketDenied.text
    ).toBe(429);

    expect(marketDenied.data.code).toBe(
      "QUESTION_QUOTA_EXCEEDED"
    );

    expect(await counts()).toEqual(questionsBefore);
    expect(await cardCount()).toBe(cardsBefore);

    const partial = await bulkCopy(items.slice(0,2));

    expect(partial.status,partial.text).toBe(201);
    expect(partial.data.copied).toBe(1);
    expect(partial.data.skipped).toBe(1);
    expect(partial.data.quota_blocked).toBe(1);

    const full = {
      questions:5000,
      versions:5000,
    };

    expect(await counts()).toEqual(full);

    const deniedBulk = await bulkCopy([items[2]]);

    expect(deniedBulk.status,deniedBulk.text).toBe(429);
    expect(deniedBulk.data.code).toBe(
      "QUESTION_QUOTA_EXCEEDED"
    );

    const deniedSingle = await request(
      b,"teacher/store/" + items[2] + "/copy",{
        method:"POST",
        data:{},
      }
    );

    expect(
      deniedSingle.status,deniedSingle.text
    ).toBe(429);

    expect(deniedSingle.data.code).toBe(
      "QUESTION_QUOTA_EXCEEDED"
    );

    const packItem = await h.db.prepare(`
      SELECT category FROM store_items WHERE id=?
    `).bind(items[2]).first();

    const deniedPack = await request(
      b,"teacher/store/copy-pack",{
        method:"POST",
        data:{
          category:packItem.category,
          level:"",
          limit:100,
        },
      }
    );

    expect(deniedPack.status,deniedPack.text).toBe(429);
    expect(deniedPack.data.code).toBe(
      "QUESTION_QUOTA_EXCEEDED"
    );


    expect(await counts()).toEqual(full);
  });

  it("enforces group and active student quotas under concurrent requests", async () => {
    const group = (user = a) => request(
      user, "teacher/groups", {
        method:"POST",
        data:{
          name:"Quota group " + q(),
          description:"",
        },
      }
    );

    const counts = () => h.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM groups
          WHERE tenant_id=?) groups,
        (SELECT COUNT(*) FROM students
          WHERE tenant_id=? AND status='active') students,
        (SELECT COUNT(*) FROM students
          WHERE tenant_id=?) total_students
    `).bind(a.tid,a.tid,a.tid).first();

    // Start: 2 groups maximum.
    const firstGroup = await group();
    expect(firstGroup.status,firstGroup.text).toBe(201);

    const gid = firstGroup.data.id;

    const groupRace = await Promise.all([
      group(),
      group(),
    ]);

    expect(
      groupRace.map(r => r.status).sort()
    ).toEqual([201,429]);

    expect(
      groupRace.find(r => r.status===429).data.code
    ).toBe("GROUP_QUOTA_EXCEEDED");

    // Direct database group bypass.
    await expect(
      h.db.prepare(`
        INSERT INTO groups
        VALUES(
          'quota-group-bypass',?,
          'Bypass','bypass','',unixepoch()
        )
      `).bind(a.tid).run()
    ).rejects.toThrow(/group_quota_exceeded/);

    // Seed 49 active students.
    await h.db.prepare(`
      WITH RECURSIVE seq(n) AS (
        SELECT 1
        UNION ALL
        SELECT n+1 FROM seq WHERE n<49
      )
      INSERT INTO students(
        id,tenant_id,group_id,student_code,
        name,note,status,created_at
      )
      SELECT
        'quota-student-' || n,?,?,
        'Q' || printf('%05d',n),
        'Quota Student ' || n,
        '','active',unixepoch()
      FROM seq
    `).bind(a.tid,gid).run();

    const student = () => request(
      a, "teacher/students", {
        method:"POST",
        data:{
          group_id:gid,
          student_code:"Z99999",
          name:"Quota student " + q(),
          note:"",
        },
      }
    );

    const studentRace = await Promise.all([
      student(),
      student(),
    ]);

    expect(
      studentRace.map(r => r.status).sort(),
      JSON.stringify(studentRace.map(r => ({
        status:r.status,data:r.data
      })))
    ).toEqual([201,429]);

    expect(
      studentRace.find(r => r.status===429).data.code
    ).toBe("STUDENT_QUOTA_EXCEEDED");

    expect(await counts()).toEqual({
      groups:2,
      students:50,
      total_students:50,
    });

    // Direct database student bypass.
    await expect(
      h.db.prepare(`
        INSERT INTO students(
          id,tenant_id,group_id,student_code,
          name,note,status,created_at
        ) VALUES(
          'quota-student-bypass',?,?,
          'Z88888','Bypass','','active',unixepoch()
        )
      `).bind(a.tid,gid).run()
    ).rejects.toThrow(/student_quota_exceeded/);

    // Archive one student, releasing one active slot.
    await h.db.prepare(`
      UPDATE students SET status='archived'
      WHERE id='quota-student-1' AND tenant_id=?
    `).bind(a.tid).run();

    const replacement = await student();

    expect(replacement.status,replacement.text).toBe(201);

    expect(await counts()).toEqual({
      groups:2,
      students:50,
      total_students:51,
    });

    // Reactivation cannot bypass the active quota.
    await expect(
      h.db.prepare(`
        UPDATE students SET status='active'
        WHERE id='quota-student-1' AND tenant_id=?
      `).bind(a.tid).run()
    ).rejects.toThrow(/student_quota_exceeded/);

    // Other workspace has independent quotas.
    expect((await group(b)).status).toBe(201);

    // Upgrade to Pro.
    await h.db.prepare(`
      INSERT INTO tenant_plans(
        tenant_id,plan,expires_at,note,updated_at
      ) VALUES(?,'pro',0,'Quota test',unixepoch())
    `).bind(a.tid).run();

    expect((await group()).status).toBe(201);

    await h.db.prepare(`
      UPDATE students SET status='active'
      WHERE id='quota-student-1' AND tenant_id=?
    `).bind(a.tid).run();

    const upgraded = {
      groups:3,
      students:51,
      total_students:51,
    };

    expect(await counts()).toEqual(upgraded);

    // Expire Pro without deleting existing data.
    await h.db.prepare(`
      UPDATE tenant_plans
      SET expires_at=unixepoch()-1
      WHERE tenant_id=?
    `).bind(a.tid).run();

    expect((await group()).status).toBe(429);
    expect((await student()).status).toBe(429);

    expect(await counts()).toEqual(upgraded);

    // Billing usage must reflect the same resource counts.
    const billing = await request(
      a, "teacher/billing/status"
    );

    expect(billing.status,billing.text).toBe(200);
    expect(billing.data.plan.id).toBe("free");
    expect(billing.data.usage.groups).toBe(3);
    expect(billing.data.usage.students).toBe(51);
  });

  it("enforces question quotas atomically across imports and concurrent requests", async () => {
    const counts = () => h.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM questions
          WHERE tenant_id=?) questions,
        (SELECT COUNT(*) FROM question_versions
          WHERE tenant_id=?) versions,
        (SELECT COUNT(*) FROM store_submissions
          WHERE tenant_id=?) submissions
    `).bind(a.tid,a.tid,a.tid).first();

    const preview = async (size) => {
      const data = [
        headers,
        ...Array.from({length:size}, (_,i) => [
          "Quota import " + i + " " + q(),
          "Matematika",
          "",
          "O‘rtacha",
          "Bir nechta javob",
          "A",
          "B",
          "C",
          "",
          "",
          "",
          "",
          "",
          "A|C",
          "Izoh",
          2,
          "",
        ]),
      ];

      const form = new FormData();

      form.append(
        "file",
        new File([makeXlsx(data)], "quota.xlsx")
      );

      const r = await request(a, "teacher/imports/preview", {
        method: "POST",
        form,
      });

      expect(r.status,r.text).toBe(200);
      expect(r.data.summary.valid).toBe(size);

      return r.data.id;
    };

    const commit = (jobId) => request(
      a, "teacher/imports/" + jobId + "/commit", {
        method: "POST",
        data: {policy:"fail-all"},
      }
    );

    const create = (user = a) => request(
      user, "teacher/questions", {
        method:"POST",
        data:sample(q()),
      }
    );

    // Start: 299 ta savol.
    const firstImport = await commit(await preview(299));

    expect(firstImport.status,firstImport.text).toBe(200);

    const initial = {
      questions:299,
      versions:299,
      submissions:299,
    };

    expect(await counts()).toEqual(initial);

    // 299 + 2 = 301. Import to'liq bekor qilinishi kerak.
    const overflowJob = await preview(2);
    const overflow = await commit(overflowJob);

    expect(overflow.status,overflow.text).toBe(429);
    expect(overflow.data.code).toBe("QUESTION_QUOTA_EXCEEDED");
    expect(await counts()).toEqual(initial);

    const job = await h.db.prepare(
      "SELECT status FROM import_jobs WHERE tenant_id=? AND id=?"
    ).bind(a.tid,overflowJob).first();

    expect(job.status).toBe("preview");

    // Parallel so'rovlardan faqat bittasi 300-savolni yaratadi.
    const concurrent = await Promise.all([
      create(),
      create(),
    ]);

    expect(
      concurrent.map(r => r.status).sort(),
      JSON.stringify(concurrent.map(r => ({
        status: r.status,
        data: r.data
      })))
    ).toEqual([201,429]);
    expect(
      concurrent.find(r => r.status === 429).data.code
    ).toBe("QUESTION_QUOTA_EXCEEDED");


    const full = {
      questions:300,
      versions:300,
      submissions:300,
    };

    expect(await counts()).toEqual(full);

    const denied = await create();

    expect(denied.status,denied.text).toBe(429);
    expect(await counts()).toEqual(full);

    // API nazoratisiz bevosita DB INSERT ham bloklanishi kerak.
    await expect(
      h.db.prepare(`
        INSERT INTO questions(
          id,tenant_id,title,category,topic,level,kind,
          content_json,fingerprint,created_at,updated_at
        )
        SELECT
          'quota-bypass-test',tenant_id,title,category,
          topic,level,kind,content_json,
          'quota-bypass-fingerprint',created_at,updated_at
        FROM questions WHERE tenant_id=? LIMIT 1
      `).bind(a.tid).run()
    ).rejects.toThrow(/question_quota_exceeded/);

    expect(await counts()).toEqual(full);

    // Arxivlangan savollar ham mavjud tarif hisobiga kiradi.
    await h.db.prepare(`
      UPDATE questions SET archived=1
      WHERE id=(
        SELECT id FROM questions
        WHERE tenant_id=? LIMIT 1
      )
    `).bind(a.tid).run();

    expect((await create()).status).toBe(429);
    expect(await counts()).toEqual(full);

    // Boshqa tenant mustaqil limitga ega.
    const other = await create(b);
    expect(other.status,other.text).toBe(201);

    // Pro tarifiga o'tish.
    await h.db.prepare(`
      INSERT INTO tenant_plans(
        tenant_id,plan,expires_at,note,updated_at
      ) VALUES(?,'pro',0,'Quota test',unixepoch())
    `).bind(a.tid).run();

    const upgraded = await create();

    expect(upgraded.status,upgraded.text).toBe(201);

    const upgradedCounts = {
      questions:301,
      versions:301,
      submissions:301,
    };

    expect(await counts()).toEqual(upgradedCounts);

    // Tarif muddati tugashi.
    await h.db.prepare(`
      UPDATE tenant_plans
      SET expires_at=unixepoch()-1
      WHERE tenant_id=?
    `).bind(a.tid).run();

    const expired = await create();

    expect(expired.status,expired.text).toBe(429);
    expect(await counts()).toEqual(upgradedCounts);

    const effective = await h.db.prepare(`
      SELECT plan,max_questions
      FROM tenant_effective_limits WHERE tenant_id=?
    `).bind(a.tid).first();

    expect(effective.plan).toBe("free");
    expect(effective.max_questions).toBe(300);
  });

  it("uses the central teacher catalogue for public, teacher and Owner billing", async () => {
    const publicPlans = await request({}, "public/teacher-plans");
    const teacherPlans = await request(a, "teacher/billing/status");
    const ownerPlans = await request(owner, "owner/billing/plans");
    expect(publicPlans.status,publicPlans.text).toBe(200);
    expect(teacherPlans.status,teacherPlans.text).toBe(200);
    expect(ownerPlans.status,ownerPlans.text).toBe(200);
    expect(publicPlans.data.plans.map(p => [p.id,p.price,p.max_groups,p.max_students,p.max_questions])).toEqual([
      ["free",0,2,50,300], ["pro",49000,20,300,5000], ["center",199000,200,2500,25000],
    ]);
    expect(teacherPlans.data.plans).toEqual(publicPlans.data.plans);
    expect(ownerPlans.data.plans).toEqual(publicPlans.data.plans);
    expect(teacherPlans.data.plan).toMatchObject(publicPlans.data.plans[0]);
    expect((await request(a,"owner/billing/plans")).status).toBe(403);
  });

  it("updates teacher prices and quotas atomically with Owner-only audit and revision checks", async () => {
    const path = "owner/billing/plans/pro";
    const update = {revision:"default",price:59000,max_groups:21,max_students:350,max_questions:6000,reason:"Phase 3 test"};
    const put = (who,data) => request(who,path,{method:"PUT",data});
    expect((await put(a,update)).status).toBe(403);
    expect((await put({...owner,csrf:""},update)).status).toBe(403);
    expect((await put(owner,{...update,price:0})).status).toBe(422);
    expect((await put(owner,{...update,max_groups:0})).status).toBe(422);
    const admin = await h.seedTeacher("Billing Delegate");
    expect((await request(owner,"owner/admins",{method:"POST",data:{email:admin.email,permissions:["billing"]}})).status).toBe(200);
    expect((await request(admin,"owner/billing/plans")).data.can_edit).toBe(false);
    expect((await put(admin,update)).status).toBe(403);
    await h.db.prepare("UPDATE system_settings SET value_json=json_set(value_json,'$.billing_card_number','8600000000000000') WHERE key='platform'").run();
    const order = () => request(a,"teacher/billing/create-order",{method:"POST",data:{plan:"pro",months:1}});
    const old = await order(); expect(old.status,old.text).toBe(200); expect(old.data.base_amount).toBe(49000);
    const [x,y] = await Promise.all([put(owner,update),put(owner,{...update,reason:"Concurrent change"})]);
    expect([x.status,y.status].sort()).toEqual([200,409]);
    const changed = x.status===200 ? x : y;
    const next = await order(); expect(next.status,next.text).toBe(200); expect(next.data.base_amount).toBe(59000);
    expect((await h.db.prepare("SELECT base_amount FROM billing_orders WHERE id=?").bind(old.data.id).first()).base_amount).toBe(49000);
    await h.db.prepare("INSERT INTO tenant_plans VALUES(?,'pro',0,'paid',1)").bind(a.tid).run();
    expect((await request(a,"teacher/billing/status")).data.plan).toMatchObject({id:"pro",price:59000,max_groups:21,max_students:350,max_questions:6000});
    expect((await request(b,"teacher/billing/status")).data.plan.max_groups).toBe(2);
    expect((await request({},"public/teacher-plans")).data.plans[1]).toEqual(changed.data.plan);
    const auditRows = (await h.db.prepare("SELECT reason FROM owner_audit_logs WHERE action='teacher_plan_update' AND target_id='pro'").all()).results;
    expect(auditRows).toHaveLength(1);
    expect(JSON.parse(auditRows[0].reason).before.price).toBe(49000);
    expect((await put(owner,update)).status).toBe(409);
    expect((await put(owner,{...update,revision:changed.data.plan.revision,price:60000})).status).toBe(200);
  });

  it("applies Owner feature switches to existing teachers without resetting prices or purchases", async () => {
    const path="owner/billing/plans/center";
    const data={revision:"default",price:199000,max_groups:200,max_students:2500,max_questions:25000,reason:"Feature controls test",disabled_features:["education_analytics"]};
    const put=(who,values)=>request(who,path,{method:"PUT",data:values});
    await h.db.prepare("INSERT INTO tenant_plans VALUES(?,'center',0,'paid',1)").bind(a.tid).run();
    expect((await request(a,"teacher/education/report.csv")).status).toBe(200);
    expect((await put(a,data)).status).toBe(403);
    expect((await put({...owner,csrf:""},data)).status).toBe(403);
    expect((await put(owner,{...data,disabled_features:["studio_tools"]})).status).toBe(422);
    expect((await put(owner,{...data,disabled_features:["store_copy","store_copy"]})).status).toBe(422);
    const changed=await put(owner,data); expect(changed.status,changed.text).toBe(200);
    expect((await put(owner,data)).status).toBe(409);
    expect((await request(a,"teacher/billing/status")).data.plan.disabled_features).toEqual(["education_analytics"]);
    expect((await request(b,"teacher/billing/status")).data.plan.disabled_features).toEqual([]);
    expect((await request({},"public/teacher-plans")).data.plans[2].disabled_features).toEqual(["education_analytics"]);
    expect((await request(a,"teacher/education/overview")).data).toMatchObject({pro:false,ultra:false,homework:false});
    expect((await request(a,"teacher/education/report.csv")).status).toBe(403);
    expect((await request(a,"teacher/education/students/missing/knowledge")).status).toBe(403);
    expect((await request(a,"teacher/education/students/missing/homework",{method:"POST",data:{title:"Test",description:"Test description"}})).status).toBe(403);
    const {disabled_features: omitted,...oldClient}=data;
    expect(omitted).toHaveLength(1);
    const priceOnly=await put(owner,{...oldClient,revision:changed.data.plan.revision,price:200000});
    expect(priceOnly.status,priceOnly.text).toBe(200);
    expect(priceOnly.data.plan.disabled_features).toEqual(["education_analytics"]);
    const restored=await put(owner,{...oldClient,revision:priceOnly.data.plan.revision,price:200000,disabled_features:[]});
    expect(restored.status,restored.text).toBe(200);
    expect((await request(a,"teacher/education/report.csv")).status).toBe(200);
    expect((await request(a,"teacher/education/overview")).data).toMatchObject({pro:true,ultra:true,homework:true});
    expect((await h.db.prepare("SELECT COUNT(*) total FROM owner_audit_logs WHERE action='teacher_plan_update' AND target_id='center'").first()).total).toBe(3);
    expect((await h.db.prepare("SELECT plan FROM tenant_plans WHERE tenant_id=?").bind(a.tid).first()).plan).toBe("center");
  });

  it("reports order and settlement totals separately and isolates teacher content metrics", async () => {
    const ts=tick();
    await h.db.prepare("INSERT INTO billing_orders(id,tenant_id,user_id,plan,base_amount,unique_amount,status,created_at,expires_at,paid_at) VALUES('biz-paid',?,?,'pro',49000,49101,'paid',?,?,?)").bind(a.tid,a.uid,ts-100,ts+100,ts-50).run();
    await h.db.prepare("INSERT INTO billing_orders(id,tenant_id,user_id,plan,base_amount,unique_amount,status,created_at,expires_at) VALUES('biz-pending',?,?,'pro',49000,49102,'pending',?,?)").bind(a.tid,a.uid,ts-20,ts+100).run();
    await h.db.prepare("INSERT INTO billing_orders(id,tenant_id,user_id,plan,base_amount,unique_amount,status,created_at,expires_at) VALUES('biz-expired',?,?,'pro',49000,49103,'pending',?,?)").bind(a.tid,a.uid,ts-100,ts-10).run();
    await h.db.prepare("INSERT INTO system_settings(key,value_json) VALUES(?,?)").bind("billing-payment:"+"a".repeat(64),JSON.stringify({table:"billing_orders",order_id:"biz-paid",amount:49101,settled_at:ts-50,occurred_at:ts-60})).run();
    for (const [name,who,amount] of [["biz-book-a",a,10001],["biz-book-b",b,20001],["biz-book-free",a,0]]) {
      await h.db.prepare("INSERT INTO library_books(id,tenant_id,title,subject,moderation_status,created_at,updated_at) VALUES(?,?,?,'IT','approved',?,?)").bind(name,who.tid,name,ts,ts).run();
      await h.db.prepare("INSERT INTO library_book_orders(id,book_id,amount,unique_amount,status,unlock_token,created_at,expires_at,paid_at) VALUES(?,?,?,?,'paid',?,?,?,?)").bind(name+"-order",name,amount,amount,randomToken(),ts-10,ts+100,ts-5).run();
    }
    expect((await request(a,"owner/billing/overview")).status).toBe(403);
    expect((await request(owner,"owner/billing/overview?days=999")).status).toBe(422);
    const r=await request(owner,"owner/billing/overview?days=7"); expect(r.status,r.text).toBe(200);
    expect(r.data.orders.find(x=>x.kind==="billing_orders")).toMatchObject({paid_count:1,paid_amount:49101,pending_count:1,pending_amount:49102,expired_count:1});
    expect(r.data.orders.find(x=>x.kind==="library_book_orders")).toMatchObject({paid_count:3,free_count:1,paid_amount:30002});
    expect(r.data.settlement).toEqual([{kind:"billing_orders",event_count:1,event_amount:49101}]);
    expect(r.text).not.toContain(a.uid);
    const ar=await request(a,"teacher/billing/content-overview?days=7&tenant_id="+b.tid),br=await request(b,"teacher/billing/content-overview?days=7");
    expect(ar.status,ar.text).toBe(200); expect(br.status,br.text).toBe(200);
    expect(ar.data.books).toMatchObject({total:2,published:2});
    expect(ar.data.purchases.find(x=>x.kind==="book")).toMatchObject({paid_count:2,paid_amount:10001});
    expect(br.data.purchases.find(x=>x.kind==="book")).toMatchObject({paid_count:1,paid_amount:20001});
    expect(ar.text).not.toContain(b.tid);
    expect((await request({},"teacher/billing/content-overview")).status).toBe(401);
  });

  it("isolates trial entitlement from paid plans and expires without removing content", async () => {
    const ts=tick();
    const marker="a".repeat(64);
    await h.db.prepare("INSERT INTO teacher_trials VALUES(?,?,?,?)").bind(marker,a.tid,ts,ts+604800).run();
    const status=async (who)=>(await request(who,"teacher/billing/status")).data.plan;
    expect(await status(a)).toMatchObject({id:"center",source:"trial",expires_at:ts+604800});
    expect(await status(b)).toMatchObject({id:"free",source:"free"});
    await h.db.prepare("INSERT INTO groups VALUES(?,?,? ,?,'',?)").bind("trial-group",a.tid,"Trial","trial",ts).run();
    await h.db.prepare("UPDATE teacher_trials SET started_at=?,expires_at=? WHERE tenant_id=?").bind(ts-604801,ts-1,a.tid).run();
    expect(await status(a)).toMatchObject({id:"free",source:"free"});
    expect(await h.db.prepare("SELECT id FROM groups WHERE id='trial-group'").first()).toMatchObject({id:"trial-group"});
    await h.db.prepare("UPDATE teacher_trials SET started_at=?,expires_at=? WHERE tenant_id=?").bind(ts,ts+604800,a.tid).run();
    await h.db.prepare("INSERT INTO tenant_plans VALUES(?,'pro',?,'paid',?)").bind(a.tid,ts+86400,ts).run();
    expect(await status(a)).toMatchObject({id:"pro",source:"subscription",expires_at:ts+86400});
    await h.db.prepare("UPDATE tenant_plans SET plan='free',expires_at=0 WHERE tenant_id=?").bind(a.tid).run();
    expect(await status(a)).toMatchObject({id:"free",source:"free"});
  });

  it("resolves effective subscription limits and expiration consistently", async () => {
    const read = (tid) => h.db.prepare(
      `SELECT plan,expires_at,max_groups,max_students,max_questions
       FROM tenant_effective_limits WHERE tenant_id=?`
    ).bind(tid).first();

    const ts = (
      await h.db.prepare("SELECT unixepoch() ts").first()
    ).ts;

    const setPlan = (plan, expires) => h.db.prepare(`
      INSERT INTO tenant_plans(
        tenant_id,plan,expires_at,note,updated_at
      ) VALUES(?,?,?,'quota-test',?)
      ON CONFLICT(tenant_id) DO UPDATE SET
        plan=excluded.plan,
        expires_at=excluded.expires_at,
        updated_at=excluded.updated_at
    `).bind(a.tid,plan,expires,ts).run();

    const free = {
      plan: "free",
      expires_at: 0,
      max_groups: 2,
      max_students: 50,
      max_questions: 300,
    };

    expect(await read(a.tid)).toEqual(free);

    await setPlan("pro", ts + 86400);

    expect(await read(a.tid)).toEqual({
      plan: "pro",
      expires_at: ts + 86400,
      max_groups: 20,
      max_students: 300,
      max_questions: 5000,
    });

    await setPlan("center", ts + 86400);

    expect(await read(a.tid)).toEqual({
      plan: "center",
      expires_at: ts + 86400,
      max_groups: 200,
      max_students: 2500,
      max_questions: 25000,
    });

    await setPlan("center", ts - 1);
    expect(await read(a.tid)).toEqual(free);

    await setPlan("pro", 0);

    expect(await read(a.tid)).toEqual({
      plan: "pro",
      expires_at: 0,
      max_groups: 20,
      max_students: 300,
      max_questions: 5000,
    });

    await setPlan("free", ts + 86400);
    expect(await read(a.tid)).toEqual(free);

    expect(await read(b.tid)).toEqual(free);
  });

  it("imports official questions atomically across chunks and concurrent requests", async () => {
    const data = [
      headers,
      ...Array.from({ length: 101 }, (_, i) => [
        i === 100
          ? "Official rollback last " + q()
          : "Official batch " + i + " " + q(),
        "Matematika",
        "",
        "O‘rtacha",
        "Bir nechta javob",
        "A",
        "B",
        "C",
        "",
        "",
        "",
        "",
        "",
        "A|C",
        "Izoh",
        2,
        "",
      ]),
    ];

    const upload = () => {
      const form = new FormData();

      form.append(
        "file",
        new File([makeXlsx(data)], "official-batch.xlsx")
      );

      form.append("mode", "commit");
      form.append("publication_rights", "true");
      form.append("license", "CC-BY-4.0");

      return request(owner, "owner/store-items/import", {
        method: "POST",
        form,
      });
    };

    const counts = () => h.db.prepare(`
      SELECT
        (SELECT COUNT(*) FROM questions
          WHERE tenant_id='tenant_bilimuz_official') questions,
        (SELECT COUNT(*) FROM question_versions
          WHERE tenant_id='tenant_bilimuz_official') versions,
        (SELECT COUNT(*) FROM store_submissions
          WHERE tenant_id='tenant_bilimuz_official') submissions,
        (SELECT COUNT(*) FROM store_items i
          JOIN store_submissions s ON s.id=i.submission_id
          WHERE s.tenant_id='tenant_bilimuz_official') items
    `).first();

    const before = await counts();

    await h.db.exec(
      "CREATE TRIGGER test_official_import_failure BEFORE INSERT ON store_items WHEN json_extract(NEW.public_content_json,'$.question.title') LIKE 'Official rollback last %' BEGIN SELECT RAISE(ABORT,'test_official_import_failure'); END;"
    );

    try {
      const failed = await upload();

      expect(failed.status).toBeGreaterThanOrEqual(500);
      expect(await counts()).toEqual(before);
    } finally {
      await h.db.exec(
        "DROP TRIGGER test_official_import_failure;"
      );
    }

    const results = await Promise.all([
      upload(),
      upload(),
    ]);

    expect(
      results.map(r => r.status).sort()
    ).toEqual([201,400]);

    const successful = results.find(r => r.status === 201);

    expect(successful.data.inserted).toBe(101);

    const after = await counts();

    for (const key of [
      "questions",
      "versions",
      "submissions",
      "items",
    ]) {
      expect(after[key]).toBe(before[key] + 101);
    }

    const repeated = await upload();

    expect(repeated.status).toBe(400);
    expect(await counts()).toEqual(after);
  });

  it("protects official imports and rejects forged publication snapshots", async () => {
    const title = "Official import " + q();

    const data = [
      headers,
      [
        title,
        "Matematika",
        "",
        "O‘rtacha",
        "Bir nechta javob",
        "A",
        "B",
        "C",
        "",
        "",
        "",
        "",
        "",
        "A|C",
        "Izoh",
        2,
        "",
      ],
    ];

    const upload = (user, mode, consent = false) => {
      const form = new FormData();

      form.append(
        "file",
        new File([makeXlsx(data)], "official.xlsx")
      );

      form.append("mode", mode);

      if (consent) {
        form.append("publication_rights", "true");
        form.append("license", "CC-BY-4.0");
      }

      return request(user, "owner/store-items/import", {
        method: "POST",
        form,
      });
    };

    const count = async () => (
      await h.db.prepare(
        "SELECT COUNT(*) n FROM questions WHERE tenant_id='tenant_bilimuz_official'"
      ).first()
    ).n;

    const before = await count();

    const preview = await upload(owner, "preview");
    expect(preview.status, preview.text).toBe(200);
    expect(preview.data.summary.valid).toBe(1);
    expect(await count()).toBe(before);

    const denied = await upload(owner, "commit");
    expect(denied.status, denied.text).toBe(422);
    expect(await count()).toBe(before);

    const forbidden = await upload(a, "commit", true);
    expect(forbidden.status, forbidden.text).toBe(403);
    expect(await count()).toBe(before);

    const imported = await upload(owner, "commit", true);

    expect(imported.status, imported.text).toBe(201);
    expect(imported.data.inserted).toBe(1);
    expect(await count()).toBe(before + 1);

    const record = await h.db.prepare(`
      SELECT
        i.id,
        i.submission_id,
        i.public_content_json,
        s.content_json AS submission_json,
        s.consent_source,
        s.consent_actor_id,
        s.license,
        v.content_json AS version_json,
        q.content_json AS question_json
      FROM store_items i
      JOIN store_submissions s ON s.id=i.submission_id
      JOIN questions q
        ON q.id=s.question_id AND q.tenant_id=s.tenant_id
      JOIN question_versions v
        ON v.question_id=q.id AND v.tenant_id=q.tenant_id
        AND v.version=s.source_version
      WHERE q.title=? AND q.tenant_id='tenant_bilimuz_official'
    `).bind(title).first();

    expect(record).toBeTruthy();
    expect(record.consent_source).toBe("official");
    expect(record.consent_actor_id).toBe(owner.uid);
    expect(record.license).toBe("CC-BY-4.0");

    expect(record.submission_json).toBe(record.question_json);
    expect(record.version_json).toBe(record.question_json);

    const forged = JSON.parse(record.public_content_json);
    forged.question.title = "Forged snapshot";

    await expect(
      h.db.prepare(
        "UPDATE store_items SET public_content_json=? WHERE id=?"
      ).bind(JSON.stringify(forged), record.id).run()
    ).rejects.toThrow(/official_publication_not_verified/);

    await expect(
      h.db.prepare(
        "UPDATE store_items SET fingerprint=? WHERE id=?"
      ).bind("forged-fingerprint", record.id).run()
    ).rejects.toThrow(/official_publication_not_verified/);

    const unchanged = await h.db.prepare(
      "SELECT public_content_json FROM store_items WHERE id=?"
    ).bind(record.id).first();

    expect(unchanged.public_content_json).toBe(
      record.public_content_json
    );

    const repeated = await upload(owner, "preview");

    expect(repeated.status, repeated.text).toBe(200);
    expect(repeated.data.summary.duplicate).toBe(1);

    const duplicate = await upload(owner, "commit", true);

    expect(duplicate.status, duplicate.text).toBe(400);
    expect(await count()).toBe(before + 1);
  });

  it("versions official publications atomically and rejects stale edits", async () => {
    const question = sample(q());

    const created = await request(owner, "owner/store-items", {
      method: "POST",
      data: {
        question,
        publication_rights: true,
        license: "CC-BY-4.0",
      },
    });

    expect(created.status, created.text).toBe(201);

    const itemId = created.data.id;

    const read = () => h.db.prepare(
      "SELECT * FROM store_items WHERE id=?"
    ).bind(itemId).first();

    const submission = (sid) => h.db.prepare(
      "SELECT * FROM store_submissions WHERE id=?"
    ).bind(sid).first();

    const before = await read();
    const oldSubmission = await submission(before.submission_id);

    const history = () => h.db.prepare(
      "SELECT * FROM question_versions WHERE tenant_id=? AND question_id=? ORDER BY version"
    ).bind(
      oldSubmission.tenant_id,
      oldSubmission.question_id
    ).all();

    const originalHistory = await history();

    const edit = (version, title) => request(
      owner, "owner/store-items/" + itemId, {
        method: "PUT",
        data: {
          question: { ...question, title },
          publication_version: version,
          publication_rights: true,
          license: "CC-BY-4.0",
        },
      }
    );

    const changed = await edit(1, question.title + " updated");

    expect(changed.status, changed.text).toBe(200);
    expect(changed.data.id).toBe(itemId);
    expect(changed.data.publication_version).toBe(2);

    const after = await read();
    const previous = await submission(before.submission_id);
    const current = await submission(after.submission_id);
    const updatedHistory = await history();

    expect(after.id).toBe(before.id);
    expect(after.submission_id).not.toBe(before.submission_id);
    expect(after.publication_version).toBe(2);

    expect(previous).toEqual({
      ...oldSubmission,
      moderation_status: "revoked",
    });

    expect(current.source_version).toBe(2);
    expect(current.consent_source).toBe("official");
    expect(current.consent_actor_id).toBeTruthy();

    expect(updatedHistory.results.length).toBe(2);
    expect(updatedHistory.results[0]).toEqual(
      originalHistory.results[0]
    );

    expect(updatedHistory.results[1].content_json).toBe(
      current.content_json
    );

    const stale = await edit(1, question.title + " stale");
    expect(stale.status, stale.text).toBe(409);
    expect(await read()).toEqual(after);

    const reapprove = await request(
      owner, "owner/moderation/" + before.submission_id, {
        method: "POST",
        data: {
          decision: "approved",
          reason: "Superseded publication security test",
        },
      }
    );

    expect(reapprove.status, reapprove.text).toBe(409);

    const bulk = await request(owner, "owner/moderation/bulk", {
      method: "POST",
      data: {
        ids: [before.submission_id],
        decision: "approved",
        reason: "Superseded publication bulk test",
      },
    });

    expect(bulk.status, bulk.text).toBe(200);
    expect(bulk.data.processed).toBe(0);
    expect(bulk.data.skipped).toBe(1);

    // Parallel tahrirlash: faqat bittasi muvaffaqiyatli.
    const concurrent = await Promise.all([
      edit(2, question.title + " concurrent A"),
      edit(2, question.title + " concurrent B"),
    ]);

    expect(
      concurrent.map(r => r.status).sort()
    ).toEqual([200, 409]);

    expect((await read()).publication_version).toBe(3);
    expect((await history()).results.length).toBe(3);

    // Rollback sinovi.
    const rollbackBefore = await read();
    const rollbackHistory = await history();

    const readQuestion = () => h.db.prepare(
      "SELECT * FROM questions WHERE id=? AND tenant_id=?"
    ).bind(
      oldSubmission.question_id,
      oldSubmission.tenant_id
    ).first();

    const readSubmissions = () => h.db.prepare(
      "SELECT * FROM store_submissions WHERE question_id=? AND tenant_id=? ORDER BY source_version"
    ).bind(
      oldSubmission.question_id,
      oldSubmission.tenant_id
    ).all();

    const questionBefore = await readQuestion();
    const submissionsBefore = await readSubmissions();

    await h.db.exec(
      "CREATE TRIGGER test_publication_failure BEFORE INSERT ON owner_audit_logs WHEN NEW.action='official_publication_update' BEGIN SELECT RAISE(ABORT,'test_publication_failure'); END;"
    );

    try {
      const failed = await edit(
        3, question.title + " rollback"
      );

      expect(failed.status).toBeGreaterThanOrEqual(500);
      expect(await read()).toEqual(rollbackBefore);
      expect((await history()).results).toEqual(rollbackHistory.results);
      expect(await readQuestion()).toEqual(questionBefore);
      expect((await readSubmissions()).results).toEqual(submissionsBefore.results);
    } finally {
      await h.db.exec("DROP TRIGGER test_publication_failure;");
    }
  });

  it("requires explicit rights and preserves official publication versions", async () => {
    const question = sample(q());

    const denied = await request(owner, "owner/store-items", {
      method: "POST",
      data: { question },
    });

    expect(denied.status, denied.text).toBe(422);

    const payload = {
      question,
      publication_rights: true,
      license: "CC-BY-4.0",
    };

    const forbidden = await request(a, "owner/store-items", {
      method: "POST",
      data: payload,
    });

    expect(forbidden.status, forbidden.text).toBe(403);

    const created = await request(owner, "owner/store-items", {
      method: "POST",
      data: payload,
    });

    expect(created.status, created.text).toBe(201);

    const record = await h.db.prepare(
      `SELECT
        s.consent_source,
        s.consent_actor_id,
        s.consent_at,
        s.license,
        s.reviewer_id,
        s.moderation_status,
        s.content_json AS submission_json,
        q.content_json AS question_json,
        v.content_json AS version_json,
        i.status,
        i.public_content_json
      FROM store_items i
      JOIN store_submissions s ON s.id=i.submission_id
      JOIN questions q
        ON q.id=s.question_id AND q.tenant_id=s.tenant_id
      JOIN question_versions v
        ON v.question_id=q.id AND v.tenant_id=q.tenant_id
        AND v.version=s.source_version
      WHERE i.id=?`
    ).bind(created.data.id).first();

    expect(record).toBeTruthy();
    expect(record.consent_source).toBe("official");
    expect(record.consent_actor_id).toBeTruthy();
    expect(record.consent_actor_id).toBe(record.reviewer_id);
    expect(record.consent_at).toBeGreaterThan(0);
    expect(record.license).toBe("CC-BY-4.0");
    expect(record.status).toBe("approved");
    expect(record.moderation_status).toBe("approved");

    expect(record.submission_json).toBe(record.question_json);
    expect(record.version_json).toBe(record.question_json);

    expect(
      JSON.parse(record.public_content_json).question
    ).toEqual(JSON.parse(record.question_json));
  });

  it("enforces fail-closed administrator route permissions", async () => {
    const admin = await h.seedTeacher("Restricted Administrator");

    const grant = (permissions) => request(owner, "owner/admins", {
      method: "POST",
      data: {
        email: admin.email,
        permissions,
      },
    });

    const invalid = await grant(["unknown_permission"]);
    expect(invalid.status, invalid.text).toBe(422);

    const assigned = await grant(["support"]);
    expect(assigned.status, assigned.text).toBe(200);

    for (const route of ["overview", "support"]) {
      const r = await request(admin, "owner/" + route);
      expect(r.status, route + " " + r.text).toBe(200);
    }

    for (const route of [
      "admins",
      "settings",
      "sessions",
      "audit",
      "backups",
      "readiness",
      "teachers",
      "moderation",
      "store-items",
      "shop-items",
      "billing/orders",
      "support-fake",
      "unknown-route",
    ]) {
      const r = await request(admin, "owner/" + route);
      expect(r.status, route + " " + r.text).toBe(403);
    }

    for (const route of [
      "test-orders/test-id/decision",
      "library-orders/test-id/decision",
      "tgbot/set-webhook",
      "billing/grant",
    ]) {
      const r = await request(admin, "owner/" + route, {
        method: "POST",
        data: {},
      });

      expect(r.status, route + " " + r.text).toBe(403);
    }

    const billing = await grant(["billing"]);
    expect(billing.status, billing.text).toBe(200);

    const orders = await request(admin, "owner/billing/orders");
    expect(orders.status, orders.text).toBe(200);

    expect(
      (await request(admin, "owner/support")).status
    ).toBe(403);

    await h.db.prepare(
      "UPDATE platform_admins SET permissions_json=? WHERE user_id=?"
    ).bind(JSON.stringify("support"), admin.uid).run();

    expect(
      (await request(admin, "owner/support")).status
    ).toBe(403);

    const revoked = await request(
      owner, "owner/admins/" + admin.uid, {
        method: "DELETE",
      }
    );

    expect(revoked.status, revoked.text).toBe(200);

    expect(
      (await request(admin, "owner/overview")).status
    ).toBe(403);

    expect(
      (await request(owner, "owner/overview")).status
    ).toBe(200);
  });

  it("preserves immutable versions during bulk category updates", async () => {
    const qa = await createQuestion(h, a, q());
    const qb = await createQuestion(h, b, q());

    const read = (qid) => h.db.prepare(
      "SELECT * FROM questions WHERE id=?"
    ).bind(qid).first();

    const versions = (qid) => h.db.prepare(
      "SELECT * FROM question_versions WHERE question_id=? ORDER BY version"
    ).bind(qid).all();

    const before = await read(qa);
    const foreignBefore = await read(qb);
    const oldVersions = await versions(qa);

    const change = (ids, category) => request(
      a, "teacher/questions/bulk", {
        method: "POST",
        data: { ids, action: "category", category },
      }
    );

    const denied = await change([qa, qb], "Forbidden Category");

    expect(denied.status, denied.text).toBe(404);
    expect(await read(qa)).toEqual(before);
    expect(await read(qb)).toEqual(foreignBefore);

    const result = await change([qa], "Updated Category");

    expect(result.status, result.text).toBe(200);
    expect(result.data.count).toBe(1);

    const after = await read(qa);
    const history = await versions(qa);

    expect(after.category).toBe("Updated Category");
    expect(after.content_version).toBe(before.content_version + 1);
    expect(after.fingerprint).not.toBe(before.fingerprint);

    expect(history.results.length).toBe(oldVersions.results.length + 1);
    expect(history.results[0]).toEqual(oldVersions.results[0]);
    expect(history.results.at(-1).content_json).toBe(after.content_json);

    const repeated = await change([qa], "Updated Category");

    expect(repeated.status).toBe(200);
    expect(repeated.data.count).toBe(0);
    expect(await read(qa)).toEqual(after);
    expect(await read(qb)).toEqual(foreignBefore);
  });

  it("rolls back question creation when moderation insertion fails", async () => {
    const counts = async () => {
      const result = {};

      for (const table of [
        "questions",
        "question_versions",
        "store_submissions",
      ]) {
        const row = await h.db.prepare(
          `SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id=?`
        ).bind(a.tid).first();

        result[table] = row.n;
      }

      return result;
    };

    const before = await counts();

    await h.db.exec(
      "CREATE TRIGGER test_moderation_failure BEFORE INSERT ON store_submissions BEGIN SELECT RAISE(ABORT, 'test_moderation_failure'); END;"
    );

    try {
      const response = await request(a, "teacher/questions", {
        method: "POST",
        data: sample(q()),
      });

      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(await counts()).toEqual(before);
    } finally {
      await h.db.exec("DROP TRIGGER test_moderation_failure;");
    }

    const qid = await createQuestion(h, a, q());
    expect(qid).toBeTruthy();

    const after = await counts();

    for (const table of Object.keys(before)) {
      expect(after[table]).toBe(before[table] + 1);
    }
  });

  it("enforces explicit bulk publication consent and tenant isolation", async () => {
    const qa = await createQuestion(h, a, q());
    const qb = await createQuestion(h, b, q());

    const submit = (data) => request(a, "teacher/questions/bulk", {
      method: "POST",
      data,
    });

    const missing = await submit({
      ids: [qa],
      action: "submit_store",
    });
    expect(missing.status, missing.text).toBe(422);

    const payload = {
      action: "submit_store",
      consent: true,
      original: true,
      license: "CC-BY-4.0",
    };

    const foreign = await submit({
      ...payload,
      ids: [qa, qb],
    });
    expect(foreign.status, foreign.text).toBe(404);

    const valid = await submit({
      ...payload,
      ids: [qa],
    });
    expect(valid.status, valid.text).toBe(200);
    expect(valid.data.submitted).toBe(1);

    const own = await h.db.prepare(
      "SELECT consent_source,consent_actor_id FROM store_submissions WHERE question_id=? AND tenant_id=?"
    ).bind(qa, a.tid).first();

    const other = await h.db.prepare(
      "SELECT consent_source,consent_actor_id FROM store_submissions WHERE question_id=? AND tenant_id=?"
    ).bind(qb, b.tid).first();

    expect(own.consent_source).toBe("teacher_explicit");
    expect(own.consent_actor_id).toBe(a.uid);
    expect(other.consent_source).toBe("unverified");
    expect(other.consent_actor_id).toBeNull();
  });

  it("only Owner-approved immutable question snapshots become public; copies belong to the recipient", async () => {
    const title = "Store private question " + q();
    const qid = await createQuestion(h, a, q(), { title });

    const pending = await h.db.prepare(
      "SELECT * FROM store_submissions WHERE tenant_id=? AND question_id=?"
    ).bind(a.tid, qid).first();

    expect(pending).toBeTruthy();
    expect(pending.consent_at).toBe(0);
    expect(pending.license).toBe("");
    expect(pending.consent_source).toBe("unverified");

    const denied = await request(
      owner, "owner/moderation/" + pending.id, {
        method: "POST",
        data: {
          decision: "approved",
          reason: "Roziliksiz nashr xavfsizlik testi",
        },
      }
    );
    expect(denied.status, denied.text).toBe(403);

    const bulkDenied = await request(owner, "owner/moderation/bulk", {
      method: "POST",
      data: {
        ids: [pending.id],
        decision: "approved",
        reason: "Roziliksiz ommaviy nashr testi",
      },
    });
    expect(bulkDenied.status, bulkDenied.text).toBe(200);
    expect(bulkDenied.data.processed).toBe(0);
    expect(bulkDenied.data.skipped).toBe(1);

    expect(
      (await request({}, "store?q=" + encodeURIComponent(title))).data.items,
    ).toHaveLength(0);
    expect(
      (
        await request(a, "teacher/questions/" + qid + "/submit-store", {
          method: "POST",
          data: { consent: false, original: true, license: "CC-BY-4.0" },
        })
      ).status,
    ).toBe(422);
    const offer = await request(
      a,
      "teacher/questions/" + qid + "/submit-store",
      {
        method: "POST",
        data: {
          consent: true,
          original: true,
          license: "CC-BY-4.0",
          attribution: "Teacher A",
        },
      },
    );
    expect(offer.status, offer.text).toBe(201);

    const evidence = await h.db.prepare(
      "SELECT * FROM store_submissions WHERE id=?"
    ).bind(offer.data.id).first();

    expect(evidence.id).toBe(pending.id);
    expect(evidence.consent_source).toBe("teacher_explicit");
    expect(evidence.consent_actor_id).toBe(a.uid);
    expect(evidence.consent_at).toBeGreaterThan(0);
    expect(evidence.license).toBe("CC-BY-4.0");

    expect(
      (await request({}, "store?q=" + encodeURIComponent(title))).data.items,
    ).toHaveLength(0);
    expect(
      (
        await request(a, "owner/moderation/" + offer.data.id, {
          method: "POST",
          data: {
            decision: "approved",
            reason: "Mualliflik va javoblar tekshirildi.",
          },
        })
      ).status,
    ).toBe(403);
    const approved = await request(owner, "owner/moderation/" + offer.data.id, {
      method: "POST",
      data: {
        decision: "approved",
        reason: "Mualliflik va javoblar tekshirildi.",
      },
    });
    expect(approved.status, approved.text).toBe(200);
    const store = await request({}, "store?q=" + encodeURIComponent(title));
    expect(store.data.items).toHaveLength(1);
    expect(store.text).not.toMatch(
      /tenant_id|student_name|phone|email|identity_hash|token_hash/,
    );
    const item = store.data.items[0];
    const freeCopy = await request(
      b, "teacher/store/" + item.id + "/copy", {
        method: "POST",
        data: {},
      }
    );
    expect(freeCopy.status, freeCopy.text).toBe(403);

    await h.db.prepare(
      "INSERT INTO tenant_plans(tenant_id,plan,expires_at,note,updated_at) VALUES(?,'pro',?,'Integration test',?)"
    ).bind(b.tid, tick() + 86400, tick()).run();

    const copied = await request(b, "teacher/store/" + item.id + "/copy", {
      method: "POST",
      data: {},
    });
    expect(copied.status, copied.text).toBe(201);
    expect(copied.data.id).not.toBe(qid);
    expect(
      (await request(b, "teacher/questions/" + copied.data.id)).status,
    ).toBe(200);
    expect(
      (await request(a, "teacher/questions/" + copied.data.id)).status,
    ).toBe(404);
    await request(owner, "owner/moderation/" + offer.data.id, {
      method: "POST",
      data: {
        decision: "revoked",
        reason: "Takedown tekshiruvi bo‘yicha bekor qilindi.",
      },
    });
    expect((await request({}, "store/" + item.id)).status).toBe(404);
    expect(
      (
        await request(b, "teacher/store/" + item.id + "/copy", {
          method: "POST",
          data: {},
        })
      ).status,
    ).toBe(404);
    expect(
      (await request(b, "teacher/questions/" + copied.data.id)).status,
    ).toBe(200);
  });
  it("Owner overview does not leak individual students and teacher block revokes sessions/exams", async () => {
    const r = await request(owner, "owner/overview");
    expect(r.status, r.text).toBe(200);
    expect(r.text).not.toContain("Private Student A");
    const teacher = await h.seedTeacher("Blockable Teacher");
    const card = await createCard(h, teacher, [
      await createQuestion(h, teacher, q()),
    ]);
    expect(
      (
        await request(owner, "owner/teachers/" + teacher.tid + "/status", {
          method: "POST",
          data: {
            status: "blocked",
            reason: "Xavfsizlik bo‘yicha test bloklash amali.",
          },
        })
      ).status,
    ).toBe(200);
    expect((await request(teacher, "auth/me")).status).toBe(401);
    expect((await start(card)).status).toBe(404);
  });
  it("Support is tenant-scoped and Owner replies appear only in the origin workspace", async () => {
    const r = await request(a, "teacher/support", {
      method: "POST",
      data: {
        subject: "Yordam kerak",
        message: "Import qilishda yordam kerak.",
      },
    });
    expect(r.status).toBe(201);
    const list = await request(a, "teacher/support"),
      ticket = list.data.items[0];
    expect((await request(b, "teacher/support")).text).not.toContain(
      ticket.message,
    );
    const reply = await request(
      owner,
      "owner/support/" + ticket.id + "/reply",
      {
        method: "POST",
        data: {
          reply: "Shablondagi ustunlarni tekshiring.",
          status: "resolved",
        },
      },
    );
    expect(reply.status).toBe(200);
    expect((await request(a, "teacher/support")).text).toContain("Shablondagi");
    expect((await request(b, "teacher/support")).text).not.toContain(
      "Shablondagi",
    );
  });
  it("encrypts an R2 backup, validates its hash and restores a fresh database with exact table counts", async () => {
    const backup = await request(owner, "owner/backups", {
      method: "POST",
      data: { reason: "Avtomatlashtirilgan backup restore sinovi." },
    });
    expect(backup.status, backup.text).toBe(201);
    const manifest = await h.db
      .prepare("SELECT * FROM backup_manifest WHERE id=?")
      .bind(backup.data.id)
      .first();
    const object = await (
      await h.mf.getR2Bucket("FILES")
    ).get(manifest.object_key);
    const encrypted = await object.text();
    expect(hash(encrypted)).toBe(manifest.sha256);
    expect(encrypted).not.toContain("Teacher A");
    const [iv, cipher] = encrypted.split(".");
    const buffer = Buffer.from(cipher, "base64");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      Buffer.alloc(32, 2),
      Buffer.from(iv, "base64"),
    );
    decipher.setAuthTag(buffer.subarray(-16));
    const plain = Buffer.concat([
      decipher.update(buffer.subarray(0, -16)),
      decipher.final(),
    ]);
    const data = JSON.parse(plain);
    expect(data.data.sessions).toBeUndefined();
    const fresh = await harness();
    try {
      for (const [table, list] of Object.entries(data.data)) {
        if (table === "system_settings")
          await fresh.db.exec("DELETE FROM system_settings;");
        for (const row of list) {
          const names = Object.keys(row);
          await fresh.db
            .prepare(
              `INSERT INTO ${table}(${names.join(",")}) VALUES(${names.map(() => "?").join(",")})`,
            )
            .bind(...Object.values(row))
            .run();
        }
        const count = await fresh.db
          .prepare(`SELECT COUNT(*) n FROM ${table}`)
          .first();
        expect(count.n, table).toBe(backup.data.table_counts[table]);
      }
      expect(
        (await fresh.db.prepare("PRAGMA foreign_key_check").all()).results,
      ).toHaveLength(0);
      expect(
        (await fresh.db.prepare("SELECT COUNT(*) n FROM sessions").first()).n,
      ).toBe(0);
    } finally {
      await fresh.close();
    }
  });
  it("deletes an account and its tenant contents while retaining no active session", async () => {
    const u = await h.seedTeacher("Delete Teacher");
    const qid = await createQuestion(h, u, q());
    const card = await createCard(h, u, [qid]);
    await start(card, "Deleted Student");
    const r = await request(u, "teacher/account", {
      method: "DELETE",
      data: { confirmation: "HISOBIMNI O‘CHIRISH" },
    });
    expect(r.status, r.text).toBe(200);
    expect(
      (
        await h.db
          .prepare("SELECT COUNT(*) n FROM questions WHERE tenant_id=?")
          .bind(u.tid)
          .first()
      ).n,
    ).toBe(0);
    expect((await request(u, "auth/me")).status).toBe(401);
    expect((await request({}, "public/cards/" + card.slug)).status).toBe(404);
  });
});

describe("MEGA01 student credentials", () => {
  it("generates strong codes, rejects caller-selected replacements and revokes the old code", async () => {
    const created = await request(a, "teacher/students", {method:"POST",data:{name:"Mega Student",student_code:"A12345"}});
    expect(created.status, created.text).toBe(201);
    const {id: sid, student_code: code} = created.data;
    expect(code).toMatch(/^[A-F0-9]{32}$/);
    const alias=created.data.login_code;
    expect(alias).toMatch(/^[A-Z][0-9]{5}$/);
    expect((await request({},"student-cabinet/login",{method:"POST",data:{code:alias}})).status).toBe(401);
    const shortLogin=await request({},"student-cabinet/login",{method:"POST",data:{code:alias,turnstile_token:"test:student-cabinet"}});
    expect(shortLogin.status,shortLogin.text).toBe(200);
    expect(shortLogin.data.student_id).toBe(sid);
    expect((await request({},"public/assignments/student/"+alias)).status).toBe(404);
    const forged = await request(a, "teacher/students/"+sid, {method:"PUT",data:{name:"Mega Student",student_code:"A12345"}});
    expect(forged.status).toBe(422);
    const before = await request({}, "public/assignments/student/"+code);
    expect(before.status, before.text).toBe(200);
    const rotate = await request(a, "teacher/students/"+sid, {method:"PUT",data:{name:"Mega Student",student_code:"__rotate__"}});
    expect(rotate.status, rotate.text).toBe(200);
    const current = await h.db.prepare("SELECT student_code FROM students WHERE id=?").bind(sid).first();
    expect(current.student_code).toMatch(/^[A-F0-9]{32}$/);
    expect(current.student_code).not.toBe(code);
    expect((await request({},"student-cabinet/login",{method:"POST",data:{code:alias,turnstile_token:"test:student-cabinet"}})).status).toBe(401);
    expect((await request({}, "public/assignments/student/"+code)).status).toBe(404);
    expect((await request({}, "public/assignments/student/"+current.student_code)).status).toBe(200);
  });
});

describe("Education Studio 2.0", () => {
  it("gates reports and knowledge maps, uses exact student identity, and isolates individual homework", async () => {
    const codeA = "A123456789ABCDEF0123456789ABCDEF", codeB = "B123456789ABCDEF0123456789ABCDEF";
    for (const [sid,tid,code] of [["edu-a",a.tid,codeA],["edu-b",a.tid,codeB],["edu-other",b.tid,"C123456789ABCDEF0123456789ABCDEF"]]) {
      await h.db.prepare("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,'Same name',?)").bind(sid,tid,code,tick()).run();
    }
    const base="teacher/education";
    const knowledge=base+"/students/edu-a/knowledge";
    const overview=await request(a,base+"/overview");
    expect(overview.status,overview.text).toBe(200);
    expect(overview.data.students).toBe(2);
    expect(overview.data.ranking).toEqual([]);
    expect((await request(a,base+"/overview?days=7")).status).toBe(403);
    expect((await request(a,knowledge)).status).toBe(403);
    expect((await request(a,base+"/report.csv")).status).toBe(403);
    await h.db.prepare("INSERT INTO tenant_plans VALUES(?,'pro',0,'paid',1)").bind(a.tid).run();
    expect((await request(a,base+"/overview?days=7")).data.ranking).toHaveLength(2);
    expect((await request(a,knowledge)).status).toBe(403);
    expect((await request(a,base+"/report.csv")).status).toBe(200);
    await h.db.prepare("UPDATE tenant_plans SET plan='center' WHERE tenant_id=?").bind(a.tid).run();
    expect((await request(a,base+"/students/edu-other/knowledge")).status).toBe(404);
    expect((await request(a,knowledge)).data.topics).toEqual([]);
    const card=await createCard(h,a,[await createQuestion(h,a,q())]);
    const key=randomToken();
    const started=await start(card,"Same name",{student_code:codeA,resume_key:key});
    expect(started.status,started.text).toBe(201);
    const uri="public/attempts/"+started.data.attempt_id;
    expect((await request({attempt:key},uri+"/answers",{method:"PUT",data:{answers:[{position:1,selected:["A"],revision:1}]}})).status).toBe(200);
    expect((await request({attempt:key},uri+"/finish",{method:"POST",data:{}})).status).toBe(200);
    const topics=(await request(a,knowledge)).data.topics;
    expect(topics[0]).toMatchObject({category:"Python",topic:"Asoslar",observations:1,correct:1,accuracy:100,level:"insufficient"});
    expect((await request({},"public/parent/"+codeA)).data.tests).toHaveLength(1);
    expect((await request({},"public/parent/"+codeB)).data.tests).toHaveLength(0);
    const homework=base+"/students/edu-a/homework";
    const payload={method:"POST",data:{title:"Individual mashq",description:"Mavzuni takrorlab misol yozing."}};
    expect((await request({...a,csrf:""},homework,payload)).status).toBe(403);
    expect((await request(a,base+"/students/edu-other/homework",payload)).status).toBe(404);
    const created=await request(a,homework,payload);
    expect(created.status,created.text).toBe(201);
    const assignment=created.data.id;
    const list=code=>request({},"public/assignments/student/"+code);
    expect((await list(codeA)).data.items.some(x=>x.id===assignment)).toBe(true);
    expect((await list(codeB)).data.items.some(x=>x.id===assignment)).toBe(false);
    const submit=code=>request({},"public/assignments/student/"+code+"/"+assignment+"/submit",{method:"POST",data:{answer_text:"Javob"}});
    expect((await submit(codeB)).status).toBe(404);
    expect((await submit(codeA)).status).toBe(200);
    const roster=await request(a,"teacher/assignments/"+assignment+"/submissions");
    expect(roster.data.items.map(x=>x.student.id)).toEqual(["edu-a"]);
    await h.db.prepare("UPDATE tenant_plans SET plan='free' WHERE tenant_id=?").bind(a.tid).run();
    expect((await request(a,homework,payload)).status).toBe(403);
    expect((await list(codeA)).data.items.some(x=>x.id===assignment)).toBe(true);
    const archived=await request(a,"teacher/cards/"+card.id,{method:"DELETE"});
    expect(archived.status,archived.text).toBe(200);
    expect((await request({},"public/parent/"+codeA)).data.tests).toHaveLength(1);
    expect((await request({},"public/parent/"+codeB)).data.tests).toHaveLength(0);
  });
});
