import {
  mkdir,
  rm,
  writeFile,
  stat,
} from "node:fs/promises";

import { createWriteStream } from "node:fs";
import { resolve, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

import {
  encryptStream,
  sha256File,
} from "./streaming-crypto.mjs";

import {
  createR2Inventory,
} from "./r2-inventory.mjs";

function applicationObjects(inventory) {
  return inventory.objects.filter(
    object => object.category === "application"
  );
}

function identity(object) {
  return [
    object.key,
    object.size,
    object.etag,
    object.version,
  ];
}

async function* readBody(body) {
  const reader = body.getReader();

  try {
    while (true) {
      const { done,value } = await reader.read();

      if (done) break;

      yield Buffer.from(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function backupR2(
  bucket,
  directory,
  key,
  {
    pageSize = 1000,
    maxObjects = 100000,
  } = {}
) {
  if (!Buffer.isBuffer(key) || key.length !== 32)
    throw Error("32-byte encryption key required");

  const root = resolve(directory);

  // Never overwrite an existing backup directory.
  await mkdir(root,{mode:0o700});

  try {
    const inventory = await createR2Inventory(
      bucket,{pageSize,maxObjects}
    );

    const objects = applicationObjects(inventory);

    const objectDirectory = join(root,"objects");

    await mkdir(objectDirectory,{mode:0o700});

    const entries = [];

    for (let i=0;i<objects.length;i++) {
      const expected = objects[i];

      const object = await bucket.get(expected.key);

      if (!object)
        throw Error("Source R2 object disappeared");

      if (
        JSON.stringify(identity(object)) !==
        JSON.stringify(identity(expected))
      )
        throw Error("Source R2 object changed");

      if (!object.body)
        throw Error("Source object body missing");

      const name = String(i+1).padStart(8,"0");

      const plain = join(root,"temporary-object");

      const encrypted = join(
        objectDirectory,name+".aesgcm"
      );

      try {
        await pipeline(
          Readable.from(readBody(object.body)),
          createWriteStream(plain,{
            flags:"wx",
            mode:0o600,
          })
        );

        if ((await stat(plain)).size !== expected.size)
          throw Error("Source R2 size mismatch");

        const contentHash = await sha256File(plain);

        const result = await encryptStream(
          plain,encrypted,key
        );

        entries.push({
          ...expected,

          http_metadata:
            object.httpMetadata || {},

          custom_metadata:
            object.customMetadata || {},

          file:`objects/${name}.aesgcm`,

          content_sha256:contentHash,
          encrypted_sha256:result.sha256,
          encrypted_size:result.size,
        });

      } finally {
        await rm(plain,{force:true});
      }
    }

    // Detect changes during backup.
    const finalInventory = await createR2Inventory(
      bucket,{pageSize,maxObjects}
    );

    const finalObjects =
      applicationObjects(finalInventory);

    if (
      JSON.stringify(objects.map(identity)) !==
      JSON.stringify(finalObjects.map(identity))
    )
      throw Error("R2 source inventory changed");

    const manifest = {
      format:"bilimuz-r2-backup",
      version:1,
      encryption_format:"S1BKP02",
      started_at:inventory.created_at,
      completed_at:new Date().toISOString(),

      object_count:entries.length,

      total_bytes:entries.reduce(
        (sum,entry) => sum+entry.size,0
      ),

      excluded_backup_objects:
        inventory.object_count-objects.length,

      source_inventory_stable:true,
      content_hashed:true,
      restore_verified:false,
      activation_allowed:false,

      objects:entries,
    };

    const plainManifest = join(root,"manifest.tmp");
    const encryptedManifest = join(
      root,"manifest.aesgcm"
    );

    let result;

    try {
      await writeFile(
        plainManifest,
        JSON.stringify(manifest,null,2),
        {flag:"wx",mode:0o600}
      );

      result = await encryptStream(
        plainManifest,encryptedManifest,key
      );
    } finally {
      await rm(plainManifest,{force:true});
    }

    const report = {
      ok:true,
      status:"R2_BACKUP_CREATED",
      object_count:entries.length,
      total_bytes:manifest.total_bytes,

      excluded_backup_objects:
        manifest.excluded_backup_objects,

      manifest_sha256:result.sha256,
      manifest_file:encryptedManifest,
      restore_verified:false,
      activation_allowed:false,
    };

    await writeFile(
      join(root,"backup-report.json"),
      JSON.stringify(report,null,2)+"\n",
      {flag:"wx",mode:0o600}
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
