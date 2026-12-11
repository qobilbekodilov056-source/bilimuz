"""Exercise the exact SQLite evidence query and grant persistence in an isolated DB."""
import json
import re
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parent.parent
db = sqlite3.connect(':memory:')
db.execute('PRAGMA foreign_keys=ON')
for file in sorted((root/'migrations').glob('*.sql')):
    db.executescript(file.read_text())
tid = 'tenant_bilimuz_official'
db.execute("INSERT INTO users(id,display_name,terms_at,created_at) VALUES('owner','Owner',1,1)")
db.execute("INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES(?,'owner','official','Official',1)",(tid,))
q = json.dumps({'title':'Question','correct':['A']},separators=(',',':'))
public = json.dumps({'question':json.loads(q),'license':'CC-BY-4.0','source_version':1},separators=(',',':'))
db.execute("INSERT INTO questions(id,tenant_id,title,category,level,kind,content_json,fingerprint,created_at,updated_at) VALUES('q',?,'Question','Math','easy','single',?,'fp',1,1)",(tid,q))
db.execute("INSERT INTO question_versions VALUES('v',?,'q',1,?,1)",(tid,q))
db.execute("INSERT INTO cards(id,tenant_id,slug,title,settings_json,status,published_version,market_status,price_uzs,created_at,updated_at) VALUES('c',?,'TEST','Test','{}','active',1,'approved',1000,1,1)",(tid,))
db.execute("INSERT INTO card_releases VALUES(?,'c',1,'{}',1)",(tid,))
db.execute("INSERT INTO card_questions VALUES(?,'c',1,'v',1)",(tid,))
source=(root/'apps/api/student-education.ts').read_text()
sql=re.search(r'`(SELECT COUNT\(\*\) total, SUM\(CASE WHEN EXISTS \(.*?cq.card_version=\?)`',source,re.S)[1]
def evidence():
    return db.execute(sql,(tid,'c',1)).fetchone()
assert evidence()==(1,0)
db.execute("INSERT INTO store_submissions(id,tenant_id,question_id,source_version,content_json,fingerprint,consent_at,license,attribution,moderation_status,reviewer_id,consent_source,consent_actor_id) VALUES('s',?,'q',1,?,'fp',1,'CC-BY-4.0','Bilim UZ Rasmiy Bazasi','approved','owner','official','owner')",(tid,q))
db.execute("INSERT INTO store_items VALUES('i','s',1,?,'Math','easy','fp','approved',1)",(public,))
assert evidence()==(1,1)
db.execute("UPDATE store_items SET status='revoked' WHERE id='i'")
assert evidence()==(1,0)
# Grants are part of existing system_settings backup, not a new schema or implicit publication.
key='education_access:test:c'
db.execute("INSERT INTO system_settings VALUES(?,?)",(key,json.dumps({'enabled':True,'revision':'1'})))
assert db.execute("SELECT json_extract(value_json,'$.enabled') FROM system_settings WHERE key=?",(key,)).fetchone()==(1,)
db.execute('DELETE FROM system_settings WHERE key=?',(key,))
assert db.execute('SELECT 1 FROM system_settings WHERE key=?',(key,)).fetchone() is None
assert db.execute('PRAGMA integrity_check').fetchone()==('ok',)
assert not db.execute('PRAGMA foreign_key_check').fetchall()
print('EDUCATION EVIDENCE / REVOCATION / GRANT STORAGE: PASS')
