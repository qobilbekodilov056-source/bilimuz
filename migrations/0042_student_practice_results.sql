-- Student-owned practice results, independent of the public card's tenant.
-- Reward at most one completed practice per student/card/Tashkent day.
CREATE TABLE student_practice_results (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL,
 student_id TEXT NOT NULL,
 card_tenant_id TEXT NOT NULL,
 card_id TEXT NOT NULL,
 card_version INTEGER NOT NULL,
 card_slug TEXT NOT NULL,
 card_title TEXT NOT NULL,
 category TEXT NOT NULL DEFAULT '',
 score REAL NOT NULL CHECK(score>=0),
 max_score REAL NOT NULL CHECK(max_score>0 AND score<=max_score),
 percentage REAL NOT NULL CHECK(percentage BETWEEN 0 AND 100),
 pass_percent REAL NOT NULL,
 correct_count INTEGER NOT NULL CHECK(correct_count>=0),
 incorrect_count INTEGER NOT NULL CHECK(incorrect_count>=0),
 unanswered_count INTEGER NOT NULL CHECK(unanswered_count>=0),
 earned_coins INTEGER NOT NULL CHECK(earned_coins>=0),
 duration_seconds INTEGER NOT NULL CHECK(duration_seconds BETWEEN 0 AND 86400),
 submitted_at INTEGER NOT NULL,
 reward_day TEXT NOT NULL,
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE,
 UNIQUE(tenant_id,student_id,card_tenant_id,card_id,reward_day)
);
CREATE INDEX student_practice_history ON student_practice_results(tenant_id,student_id,submitted_at DESC);
