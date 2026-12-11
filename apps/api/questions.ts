import { questionSchema, type Question } from "../../packages/shared/schema";
import type { Ctx, Row } from "./types";
import { digest, first, id, json, now, stmt } from "./core";
export const questionView = (r: Row) => ({
  ...JSON.parse(r.content_json),
  id: r.id,
  content_version: r.content_version,
  archived: !!r.archived,
  provenance: JSON.parse(r.provenance_json || "{}"),
});
export async function questionRecord(q: Question) {
  const content = questionSchema.parse(q);
  return { content, fingerprint: await digest(json(content)) };
}
export async function insertQuestion(
  c: Ctx,
  q: Question,
  provenance: Record<string, unknown> = {},
) {
  const { content, fingerprint } = await questionRecord(q);
  const qid = id(),
    tid = c.get("principal").tenantId!;
  const t = now();
  const statements: D1PreparedStatement[] = [
    stmt(
      c.env.DB,
      "INSERT INTO questions(id,tenant_id,title,category,topic,level,kind,content_json,fingerprint,provenance_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      qid,
      tid,
      content.title,
      content.category,
      content.topic,
      content.level,
      content.kind,
      json(content),
      fingerprint,
      json(provenance),
      t,
      t,
    ),
    stmt(
      c.env.DB,
      "INSERT INTO question_versions VALUES(?,?,?,?,?,?)",
      id(),
      tid,
      qid,
      1,
      json(content),
      t,
    ),
  ];

  if (
    !provenance?.store_item_id &&
    !provenance?.market_card_slug &&
    c.get("principal").scope === "teacher"
  ) {
    const tRow = await first(
      c.env.DB,
      "SELECT name FROM tenants WHERE id=?",
      tid,
    );

    statements.push(
      stmt(
        c.env.DB,
        `INSERT INTO store_submissions(
          id,tenant_id,question_id,source_version,
          content_json,fingerprint,consent_at,license,attribution
        ) VALUES(?,?,?,1,?,?,0,'',?)`,
        id(),
        tid,
        qid,
        json(content),
        fingerprint,
        String(tRow?.name || ""),
      ),
    );
  }

  await c.env.DB.batch(statements);

  return qid;
}
