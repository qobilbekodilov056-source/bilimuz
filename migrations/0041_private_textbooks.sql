-- Private teacher resources: never join the public library catalogue.
CREATE TABLE teacher_textbooks (
 id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 title TEXT NOT NULL, subject TEXT NOT NULL, topic TEXT NOT NULL DEFAULT '', author_name TEXT NOT NULL DEFAULT '',
 lesson_number INTEGER CHECK(lesson_number IS NULL OR lesson_number BETWEEN 1 AND 999),
 lesson_date TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '',
 audience TEXT NOT NULL CHECK(audience IN ('all','groups')),
 status TEXT NOT NULL CHECK(status IN ('draft','published','archived')),
 pdf_key TEXT NOT NULL UNIQUE, pdf_name TEXT NOT NULL, pdf_size INTEGER NOT NULL CHECK(pdf_size BETWEEN 5 AND 15728640),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(tenant_id,id), CHECK(pdf_key='textbooks/'||tenant_id||'/'||id||'.pdf')
);
CREATE TABLE teacher_textbook_groups (
 tenant_id TEXT NOT NULL, textbook_id TEXT NOT NULL, group_id TEXT NOT NULL,
 PRIMARY KEY(tenant_id,textbook_id,group_id),
 FOREIGN KEY(tenant_id,textbook_id) REFERENCES teacher_textbooks(tenant_id,id) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,group_id) REFERENCES groups(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX teacher_textbooks_catalog ON teacher_textbooks(tenant_id,status,lesson_date,id);
CREATE INDEX teacher_textbook_groups_lookup ON teacher_textbook_groups(tenant_id,group_id,textbook_id);
