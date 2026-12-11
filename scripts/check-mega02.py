"""Isolated SQLite checks for education analytics, target isolation and V2 compatibility."""
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile

root=Path(__file__).resolve().parent.parent
db=sqlite3.connect(':memory:')
db.row_factory=sqlite3.Row
db.execute('PRAGMA foreign_keys=ON')
for p in sorted((root/'migrations').glob('*.sql')):
    if p.name.startswith('0039'): break
    db.executescript(p.read_text())
for tid in ('t1','t2'):
    db.execute('INSERT INTO users(id,display_name,terms_at,created_at) VALUES(?,?,1,1)',(tid,tid))
    db.execute('INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES(?,?,?,?,1)',(tid,tid,tid,tid))
for sid,tid in [('s1','t1'),('s2','t1'),('s3','t2')]:
    db.execute("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,'Same name',1)",(sid,tid,sid))
db.execute("INSERT INTO assignments(id,tenant_id,title,created_at,updated_at) VALUES('old','t1','Existing',1,1)")
db.execute("INSERT INTO archived_results(id,tenant_id,card_title,card_slug,student_name,score,max_score,percentage,passed,correct_count,incorrect_count,unanswered_count,started_at,submitted_at,duration_seconds,archived_at) VALUES('old-result','t1','Legacy','OLD','Same name',1,1,100,1,1,0,0,1,2,1,3)")
db.executescript((root/'migrations/0039_education_identity_and_homework.sql').read_text())
assert db.execute("SELECT student_id FROM archived_results WHERE id='old-result'").fetchone()[0] is None
assert db.execute("SELECT target_student_id FROM assignments WHERE id='old'").fetchone()[0] is None
sql="INSERT INTO assignments(id,tenant_id,target_student_id,title,created_at,updated_at) VALUES(?,?,?,'Individual',1,1)"
db.execute(sql,('hw','t1','s1'))
for args in [('bad','t1','s3'),('bad','t1','missing')]:
    try: db.execute(sql,args)
    except sqlite3.IntegrityError: pass
    else: raise AssertionError('Cross-tenant target accepted')
try: db.execute("UPDATE assignments SET target_student_id=NULL WHERE id='hw'")
except sqlite3.IntegrityError: pass
else: raise AssertionError('Target widened')
for sid,expected in [('s1',2),('s2',1)]:
    assert db.execute("SELECT COUNT(*) FROM assignments WHERE tenant_id='t1' AND (target_student_id IS NULL OR target_student_id=?)",(sid,)).fetchone()[0]==expected
# Exercise exact SQL from API, not just an approximation.
src=(root/'apps/api/education-studio.ts').read_text()
ranking=re.search(r'const studentStats = `(.*?)`;',src,re.S)[1]
knowledge=re.search(r'const topicStats = `(.*?)`;',src,re.S)[1]
assert len(db.execute(ranking,(0,100,'t1','','')).fetchall())==2
assert db.execute(knowledge,('t1','s1',0,100)).fetchall()==[]
# Historical question version is the evidence, including unanswered positions.
q=json.dumps({'title':'Test','category':'Math','topic':'Addition','correct':['A']})
db.execute("INSERT INTO questions(id,tenant_id,title,category,level,kind,content_json,fingerprint,created_at,updated_at) VALUES('q','t1','Q','Math','easy','single',?,'fp',1,1)",(q,))
db.execute("INSERT INTO question_versions VALUES('v','t1','q',1,?,1)",(q,))
db.execute("INSERT INTO cards(id,tenant_id,slug,title,settings_json,status,published_version,created_at,updated_at) VALUES('c','t1','TEST','Test','{}','active',1,1,1)")
db.execute("INSERT INTO card_releases VALUES('t1','c',1,'{\"attempt_limit\":10}',1)")
db.execute("INSERT INTO attempts(id,tenant_id,card_id,card_version,student_id,student_name,identity_hash,token_hash,start_key_hash,started_at,expires_at,submitted_at,status,percentage) VALUES('a','t1','c',1,'s1','Same name','i','t','k',1,100,20,'submitted',50)")
for pos in range(1,7):
    db.execute("INSERT INTO attempt_questions VALUES('t1','a',?,'v','[]')",(pos,))
    if pos<=3: db.execute("INSERT INTO attempt_answers(tenant_id,attempt_id,position,is_correct) VALUES('t1','a',?,1)",(pos,))
row=dict(db.execute(knowledge,('t1','s1',0,100)).fetchone())
assert row=={'category':'Math','topic':'Addition','observations':6,'correct':3,'accuracy':50.0},row
assert db.execute(knowledge,('t1','s2',0,100)).fetchall()==[]
assert db.execute(knowledge,('t2','s1',0,100)).fetchall()==[]
assert db.execute(ranking,(0,100,'t1','','')).fetchone()['average']==50
assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
assert not db.execute('PRAGMA foreign_key_check').fetchall()
print('EDUCATION ANALYTICS / EXACT IDENTITY / TARGET ISOLATION: PASS')
# Both current V2 and pre-0039 column layouts. Legacy restore uses NULL, never guessed identity.
config=json.loads((root/'packages/shared/backup-tables.json').read_text())
for legacy in (False,True):
    # This fixture intentionally models the schema before private textbooks.
    prior_tables=[t for t in config['included'] if t not in {"teacher_textbooks","teacher_textbook_groups"}]
    data={t:[dict(r) for r in db.execute(f'SELECT * FROM "{t}"')] for t in prior_tables}
    if legacy:
        data['assignments']=[r for r in data['assignments'] if r['target_student_id'] is None]
        for r in data['assignments']: r.pop('target_student_id')
        for r in data['archived_results']: r.pop('student_id')
    payload={'format':config['format'],'version':2,'included_tables':prior_tables,'excluded_tables':config['excluded'],'table_counts':{t:len(v) for t,v in data.items()},'data':data}
    with tempfile.TemporaryDirectory() as d:
        r=subprocess.run([sys.executable,str(root/'scripts/restore-backup-v2.py'),d],input=json.dumps(payload),text=True,capture_output=True)
        assert r.returncode==0,(r.stdout,r.stderr)
        report=json.loads(r.stdout)
        assert report['ok'] and report['restored_triggers']==15
        with sqlite3.connect(report['database']) as restored:
            assert restored.execute("SELECT target_student_id FROM assignments WHERE id='old'").fetchone()[0] is None
            assert restored.execute("SELECT student_id FROM archived_results WHERE id='old-result'").fetchone()[0] is None
            if not legacy: assert restored.execute("SELECT target_student_id FROM assignments WHERE id='hw'").fetchone()[0]=='s1'
    print(('LEGACY' if legacy else 'CURRENT')+' EDUCATION V2 RESTORE: PASS')
