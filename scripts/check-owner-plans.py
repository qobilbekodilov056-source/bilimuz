"""Isolated SQLite check of configurable catalogue, CAS/audit and restore."""
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
db = sqlite3.connect(':memory:')
db.row_factory = sqlite3.Row
db.execute('PRAGMA foreign_keys=ON')
for path in sorted((root/'migrations').glob('*.sql')):
    db.executescript(path.read_text())
for uid in ('owner','a','b'):
    db.execute('INSERT INTO users(id,display_name,terms_at,created_at) VALUES(?,?,1,1)', (uid,uid))
    db.execute('INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES(?,?,?,?,1)', (uid,uid,uid,uid))
db.execute("INSERT INTO tenant_plans VALUES('a','pro',0,'paid',1)")
for i in range(3):
    db.execute('INSERT INTO groups VALUES(?,?,?,?,?,1)', (f'g{i}','a',f'g{i}',f'g{i}',''))
db.commit()
source = (root/'apps/api/billing.ts').read_text()
update_sql = re.search(r'`(INSERT INTO system_settings\(key,value_json\)\n.*?WHERE json_extract\(system_settings.value_json,\'\$\.revision\'\)=\?)`', source, re.S)[1]
audit_sql = re.search(r'`(INSERT INTO owner_audit_logs\n.*?WHERE changes\(\)=1)`', source, re.S)[1]

def update(expected, revision, price, groups):
    value = json.dumps(dict(revision=revision,price=price,max_groups=groups,max_students=350,max_questions=6000))
    with db:
        changed = db.execute(update_sql, ('teacher_plan:pro',value,expected,'teacher_plan:pro',expected,expected)).rowcount
        db.execute(audit_sql, (revision,'owner','pro',value,1))
    return changed

def plan(tid):
    return tuple(db.execute('SELECT plan,max_groups,max_students,max_questions FROM tenant_effective_limits WHERE tenant_id=?',(tid,)).fetchone())

assert plan('a') == ('pro',20,300,5000)
assert update('default','revision1',59000,2)==1
assert update('default','stale',90000,20)==0
assert plan('a') == ('pro',2,350,6000)
assert plan('b') == ('free',2,50,300)
assert db.execute("SELECT COUNT(*) FROM groups WHERE tenant_id='a'").fetchone()[0]==3
try:
    db.execute("INSERT INTO groups VALUES('extra','a','extra','extra','',1)")
except sqlite3.IntegrityError as exc:
    assert 'group_quota_exceeded' in str(exc)
    db.rollback()
else:
    raise AssertionError('Quota bypass')
assert db.execute("SELECT COUNT(*) FROM owner_audit_logs WHERE action='teacher_plan_update'").fetchone()[0]==1
# A failed audit must roll back the price change in the same transaction.
db.execute("CREATE TEMP TRIGGER reject_audit BEFORE INSERT ON owner_audit_logs BEGIN SELECT RAISE(ABORT,'audit_test'); END")
try:
    update('revision1','failed',99999,20)
except sqlite3.IntegrityError as exc:
    assert 'audit_test' in str(exc)
else:
    raise AssertionError('Audit failure accepted')
db.execute('DROP TRIGGER reject_audit')
assert db.execute("SELECT price FROM teacher_plan_catalog WHERE id='pro'").fetchone()[0]==59000
assert update('revision1','revision2',60000,4)==1
assert plan('a')==('pro',4,350,6000)
assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
assert not db.execute('PRAGMA foreign_key_check').fetchall()
print('OWNER CATALOG / CAS / ATOMIC AUDIT / LIVE QUOTAS / DATA RETENTION: PASS')
config=json.loads((root/'packages/shared/backup-tables.json').read_text())
for legacy in (False,True):
    included=[t for t in config['included'] if not legacy or t!='teacher_trials']
    data={t:[dict(row) for row in db.execute(f'SELECT * FROM "{t}"')] for t in included}
    if legacy:
        # Simulate a pre-catalogue backup, without overriding settings or new audit records.
        data['system_settings']=[row for row in data['system_settings'] if not row['key'].startswith('teacher_plan:')]
        data['owner_audit_logs']=[]
    payload=dict(format=config['format'],version=2,included_tables=included,excluded_tables=config['excluded'],data=data,table_counts={t:len(v) for t,v in data.items()})
    with tempfile.TemporaryDirectory() as directory:
        result=subprocess.run([sys.executable,str(root/'scripts/restore-backup-v2.py'),directory],input=json.dumps(payload),text=True,capture_output=True)
        assert result.returncode==0,result.stdout+result.stderr
        with sqlite3.connect(next(Path(directory).glob('bilimuz-restore-*/database.sqlite3'))) as restored:
            assert restored.execute("SELECT price,max_groups FROM teacher_plan_catalog WHERE id='pro'").fetchone()==((49000,20) if legacy else (60000,4))
    print(('LEGACY' if legacy else 'CURRENT')+' CATALOG RESTORE: PASS')
