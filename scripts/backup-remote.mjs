import { spawn } from "node:child_process";
import {
  mkdir, rm, rmdir, writeFile, stat, link,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";

import {
  encryptStream,
  decryptStream,
  sha256File,
} from "./streaming-crypto.mjs";

process.umask(0o077);

const argv = process.argv.slice(2);
const args = Object.create(null);

const allowed = [
  "env",
  "directory",
  "restore_file",
  "sha256",
  "confirm-database-id",
  "confirm-bucket",
];

if (argv.length % 2)
  throw Error("Invalid argument pairs");

for (let i = 0; i < argv.length; i += 2) {
  const name = argv[i].slice(2);

  if (
    !argv[i].startsWith("--") ||
    !allowed.includes(name) ||
    Object.hasOwn(args, name) ||
    !argv[i + 1]
  ) {
    throw Error("Invalid arguments");
  }

  args[name] = argv[i + 1];
}

if (!args.directory)
  throw Error("--directory is required");

const secret = Buffer.from(
  process.env.BACKUP_ENCRYPTION_KEY || "",
  "base64"
);

if (secret.length !== 32)
  throw Error("32-byte backup key required");

const root = resolve(args.directory);
const plain = resolve(root, "database.sql");
const encrypted = resolve(root, "database.sql.aesgcm");

const run = (cmd, argv) =>
  new Promise((done, reject) => {
    const env = { ...process.env };

    delete env.BACKUP_ENCRYPTION_KEY;

    const child = spawn(cmd, argv, {
      stdio: "inherit",
      env,
    });

    child.on("error", reject);

    child.on("close", code =>
      code === 0
        ? done()
        : reject(Error(cmd + " failed: " + code))
    );
  });

try {
  // Offline restore: no Cloudflare configuration or credentials.
  if (args.restore_file) {
    if (!/^[a-f0-9]{64}$/i.test(args.sha256 || ""))
      throw Error("Valid --sha256 required");

    await mkdir(root, { mode: 0o700 });

    try {
      await decryptStream(
        resolve(args.restore_file),
        plain,
        secret,
        args.sha256
      );
    } catch (error) {
      await rmdir(root);
      throw error;
    }

    console.log(JSON.stringify({
      ok: true,
      status: "SQL_DECRYPTION_VERIFIED",
      file: plain,
      activation_allowed: false,
      database_restored: false,
      sessions_revoked: false,
    }, null, 2));

  } else {
    if (!["staging","production"].includes(args.env))
      throw Error("Valid --env required");

    if (
      process.env.CLOUDFLARE_ACCOUNT_ID !==
      "c70fe8898cd70d754d0c61ff466ed76b"
    )
      throw Error("Unexpected Cloudflare account");

    if (!process.env.CLOUDFLARE_API_TOKEN)
      throw Error("Cloudflare API token required");

    const { readConfig } = await import("./config.mjs");
    const config = await readConfig();
    const target = config.env?.[args.env];

    if (
      !target ||
      /REPLACE|00000000-0000|sysone\.top/i.test(
        JSON.stringify(target)
      )
    )
      throw Error("Invalid target configuration");

    const databases = target.d1_databases?.filter(
      d => d.binding === "DB"
    ) || [];

    const buckets = target.r2_buckets?.filter(
      r => r.binding === "FILES"
    ) || [];

    if (databases.length !== 1 || buckets.length !== 1)
      throw Error("Ambiguous resource bindings");

    const db = databases[0];
    const bucket = buckets[0].bucket_name;

    if (
      !/^[a-f0-9-]{36}$/i.test(db.database_id || "") ||
      !bucket
    )
      throw Error("Invalid database or bucket");

    if (
      args["confirm-database-id"] !== db.database_id ||
      args["confirm-bucket"] !== bucket
    )
      throw Error("Explicit resource confirmation required");

    if (args.env === "staging") {
      if (
        target.name !== "sysone-testlab-staging" ||
        db.database_id !==
          "19e9b4ec-d90e-48c3-86c3-7acfadcca8ee" ||
        target.vars?.APP_ORIGIN !==
          "https://bilimuz.dpdns.org" ||
        bucket !== "sysone-testlab-staging"
      )
        throw Error("Unexpected staging target");
    }

    await mkdir(root, { mode: 0o700 });

    let result;

    try {
      await run("npx", [
        "--no-install", "wrangler",
        "d1", "export", "DB",
        "--env", args.env,
        "--remote", "--output", plain,
      ]);

      if ((await stat(plain)).size === 0)
        throw Error("Empty database export");

      result = await encryptStream(
        plain, encrypted, secret
      );

    } finally {
      await rm(plain, { force: true });
    }

    const objectKey =
      `backups-stream/${args.env}/` +
      new Date().toISOString().replace(/[:.]/g,"-") +
      `-${randomUUID()}.sql.aesgcm`;

    const remote = bucket + "/" + objectKey;

    const downloaded = resolve(root,"verification.aesgcm");
    const manifestFile = resolve(root,"manifest.json");
    const pending = resolve(root,"manifest.pending.json");
    const downloadedManifest = resolve(root,"verification.json");

    try {
      await run("npx", [
        "--no-install", "wrangler",
        "r2", "object", "put", remote,
        "--remote", "--file", encrypted,
      ]);

      await run("npx", [
        "--no-install", "wrangler",
        "r2", "object", "get", remote,
        "--remote", "--file", downloaded,
      ]);

      if (
        (await stat(downloaded)).size !== result.size ||
        await sha256File(downloaded) !== result.sha256
      )
        throw Error("R2 backup verification failed");

      const manifest = {
        format_version: 2,
        format: "S1BKP02",
        environment: args.env,
        database_id: db.database_id,
        bucket,
        created_at: new Date().toISOString(),
        object_key: objectKey,
        sha256: result.sha256,
        size: result.size,
        remote_verified: true,
        sessions: "must revoke before activation",
        activation_allowed: false,
      };

      await writeFile(
        pending,
        JSON.stringify(manifest,null,2) + "\n",
        { mode: 0o600, flag: "wx" }
      );

      await run("npx", [
        "--no-install", "wrangler",
        "r2", "object", "put",
        remote + ".manifest.json",
        "--remote", "--file", pending,
      ]);

      await run("npx", [
        "--no-install", "wrangler",
        "r2", "object", "get",
        remote + ".manifest.json",
        "--remote", "--file", downloadedManifest,
      ]);

      if (
        await sha256File(downloadedManifest) !==
        await sha256File(pending)
      )
        throw Error("R2 manifest verification failed");

      await link(pending, manifestFile);

      console.log(JSON.stringify({
        ok: true,
        status: "STREAMING_BACKUP_VERIFIED",
        ...manifest,
      },null,2));

    } finally {
      for (const file of [
        downloaded,
        downloadedManifest,
        pending,
      ]) {
        await rm(file,{force:true});
      }
    }
  }

} finally {
  secret.fill(0);
}
