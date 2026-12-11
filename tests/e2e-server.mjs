import { harness, createQuestion, createCard } from "./harness.mjs";
import { mkdir, writeFile, rename, rm } from "node:fs/promises";
const port = Number(process.env.E2E_PORT || 8789);
const origin = `http://127.0.0.1:${port}`;
// Remove stale credentials before the HTTP listener starts.
if (port !== 8789) throw Error("Use the isolated E2E port 8789");
await mkdir("tmp", { recursive: true });
await rm("tmp/e2e.json", { force: true });
const h = await harness({ port, origin });
const a = await h.seedTeacher("SAVIOR Teacher"),
  b = await h.seedTeacher("Second Teacher"),
  owner = await h.seedTeacher("SysOne Owner", "platform_owner");
// Isolated local fixture only. Preserve the second teacher's free plan.
await h.db.prepare("INSERT INTO tenant_plans(tenant_id,plan,expires_at,note,updated_at) VALUES(?,'pro',?,'E2E fixture',?)")
  .bind(a.tid, Math.floor(Date.now() / 1000) + 86400, Math.floor(Date.now() / 1000)).run();
const ids = [];
for (let i = 0; i < 20; i++) ids.push(await createQuestion(h, a, 20000 + i));
const card = await createCard(h, a, ids.slice(0, 3), {
  show_answers: true,
  show_leaderboard: true,
});
// Verify actual session records before publishing credentials to the browser.
for (const [name, user] of [["a", a], ["b", b], ["owner", owner]]) {
  const me = await h.request("/api/v2/auth/me", user);
  if (me.status !== 200 || me.data?.user?.scope !== (name === "owner" ? "owner" : "teacher")) {
    throw Error("E2E fixture session invalid: " + name + " status=" + me.status);
  }
}
const fixturePath = "tmp/e2e-" + process.pid + ".json";
await writeFile(fixturePath, JSON.stringify({ a, b, owner, card, origin, ready: true }), {
  mode: 0o600,
  flag: "wx",
});
await rename(fixturePath, "tmp/e2e.json");
console.log("QA03: FIXTURE SESSIONS VERIFIED");
console.log("TestLab E2E test server ready at " + origin);
process.on("SIGTERM", async () => {
  await h.close();
  process.exit(0);
});
process.on("SIGINT", async () => {
  await h.close();
  process.exit(0);
});
await new Promise(() => {});
