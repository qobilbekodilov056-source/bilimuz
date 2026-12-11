import type { Bindings, Row } from "./types";
import backupConfig from "../../packages/shared/backup-tables.json";
import { digest, fail, id, json, now, seal, stmt } from "./core";
// Ephemeral authentication tables are deliberately omitted: every restore revokes all sessions.
export const backupTables = [
  "users",
  "tenants",
  "tenant_memberships",
  "groups",
  "students",
  "questions",
  "question_versions",
  "cards",
  "card_releases",
  "card_questions",
  "attempts",
  "attempt_questions",
  "attempt_answers",
  "import_jobs",
  "store_submissions",
  "store_items",
  "store_reports",
  "owner_audit_logs",
  "auth_audit_logs",
  "support_tickets",
  "system_settings",
  "ops_metrics",
] as const;
export async function createBackup(
  env: Bindings,
  version: 1 | 2 = 1,
) {
  const tables: readonly string[] =
    version === 2 ? backupConfig.included : backupTables;

  const maxBytes = 8 * 1024 * 1024;
  if (!env.BACKUP_ENCRYPTION_KEY)
    fail("Backup shifrlash kaliti sozlanmagan", 503);
  const size = {
    bytes: (await stmt(env.DB, "SELECT 1").run()).meta.size_after,
  };
  if (size!.bytes > maxBytes)
    fail(
      "8 MB dan katta bazada runbookdagi streaming D1 export ishlatilsin",
      413,
    );
  const statements = tables.map((table) =>
    stmt(env.DB, `SELECT * FROM ${table} LIMIT 20001`)
  );

  if (version === 2) {
    statements.push(
      stmt(env.DB, `
        SELECT name FROM sqlite_master
        WHERE type='table'
          AND name NOT GLOB 'sqlite_*'
          AND name NOT IN ('d1_migrations','_cf_KV')
        ORDER BY name
      `)
    );
  }

  const results = await env.DB.batch<Row>(statements);

  if (version === 2) {
    const expected = [
      ...backupConfig.included,
      ...backupConfig.excluded,
    ].sort();

    const actual = results[tables.length].results
      .map(row => String(row.name))
      .sort();

    if (json(actual) !== json(expected))
      throw new Error("Backup schema coverage mismatch");
  }
  const data: Record<string, Row[]> = {};
  const counts: Record<string, number> = {};
  for (let i = 0; i < tables.length; i++) {
    if (results[i].results.length > 20000)
      fail("Katta jadval uchun streaming backup kerak", 413);
    data[tables[i]] = results[i].results;
    counts[tables[i]] = results[i].results.length;
  }
  const backupId = id();
  const payload = json({
    format: "sysone-testlab-backup",
    version,
    created_at: now(),
    ...(version === 2 ? {
      included_tables: tables,
      excluded_tables: backupConfig.excluded,
      table_counts: counts,
    } : {}),
    data,
  });
  if (new TextEncoder().encode(payload).byteLength > maxBytes)
    fail("Katta backup uchun streaming export kerak", 413);
  const encrypted = await seal(payload, env.BACKUP_ENCRYPTION_KEY);
  const sha = await digest(encrypted);
  const key = `backups/${new Date().toISOString().slice(0, 10)}/${backupId}.aesgcm`;
  await env.FILES.put(key, encrypted, {
    httpMetadata: { contentType: "application/octet-stream" },
    customMetadata: { sha256: sha, format_version: String(version) },
  });
  // Verify the stored backup before registering it.
  const stored = await env.FILES.get(key);

  if (!stored)
    throw new Error("Backup readback missing");

  const storedContent = await stored.text();

  if (
    storedContent !== encrypted ||
    await digest(storedContent) !== sha ||
    stored.customMetadata?.sha256 !== sha ||
    stored.customMetadata?.format_version !== String(version)
  )
    throw new Error("Backup readback verification failed");

  await stmt(
    env.DB,
    "INSERT INTO backup_manifest(id,object_key,sha256,created_at,table_counts_json,format_version) VALUES(?,?,?,?,?,?)",
    backupId,
    key,
    sha,
    now(),
    json(counts),
    version,
  ).run();
  return { id: backupId, sha256: sha, table_counts: counts };
}
export async function retention(env: Bindings) {
  const tick = now();

  // Only expired authentication infrastructure and temporary game rooms are cleaned.
  // Application data and recovery archives remain protected.
  await env.DB.batch([
    stmt(env.DB, "DELETE FROM student_game_grants WHERE id IN (SELECT id FROM student_game_grants WHERE expires_at<=? LIMIT 500)", tick),
    stmt(env.DB, "DELETE FROM game_sessions WHERE id IN (SELECT id FROM game_sessions WHERE expires_at<=? LIMIT 500)", tick),
    stmt(env.DB, "DELETE FROM parent_registration_challenges WHERE id IN (SELECT id FROM parent_registration_challenges WHERE expires_at<? LIMIT 500)", tick-86400),
    stmt(env.DB, "DELETE FROM parent_devices WHERE id IN (SELECT id FROM parent_devices WHERE expires_at<? OR revoked_at<? LIMIT 500)", tick-86400,tick-86400),
    stmt(env.DB, "DELETE FROM rate_limits WHERE expires_at<?", tick),
    stmt(env.DB, "DELETE FROM auth_tokens WHERE expires_at<?", tick),
    stmt(env.DB, "DELETE FROM oidc_flows WHERE expires_at<?", tick),
    stmt(
      env.DB,
      "DELETE FROM sessions WHERE expires_at<? OR revoked_at IS NOT NULL",
      tick - 86400,
    ),
  ]);
}

export async function runDailyMaintenance(env: Bindings) {
  const backup = await createBackup(env, 2);

  // Cleanup is unreachable if backup creation or verification fails.
  await retention(env);

  return backup;
}
