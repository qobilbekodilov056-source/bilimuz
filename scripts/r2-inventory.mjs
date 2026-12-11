export async function createR2Inventory(
  bucket,
  { pageSize = 1000, maxObjects = 100000 } = {}
) {
  if (
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 1000 ||
    !Number.isSafeInteger(maxObjects) ||
    maxObjects < 1
  ) {
    throw new Error("Invalid inventory limits");
  }

  const objects = [];
  const keys = new Set();
  const cursors = new Set();

  let cursor;
  let pages = 0;
  let totalBytes = 0;

  do {
    const page = await bucket.list({
      limit: pageSize,
      ...(cursor ? { cursor } : {}),
      include: ["httpMetadata", "customMetadata"],
    });

    pages++;

    for (const object of page.objects) {
      if (keys.has(object.key))
        throw Error("Duplicate R2 object key");

      if (objects.length >= maxObjects)
        throw Error("R2 inventory capacity exceeded");

      if (
        !Number.isSafeInteger(object.size) ||
        object.size < 0
      )
        throw Error("Invalid R2 object size");

      keys.add(object.key);
      totalBytes += object.size;

      objects.push({
        key: object.key,
        size: object.size,
        etag: object.etag,
        version: object.version,
        uploaded_at: new Date(
          object.uploaded
        ).toISOString(),

        http_metadata: object.httpMetadata || {},
        custom_metadata: object.customMetadata || {},

        category:
          object.key.startsWith("backups/") ||
          object.key.startsWith("backups-stream/")
            ? "backup"
            : "application",
      });
    }

    if (!page.truncated) break;

    if (!page.cursor || cursors.has(page.cursor))
      throw Error("Invalid R2 pagination cursor");

    cursor = page.cursor;
    cursors.add(cursor);

  } while (true);

  objects.sort((a,b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0
  );

  return {
    format: "bilimuz-r2-inventory",
    version: 1,
    created_at: new Date().toISOString(),
    object_count: objects.length,
    total_bytes: totalBytes,
    pages,
    content_verified: false,
    activation_allowed: false,
    objects,
  };
}

export function compareR2References(
  manifest, references
) {
  const available = new Set(
    manifest.objects.map(o => o.key)
  );

  const required = new Set(
    references.filter(
      key => typeof key === "string" && key.length > 0
    )
  );

  const missing = [...required]
    .filter(key => !available.has(key))
    .sort();

  return {
    required_objects: required.size,
    missing_count: missing.length,
    missing,
    complete: missing.length === 0,
  };
}
