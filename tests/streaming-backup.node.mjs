import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  mkdtemp,
  writeFile,
  appendFile,
  readFile,
  copyFile,
  readdir,
  stat,
  open,
  rm,
} from "node:fs/promises";

import {
  encryptStream,
  decryptStream,
  sha256File,
} from "../scripts/streaming-crypto.mjs";

test("streams and securely restores a 12 MiB backup", async () => {
  const directory = await mkdtemp(
    join(tmpdir(), "bilimuz-streaming-test-")
  );

  const key = randomBytes(32);

  try {
    const plain = join(directory, "database.sql");
    const encrypted = join(directory, "database.aesgcm");
    const restored = join(directory, "restored.sql");

    const chunk = randomBytes(1024 * 1024);

    await writeFile(plain, chunk, { mode: 0o600 });

    for (let i = 1; i < 12; i++)
      await appendFile(plain, chunk);

    const originalSize = (await stat(plain)).size;
    assert.equal(originalSize, 12 * 1024 * 1024);

    const originalHash = await sha256File(plain);

    const result = await encryptStream(
      plain, encrypted, key
    );

    assert.equal(result.format, "S1BKP02");
    assert.equal(result.size, originalSize + 35);
    assert.equal(
      result.sha256,
      await sha256File(encrypted)
    );

    const recovery = await decryptStream(
      encrypted, restored, key, result.sha256
    );

    assert.equal(recovery.verified, true);
    assert.equal(recovery.size, originalSize);
    assert.equal(
      await sha256File(restored),
      originalHash
    );

    assert.equal(
      (await stat(restored)).mode & 0o777,
      0o600
    );

    // Wrong encryption key.
    await assert.rejects(
      decryptStream(
        encrypted,
        join(directory, "wrong-key.sql"),
        randomBytes(32),
        result.sha256
      )
    );

    // Wrong SHA-256.
    await assert.rejects(
      decryptStream(
        encrypted,
        join(directory, "wrong-hash.sql"),
        key,
        "0".repeat(64)
      )
    );

    // Corrupted ciphertext, even with recalculated SHA-256.
    const corrupted = join(directory, "corrupted.aesgcm");

    await copyFile(encrypted, corrupted);

    const handle = await open(corrupted, "r+");

    try {
      const byte = Buffer.alloc(1);
      await handle.read(byte, 0, 1, 100);
      byte[0] ^= 1;
      await handle.write(byte, 0, 1, 100);
    } finally {
      await handle.close();
    }

    await assert.rejects(
      decryptStream(
        corrupted,
        join(directory, "corrupted.sql"),
        key,
        await sha256File(corrupted)
      )
    );

    // Truncated backup.
    const truncated = join(directory, "truncated.aesgcm");

    await writeFile(truncated, Buffer.from("S1BKP02"));

    await assert.rejects(
      decryptStream(
        truncated,
        join(directory, "truncated.sql"),
        key,
        await sha256File(truncated)
      )
    );

    // Existing output must never be overwritten.
    const existing = join(directory, "existing.sql");

    await writeFile(existing, "DO NOT OVERWRITE");

    await assert.rejects(
      decryptStream(
        encrypted,
        existing,
        key,
        result.sha256
      )
    );

    assert.equal(
      await readFile(existing, "utf8"),
      "DO NOT OVERWRITE"
    );

    const files = await readdir(directory);

    for (const name of [
      "wrong-key.sql",
      "wrong-hash.sql",
      "corrupted.sql",
      "truncated.sql",
    ]) {
      assert.ok(!files.includes(name));
    }

    assert.ok(
      !files.some(name => name.startsWith(".backup-work-"))
    );

    console.log("BAK.08.2: 12 MiB STREAMING ROUNDTRIP PASS");
    console.log("BAK.08.2: SHA-256 VERIFICATION PASS");
    console.log("BAK.08.2: INVALID KEY REJECTION PASS");
    console.log("BAK.08.2: CIPHERTEXT TAMPERING REJECTION PASS");
    console.log("BAK.08.2: TRUNCATED BACKUP REJECTION PASS");
    console.log("BAK.08.2: PARTIAL OUTPUT CLEANUP PASS");
    console.log("BAK.08.2: OVERWRITE PROTECTION PASS");

  } finally {
    key.fill(0);

    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});

test("restores a large migrated SQL database", async () => {
  const { spawnSync } = await import("node:child_process");

  const directory = await mkdtemp(
    join(tmpdir(), "bilimuz-sql-recovery-")
  );

  const key = randomBytes(32);

  const python = (code, ...args) => {
    const result = spawnSync(
      "python3",
      ["-c", code, ...args],
      {
        encoding: "utf8",
        timeout: 60000,
      }
    );

    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };

  try {
    const source = join(directory, "source.sqlite3");
    const sql = join(directory, "database.sql");
    const encrypted = join(directory, "database.aesgcm");
    const restoredSQL = join(directory, "restored.sql");
    const restoredDB = join(directory, "restored.sqlite3");

    python(`
import sqlite3,sys,json,os
from pathlib import Path

os.umask(0o077)

db=sqlite3.connect(sys.argv[1])
db.execute("PRAGMA foreign_keys=ON")

for migration in sorted(Path("migrations").glob("*.sql")):
    db.executescript(migration.read_text())

for n in range(128):
    db.execute(
        "INSERT INTO system_settings(key,value_json) VALUES(?,?)",
        (
            "backup-test-"+str(n),
            json.dumps({"payload":"X"*100000})
        )
    )

db.commit()

assert db.execute(
    "PRAGMA integrity_check"
).fetchall()==[("ok",)]

assert db.execute(
    "PRAGMA foreign_key_check"
).fetchall()==[]

with open(sys.argv[2],"x") as output:
    for statement in db.iterdump():
        output.write(statement+"\\n")

db.close()
    `,source,sql);

    assert.ok(
      (await stat(sql)).size > 12*1024*1024
    );

    const backup = await encryptStream(
      sql,encrypted,key
    );

    await decryptStream(
      encrypted,restoredSQL,key,backup.sha256
    );

    assert.equal(
      await sha256File(sql),
      await sha256File(restoredSQL)
    );

    const report = python(`
import sqlite3,sys,json,os
from pathlib import Path

os.umask(0o077)

source=sqlite3.connect(sys.argv[1])
restored=sqlite3.connect(sys.argv[3])

# Fresh isolated database only.
restored.executescript(
    Path(sys.argv[2]).read_text()
)

restored.execute("PRAGMA foreign_keys=ON")

schema_sql="""
SELECT type,name,tbl_name,sql
FROM sqlite_master
WHERE name NOT GLOB 'sqlite_*'
ORDER BY type,name
"""

assert source.execute(schema_sql).fetchall()==\
restored.execute(schema_sql).fetchall(), "Schema mismatch"

tables=[
    r[0] for r in source.execute("""
        SELECT name FROM sqlite_master
        WHERE type='table'
          AND name NOT GLOB 'sqlite_*'
        ORDER BY name
    """)
]

for table in tables:
    sql=f'SELECT * FROM "{table}" ORDER BY 1'

    assert source.execute(sql).fetchall()==\
    restored.execute(sql).fetchall(), table

assert restored.execute(
    "PRAGMA integrity_check"
).fetchall()==[("ok",)]

assert restored.execute(
    "PRAGMA foreign_key_check"
).fetchall()==[]

triggers=restored.execute("""
    SELECT COUNT(*) FROM sqlite_master
    WHERE type='trigger'
""").fetchone()[0]

print(json.dumps({
    "tables":len(tables),
    "triggers":triggers,
    "integrity":"ok",
    "foreign_key_errors":0
}))

source.close()
restored.close()
    `,source,restoredSQL,restoredDB);

    const result = JSON.parse(report);

    assert.equal(result.tables,54);
    assert.equal(result.triggers,12);
    assert.equal(result.integrity,"ok");
    assert.equal(result.foreign_key_errors,0);

    console.log("BAK.08.5: LARGE SQL RECOVERY PASS");
    console.log("BAK.08.5: 54 TABLES EXACT MATCH");
    console.log("BAK.08.5: SCHEMA AND TRIGGERS EXACT MATCH");
    console.log("BAK.08.5: FOREIGN KEY INTEGRITY PASS");

  } finally {
    key.fill(0);
    await rm(directory,{recursive:true,force:true});
  }
});

test("authenticates empty encrypted objects", async () => {
  const directory = await mkdtemp(
    join(tmpdir(),"bilimuz-empty-backup-")
  );

  const key = randomBytes(32);

  try {
    const input = join(directory,"empty.txt");
    const encrypted = join(directory,"empty.aesgcm");
    const output = join(directory,"restored.txt");

    await writeFile(input,Buffer.alloc(0),{
      mode:0o600,
    });

    const result = await encryptStream(
      input,encrypted,key
    );

    assert.equal(result.size,35);

    const restored = await decryptStream(
      encrypted,output,key,result.sha256
    );

    assert.equal(restored.verified,true);
    assert.equal(restored.size,0);
    assert.equal((await stat(output)).size,0);

    // Wrong encryption key.
    await assert.rejects(
      decryptStream(
        encrypted,
        join(directory,"wrong-key.txt"),
        randomBytes(32),
        result.sha256
      )
    );

    // Wrong SHA-256.
    await assert.rejects(
      decryptStream(
        encrypted,
        join(directory,"wrong-hash.txt"),
        key,
        "0".repeat(64)
      )
    );

    // Tampered authentication tag.
    const corrupted = join(directory,"corrupted.aesgcm");

    const bytes = await readFile(encrypted);
    bytes[34] ^= 1;

    await writeFile(corrupted,bytes,{
      mode:0o600,
    });

    await assert.rejects(
      decryptStream(
        corrupted,
        join(directory,"wrong-tag.txt"),
        key,
        await sha256File(corrupted)
      )
    );

    assert.deepEqual(
      (await readdir(directory)).sort(),
      [
        "corrupted.aesgcm",
        "empty.aesgcm",
        "empty.txt",
        "restored.txt",
      ]
    );

    console.log("EMPTY OBJECT RESTORE: PASS");
    console.log("EMPTY OBJECT WRONG KEY: PASS");
    console.log("EMPTY OBJECT WRONG HASH: PASS");
    console.log("EMPTY OBJECT TAMPERED TAG: PASS");
    console.log("EMPTY OBJECT CLEANUP: PASS");

  } finally {
    key.fill(0);

    await rm(directory,{
      recursive:true,
      force:true,
    });
  }
});
