import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, renameSync, statSync, chmodSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parse, modify, applyEdits } = require("jsonc-parser");
const file = resolve("wrangler.jsonc");
const opts = { allowTrailingComma: true, disallowComments: false };
const changes = {
  CHAT_GATEWAY_ENABLED: "true",
  FIREBASE_DATABASE_URL: "https://bilimuz-chat-default-rtdb.europe-west1.firebasedatabase.app",
};
function readConfig(text) {
  const errors = [];
  const cfg = parse(text, errors, opts);
  if (errors.length || !cfg?.env?.staging) throw Error("Invalid or missing staging JSONC configuration");
  return cfg;
}
const original = readFileSync(file, "utf8");
const config = readConfig(original);
const staging = config.env.staging;
if ((staging.name || (config.name + "-staging")) !== "sysone-testlab-staging")
  throw Error("Unexpected Worker target");
if (staging.vars != null && (typeof staging.vars !== "object" || Array.isArray(staging.vars)))
  throw Error("Unexpected staging.vars");
for (const vars of [config.vars, ...Object.values(config.env || {}).map(e => e?.vars)]) {
  if (!vars) continue;
  for (const key of ["CHAT_SESSION_SECRET","FIREBASE_SERVICE_ACCOUNT_JSON"]) {
    if (Object.hasOwn(vars,key)) throw Error("Chat secret found in plaintext vars; remove it safely before continuing: "+key);
  }
}
let next = original;
for (const [key,value] of Object.entries(changes)) {
  next = applyEdits(next, modify(next, ["env","staging","vars",key], value, {
    formattingOptions: { insertSpaces:true, tabSize:2 },
  }));
}
const verified = readConfig(next);
for (const [key,value] of Object.entries(changes)) {
  if (verified.env.staging.vars[key] !== value) throw Error("JSONC edit verification failed");
}
console.log("LOCAL CHAT CONFIG PRECHECK PASS (staging only)");
if (process.argv.includes("--apply") && next !== original) {
  const backupRoot = join(homedir(),"BilimUZ_Backups");
  mkdirSync(backupRoot,{recursive:true,mode:0o700});
  const backup = mkdtempSync(join(backupRoot,"mega01-chat-config-"));
  chmodSync(backup,0o700);
  writeFileSync(join(backup,"wrangler.jsonc"),original,{mode:0o600,flag:"wx"});
  const tmp = file+".mega01-tmp-"+process.pid;
  writeFileSync(tmp,next,{mode:statSync(file).mode & 0o777,flag:"wx"});
  renameSync(tmp,file);
  console.log("LOCAL CHAT CONFIG UPDATED. Backup:",backup);
} else if (next === original) {
  console.log("LOCAL CHAT CONFIG ALREADY CORRECT");
}
console.log("No secrets uploaded; no deployment performed.");
