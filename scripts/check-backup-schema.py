import sqlite3
import json
from pathlib import Path

root = Path(__file__).resolve().parent.parent

config = json.loads(
    (root / "packages/shared/backup-tables.json").read_text()
)

db = sqlite3.connect(":memory:")
db.execute("PRAGMA foreign_keys=ON")

for migration in sorted((root / "migrations").glob("*.sql")):
    db.executescript(migration.read_text())

actual = {
    r[0] for r in db.execute("""
        SELECT name FROM sqlite_master
        WHERE type='table'
          AND name NOT LIKE 'sqlite_%'
    """)
}

included = config["included"]
excluded = config["excluded"]
configured = set(included + excluded)

assert len(included + excluded) == len(configured), \
    "Duplicate table configuration"

assert configured == actual, {
    "unclassified_tables": sorted(actual - configured),
    "unknown_tables": sorted(configured - actual)
}

processed = set()

for table in included:
    dependencies = {
        r[2] for r in db.execute(
            f'PRAGMA foreign_key_list("{table}")'
        )
    }

    assert dependencies <= processed, {
        "table": table,
        "missing_dependencies": sorted(
            dependencies - processed
        )
    }

    processed.add(table)

assert db.execute(
    "PRAGMA integrity_check"
).fetchall() == [("ok",)]

assert db.execute(
    "PRAGMA foreign_key_check"
).fetchall() == []

print("BACKUP SCHEMA COVERAGE: PASS")
print("RESTORE DEPENDENCY ORDER: PASS")
print("DATABASE INTEGRITY: PASS")
print(f"TABLES: {len(included)}/{len(actual)}")
print(f"CLASSIFIED TABLES: {len(configured)}/{len(actual)}")
