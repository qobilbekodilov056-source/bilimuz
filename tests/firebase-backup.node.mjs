import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  mkdtemp,
  writeFile,
  readFile,
  readdir,
  rm,
} from "node:fs/promises";

import {
  backupFirebaseExport,
  verifyFirebaseBackup,
} from "../scripts/firebase-backup.mjs";

import {
  decryptStream,
  sha256File,
} from "../scripts/streaming-crypto.mjs";

test("encrypts and verifies Firebase chat backups", async () => {
  const root = await mkdtemp(
    join(tmpdir(),"bilimuz-firebase-test-")
  );

  const key = randomBytes(32);

  try {
    const data = {
      rooms:{
        public_all:{
          messages:{
            message1:{
              text:"Bilim UZ test xabari",
              senderId:"student_test",
              timestamp:1000,
            },
          },
          pin:{messageId:"message1"},
          mutes:{
            student_test:2000,
          },
        },
        grp_test:{
          messages:{
            message2:{
              text:"Yopiq guruh",
              senderId:"teacher_test",
              timestamp:1500,
            },
          },
        },
      },
      recovery_fixture:{
        unknown_field:"Preserve this value",
        ".priority":5,
      },
    };

    const input = join(root,"firebase.json");
    const archive = join(root,"backup");

    await writeFile(
      input,JSON.stringify(data,null,2),
      {mode:0o600}
    );

    const originalHash = await sha256File(input);

    const backup = await backupFirebaseExport(
      input,archive,key
    );

    assert.equal(backup.ok,true);
    assert.equal(backup.room_count,2);
    assert.equal(backup.remote,false);
    assert.equal(backup.activation_allowed,false);
    assert.equal(backup.content_sha256,originalHash);

    const verification = await verifyFirebaseBackup(
      archive,key,backup.encrypted_sha256
    );

    assert.equal(verification.content_verified,true);
    assert.equal(verification.room_count,2);
    assert.equal(
      verification.content_sha256,originalHash
    );

    const restored = join(root,"restored.json");

    await decryptStream(
      join(archive,"firebase.aesgcm"),
      restored,key,backup.encrypted_sha256
    );

    assert.deepEqual(
      JSON.parse(await readFile(restored,"utf8")),
      data
    );

    assert.equal(
      await sha256File(restored),originalHash
    );

    // Wrong key.
    await assert.rejects(
      verifyFirebaseBackup(
        archive,
        randomBytes(32),
        backup.encrypted_sha256
      )
    );

    // Incorrect hash.
    await assert.rejects(
      verifyFirebaseBackup(
        archive,key,"0".repeat(64)
      )
    );

    // Existing backup cannot be overwritten.
    await assert.rejects(
      backupFirebaseExport(input,archive,key)
    );

    // Invalid JSON must not produce a backup.
    const invalid = join(root,"invalid.json");

    await writeFile(invalid,"{invalid json");

    await assert.rejects(
      backupFirebaseExport(
        invalid,join(root,"rejected"),key
      )
    );

    assert.ok(
      !(await readdir(root)).includes("rejected")
    );

    assert.deepEqual(
      (await readdir(archive)).sort(),
      ["backup-report.json","firebase.aesgcm"]
    );

    // Tampered encrypted data.
    const encrypted = join(archive,"firebase.aesgcm");
    const bytes = await readFile(encrypted);

    bytes[bytes.length-1] ^= 1;

    await writeFile(encrypted,bytes);

    await assert.rejects(
      verifyFirebaseBackup(
        archive,key,await sha256File(encrypted)
      )
    );

    console.log("FIREBASE CHAT BACKUP: PASS");
    console.log("EXACT JSON PRESERVATION: PASS");
    console.log("PIN AND MUTE PRESERVATION: PASS");
    console.log("UNKNOWN FIELD PRESERVATION: PASS");
    console.log("WRONG KEY REJECTION: PASS");
    console.log("WRONG HASH REJECTION: PASS");
    console.log("INVALID JSON REJECTION: PASS");
    console.log("OVERWRITE PROTECTION: PASS");
    console.log("TAMPERED BACKUP REJECTION: PASS");

  } finally {
    key.fill(0);

    await rm(root,{
      recursive:true,
      force:true,
    });
  }
});
