"""Local SQL regression for feature controls, finance and workspace reporting; never remote."""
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
for f in sorted((root / 'migrations').glob('*.sql')):
    db.executescript(f.read_text())
for uid in ('a', 'b', 'owner'):
    db.execute('INSERT INTO users(id,display_name,terms_at,created_at) VALUES(?,?,1,1)', (uid,uid))
    db.execute('INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES(?,?,?,?,1)', (uid,uid,uid,uid))
db.execute("INSERT INTO tenant_plans VALUES('a','center',0,'paid',1)")
db.execute("INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES('s','a',?,'Student',1)", ('A'*32,))
source=(root/'apps/api/plan-engine.ts').read_text()
col=re.search(r'const disabledColumn = `(.*?)`;',source,re.S)[1]
join=re.search(r'const settingsJoin = `(.*?)`;',source,re.S)[1]
plan_sql=re.search(r'first<RawPlan & Pick<EffectivePlan,.*?>>\(db, `(.*?)`, tenantId\)',source,re.S)[1].replace('${disabledColumn}',col).replace('${settingsJoin}',join)
assert db.execute(plan_sql,('a',)).fetchone()['disabled_json'] is None
assert db.execute(plan_sql,('a',)).fetchone()['id']=='center'
billing=(root/'apps/api/billing.ts').read_text()
cas=re.search(r'`(INSERT INTO system_settings\(key,value_json\)\n.*?WHERE json_extract\(system_settings.value_json,\'\$\.revision\'\)=\?)`',billing,re.S)[1]
audit=re.search(r'`(INSERT INTO owner_audit_logs\n.*?WHERE changes\(\)=1)`',billing,re.S)[1]
def update(expected, revision, disabled):
    value=json.dumps(dict(price=199000,max_groups=200,max_students=2500,max_questions=25000,revision=revision,disabled_features=disabled))
    with db:
        changed=db.execute(cas,('teacher_plan:center',value,expected,'teacher_plan:center',expected,expected)).rowcount
        db.execute(audit,(revision,'owner','center',value,1))
    return changed
assert update('default','r1',['education_analytics'])==1
assert update('default','stale',[])==0
assert json.loads(db.execute(plan_sql,('a',)).fetchone()['disabled_json'])==['education_analytics']
assert db.execute(plan_sql,('b',)).fetchone()['disabled_json'] is None
homework=re.search(r'`(INSERT INTO assignments\(id,tenant_id,group_id,target_student_id,.*?\))`,aid', (root/'apps/api/education-studio.ts').read_text(),re.S)[1]
args=('h','Title','Description',None,1,1,'a','s','A'*32)
assert db.execute(homework,args).rowcount==0
assert update('r1','r2',[])==1
assert db.execute(homework,args).rowcount==1
assert db.execute('SELECT COUNT(*) FROM owner_audit_logs').fetchone()[0]==2
assert db.execute("SELECT target_student_id FROM assignments WHERE id='h'").fetchone()[0]=='s'
assert update('r2','r3',['individual_homework'])==1
assert db.execute(homework,('h2',*args[1:])).rowcount==0
print('FEATURE CONFIG / CAS / AUDIT / ATOMIC HOMEWORK GATE: PASS')
# Execute the actual SQL templates used by the report functions.
source=(root/'apps/api/business-overview.ts').read_text()
template=re.search(r'ORDER_TABLES.map\(table => `(.*?)`\)',source,re.S)[1]
tables=('billing_orders','library_book_orders','test_card_orders','learner_billing_orders')
ts=1000000
since=ts-7*86400
for oid,status,amount,created,expires,paid in [('paid','paid',49101,ts-100,ts+100,ts-50),('pending','pending',49102,ts-20,ts+100,None),('expired','pending',49103,ts-100,ts-10,None),('old','paid',123,1,100,2)]:
    db.execute("INSERT INTO billing_orders(id,tenant_id,user_id,plan,base_amount,unique_amount,status,created_at,expires_at,paid_at) VALUES(?,'a','a','pro',49000,?,?,?,?,?)",(oid,amount,status,created,expires,paid))
