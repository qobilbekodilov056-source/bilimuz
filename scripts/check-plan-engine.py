"""Isolated migration/limits smoke test; never opens a real database."""
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parent.parent
migration = root / 'migrations/0035_business_plan_engine.sql'
db = sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
for path in sorted((root / 'migrations').glob('*.sql')):
    if path.name >= migration.name:
        break
    db.executescript(path.read_text())
for i in ('a', 'b', 'c'):
    db.execute('INSERT INTO users(id,display_name,terms_at,created_at) VALUES(?,?,1,1)', (i, i))
    db.execute('INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES(?,?,?,?,1)', (i,i,i,i))
db.execute("INSERT INTO tenant_plans(tenant_id,plan,expires_at,note,updated_at) VALUES('b','center',0,'existing',1),('c','pro',1,'expired',1)")
db.execute("INSERT INTO groups VALUES('g1','a','Group 1','group 1','',1)")
db.commit()
old_plans = db.execute('SELECT * FROM tenant_plans ORDER BY tenant_id').fetchall()
old_groups = db.execute('SELECT * FROM groups ORDER BY id').fetchall()
old_triggers = db.execute("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").fetchall()
db.executescript(migration.read_text())
assert db.execute('SELECT * FROM tenant_plans ORDER BY tenant_id').fetchall() == old_plans
assert db.execute('SELECT * FROM groups ORDER BY id').fetchall() == old_groups
assert db.execute("SELECT name,sql FROM sqlite_master WHERE type='trigger' ORDER BY name").fetchall() == old_triggers
assert db.execute('SELECT id,price,max_groups,max_students,max_questions FROM teacher_plan_catalog ORDER BY price').fetchall() == [('free',0,2,50,300),('pro',49000,20,300,5000),('center',199000,200,2500,25000)]
def limits(tenant):
    return db.execute('SELECT plan,max_groups,max_students,max_questions FROM tenant_effective_limits WHERE tenant_id=?',(tenant,)).fetchone()
assert limits('a') == ('free',2,50,300)
assert limits('b') == ('center',200,2500,25000)
assert limits('c') == ('free',2,50,300)

def blocked(sql, args, error):
    try:
        db.execute(sql,args)
    except sqlite3.IntegrityError as exc:
        assert error in str(exc), str(exc)
    else:
        raise AssertionError('Expected quota rejection: '+error)

db.execute("INSERT INTO groups VALUES('g2','a','Group 2','group 2','',1)")
blocked("INSERT INTO groups VALUES('g3','a','Group 3','group 3','',1)",(), 'group_quota_exceeded')
student = "INSERT INTO students(id,tenant_id,group_id,student_code,name,status,created_at) VALUES(?,'a','g1',?,?,'active',1)"
for n in range(50):
    code=f's{n}'; db.execute(student,(code,code,code))
blocked(student,('overflow','overflow','overflow'),'student_quota_exceeded')
question = "INSERT INTO questions(id,tenant_id,title,category,level,kind,content_json,fingerprint,created_at,updated_at) VALUES(?,'a',?,'Math','easy','single','{}',?,1,1)"
for n in range(300):
    code=f'q{n}'; db.execute(question,(code,code,code))
blocked(question,('overflow','overflow','overflow'),'question_quota_exceeded')
db.execute("INSERT INTO tenant_plans(tenant_id,plan,expires_at,note,updated_at) VALUES('a','pro',0,'test',1)")
assert limits('a') == ('pro',20,300,5000)
db.execute(question,('q300','q300','q300'))
db.execute("UPDATE tenant_plans SET expires_at=1 WHERE tenant_id='a'")
assert limits('a') == ('free',2,50,300)
assert db.execute("SELECT COUNT(*) FROM questions WHERE tenant_id='a'").fetchone()[0] == 301
blocked(question,('q301','q301','q301'),'question_quota_exceeded')
assert db.execute('PRAGMA integrity_check').fetchall() == [('ok',)]
assert db.execute('PRAGMA foreign_key_check').fetchall() == []
print('PLAN CATALOG / MIGRATION / QUOTAS / DOWNGRADE: PASS')
