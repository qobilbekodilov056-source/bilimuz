import {
  mkdir, rm, readFile, lstat, readdir,
} from "node:fs/promises";

import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import {
  Miniflare,
  convertV4MiniflareOptions,
} from "miniflare";

import {
  decryptStream,
  sha256File,
} from "./streaming-crypto.mjs";

import {
  createR2Inventory,
} from "./r2-inventory.mjs";

const MAX_OBJECTS = 100000;
const MAX_OBJECT_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 128 * 1024 * 1024;

const validHash = value =>
  typeof value === "string" &&
  /^[a-f0-9]{64}$/.test(value);

function validateManifest(manifest) {
  if (
    manifest.format !== "bilimuz-r2-backup" ||
    manifest.version !== 1 ||
    manifest.encryption_format !== "S1BKP02" ||
    manifest.content_hashed !== true ||
    manifest.source_inventory_stable !== true ||
    !Array.isArray(manifest.objects) ||
    manifest.objects.length !== manifest.object_count ||
    manifest.object_count > MAX_OBJECTS
  ) {
    throw Error("Invalid R2 backup manifest");
  }

  const keys = new Set();
  let total = 0;

  for (const [index,entry] of manifest.objects.entries()) {
    const expectedFile =
      "objects/" +
      String(index+1).padStart(8,"0") +
      ".aesgcm";

    if (
      typeof entry.key !== "string" ||
      !entry.key ||
      keys.has(entry.key) ||
      entry.category !== "application" ||
      entry.key.startsWith("backups/") ||
      entry.key.startsWith("backups-stream/") ||
      entry.file !== expectedFile ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0 ||
      entry.size > MAX_OBJECT_BYTES ||
      entry.encrypted_size !== entry.size + 35 ||
      !validHash(entry.content_sha256) ||
      !validHash(entry.encrypted_sha256)
    ) {
      throw Error("Invalid R2 manifest entry");
    }

    keys.add(entry.key);
    total += entry.size;

    if (total > MAX_TOTAL_BYTES)
      throw Error("Local restore capacity exceeded");
  }

  if (total !== manifest.total_bytes)
    throw Error("Manifest total size mismatch");
}

async function regularFile(file) {
  const info = await lstat(file);

  if (!info.isFile() || info.isSymbolicLink())
    throw Error("Unsafe backup file");

  return info;
}

function metadata(value) {
  return Object.fromEntries(
    Object.entries(
      JSON.parse(JSON.stringify(value || {}))
    ).sort(([a],[b]) => a.localeCompare(b))
  );
}

export async function restoreR2Local(
  backupDirectory,
  destinationDirectory,
  key,
  manifestHash
) {
  if (!Buffer.isBuffer(key) || key.length !== 32)
    throw Error("32-byte encryption key required");

  if (!validHash(manifestHash))
    throw Error("Invalid manifest SHA-256");

  const source = resolve(backupDirectory);
  const root = resolve(destinationDirectory);

  // Existing directories are never overwritten.
  await mkdir(root,{mode:0o700});

  let mf;

  try {
    const work = join(root,"verification");

    await mkdir(work,{mode:0o700});

    const encryptedManifest = join(
      source,"manifest.aesgcm"
    );

    const info = await regularFile(encryptedManifest);

    if (info.size > MAX_MANIFEST_BYTES)
      throw Error("Manifest too large");

    const manifestFile = join(work,"manifest.json");

    await decryptStream(
      encryptedManifest,
      manifestFile,
      key,
      manifestHash
    );

    const manifest = JSON.parse(
      await readFile(manifestFile,"utf8")
    );

    validateManifest(manifest);

    const objectDirectory = await lstat(
      join(source,"objects")
    );

    if (
      !objectDirectory.isDirectory() ||
      objectDirectory.isSymbolicLink()
    )
      throw Error("Unsafe objects directory");

    const expectedFiles = manifest.objects.map(
      entry => entry.file.split("/")[1]
    ).sort();

    const actualFiles = (
      await readdir(join(source,"objects"))
    ).sort();

    if (
      JSON.stringify(expectedFiles) !==
      JSON.stringify(actualFiles)
    )
      throw Error("Backup object inventory mismatch");

    // Phase 1: verify every file before writing to R2.
    for (const [index,entry] of manifest.objects.entries()) {
      const encrypted = join(source,entry.file);
      const plain = join(work,String(index));

      const info = await regularFile(encrypted);

      if (info.size !== entry.encrypted_size)
        throw Error("Encrypted object size mismatch");

      await decryptStream(
        encrypted,plain,key,entry.encrypted_sha256
      );

      if (
        (await regularFile(plain)).size !== entry.size ||
        await sha256File(plain) !== entry.content_sha256
      )
        throw Error("Object content mismatch");
    }

    // Phase 2: create an independent local R2 instance.
    mf = new Miniflare(convertV4MiniflareOptions({
      modules:true,
      script:`
        export default {
          fetch() {
            return new Response("Isolated recovery",{
              status:403
            });
          }
        }
      `,
      host:"127.0.0.1",
      port:0,
      r2Buckets:["RECOVERY"],
      resourcePersistencePath:join(root,"r2"),
      resourceTmpPath:join(root,"runtime-tmp"),
      unsafeRegisterWorker:false,
    }));

    const bucket = await mf.getR2Bucket("RECOVERY");

    const initial = await bucket.list({limit:1});

    if (initial.objects.length !== 0)
      throw Error("Recovery bucket is not empty");

    for (const [index,entry] of manifest.objects.entries()) {
      const content = await readFile(
        join(work,String(index))
      );

      const httpMetadata = {
        ...entry.http_metadata,
      };

      if (httpMetadata.cacheExpiry)
        httpMetadata.cacheExpiry =
          new Date(httpMetadata.cacheExpiry);

      await bucket.put(entry.key,content,{
        httpMetadata,
        customMetadata:entry.custom_metadata,
      });
    }

    // Phase 3: read back every restored object.
    const inventory = await createR2Inventory(bucket);

    if (
      inventory.object_count !== manifest.object_count ||
      inventory.total_bytes !== manifest.total_bytes
    )
      throw Error("Restored inventory mismatch");

    for (const entry of manifest.objects) {
      const object = await bucket.get(entry.key);

      if (!object || object.size !== entry.size)
        throw Error("Restored object missing");

      const content = Buffer.from(
        await object.arrayBuffer()
      );

      const hash = createHash("sha256")
        .update(content)
        .digest("hex");

      if (hash !== entry.content_sha256)
        throw Error("Restored object hash mismatch");

      if (
        JSON.stringify(metadata(object.httpMetadata)) !==
        JSON.stringify(metadata(entry.http_metadata)) ||
        JSON.stringify(metadata(object.customMetadata)) !==
        JSON.stringify(metadata(entry.custom_metadata))
      )
        throw Error("Restored metadata mismatch");
    }

    await rm(work,{recursive:true,force:true});

    return {
      bucket,
      close:() => mf.dispose(),
      report:{
        ok:true,
        status:"ISOLATED_R2_RESTORE_VERIFIED",
        directory:root,
        object_count:manifest.object_count,
        total_bytes:manifest.total_bytes,
        content_verified:true,
        metadata_verified:true,
        activation_allowed:false,
        remote:false,
      },
    };

  } catch (error) {
    try {
      if (mf) await mf.dispose();
    } finally {
      await rm(root,{recursive:true,force:true});
    }

    throw error;
  }
}
