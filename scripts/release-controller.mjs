import { execFileSync } from "node:child_process";
import { readConfig } from "./config.mjs";

const [mode, flag, env] = process.argv.slice(2);

if (
  mode !== "--check" ||
  flag !== "--env" ||
  !["staging", "production"].includes(env)
) {
  throw Error("Usage: --check --env staging|production");
}

const config = await readConfig();
const target = config.env?.[env];

const checks = [];

function check(name, valid) {
  checks.push(Boolean(valid));
  console.log(`${valid ? "PASS" : "FAIL"} | ${name}`);
}

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8" }).trim();

console.log("=== BILIM UZ RELEASE PREFLIGHT ===");
console.log("Environment:", env);
console.log("Commit:", git("rev-parse", "HEAD"));

check("Environment exists", Boolean(target));

check(
  "Valid configuration",
  Boolean(target) &&
  !/REPLACE|00000000-0000|sysone\.top/i.test(
    JSON.stringify(target)
  )
);

check(
  "HTTPS origin",
  target?.vars?.APP_ORIGIN?.startsWith("https://")
);

check(
  "D1 binding",
  target?.d1_databases?.some(d =>
    d.binding === "DB" &&
    /^[0-9a-f-]{36}$/i.test(d.database_id)
  )
);

check(
  "R2 binding",
  target?.r2_buckets?.some(r =>
    r.binding === "FILES" && r.bucket_name
  )
);

if (env === "staging") {
  check(
    "Expected live worker",
    target?.name === "sysone-testlab-staging"
  );

  check(
    "Expected live domain",
    target?.vars?.APP_ORIGIN === "https://bilimuz.dpdns.org"
  );

  check(
    "Expected live database",
    target?.d1_databases?.some(d =>
      d.database_id === "19e9b4ec-d90e-48c3-86c3-7acfadcca8ee"
    )
  );
}

check(
  "Cloudflare account",
  process.env.CLOUDFLARE_ACCOUNT_ID ===
    "c70fe8898cd70d754d0c61ff466ed76b"
);

check(
  "API token present",
  Boolean(process.env.CLOUDFLARE_API_TOKEN)
);

check(
  "Clean Git working tree",
  git("status", "--porcelain") === ""
);

const passed = checks.filter(Boolean).length;

console.log(`\nRESULT: ${passed}/${checks.length}`);

if (checks.some(x => !x)) {
  console.error("RELEASE BLOCKED");
  process.exitCode = 1;
} else {
  console.log("PREFLIGHT PASSED");
}
