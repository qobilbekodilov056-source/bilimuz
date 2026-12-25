import json
import os
import shutil
import sqlite3
import sys
import tempfile

from collections import Counter
from pathlib import Path

os.umask(0o077)

root = Path(__file__).resolve().parent.parent
config = json.loads(
    (root / "packages/shared/backup-tables.json").read_text()
)

included = config["included"]
excluded = config["excluded"]

target = None
db = None
stage = "payload-validation"

def require(condition, message):
    if not condition:
        raise ValueError(message)

try:
    backup = json.load(sys.stdin)

    require(
        backup["format"] == config["format"]
        and backup["version"] == 2,
        "Unsupported backup format"
    )

    pre_finance = [t for t in included if not t.startswith("academy_finance_")]
    pre_finance_excluded = [t for t in excluded if not t.startswith("academy_finance_")]
    pre_recovery = [t for t in pre_finance if not t.startswith("academy_recovery_")]
    pre_recovery_excluded = [t for t in pre_finance_excluded if not t.startswith("academy_recovery_")]
    pre_academy = [t for t in included if not t.startswith("academy_")]
    pre_academy_excluded = [t for t in excluded if not t.startswith("academy_")]
    pre_login_codes = [t for t in pre_academy if t != "student_login_codes"]
    pre_invites = [t for t in pre_login_codes if t != "team_battle_invites"]
    pre_team_battles = [t for t in pre_invites if t not in {"team_battles", "team_battle_members", "team_battle_settings"}]
    pre_duel_rewards = [t for t in pre_team_battles if t not in {"duel_reward_ledger", "lesson_coin_awards", "duel_question_permissions"}]
    pre_game_rewards = [t for t in pre_duel_rewards if t != "game_reward_ledger"]
    pre_lesson_points = [t for t in pre_game_rewards if not t.startswith("lesson_")]
    pre_smart_tuition = [t for t in pre_lesson_points if not t.startswith("tuition_")]
    pre_notices = [t for t in pre_smart_tuition if t != "parent_notice_events"]
    pre_notice_excluded = [t for t in pre_academy_excluded if t not in {"parent_push_tokens", "parent_notice_deliveries"}]
    pre_tuition = [t for t in pre_notices if t != "parent_tuition"]
    pre_photo = [t for t in pre_tuition if t != "student_profile_photos"]
    pre_parent = [t for t in pre_photo if not t.startswith("parent_")]
    pre_parent_excluded = [t for t in pre_academy_excluded if not t.startswith("parent_")]
    pre_duels = [t for t in pre_parent if t != "student_duels"]
    pre_practice = [t for t in pre_duels if t != "student_practice_results"]
    pre_textbooks = [t for t in pre_practice if t not in {"teacher_textbooks", "teacher_textbook_groups"}]
    legacy_included = [t for t in pre_textbooks if t != "teacher_trials"]
    require(
        backup["included_tables"] in [included, pre_finance, pre_recovery, pre_academy, pre_login_codes, pre_invites, pre_team_battles, pre_duel_rewards, pre_game_rewards, pre_lesson_points, pre_smart_tuition, pre_notices, pre_tuition, pre_photo, pre_parent, pre_duels, pre_practice, pre_textbooks, legacy_included],
        "Included table mismatch"
    )

    require(
        backup["excluded_tables"] in [excluded, pre_finance_excluded, pre_recovery_excluded, pre_academy_excluded, pre_notice_excluded, pre_parent_excluded, [t for t in pre_parent_excluded if t not in {"game_sessions", "game_session_questions", "game_players", "game_answers"}]],
        "Excluded table mismatch"
    )

    data = backup["data"]
    counts = backup["table_counts"]

    require(set(data) == set(backup["included_tables"]), "Table mismatch")
    require(set(counts) == set(backup["included_tables"]), "Count mismatch")
    for table in included:
        if table not in backup["included_tables"]:
            data[table] = []
            counts[table] = 0

    for table in included:
        require(isinstance(data[table], list), "Invalid rows")
        require(
            len(data[table]) == counts[table],
            "Invalid table count"
        )

    stage = "isolated-database"

    parent = Path(sys.argv[1]).resolve(strict=True)
    require(parent.is_dir(), "Invalid output directory")

    target = Path(tempfile.mkdtemp(
        prefix="bilimuz-restore-",
        dir=parent
    ))

    database = target / "database.sqlite3"

    db = sqlite3.connect(database)
    db.execute("PRAGMA foreign_keys=ON")

    stage = "schema-migrations"

    for migration in sorted(
        (root / "migrations").glob("*.sql")
    ):
        db.executescript(migration.read_text())

    actual = {
        r[0] for r in db.execute("""
            SELECT name FROM sqlite_master
            WHERE type='table'
              AND name NOT GLOB 'sqlite_*'
        """)
    }

    require(
        actual == set(included + excluded),
        "Database schema mismatch"
    )

    triggers = dict(db.execute("""
        SELECT name,sql FROM sqlite_master
        WHERE type='trigger'
    """))

    temporary_guards = [
        "attempt_admission",
        "question_quota",
        "student_quota",
        "group_quota",
        "official_publication_insert_guard",
        "tuition_payment_audit_insert",
        "tuition_payment_audit_update",
        "tuition_prize_apply",
        "academy_finance_receipt_apply",
        "academy_finance_bonus_apply",
    ]

    require(
        set(temporary_guards) <= set(triggers),
        "Expected trigger missing"
    )

    stage = "restore-transaction"

    db.execute("BEGIN IMMEDIATE")

    for name in temporary_guards:
        db.execute(f'DROP TRIGGER "{name}"')

    # Remove migration seed data from the new database.
    for table in reversed(included):
        db.execute(f'DELETE FROM "{table}"')

    for table in included:
        stage = "restore-table:" + table

        columns = [
            r[1] for r in db.execute(
                f'PRAGMA table_info("{table}")'
            )
        ]

        added_nullable = {"assignments": "target_student_id", "archived_results": "student_id", "parent_accounts": "phone_number"}.get(table)
        for row in data[table]:
            if table == "tuition_prizes" and isinstance(row, dict) and set(row) == set(columns) - {"approved_at", "approved_by"}:
                row["approved_at"] = (row["applied_at"] or row["decided_at"]) if row["status"] == "applied" else None
                row["approved_by"] = None
            if table == "student_profile_photos" and isinstance(row, dict) and set(row) == set(columns) - {"share_group"}:
                row["share_group"] = 0
            if added_nullable and isinstance(row, dict) and set(row) == set(columns) - {added_nullable}:
                row[added_nullable] = None
            require(
                isinstance(row, dict)
                and set(row) == set(columns),
                "Column mismatch"
            )

        names = ",".join(f'"{c}"' for c in columns)
        placeholders = ",".join("?" for c in columns)

        db.executemany(
            f'INSERT INTO "{table}"({names}) '
            f'VALUES({placeholders})',
            (
                tuple(row[c] for c in columns)
                for row in data[table]
            )
        )

        expected = Counter(
            tuple(row[c] for c in columns)
            for row in data[table]
        )

        restored = Counter(db.execute(
            f'SELECT {names} FROM "{table}"'
        ).fetchall())

        require(
            restored == expected,
            "Restored content mismatch"
        )

    stage = "restore-security-guards"

    for name in temporary_guards:
        db.execute(triggers[name])

    restored_triggers = dict(db.execute("""
        SELECT name,sql FROM sqlite_master
        WHERE type='trigger'
    """))

    require(
        restored_triggers == triggers,
        "Trigger restoration mismatch"
    )

    stage = "integrity-validation"

    require(
        db.execute("PRAGMA integrity_check").fetchall()
        == [("ok",)],
        "Integrity check failed"
    )

    require(
        db.execute("PRAGMA foreign_key_check").fetchall()
        == [],
        "Foreign key check failed"
    )

    for table in excluded:
        count = db.execute(
            f'SELECT COUNT(*) FROM "{table}"'
        ).fetchone()[0]

        require(count == 0, "Excluded table is not empty")

    unverified = db.execute("""
        SELECT COUNT(*)
        FROM store_items i
        JOIN store_submissions s ON s.id=i.submission_id
        WHERE i.status='approved'
          AND (
            s.consent_source='unverified'
            OR s.consent_actor_id IS NULL
            OR s.consent_at<=0
          )
    """).fetchone()[0]

    missing_versions = db.execute("""
        SELECT COUNT(*) FROM questions q
        WHERE q.archived=0 AND NOT EXISTS (
            SELECT 1 FROM question_versions v WHERE v.tenant_id=q.tenant_id
            AND v.question_id=q.id AND v.version=q.content_version
        )
    """).fetchone()[0]
    db.commit()
    db.close()
    db = None

    os.chmod(database, 0o600)

    print(json.dumps({
        "ok": True,
        "format_version": 2,
        "database": str(database),
        "restored_tables": len(included),
        "excluded_tables": len(excluded),
        "restored_rows": sum(counts.values()),
        "restored_triggers": len(triggers),
        "exact_content_match": True,
        "integrity_check": "ok",
        "foreign_key_errors": 0,
        "unverified_approved_publications": unverified,
        "missing_current_question_versions": missing_versions,
        "sessions": "revoked",
        "activation_allowed": False,
        "status": "ISOLATED_RESTORE_VERIFIED"
    }, indent=2))

except Exception as exc:
    if db is not None:
        db.rollback()
        db.close()

    if target is not None:
        shutil.rmtree(target)

    print(
        f"RESTORE FAILED: {stage}: {type(exc).__name__}",
        file=sys.stderr
    )

    sys.exit(1)
