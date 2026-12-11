-- Parent Connect foundation. Additive only; never modify existing student codes.
CREATE TABLE parent_contacts (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 student_id TEXT NOT NULL,
 phone_hash TEXT NOT NULL CHECK(length(phone_hash)=64),
 phone_last4 TEXT NOT NULL CHECK(length(phone_last4)=4 AND phone_last4 NOT GLOB '*[^0-9]*'),
 created_at INTEGER NOT NULL,
 revoked_at INTEGER,
 UNIQUE(tenant_id,student_id,phone_hash),
 UNIQUE(tenant_id,id,student_id,phone_hash),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE parent_accounts (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 display_name TEXT NOT NULL CHECK(length(trim(display_name)) BETWEEN 2 AND 120),
 phone_hash TEXT NOT NULL CHECK(length(phone_hash)=64),
 phone_last4 TEXT NOT NULL CHECK(length(phone_last4)=4 AND phone_last4 NOT GLOB '*[^0-9]*'),
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
 created_at INTEGER NOT NULL,
 verified_at INTEGER NOT NULL,
 UNIQUE(tenant_id,id),
 UNIQUE(tenant_id,id,phone_hash),
 UNIQUE(tenant_id,phone_hash)
);
CREATE TABLE parent_student_links (
 tenant_id TEXT NOT NULL,
 parent_id TEXT NOT NULL,
 student_id TEXT NOT NULL,
 contact_id TEXT NOT NULL,
 phone_hash TEXT NOT NULL,
 linked_at INTEGER NOT NULL,
 consent_at INTEGER NOT NULL,
 revoked_at INTEGER,
 PRIMARY KEY(tenant_id,parent_id,student_id),
 FOREIGN KEY(tenant_id,parent_id,phone_hash) REFERENCES parent_accounts(tenant_id,id,phone_hash) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,contact_id,student_id,phone_hash) REFERENCES parent_contacts(tenant_id,id,student_id,phone_hash) ON DELETE CASCADE
);
CREATE INDEX parent_links_student ON parent_student_links(tenant_id,student_id,revoked_at);
-- Teacher chooses defaults and optional per-student overrides. Missing rule = hidden.
CREATE TABLE parent_group_chat_permissions (
 tenant_id TEXT NOT NULL,
 group_id TEXT NOT NULL,
 channel TEXT NOT NULL CHECK(channel IN ('group','announcements','parents','teacher_direct')),
 mode TEXT NOT NULL CHECK(mode IN ('hidden','read','announcements','write')),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,group_id,channel),
 FOREIGN KEY(tenant_id,group_id) REFERENCES groups(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE parent_student_chat_permissions (
 tenant_id TEXT NOT NULL,
 student_id TEXT NOT NULL,
 channel TEXT NOT NULL CHECK(channel IN ('group','announcements','parents','teacher_direct')),
 mode TEXT NOT NULL CHECK(mode IN ('hidden','read','announcements','write')),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,student_id,channel),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
-- Ephemeral credentials are excluded from application backups. Restore revokes sessions.
CREATE TABLE parent_devices (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL,
 parent_id TEXT NOT NULL,
 refresh_hash TEXT NOT NULL UNIQUE CHECK(length(refresh_hash)=64),
 generation INTEGER NOT NULL DEFAULT 0 CHECK(generation>=0),
 created_at INTEGER NOT NULL,
 last_seen_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 revoked_at INTEGER,
 FOREIGN KEY(tenant_id,parent_id) REFERENCES parent_accounts(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX parent_device_account ON parent_devices(tenant_id,parent_id);
CREATE TABLE parent_registration_challenges (
 id TEXT PRIMARY KEY,
 tenant_id TEXT NOT NULL,
 student_id TEXT NOT NULL,
 contact_id TEXT NOT NULL,
 phone_hash TEXT NOT NULL,
 parent_name TEXT NOT NULL,
 challenge_hash TEXT NOT NULL CHECK(length(challenge_hash)=64),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 sent_at INTEGER,
 consumed_at INTEGER,
 FOREIGN KEY(tenant_id,contact_id,student_id,phone_hash) REFERENCES parent_contacts(tenant_id,id,student_id,phone_hash) ON DELETE CASCADE
);
CREATE INDEX parent_challenge_contact ON parent_registration_challenges(tenant_id,contact_id,expires_at);
