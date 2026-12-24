-- Student-only Telegram bridge; independent from the existing parent notification bot.
CREATE TABLE IF NOT EXISTS academy_telegram_codes (
 tenant_id TEXT NOT NULL, student_id TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE,
 expires_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,student_id),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS academy_telegram_links (
 tenant_id TEXT NOT NULL, student_id TEXT NOT NULL, telegram_id TEXT NOT NULL,
 linked_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,student_id), UNIQUE(tenant_id,telegram_id),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS academy_daily_questions (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 day TEXT NOT NULL, slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 3),
 source_id TEXT NOT NULL, content_json TEXT NOT NULL,
 PRIMARY KEY(tenant_id,day,slot), UNIQUE(tenant_id,day,source_id)
);
CREATE TABLE IF NOT EXISTS academy_quiz_answers (
 tenant_id TEXT NOT NULL, student_id TEXT NOT NULL, day TEXT NOT NULL,
 slot INTEGER NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('daily','review')),
 option_id TEXT NOT NULL, correct INTEGER NOT NULL CHECK(correct IN(0,1)),
 xp INTEGER NOT NULL CHECK(xp IN (0,5,10)), awarded_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,student_id,day,slot,phase),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,day,slot) REFERENCES academy_daily_questions(tenant_id,day,slot)
);
CREATE INDEX IF NOT EXISTS academy_quiz_by_day ON academy_quiz_answers(tenant_id,day,student_id);
CREATE INDEX IF NOT EXISTS academy_daily_recent ON academy_daily_questions(tenant_id,source_id,day);
CREATE INDEX IF NOT EXISTS academy_assignments_changed ON assignments(tenant_id,updated_at,id);