for name,tid,amount in [('book-a','a',10001),('book-b','b',20001),('book-free','a',0)]:
    db.execute("INSERT INTO library_books(id,tenant_id,title,subject,moderation_status,created_at,updated_at) VALUES(?,?,?,'IT','approved',1,1)",(name,tid,name))
    db.execute("INSERT INTO library_book_orders(id,book_id,amount,unique_amount,status,unlock_token,created_at,expires_at,paid_at) VALUES(?,?,?,?,'paid',?,?,?,?)",(name,name,amount,amount,name,ts-10,ts+100,ts-5))
db.execute('INSERT INTO system_settings(key,value_json) VALUES(?,?)',('billing-payment:'+'a'*64,json.dumps(dict(table='billing_orders',amount=49101,settled_at=ts-50))))
db.execute('INSERT INTO system_settings(key,value_json) VALUES(?,?)',('billing-payment:'+'b'*64,'not-json'))
orders={r['kind']:dict(r) for r in db.execute(' UNION ALL '.join(template.replace('${table}',t) for t in tables),[since,ts,since,ts,since,ts,ts,ts,since,ts,ts,since,ts]*4)}
assert orders['billing_orders']==dict(kind='billing_orders',paid_count=1,paid_amount=49101,free_count=0,pending_count=1,pending_amount=49102,expired_count=1,rejected_count=0),orders
assert orders['library_book_orders']['paid_amount']==30002 and orders['library_book_orders']['free_count']==1
settlement=re.search(r'const settlement = await rows\(db, `(.*?)`,since,ts\)',source,re.S)[1]
assert [dict(r) for r in db.execute(settlement,(since,ts))]==[dict(kind='billing_orders',event_count=1,event_amount=49101)]
purchases=re.search(r'const purchases=await rows\(db,`(.*?)`,tenantId,since,ts,tenantId,since,ts\)',source,re.S)[1]
for tid,count,amount in [('a',2,10001),('b',1,20001)]:
    result={r['kind']:dict(r) for r in db.execute(purchases,(tid,since,ts,tid,since,ts))}
    assert result['book']==dict(kind='book',paid_count=count,paid_amount=amount)
for label in ('workspaces','promos','submissions','tests','books'):
    sql=re.search(r'const '+label+r'\s*=\s*await (?:rows|first)\(db,\s*`(.*?)`',source,re.S)[1]
    params=() if label=='workspaces' else (ts,) if label=='promos' else ('a',)
    db.execute(sql,params).fetchall()
assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
assert not db.execute('PRAGMA foreign_key_check').fetchall()
print('FINANCE / NO DOUBLE COUNTING / FREE PROMOS / TENANT CONTENT ISOLATION: PASS')
# Feature settings and finance evidence already use backed-up system_settings.
# Remove the deliberately malformed fixture before testing the genuine backup payload.
db.execute('DELETE FROM system_settings WHERE key=?',('billing-payment:'+'b'*64,))
config=json.loads((root/'packages/shared/backup-tables.json').read_text())
data={t:[dict(r) for r in db.execute(f'SELECT * FROM "{t}"')] for t in config['included']}
payload=dict(format=config['format'],version=2,included_tables=config['included'],excluded_tables=config['excluded'],table_counts={t:len(v) for t,v in data.items()},data=data)
with tempfile.TemporaryDirectory() as d:
    result=subprocess.run([sys.executable,str(root/'scripts/restore-backup-v2.py'),d],input=json.dumps(payload),text=True,capture_output=True)
    assert result.returncode==0,(result.stdout,result.stderr)
    report=json.loads(result.stdout)
    with sqlite3.connect(report['database']) as restored:
        assert json.loads(restored.execute("SELECT value_json FROM system_settings WHERE key='teacher_plan:center'").fetchone()[0])['disabled_features']==['individual_homework']
        assert restored.execute(settlement,(since,ts)).fetchone()==('billing_orders',1,49101)
        assert restored.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
print('FEATURE AND SETTLEMENT V2 RESTORE: PASS')
