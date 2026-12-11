"""Offline verification of migration, tenant/group predicate and old/new backups."""
import json, re, sqlite3, subprocess, sys, tempfile
from pathlib import Path
root=Path(__file__).resolve().parent.parent
db=sqlite3.connect(':memory:'); db.row_factory=sqlite3.Row; db.execute('PRAGMA foreign_keys=ON')
for p in sorted((root/'migrations').glob('*.sql')):
    if p.name.startswith('0041'): break
    db.executescript(p.read_text())
for tid in ('a','b'):
    db.execute('INSERT INTO users(id,display_name,terms_at,created_at) VALUES(?,?,1,1)',(tid,tid))
    db.execute('INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES(?,?,?,?,1)',(tid,tid,tid,tid))
for tid,g in [('a','g1'),('a','g2'),('b','g3')]:
    db.execute('INSERT INTO groups VALUES(?,?,?,?,?,1)',(g,tid,g,g,''))
for sid,tid,g in [('s1','a','g1'),('s2','a','g2'),('s3','b','g3')]:
    db.execute('INSERT INTO students(id,tenant_id,group_id,student_code,name,created_at) VALUES(?,?,?,?,?,1)',(sid,tid,g,sid,sid))
config=json.loads((root/'packages/shared/backup-tables.json').read_text()); previous=[t for t in config['included'] if t != 'student_profile_photos' and not t.startswith('parent_') and t not in ('teacher_textbooks','teacher_textbook_groups','student_practice_results','student_duels')]
def payload(tables):
    data={t:[dict(r) for r in db.execute(f'SELECT * FROM "{t}"')] for t in tables}
    return dict(format=config['format'],version=2,included_tables=tables,excluded_tables=config['excluded'],data=data,table_counts={t:len(v) for t,v in data.items()})
old=payload(previous)
db.executescript((root/'migrations/0041_private_textbooks.sql').read_text())
db.executescript((root/'migrations/0042_student_practice_results.sql').read_text())
db.executescript((root/'migrations/0043_student_duels.sql').read_text())
db.executescript((root/'migrations/0044_parent_identity.sql').read_text())
db.executescript((root/'migrations/0045_student_profile_photos.sql').read_text())
db.executescript((root/'migrations/0046_parent_tuition.sql').read_text())
db.executescript((root/'migrations/0047_parent_contact_info.sql').read_text())
db.executescript((root/'migrations/0048_parent_notifications.sql').read_text())
assert payload(previous)==old
for bid,status,audience in [('private','published','groups'),('draft','draft','all'),('all','published','all')]:
    db.execute('INSERT INTO teacher_textbooks(id,tenant_id,title,subject,lesson_date,audience,status,pdf_key,pdf_name,pdf_size,created_at,updated_at) VALUES(?,\'a\',\'Book\',\'IT\',\'2026-12-02\',?,?,?,\'book.pdf\',10,1,1)',(bid,audience,status,f'textbooks/a/{bid}.pdf'))
db.execute("INSERT INTO teacher_textbook_groups VALUES('a','private','g1')")
for args in [('a','private','g3'),('b','private','g3')]:
    try: db.execute('INSERT INTO teacher_textbook_groups VALUES(?,?,?)',args)
    except sqlite3.IntegrityError: pass
    else: raise AssertionError('Cross-tenant group accepted')
source=(root/'apps/api/textbooks.ts').read_text(); access=re.search(r'const access=`(.*?)`;',source,re.S)[1]
def seen(s,t): return {r[0] for r in db.execute('SELECT b.id '+access,(s,t))}
assert seen('s1','a')=={'private','all'};assert seen('s2','a')=={'all'};assert seen('s3','b')==set();assert seen('s3','a')==set()
db.execute("UPDATE students SET group_id='g2' WHERE id='s1'");assert seen('s1','a')=={'all'}
db.execute("UPDATE students SET status='archived' WHERE id='s1'");assert seen('s1','a')==set()
db.execute("UPDATE teacher_textbooks SET status='archived' WHERE id='all'");assert seen('s2','a')==set()
# Removing the final group does not widen visibility; remove membership then group.
db.execute("DELETE FROM groups WHERE id='g1'");assert not db.execute("SELECT 1 FROM teacher_textbook_groups WHERE textbook_id='private'").fetchall();assert seen('s2','a')==set()
assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok';assert not db.execute('PRAGMA foreign_key_check').fetchall()
for snapshot,expected in [(old,0),(payload(config['included']),3)]:
    with tempfile.TemporaryDirectory() as d:
        result=subprocess.run([sys.executable,str(root/'scripts/restore-backup-v2.py'),d],input=json.dumps(snapshot),text=True,capture_output=True)
        assert result.returncode==0,(result.stdout,result.stderr)
        report=json.loads(result.stdout)
        with sqlite3.connect(report['database']) as restored:
            assert restored.execute('SELECT COUNT(*) FROM teacher_textbooks').fetchone()[0]==expected
            assert not restored.execute('PRAGMA foreign_key_check').fetchall()
print('0041 existing data unchanged; tenant/group isolation; draft/archive; transfer; group removal; old/new backup restore: PASS')
