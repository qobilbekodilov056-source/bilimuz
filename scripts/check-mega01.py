"""Local migration regression: in-memory SQLite only."""
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parent.parent
migration = root / "migrations/0038_core_integrity_repair.sql"
db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")
for p in sorted((root / "migrations").glob("*.sql")):
    if p.name >= migration.name:
        break
    db.executescript(p.read_text())
db.execute("INSERT INTO users(id,display_name,terms_at,created_at) VALUES('u-mega','Test',1,1)")
db.execute("INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES('t-mega','u-mega','test-mega','Test',1)")
for q in ("missing","existing","archived","invalid"):
    db.execute("""INSERT INTO questions(id,tenant_id,title,category,level,kind,content_json,fingerprint,created_at,updated_at,archived)
    VALUES(?,'t-mega','Question','Math','easy','single',?,?,1,1,?)""",
    (q, "invalid" if q=="invalid" else '{"title":"Question"}', "fp-"+q, int(q=="archived")))
db.execute("INSERT INTO question_versions VALUES(?,?,?,?,?,?)", ("v-existing","t-mega","existing",1,'{"title":"Question"}',1))
for q, source in (("missing","unverified"),("existing","teacher_explicit")):
    db.execute("""INSERT INTO store_submissions(id,tenant_id,question_id,source_version,content_json,fingerprint,consent_at,license,moderation_status,consent_source,consent_actor_id)
      VALUES(?,'t-mega',?,1,'{"title":"Question"}',?,1,'CC-BY-4.0','approved',?,?)""",
      ("s-"+q,q,"fp-"+q,source,None if source=="unverified" else "u-mega"))
    db.execute("""INSERT INTO store_items(id,submission_id,publication_version,public_content_json,category,level,fingerprint,status,published_at)
      VALUES(?,?,1,'{}','Math','easy',?,'approved',1)""",("i-"+q,"s-"+q,"fp-"+q))
db.commit()
original = db.execute("SELECT * FROM questions ORDER BY id").fetchall()
triggers = db.execute("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").fetchall()
db.executescript(migration.read_text())
assert db.execute("SELECT * FROM questions ORDER BY id").fetchall() == original
assert db.execute("SELECT question_id FROM question_versions WHERE tenant_id='t-mega' ORDER BY question_id").fetchall() == [("existing",),("missing",)]
assert db.execute("SELECT content_json FROM question_versions WHERE question_id='missing'").fetchone()[0] == '{"title":"Question"}'
assert db.execute("SELECT status FROM store_items WHERE id='i-missing'").fetchone()[0] == "revoked"
assert db.execute("SELECT moderation_status,consent_source,consent_actor_id FROM store_submissions WHERE id='s-missing'").fetchone() == ("changes_requested","unverified",None)
assert db.execute("SELECT status FROM store_items WHERE id='i-existing'").fetchone()[0] == "approved"
assert db.execute("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").fetchall() == triggers
after = db.execute("SELECT * FROM question_versions ORDER BY id").fetchall()
db.executescript(migration.read_text())
assert db.execute("SELECT * FROM question_versions ORDER BY id").fetchall() == after
assert db.execute("PRAGMA foreign_key_check").fetchall() == []
assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
print("MEGA01 CURRENT SNAPSHOT / CONSENT QUARANTINE / NO DELETION / IDEMPOTENCE: PASS")
