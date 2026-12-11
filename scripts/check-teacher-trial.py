"""Local isolated verification of trial lifecycle and V2 restore compatibility."""
import json
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
db = sqlite3.connect(':memory:')
db.row_factory = sqlite3.Row
db.execute('PRAGMA foreign_keys=ON')
for migration in sorted((root / 'migrations').glob('*.sql')):
    if migration.name == '0036_teacher_trial_engine.sql':
        # Existing verified teachers must not receive a trial during migration.
        db.execute("INSERT INTO users(id,email,email_verified,display_name,terms_at,created_at) VALUES('old','old@example.test',1,'Old',1,1)")
        db.execute("INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES('old','old','old','Old',1)")
        db.execute("INSERT INTO tenant_memberships VALUES('old','old','tenant_owner','active')")
        db.commit()
    db.executescript(migration.read_text())

def user(uid, marker=None, learner=False):
    db.execute('INSERT INTO users(id,email,display_name,terms_at,created_at,account_type) VALUES(?,?,?,1,1,?)', (uid,uid+'@example.test',uid,'learner' if learner else 'teacher'))
    db.execute('INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES(?,?,?,?,1)', (uid,uid,uid,uid))
    db.execute("INSERT INTO tenant_memberships VALUES(?,?,'tenant_owner','active')", (uid,uid))
    if marker:
        db.execute('INSERT INTO teacher_trials(identity_hash,tenant_id) VALUES(?,?) ON CONFLICT(identity_hash) DO NOTHING', (marker,uid))

def effective(uid):
    return tuple(db.execute('SELECT plan,source,max_groups,max_students,max_questions FROM tenant_effective_limits WHERE tenant_id=?', (uid,)).fetchone())

free=('free','free',2,50,300)
trial=('center','trial',200,2500,25000)
assert effective('old') == free
user('new', 'a'*64)
user('learner', 'b'*64, learner=True) # Defensive check even if a bad caller inserts a pending marker.
assert effective('new') == free
for uid in ('new','learner'):
    db.execute('UPDATE users SET email_verified=1 WHERE id=?', (uid,))
assert effective('new') == trial
assert effective('learner') == free
started,expires = db.execute("SELECT started_at,expires_at FROM teacher_trials WHERE tenant_id='new'").fetchone()
assert expires-started == 604800
# Re-verification cannot extend the grant.
db.execute("UPDATE users SET email_verified=0 WHERE id='new'")
db.execute("UPDATE users SET email_verified=1 WHERE id='new'")
assert tuple(db.execute("SELECT started_at,expires_at FROM teacher_trials WHERE tenant_id='new'").fetchone()) == (started,expires)
# Paid subscription takes precedence; explicit free grant cannot revive the trial.
db.execute("INSERT INTO tenant_plans VALUES('new','pro',0,'paid',1)")
assert effective('new') == ('pro','subscription',20,300,5000)
db.execute("UPDATE tenant_plans SET plan='free' WHERE tenant_id='new'")
assert effective('new') == free
# Expiry preserves records and applies FREE quotas.
user('expiry','c'*64)
db.execute("UPDATE users SET email_verified=1 WHERE id='expiry'")
for i in range(3):
    db.execute('INSERT INTO groups VALUES(?,?,?,?,?,1)', (f'g{i}','expiry',f'g{i}',f'g{i}',''))
db.execute("UPDATE teacher_trials SET started_at=unixepoch()-604801,expires_at=unixepoch()-1 WHERE tenant_id='expiry'")
assert effective('expiry') == free
assert db.execute("SELECT COUNT(*) FROM groups WHERE tenant_id='expiry'").fetchone()[0] == 3
try:
    db.execute("INSERT INTO groups VALUES('extra','expiry','extra','extra','',1)")
except sqlite3.IntegrityError as exc:
    assert 'group_quota_exceeded' in str(exc)
else:
    raise AssertionError('Expired trial accepted an over-quota group')
# The hashed identity survives a deleted workspace and cannot start again.
db.execute("DELETE FROM tenants WHERE id='new'")
assert db.execute("SELECT tenant_id FROM teacher_trials WHERE identity_hash=?", ('a'*64,)).fetchone()[0] is None
user('again','a'*64)
db.execute("UPDATE users SET email_verified=1 WHERE id='again'")
assert effective('again') == free
assert db.execute('PRAGMA integrity_check').fetchone()[0] == 'ok'
assert not db.execute('PRAGMA foreign_key_check').fetchall()
print('TRIAL ELIGIBILITY / 7-DAY EXPIRY / PAID PRIORITY / REUSE / DATA RETENTION: PASS')

config = json.loads((root / 'packages/shared/backup-tables.json').read_text())
for legacy in (False, True):
    included = [t for t in config['included'] if not legacy or t != 'teacher_trials']
    data = {t:[dict(r) for r in db.execute(f'SELECT * FROM "{t}"')] for t in included}
    payload = dict(format=config['format'],version=2,included_tables=included,excluded_tables=config['excluded'],data=data,table_counts={t:len(v) for t,v in data.items()})
    with tempfile.TemporaryDirectory() as directory:
        result = subprocess.run([sys.executable,str(root/'scripts/restore-backup-v2.py'),directory],input=json.dumps(payload),text=True,capture_output=True)
        assert result.returncode == 0, result.stdout + result.stderr
        restored_file = next(Path(directory).glob('bilimuz-restore-*/database.sqlite3'))
        with sqlite3.connect(restored_file) as restored:
            assert restored.execute('SELECT COUNT(*) FROM teacher_trials').fetchone()[0] == (0 if legacy else 3)
            assert restored.execute("SELECT source FROM tenant_effective_limits WHERE tenant_id='old'").fetchone()[0] == 'free'
    print(('LEGACY' if legacy else 'CURRENT')+' V2 RESTORE: PASS')
