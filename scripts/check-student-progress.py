"""Offline regression: additive progression, duplicate prevention and scoped practice history."""
import json, sqlite3, subprocess, sys, tempfile
from pathlib import Path
root=Path(__file__).resolve().parent.parent
con=sqlite3.connect(':memory:'); con.row_factory=sqlite3.Row
con.execute('PRAGMA foreign_keys=ON')
for f in sorted((root/'migrations').glob('*.sql')):
    if f.name.startswith('0042'): break
    con.executescript(f.read_text())
for tid in ['a','b']:
    con.execute('INSERT INTO users(id,display_name,terms_at,created_at) VALUES(?,?,1,1)',(tid,tid))
    con.execute('INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES(?,?,?,?,1)',(tid,tid,tid,tid))
    con.execute('INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,1)',(tid+'1',tid,tid+'-code',tid))
con.commit()
config=json.loads((root/'packages/shared/backup-tables.json').read_text())
old_tables=[t for t in config['included'] if t != 'student_profile_photos' and not t.startswith('parent_') and t not in ('student_practice_results','student_duels')]
def snapshot(tables):
    data={t:[dict(r) for r in con.execute(f'SELECT * FROM "{t}"')] for t in tables}
    return dict(format=config['format'],version=2,included_tables=tables,excluded_tables=config['excluded'],data=data,table_counts={t:len(v) for t,v in data.items()})
old=snapshot(old_tables)
con.executescript((root/'migrations/0042_student_practice_results.sql').read_text())
assert snapshot(old_tables)==old
sql='INSERT INTO student_practice_results VALUES('+','.join('?'*20)+')'
row=['r1','a','a1','b','public-card',1,'practice','Practice','IT',9,10,90,70,9,1,0,30,25,1796961600,'2026-12-11']
con.execute(sql,row)
try:
    con.execute(sql,['r2',*row[1:]])
except sqlite3.IntegrityError: pass
else: raise AssertionError('duplicate daily credit')
try:
    con.execute(sql,['r3','b',*row[2:]])
except sqlite3.IntegrityError: pass
else: raise AssertionError('cross-tenant credit')
con.execute(sql,['r4',*row[1:-1],'2026-12-12'])
assert con.execute('SELECT COUNT(*),SUM(earned_coins),SUM(10+ROUND(percentage*0.5)) FROM student_practice_results WHERE tenant_id=? AND student_id=?',('a','a1')).fetchone()[:]==(2,60,110)
assert con.execute('SELECT COUNT(*) FROM student_practice_results WHERE tenant_id=?',('b',)).fetchone()[0]==0
assert con.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
assert not con.execute('PRAGMA foreign_key_check').fetchall()
con.executescript((root/'migrations/0043_student_duels.sql').read_text())
con.executescript((root/'migrations/0044_parent_identity.sql').read_text())
con.executescript((root/'migrations/0045_student_profile_photos.sql').read_text())
con.executescript((root/'migrations/0046_parent_tuition.sql').read_text())
con.executescript((root/'migrations/0047_parent_contact_info.sql').read_text())
con.executescript((root/'migrations/0048_parent_notifications.sql').read_text())
for payload,n in [(old,0),(snapshot(config['included']),2)]:
    with tempfile.TemporaryDirectory() as directory:
        proc=subprocess.run([sys.executable,str(root/'scripts/restore-backup-v2.py'),directory],input=json.dumps(payload),text=True,capture_output=True)
        assert proc.returncode==0,(proc.stdout,proc.stderr)
        with sqlite3.connect(json.loads(proc.stdout)['database']) as restored:
            assert restored.execute('SELECT COUNT(*) FROM student_practice_results').fetchone()[0]==n
            assert not restored.execute('PRAGMA foreign_key_check').fetchall()
print('0042: existing data preserved, daily duplicate rejection, tenant isolation, cumulative practice XP/coins, old/new backup restore: PASS')
