#!/usr/bin/env bash
# Import the verified December 3 recovery archive, without deploying or changing D1.
set -euo pipefail
umask 077
archive="${1:?Usage: bash scripts/recover-0041-source.sh /path/to/BilimUZ_0041_Source_Recovery.tar.gz}"
cd "$(git rev-parse --show-toplevel)"
test "$(git branch --show-current)" = "development/0042-full-recovery"
test -z "$(git status --porcelain)" || { echo "STOP: checkout must be clean"; exit 1; }
archive="$(realpath "$archive")"
printf '%s  %s\n' 'bf176949ec4bc06a37a3a3b20d9d257a2bfd32f0ed45a5c85507fbb23a9ef42d' "$archive" | sha256sum -c -
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
tar -xzf "$archive" -C "$work" --no-same-owner --no-same-permissions
(cd "$work"; sha256sum -c SOURCE.sha256)
# Only copy the verified allowlisted source files. Keep repository-only config,
# assets, mobile app, and historical migrations intact.
python3 - "$work" <<'PY'
from pathlib import Path
import shutil, sys, re
source = Path(sys.argv[1])
root = Path.cwd()
paths = []
for line in (source / "SOURCE.sha256").read_text().splitlines():
    digest, name = line.split("  ", 1)
    p = Path(name)
    if not re.fullmatch(r"[0-9a-f]{64}", digest) or p.is_absolute() or ".." in p.parts:
        raise SystemExit("Invalid manifest entry")
    if name not in {"package.json", "tsconfig.json", "vite.config.ts", "RECOVERY_UZ.md"} and p.parts[0] not in {"apps", "packages", "migrations", "scripts", "tests"}:
        raise SystemExit("Unexpected path: " + name)
    src = source / p
    dest = root / p
    if src.is_symlink() or not src.is_file() or any(q.is_symlink() for q in [dest, *dest.parents]):
        raise SystemExit("Unsafe path: " + name)
    paths.append(p)
if len(paths) != 154 or len(set(paths)) != 154:
    raise SystemExit("Unexpected manifest size")
for p in paths:
    dest = root / p
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source / p, dest)
shutil.copyfile(source / "SOURCE.sha256", root / "SOURCE.sha256")
print("PASS: 154 verified source files imported")
PY
sha256sum -c SOURCE.sha256
test -f package-lock.json
test -f wrangler.jsonc
test -f apps/web/index.html
test -f apps/web/tsconfig.json
git diff --stat
git status --short
echo "PASS: 0041 baseline imported. Review diff and reconcile target configuration before deployment."
echo "No deployment or remote database change was performed."
