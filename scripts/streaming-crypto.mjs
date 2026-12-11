import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

import {
  createReadStream,
  createWriteStream,
} from "node:fs";

import {
  mkdtemp,
  writeFile,
  appendFile,
  open,
  link,
  rm,
  stat,
} from "node:fs/promises";

import { dirname, join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const MAGIC = Buffer.from("S1BKP02");
const HEADER_SIZE = 19;
const TAG_SIZE = 16;

function validateKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32)
    throw new Error("32-byte encryption key required");
}

export async function sha256File(file) {
  const hash = createHash("sha256");

  for await (const chunk of createReadStream(file))
    hash.update(chunk);

  return hash.digest("hex");
}

async function isolatedOutput(output, operation) {
  const destination = resolve(output);

  const directory = await mkdtemp(
    join(dirname(destination), ".backup-work-")
  );

  const temporary = join(directory, "payload");

  try {
    const result = await operation(temporary);

    // Publish completed output without overwriting existing files.
    await link(temporary, destination);

    return result;
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
}

export async function encryptStream(input, output, key) {
  validateKey(key);

  return isolatedOutput(output, async temporary => {
    const iv = randomBytes(12);

    const cipher = createCipheriv(
      "aes-256-gcm", key, iv
    );

    await writeFile(
      temporary,
      Buffer.concat([MAGIC, iv]),
      { mode: 0o600, flag: "wx" }
    );

    await pipeline(
      createReadStream(input),
      cipher,
      createWriteStream(temporary, { flags: "a" })
    );

    await appendFile(
      temporary,
      cipher.getAuthTag()
    );

    return {
      sha256: await sha256File(temporary),
      size: (await stat(temporary)).size,
      format: "S1BKP02",
    };
  });
}

export async function decryptStream(
  input, output, key, expectedHash
) {
  validateKey(key);

  if (!/^[a-f0-9]{64}$/i.test(expectedHash || ""))
    throw new Error("Invalid SHA-256");

  const handle = await open(input, "r");

  const header = Buffer.alloc(HEADER_SIZE);
  const tag = Buffer.alloc(TAG_SIZE);

  let size;

  try {
    size = (await handle.stat()).size;

    if (size < HEADER_SIZE + TAG_SIZE)
      throw new Error("Truncated backup");

    const h = await handle.read(
      header, 0, HEADER_SIZE, 0
    );

    const t = await handle.read(
      tag, 0, TAG_SIZE, size - TAG_SIZE
    );

    if (
      h.bytesRead !== HEADER_SIZE ||
      t.bytesRead !== TAG_SIZE ||
      !header.subarray(0,7).equals(MAGIC)
    )
      throw new Error("Invalid backup format");

  } finally {
    await handle.close();
  }

  return isolatedOutput(output, async temporary => {
    const hash = createHash("sha256");
    hash.update(header);

    const verifier = new Transform({
      transform(chunk, encoding, callback) {
        hash.update(chunk);
        callback(null, chunk);
      }
    });

    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      header.subarray(7)
    );

    decipher.setAuthTag(tag);

    await pipeline(
      size === HEADER_SIZE + TAG_SIZE
        ? Readable.from([])
        : createReadStream(input, {
            start: HEADER_SIZE,
            end: size - TAG_SIZE - 1,
          }),
      verifier,
      decipher,
      createWriteStream(temporary, {
        mode: 0o600,
        flags: "wx",
      })
    );

    hash.update(tag);

    if (
      hash.digest("hex") !== expectedHash.toLowerCase()
    )
      throw new Error("Backup SHA-256 mismatch");

    return {
      verified: true,
      size: (await stat(temporary)).size,
      format: "S1BKP02",
    };
  });
}
