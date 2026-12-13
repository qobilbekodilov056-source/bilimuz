ALTER TABLE student_profile_photos ADD COLUMN share_group INTEGER NOT NULL DEFAULT 0 CHECK(share_group IN (0,1));
CREATE TABLE lesson_points (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, student_id TEXT NOT NULL,
 group_id TEXT NOT NULL, lesson_date TEXT NOT NULL, points INTEGER NOT NULL CHECK(points BETWEEN -1000 AND 1000 AND points<>0),
 topic TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
 actor_id TEXT NOT NULL, created_at INTEGER NOT NULL, revoked_at INTEGER, revoked_by TEXT,
 PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,group_id) REFERENCES groups(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX lesson_points_period ON lesson_points(tenant_id,group_id,lesson_date,student_id);
CREATE INDEX lesson_points_student ON lesson_points(tenant_id,student_id,created_at);
CREATE TABLE lesson_seasons (
 tenant_id TEXT NOT NULL, id TEXT NOT NULL, group_id TEXT NOT NULL,
 title TEXT NOT NULL, starts_on TEXT NOT NULL, ends_on TEXT NOT NULL CHECK(ends_on>=starts_on),
 rewards_json TEXT NOT NULL, minimum_points INTEGER NOT NULL DEFAULT 1 CHECK(minimum_points>=1),
 created_at INTEGER NOT NULL, finalized_at INTEGER, finalized_by TEXT, finalize_token TEXT,
 PRIMARY KEY(tenant_id,id),
 FOREIGN KEY(tenant_id,group_id) REFERENCES groups(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX lesson_seasons_group ON lesson_seasons(tenant_id,group_id,starts_on,ends_on);
CREATE TABLE lesson_season_results (
 tenant_id TEXT NOT NULL, season_id TEXT NOT NULL, student_id TEXT NOT NULL,
 student_name TEXT NOT NULL, rank INTEGER NOT NULL CHECK(rank>0), points INTEGER NOT NULL CHECK(points>=0),
 reward TEXT NOT NULL DEFAULT '', tied INTEGER NOT NULL DEFAULT 0 CHECK(tied IN (0,1)),
 delivered_at INTEGER, delivered_by TEXT,
 PRIMARY KEY(tenant_id,season_id,student_id),
 FOREIGN KEY(tenant_id,season_id) REFERENCES lesson_seasons(tenant_id,id) ON DELETE CASCADE
);
