import argparse
import json
import sqlite3
import time

from pathlib import Path
from collections import Counter
from urllib.parse import urlsplit, unquote

ORIGINS = {
    "https://bilimuz.dpdns.org",
    "https://sysone-testlab-staging.qobilbekodilov056.workers.dev",
}

MEDIA_PATH = "/api/v2/media/"

DIRECT_FIELDS = [
    ("teacher_textbooks", "pdf_key", "pdf_size"),
    ("library_books", "pdf_key", "pdf_size"),
    ("library_books", "cover_key", None),
    ("assignment_submissions", "file_key", "file_size"),
    ("billing_orders", "receipt_key", None),
    ("shop_items_custom", "image_key", None),
]

JSON_FIELDS = [
    ("questions", "content_json"),
    ("question_versions", "content_json"),
    ("store_submissions", "content_json"),
    ("store_items", "public_content_json"),
    ("card_releases", "settings_json"),
]

URL_FIELDS = [
    ("shop_items_custom", "image_url"),
    ("games", "url"),
    ("games", "cover_url"),
    ("assignment_submissions", "answer_link"),
]


def scan(db, inventory, as_of=None):
    as_of = int(time.time()) if as_of is None else as_of

    if not isinstance(inventory.get("objects"), list):
        raise ValueError("Invalid R2 inventory")

    objects = {}

    for obj in inventory["objects"]:
        key = obj["key"]
        size = obj["size"]

        if (
            not isinstance(key, str)
            or not key
            or key in objects
            or type(size) is not int
            or size < 0
        ):
            raise ValueError("Invalid R2 inventory entry")

        objects[key] = size

    if inventory.get("object_count") != len(objects):
        raise ValueError("R2 inventory count mismatch")

    if inventory.get("total_bytes") != sum(objects.values()):
        raise ValueError("R2 inventory size mismatch")

    required = set()
    optional = set()
    issues = []
    counts = Counter()

    def issue(kind, source, blocking=True):
        issues.append({
            "type": kind,
            "source": source,
            "blocking": blocking,
        })

    def check(key, source, mandatory=True, expected_size=None):
        if not key:
            return

        if (
            not isinstance(key, str)
            or key != key.strip()
            or ".." in key
            or "\\" in key
            or key.startswith(("/", "backups/", "backups-stream/"))
            or any(ord(c) < 32 for c in key)
        ):
            issue("invalid_key", source, mandatory)
            return

        counts["references"] += 1

        (required if mandatory else optional).add(key)

        if key not in objects:
            issue("missing_object", source, mandatory)
            return

        if (
            expected_size is not None
            and expected_size > 0
            and objects[key] != expected_size
        ):
            issue("size_mismatch", source, mandatory)

    def check_url(value, source):
        if not value:
            return

        if not isinstance(value, str):
            issue("invalid_url", source)
            return

        try:
            url = urlsplit(value)

            if url.scheme or url.netloc:
                origin = f"{url.scheme}://{url.netloc}"

                if origin not in ORIGINS:
                    counts["external_urls"] += 1
                    return

            if url.path.startswith(MEDIA_PATH):
                key = unquote(
                    url.path[len(MEDIA_PATH):],
                    errors="strict",
                )

                if not key:
                    issue("invalid_media_url", source)
                    return

                check(key, source)

        except (ValueError, UnicodeError):
            issue("invalid_url", source)

    def walk(value, source):
        if isinstance(value, dict):
            for name, item in value.items():
                if name == "image_url":
                    check_url(item, source)
                else:
                    walk(item, source)

        elif isinstance(value, list):
            for item in value:
                walk(item, source)

        elif isinstance(value, str):
            if value.startswith(MEDIA_PATH):
                check_url(value, source)

    for table, field, size_field in DIRECT_FIELDS:
        if table == "teacher_textbooks" and not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone():
            continue
        size_sql = size_field or "NULL"

        for row_id, key, size in db.execute(
            f"SELECT id,{field},{size_sql} FROM {table}"
        ):
            check(
                key,
                f"{table}.{field}:{row_id}",
                expected_size=size,
            )

    for table, field in JSON_FIELDS:
        identity = (
            "card_id || ':' || version"
            if table == "card_releases"
            else "id"
        )

        for row_id, raw in db.execute(
            f"SELECT {identity},{field} FROM {table}"
        ):
            source = f"{table}.{field}:{row_id}"

            try:
                value = json.loads(raw)
            except (ValueError, TypeError):
                issue("invalid_json", source)
                continue

            walk(value, source)

    for table, field in URL_FIELDS:
        for row_id, value in db.execute(
            f"SELECT id,{field} FROM {table}"
        ):
            check_url(value, f"{table}.{field}:{row_id}")

    for job_id, tenant, key, status, expires in db.execute(
        """
        SELECT id,tenant_id,preview_key,status,expires_at
        FROM import_jobs
        """
    ):
        mandatory = status == "preview" and expires > as_of

        source = f"import_jobs.preview_key:{job_id}"

        if key:
            expected = f"tenants/{tenant}/imports/{job_id}.json"

            if key != expected:
                issue("invalid_import_key", source, mandatory)
            else:
                check(key, source, mandatory)

    # APK is optional because the platform supports a
    # not-yet-published Android application.
    check("app/BilimUZ.apk", "android.apk", False)

    blocking = sum(item["blocking"] for item in issues)

    return {
        "ok": blocking == 0,
        "status": (
            "R2_REFERENCES_VERIFIED"
            if blocking == 0
            else "R2_REFERENCE_CHECK_FAILED"
        ),
        "checked_at": as_of,
        "required_objects": len(required),
        "optional_objects": len(optional - required),
        "missing_required": len(required - objects.keys()),
        "missing_optional": len(optional - required - objects.keys()),
        "references": counts["references"],
        "external_urls_not_checked": counts["external_urls"],
        "blocking_issues": blocking,
        "warnings": len(issues) - blocking,
        "issues": issues,
        "activation_allowed": False,
    }


def main():
    parser = argparse.ArgumentParser()

    parser.add_argument("--database", required=True)
    parser.add_argument("--inventory", required=True)
    parser.add_argument("--details", action="store_true")
    parser.add_argument("--as-of", type=int)

    args = parser.parse_args()

    database = Path(args.database).resolve(strict=True)
    uri = database.as_uri() + "?mode=ro"

    inventory = json.loads(
        Path(args.inventory).read_text()
    )

    db = sqlite3.connect(uri, uri=True)

    try:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")

        report = scan(db, inventory, args.as_of)

    finally:
        db.close()

    if not args.details:
        report.pop("issues")

    print(json.dumps(report, indent=2))

    return 0 if report["ok"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
