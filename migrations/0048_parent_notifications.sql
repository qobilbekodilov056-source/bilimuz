-- Persistent notification inbox and per-device FCM delivery tracking.
CREATE TABLE parent_notice_events (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 student_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('tuition','chat')),
 source_id TEXT NOT NULL, stage TEXT NOT NULL DEFAULT '', due_date TEXT NOT NULL DEFAULT '',
 room_id TEXT NOT NULL DEFAULT '', announcement INTEGER NOT NULL DEFAULT 0 CHECK(announcement IN (0,1)),
 actor_parent TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX parent_notice_child ON parent_notice_events(tenant_id,student_id,created_at);
CREATE INDEX parent_notice_expiry ON parent_notice_events(expires_at,created_at);
CREATE TABLE parent_push_tokens (
 device_id TEXT PRIMARY KEY REFERENCES parent_devices(id) ON DELETE CASCADE,
 fcm_token TEXT NOT NULL UNIQUE CHECK(length(fcm_token) BETWEEN 20 AND 4096),
 updated_at INTEGER NOT NULL
);
CREATE TABLE parent_notice_deliveries (
 event_id TEXT NOT NULL REFERENCES parent_notice_events(id) ON DELETE CASCADE,
 device_id TEXT NOT NULL REFERENCES parent_devices(id) ON DELETE CASCADE,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','cancelled')),
 attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, accepted_at INTEGER,
 PRIMARY KEY(event_id,device_id)
);
CREATE INDEX parent_delivery_pending ON parent_notice_deliveries(state,next_at);
