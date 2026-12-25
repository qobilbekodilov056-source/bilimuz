import importlib.util
from pathlib import Path
import sqlite3
import json
import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('migrate_v1', ROOT / 'scripts/migrate-v1.py')
migration = importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)

@pytest.fixture
def legacy(tmp_path):
    spec = importlib.util.spec_from_file_location('legacy_schema', ROOT / 'legacy/v1/app/db.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    path = tmp_path / 'original.sqlite3'
    db = sqlite3.connect(path)
    db.executescript(module.SCHEMA)
    db.execute("INSERT INTO admins(email,name,password_hash) VALUES('legacy@example.test','Legacy Teacher','old-hash')")
    db.execute("INSERT INTO groups(name) VALUES('Legacy group')")
    db.execute("INSERT INTO students(name,student_code,group_id) VALUES('Legacy Student','OLD-001',1)")
    question = dict(title='Legacy savol matni?',category='Python',topic='Asoslar',level='easy',kind='single',code='',explanation='Izoh',points=1,options=[dict(id='a',text='Ha'),dict(id='b',text='Yo‘q')],correct=['a'])
    db.execute('INSERT INTO questions(title,category,topic,level,kind,options_json,correct_json) VALUES(?,?,?,?,?,?,?)',
               (question['title'],question['category'],question['topic'],question['level'],question['kind'],json.dumps(question['options']),json.dumps(question['correct'])))
    db.execute("INSERT INTO cards(slug,title,mode,selected_json,mix_json,question_count,status) VALUES('TL-LEGACY','Legacy Test','manual','[1]','{}',1,'closed')")
    db.execute("INSERT INTO attempts(id,card_id,student_name,student_code,token_hash,started_at,expires_at,submitted_at,status,score,max_score,percentage,correct_count) VALUES('legacy-attempt',1,'Legacy Student','OLD-001','revoked',100,1300,120,'submitted',1,1,100,1)")
    db.execute('INSERT INTO attempt_questions(attempt_id,position,question_id,snapshot_json,answer_json,is_correct,earned_points,spent_ms) VALUES(?,?,?,?,?,?,?,?)',('legacy-attempt',1,1,json.dumps(question),json.dumps(['a']),1,1,1234))
    db.commit();db.close()
    return path

def test_migration_preserves_data_scores_versions_and_revokes_legacy_sessions(legacy,tmp_path):
    original = legacy.read_bytes()
    result = migration.migrate(legacy,tmp_path/'converted','new-owner@example.test')
    assert legacy.read_bytes() == original
    target = sqlite3.connect(':memory:')
    target.executescript((ROOT/'migrations/0001_core.sql').read_text())
    target.executescript((tmp_path/'converted/migration.sql').read_text())
    assert target.execute('PRAGMA foreign_key_check').fetchall() == []
    assert target.execute('SELECT score,percentage,status FROM attempts').fetchone() == (1,100,'submitted')
    assert target.execute('SELECT active_time_ms FROM attempt_answers').fetchone()[0] == 1234
    assert target.execute('SELECT password_hash,email_verified,email FROM users').fetchone() == (None,0,'new-owner@example.test')
    assert target.execute('SELECT COUNT(*) FROM sessions').fetchone()[0] == 0
    assert result['source_counts']['attempts'] == result['target_counts']['attempts'] == 1
    assert result['source_counts']['questions'] == result['target_counts']['questions'] == 1

def test_active_sessions_require_safe_cutover_instead_of_silent_loss(legacy,tmp_path):
    db=sqlite3.connect(legacy);db.execute("UPDATE attempts SET status='active'");db.commit();db.close()
    with pytest.raises(ValueError,match='Active attempts'):
        migration.migrate(legacy,tmp_path/'blocked')
    assert not (tmp_path/'blocked').exists()

def test_migration_refuses_to_overwrite_a_prior_export(legacy,tmp_path):
    output=tmp_path/'exists';output.mkdir()
    with pytest.raises(ValueError,match='already exists'):
        migration.migrate(legacy,output)

def test_legacy_pin_cards_are_closed_until_a_fresh_supported_pin_is_set(legacy,tmp_path):
    import hashlib
    salt=b'legacy-test-salt'
    derived=hashlib.pbkdf2_hmac('sha256',b'4321',salt,310000)
    db=sqlite3.connect(legacy)
    db.execute("UPDATE cards SET access_mode='pin',pin_hash=?,status='active'",('pbkdf2_sha256$310000$'+salt.hex()+'$'+derived.hex(),))
    db.commit();db.close()
    result=migration.migrate(legacy,tmp_path/'pin-reset')
    assert result['pin_reset_cards']==['TL-LEGACY']
    target=sqlite3.connect(':memory:');target.executescript((ROOT/'migrations/0001_core.sql').read_text());target.executescript((tmp_path/'pin-reset/migration.sql').read_text())
    assert target.execute('SELECT status,pin_hash FROM cards').fetchone()==('closed',None)

def test_duplicate_legacy_questions_keep_card_positions_and_active_visibility(legacy,tmp_path):
    db=sqlite3.connect(legacy)
    db.execute('UPDATE questions SET archived=1 WHERE id=1')
    db.execute('INSERT INTO questions(title,category,topic,level,kind,options_json,correct_json,archived) SELECT title,category,topic,level,kind,options_json,correct_json,0 FROM questions WHERE id=1')
    db.execute("UPDATE cards SET selected_json='[1,2]',question_count=2")
    db.commit();db.close()
    result=migration.migrate(legacy,tmp_path/'duplicates')
    assert result['duplicate_questions']==1
    target=sqlite3.connect(':memory:');target.executescript((ROOT/'migrations/0001_core.sql').read_text());target.executescript((tmp_path/'duplicates/migration.sql').read_text())
    assert target.execute('SELECT COUNT(*) FROM card_questions').fetchone()[0]==2
    assert target.execute('SELECT archived FROM questions').fetchone()[0]==0


def test_parent_identity_additive_migration_and_restore(tmp_path):
    import subprocess
    import sys
    db=sqlite3.connect(':memory:')
    db.row_factory=sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    for path in sorted((ROOT/'migrations').glob('*.sql')):
        if path.name.startswith('0044'): break
        db.executescript(path.read_text())
    for tid in ('a','b'):
        db.execute('INSERT INTO users(id,display_name,terms_at,created_at) VALUES(?,?,1,1)',(tid,tid))
        db.execute('INSERT INTO tenants(id,owner_user_id,slug,name,created_at) VALUES(?,?,?,?,1)',(tid,tid,tid,tid))
        db.execute('INSERT INTO students(id,tenant_id,student_code,name,created_at) VALUES(?,?,?,?,1)',(tid+'s',tid,tid+'CODE',tid))
    config=json.loads((ROOT/'packages/shared/backup-tables.json').read_text())
    def snapshot(tables,excluded):
        data={t:[dict(r) for r in db.execute(f'SELECT * FROM "{t}"')] for t in tables}
        return dict(format=config['format'],version=2,included_tables=tables,excluded_tables=excluded,data=data,table_counts={t:len(v) for t,v in data.items()})
    old_included=[t for t in config['included'] if not t.startswith('academy_')]
    old_excluded=[t for t in config['excluded'] if not t.startswith('academy_')]
    before=snapshot([t for t in old_included if t not in ('student_profile_photos', 'game_reward_ledger', 'duel_reward_ledger', 'duel_question_permissions','team_battles','team_battle_members','team_battle_settings','team_battle_invites','student_login_codes') and not t.startswith(('parent_', 'tuition_', 'lesson_'))],[t for t in old_excluded if t != 'student_profile_photos' and not t.startswith('parent_')])
    db.executescript((ROOT/'migrations/0044_parent_identity.sql').read_text())
    db.executescript((ROOT/'migrations/0045_student_profile_photos.sql').read_text())
    db.executescript((ROOT/'migrations/0046_parent_tuition.sql').read_text())
    db.executescript((ROOT/'migrations/0047_parent_contact_info.sql').read_text())
    db.executescript((ROOT/'migrations/0048_parent_notifications.sql').read_text())
    db.executescript((ROOT/'migrations/0051_smart_tuition.sql').read_text())
    db.executescript((ROOT/'migrations/0052_tuition_prize.sql').read_text())
    db.executescript((ROOT/'migrations/0053_lesson_points.sql').read_text())
    db.executescript((ROOT/'migrations/0054_prize_approval.sql').read_text())
    db.executescript((ROOT/'migrations/0055_verified_game_rewards.sql').read_text())
    pre_rewards=snapshot([t for t in old_included if t not in ('duel_reward_ledger','lesson_coin_awards','duel_question_permissions','team_battles','team_battle_members','team_battle_settings','team_battle_invites','student_login_codes')],old_excluded)
    db.executescript((ROOT/'migrations/0056_duel_rewards_and_lesson_coins.sql').read_text())
    pre_team=snapshot([t for t in old_included if t not in ('team_battles','team_battle_members','team_battle_settings','team_battle_invites','student_login_codes')],old_excluded)
    db.executescript((ROOT/'migrations/0057_team_battle.sql').read_text())
    pre_invites=snapshot([t for t in old_included if t not in ('team_battle_invites','student_login_codes')],old_excluded)
    db.executescript((ROOT/'migrations/0058_team_battle_invites.sql').read_text())
    pre_login_codes=snapshot([t for t in old_included if t != 'student_login_codes'],old_excluded)
    db.executescript((ROOT/'migrations/0059_student_login_codes.sql').read_text())
    assert pre_login_codes==snapshot(pre_login_codes['included_tables'],pre_login_codes['excluded_tables'])
    assert pre_invites==snapshot(pre_invites['included_tables'],pre_invites['excluded_tables'])
    assert before==snapshot(before['included_tables'],before['excluded_tables'])
    assert pre_rewards==snapshot(pre_rewards['included_tables'],pre_rewards['excluded_tables'])
    assert pre_team==snapshot(pre_team['included_tables'],pre_team['excluded_tables'])
    pre_academy=snapshot(old_included,old_excluded)
    db.executescript((ROOT/'migrations/0060_academy_telegram.sql').read_text())
    assert pre_academy==snapshot(old_included,old_excluded)
    pre_recovery=snapshot([t for t in config['included'] if not t.startswith(('academy_recovery_','academy_finance_'))],[t for t in config['excluded'] if not t.startswith(('academy_recovery_','academy_finance_'))])
    db.executescript((ROOT/'migrations/0061_academy_recovery.sql').read_text())
    pre_finance=snapshot([t for t in config['included'] if not t.startswith('academy_finance_')],[t for t in config['excluded'] if not t.startswith('academy_finance_')])
    db.executescript((ROOT/'migrations/0062_academy_finance.sql').read_text())
    phone='a'*64
    db.execute("INSERT INTO parent_contacts(id,tenant_id,student_id,phone_hash,phone_last4,created_at) VALUES('c','a','as',?,'4567',1)",(phone,))
    db.execute("INSERT INTO parent_accounts(id,tenant_id,display_name,phone_hash,phone_last4,created_at,verified_at) VALUES('p','a','Parent',?,'4567',1,1)",(phone,))
    link="INSERT INTO parent_student_links(tenant_id,parent_id,student_id,contact_id,phone_hash,linked_at,consent_at) VALUES(?,?,?,?,?,1,1)"
    db.execute(link,('a','p','as','c',phone))
    for bad in [('a','p','bs','c',phone),('b','p','bs','c',phone),('a','p','as','c','b'*64)]:
        with pytest.raises(sqlite3.IntegrityError):
            db.execute(link,bad)
    db.execute("INSERT INTO parent_student_chat_permissions VALUES('a','as','group','read',1)")
    with pytest.raises(sqlite3.IntegrityError):
        db.execute("INSERT INTO parent_student_chat_permissions VALUES('a','bs','group','write',1)")
    db.execute("INSERT INTO parent_devices(id,tenant_id,parent_id,refresh_hash,created_at,last_seen_at,expires_at) VALUES('device','a','p',?,1,1,100)",('d'*64,))
    db.execute("INSERT INTO parent_registration_challenges(id,tenant_id,student_id,contact_id,phone_hash,parent_name,challenge_hash,created_at,expires_at) VALUES('otp','a','as','c',?,'Parent',?,1,100)",(phone,'e'*64))
    assert not db.execute('PRAGMA foreign_key_check').fetchall()
    for payload,count in [(before,0),(pre_rewards,0),(pre_team,0),(pre_invites,0),(pre_login_codes,0),(pre_academy,0),(pre_recovery,0),(pre_finance,0),(snapshot(config['included'],config['excluded']),1)]:
        result=subprocess.run([sys.executable,str(ROOT/'scripts/restore-backup-v2.py'),str(tmp_path)],input=json.dumps(payload),text=True,capture_output=True)
        assert result.returncode==0,result.stderr
        with sqlite3.connect(json.loads(result.stdout)['database']) as restored:
            assert restored.execute('SELECT COUNT(*) FROM parent_student_links').fetchone()[0]==count
            assert restored.execute('SELECT COUNT(*) FROM parent_devices').fetchone()[0]==0
            assert restored.execute('SELECT COUNT(*) FROM parent_registration_challenges').fetchone()[0]==0
            assert restored.execute('SELECT student_code FROM students ORDER BY id').fetchall()==[('aCODE',),('bCODE',)]
            for table in ('duel_reward_ledger','lesson_coin_awards','duel_question_permissions','team_battles','team_battle_members','team_battle_settings','team_battle_invites','student_login_codes'):
                assert restored.execute(f'SELECT COUNT(*) FROM {table}').fetchone()[0]==0
            assert not restored.execute('PRAGMA foreign_key_check').fetchall()
