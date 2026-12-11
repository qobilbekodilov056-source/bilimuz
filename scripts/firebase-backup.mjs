import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  stat,
  rm,
} from "node:fs/promises";

import { resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";

import {
  encryptStream,
  decryptStream,
  sha256File,
} from "./streaming-crypto.mjs";

const MAX_BYTES = 64 * 1024 * 1024;

function validateKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32)
    throw Error("32-byte encryption key required");
}

async function inspectExport(file) {
  const info = await stat(file);

  if (!info.isFile() || info.size > MAX_BYTES)
    throw Error("Invalid Firebase export size");

  const bytes = await readFile(file);

  if (bytes.length > MAX_BYTES)
    throw Error("Firebase export capacity exceeded");

  const text = new TextDecoder("utf-8", {
    fatal:true,
  }).decode(bytes);

  const data = JSON.parse(text);

  if (
    data !== null &&
    (typeof data !== "object" || Array.isArray(data))
  )
    throw Error("Invalid Firebase root");

  const rooms = data?.rooms;

  if (
    rooms != null &&
    (typeof rooms !== "object" || Array.isArray(rooms))
  )
    throw Error("Invalid Firebase rooms");

  return {
    bytes,
    room_count:Object.keys(rooms || {}).filter(
      name => !name.startsWith(".")
    ).length,

    content_sha256:createHash("sha256")
      .update(bytes)
      .digest("hex"),
  };
}

export async function backupFirebaseExport(
  input,
  directory,
  key
) {
  validateKey(key);

  const root = resolve(directory);

  await mkdir(root,{mode:0o700});

  try {
    const source = await inspectExport(input);

    const temporary = join(root,"firebase.tmp");
    const encrypted = join(root,"firebase.aesgcm");

    let result;

    try {
      await writeFile(temporary,source.bytes,{
        mode:0o600,
        flag:"wx",
      });

      result = await encryptStream(
        temporary,encrypted,key
      );

    } finally {
      source.bytes.fill(0);
      await rm(temporary,{force:true});
    }

    const report = {
      ok:true,
      format:"bilimuz-firebase-backup",
      version:1,
      encryption_format:"S1BKP02",
      status:"FIREBASE_EXPORT_ENCRYPTED",
      created_at:new Date().toISOString(),

      room_count:source.room_count,
      content_sha256:source.content_sha256,
      encrypted_sha256:result.sha256,
      encrypted_size:result.size,

      source:"offline-json-export",
      rules_verified:false,
      restore_verified:false,
      activation_allowed:false,
      remote:false,
    };

    await writeFile(
      join(root,"backup-report.json"),
      JSON.stringify(report,null,2)+"\n",
      {mode:0o600,flag:"wx"}
    );

    return report;

  } catch (error) {
    await rm(root,{
      recursive:true,
      force:true,
    });

    throw error;
  }
}

export async function verifyFirebaseBackup(
  directory,
  key,
  expectedHash
) {
  validateKey(key);

  const root = resolve(directory);

  const temporary = await mkdtemp(
    join(tmpdir(),"bilimuz-firebase-verify-")
  );

  try {
    const encrypted = join(root,"firebase.aesgcm");
    const plain = join(temporary,"firebase.json");

    await decryptStream(
      encrypted,plain,key,expectedHash
    );

    const source = await inspectExport(plain);

    try {
      return {
        ok:true,
        status:"FIREBASE_BACKUP_VERIFIED",
        room_count:source.room_count,
        content_sha256:source.content_sha256,
        encrypted_sha256:await sha256File(encrypted),
        content_verified:true,
        rules_verified:false,
        database_restored:false,
        activation_allowed:false,
        remote:false,
      };
    } finally {
      source.bytes.fill(0);
    }

  } finally {
    await rm(temporary,{
      recursive:true,
      force:true,
    });
  }
}
