"""Read-only local SQLite migration and query-plan checks; no cloud access."""
from pathlib import Path
import sqlite3
root = Path(__file__).resolve().parent.parent
with sqlite3.connect(':memory:') as db:
    db.execute('PRAGMA foreign_keys=ON')
    for p in sorted((root/'migrations').glob('*.sql')):
        db.executescript(p.read_text())
    for query, args, index in [
        ("SELECT COUNT(*) FROM attempts WHERE tenant_id=? AND status='submitted' AND submitted_at BETWEEN ? AND ?", ('t', 0, 100), 'attempts_report_tenant_date'),
        ("SELECT COUNT(*) FROM attempts WHERE tenant_id=? AND student_id=? AND status='submitted' AND submitted_at BETWEEN ? AND ?", ('t','s',0,100), 'attempts_report_student_date'),
    ]:
        plan = db.execute('EXPLAIN QUERY PLAN '+query,args).fetchall()
        assert any(index in str(r) for r in plan),plan
        print(index, 'PASS', plan)
    assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
    assert not db.execute('PRAGMA foreign_key_check').fetchall()
print('MEGA04 REPORT INDEXES / DATABASE INTEGRITY: PASS')
