-- Durable team battle state and one settlement per participant.
CREATE TABLE team_battles (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 group_id TEXT, host_id TEXT NOT NULL, host_kind TEXT NOT NULL CHECK(host_kind IN ('student','teacher')),
 title TEXT NOT NULL, team_size INTEGER NOT NULL CHECK(team_size IN (2,3,4,5,6,8,10,15,20)),
 question_count INTEGER NOT NULL CHECK(question_count IN (5,10,15,20,25,30)),
 subject TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL DEFAULT '',
 difficulty TEXT NOT NULL CHECK(difficulty IN ('any','easy','medium','hard','expert')),
 xp_pool INTEGER NOT NULL DEFAULT 0 CHECK(xp_pool BETWEEN 0 AND 100000),
 coin_pool INTEGER NOT NULL DEFAULT 0 CHECK(coin_pool BETWEEN 0 AND 100000),
 loser_xp INTEGER NOT NULL DEFAULT 0 CHECK(loser_xp BETWEEN 0 AND 50),
 loser_coins INTEGER NOT NULL DEFAULT 0 CHECK(loser_coins BETWEEN 0 AND 50),
 status TEXT NOT NULL DEFAULT 'lobby' CHECK(status IN ('lobby','running','completed','cancelled')),
 created_ms INTEGER NOT NULL, expires_ms INTEGER NOT NULL, started_ms INTEGER, completed_ms INTEGER,
 questions_json TEXT, winner TEXT CHECK(winner IN ('red','blue','draw')),
 UNIQUE(tenant_id,id),
 -- group_id is an audience snapshot: group deletion must not erase earned rewards.
 CHECK(host_kind='teacher' OR (team_size<=10 AND xp_pool=0 AND coin_pool=0 AND loser_xp=0 AND loser_coins=0)),
 CHECK(host_kind='student' OR ((xp_pool>0 OR coin_pool>0) AND xp_pool%team_size=0 AND coin_pool%team_size=0
   AND (xp_pool>0 OR loser_xp=0) AND (coin_pool>0 OR loser_coins=0)
   AND (xp_pool=0 OR xp_pool/team_size>=loser_xp) AND (coin_pool=0 OR coin_pool/team_size>=loser_coins))),
 CHECK(status!='completed' OR (winner IS NOT NULL AND completed_ms IS NOT NULL AND started_ms IS NOT NULL))
);
CREATE INDEX team_battle_list ON team_battles(tenant_id,status,expires_ms);
CREATE TABLE team_battle_members (
 tenant_id TEXT NOT NULL, battle_id TEXT NOT NULL, student_id TEXT NOT NULL,
 team TEXT NOT NULL CHECK(team IN ('red','blue')), ready INTEGER NOT NULL DEFAULT 0 CHECK(ready IN (0,1)),
 joined_ms INTEGER NOT NULL, submitted_ms INTEGER, correct INTEGER CHECK(correct BETWEEN 0 AND 30),
 answered INTEGER CHECK(answered BETWEEN 0 AND 30),
 reward_xp INTEGER NOT NULL DEFAULT 0 CHECK(reward_xp BETWEEN 0 AND 100000),
 reward_coins INTEGER NOT NULL DEFAULT 0 CHECK(reward_coins BETWEEN 0 AND 100000),
 PRIMARY KEY(tenant_id,battle_id,student_id),
 FOREIGN KEY(tenant_id,battle_id) REFERENCES team_battles(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE,
 CHECK((submitted_ms IS NULL AND correct IS NULL AND answered IS NULL) OR
 (submitted_ms IS NOT NULL AND correct IS NOT NULL AND answered IS NOT NULL AND correct<=answered))
);
CREATE INDEX team_battle_member_history ON team_battle_members(tenant_id,student_id,battle_id);
-- Database-triggered settlement: only the running -> completed transition grants rewards.
-- Student-hosted matches have one rewarded match per pupil per Tashkent day.
CREATE TRIGGER team_battle_settlement AFTER UPDATE OF status ON team_battles
WHEN OLD.status='running' AND NEW.status='completed'
BEGIN
 UPDATE team_battle_members SET
 reward_xp=CASE
   WHEN submitted_ms IS NULL OR answered=0 THEN 0
   WHEN NEW.host_kind='teacher' THEN CASE WHEN team=NEW.winner THEN NEW.xp_pool/NEW.team_size ELSE NEW.loser_xp*correct/NEW.question_count END
   WHEN EXISTS(SELECT 1 FROM team_battle_members m JOIN team_battles b ON b.tenant_id=m.tenant_id AND b.id=m.battle_id
     WHERE m.tenant_id=NEW.tenant_id AND m.student_id=team_battle_members.student_id AND b.id<>NEW.id AND b.host_kind='student' AND b.status='completed'
     AND date(b.completed_ms/1000,'unixepoch','+5 hours')=date(NEW.completed_ms/1000,'unixepoch','+5 hours')) THEN 0
   ELSE (CASE WHEN team=NEW.winner THEN 30 ELSE 15 END)*correct/NEW.question_count END,
 reward_coins=CASE
   WHEN submitted_ms IS NULL OR answered=0 THEN 0
   WHEN NEW.host_kind='teacher' THEN CASE WHEN team=NEW.winner THEN NEW.coin_pool/NEW.team_size ELSE NEW.loser_coins*correct/NEW.question_count END
   WHEN EXISTS(SELECT 1 FROM team_battle_members m JOIN team_battles b ON b.tenant_id=m.tenant_id AND b.id=m.battle_id
     WHERE m.tenant_id=NEW.tenant_id AND m.student_id=team_battle_members.student_id AND b.id<>NEW.id AND b.host_kind='student' AND b.status='completed'
     AND date(b.completed_ms/1000,'unixepoch','+5 hours')=date(NEW.completed_ms/1000,'unixepoch','+5 hours')) THEN 0
   ELSE (CASE WHEN team=NEW.winner THEN 20 ELSE 10 END)*correct/NEW.question_count END
 WHERE tenant_id=NEW.tenant_id AND battle_id=NEW.id;
END;

CREATE TABLE team_battle_settings (
 tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 student_creation_enabled INTEGER NOT NULL DEFAULT 1 CHECK(student_creation_enabled IN (0,1))
);
