import { readConfig } from "./config.mjs";
import assert from "node:assert/strict";
const cfg = await readConfig();
const t = cfg.env?.staging;
assert(t, "Missing staging configuration");
assert.equal(t.name || cfg.name + "-staging", "sysone-testlab-staging");
assert.equal(t.vars?.APP_ORIGIN, "https://bilimuz.dpdns.org");
const db = t.d1_databases?.filter(x => x.binding === "DB") || [];
const r2 = t.r2_buckets?.filter(x => x.binding === "FILES") || [];
assert.equal(db.length, 1, "Ambiguous D1 binding");
assert.equal(db[0].database_id, "19e9b4ec-d90e-48c3-86c3-7acfadcca8ee");
assert.equal(r2.length, 1, "Ambiguous R2 binding");
assert.equal(r2[0].bucket_name, "sysone-testlab-staging");
assert.equal(t.vars.CHAT_GATEWAY_ENABLED, "true");
assert.equal(t.vars.FIREBASE_DATABASE_URL, "https://bilimuz-chat-default-rtdb.europe-west1.firebasedatabase.app");
const forbidden = /(?:SECRET|PRIVATE_KEY|ENCRYPTION_KEY|PASSWORD_PEPPER|API_KEY|BOT_TOKEN|SERVICE_ACCOUNT_JSON|CLIENT_SECRET|API_TOKEN)$/i;
for (const vars of [cfg.vars, ...Object.values(cfg.env || {}).map(e => e.vars)]) {
  for (const name of Object.keys(vars || {})) {
    assert(!forbidden.test(name), "Sensitive binding in plaintext vars: " + name);
  }
}
console.log("MEGA05 LOCAL TARGET / CHAT CONFIG / PLAINTEXT SECRET GUARD: PASS");
console.log("No remote calls performed; target ownership and live secrets require separate verification.");
