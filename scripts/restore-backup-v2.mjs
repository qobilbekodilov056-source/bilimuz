import { readFile } from "node:fs/promises";
import { createHash, createDecipheriv } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

process.umask(0o077);

const argv = process.argv.slice(2);

if (argv.length !== 6)
  throw new Error(
    "Required: --file --sha256 --directory"
  );

const args = {};

for (let i = 0; i < argv.length; i += 2) {
  if (
    !["--file", "--sha256", "--directory"].includes(argv[i])
    || Object.hasOwn(args, argv[i])
  )
    throw new Error("Invalid arguments");

  args[argv[i]] = argv[i + 1];
}

const file = args["--file"];
const expected = args["--sha256"];
const directory = args["--directory"];

if (
  !file ||
  !directory ||
  !/^[a-f0-9]{64}$/i.test(expected || "")
)
  throw new Error("Invalid restore parameters");

const key = Buffer.from(
  process.env.BACKUP_ENCRYPTION_KEY || "",
  "base64"
);

if (key.length !== 32)
  throw new Error("32-byte backup key required");

const encrypted = await readFile(file);

if (encrypted.length > 16 * 1024 * 1024)
  throw new Error("Backup exceeds V2 size limit");

const hash = createHash("sha256")
  .update(encrypted)
  .digest("hex");

if (hash !== expected.toLowerCase())
  throw new Error("Backup SHA-256 mismatch");

const parts = encrypted.toString("utf8").split(".");

if (parts.length !== 2)
  throw new Error("Invalid encrypted format");

const iv = Buffer.from(parts[0], "base64");
const cipher = Buffer.from(parts[1], "base64");

if (iv.length !== 12 || cipher.length <= 16)
  throw new Error("Invalid AES-GCM payload");

const decipher = createDecipheriv(
  "aes-256-gcm",
  key,
  iv
);

decipher.setAuthTag(cipher.subarray(-16));

const plain = Buffer.concat([
  decipher.update(cipher.subarray(0, -16)),
  decipher.final()
]);

if (plain.length > 8 * 1024 * 1024)
  throw new Error("Decrypted payload exceeds V2 limit");

const env = { ...process.env };
delete env.BACKUP_ENCRYPTION_KEY;

try {
  const result = spawnSync(
    "python3",
    [
      fileURLToPath(
        new URL("./restore-backup-v2.py", import.meta.url)
      ),
      directory
    ],
    {
      input: plain,
      encoding: "utf8",
      env,
      maxBuffer: 1024 * 1024
    }
  );

  if (result.error)
    throw new Error("Restore process failed");

  if (result.status !== 0) {
    process.stderr.write(result.stderr || "Restore failed\n");
    process.exitCode = 1;
  } else {
    process.stdout.write(result.stdout);
  }
} finally {
  plain.fill(0);
  key.fill(0);
}
