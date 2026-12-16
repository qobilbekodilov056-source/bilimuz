-- Memorable login aliases: do not expose them as legacy public API bearer credentials.
CREATE TABLE student_login_codes (
 tenant_id TEXT NOT NULL, student_id TEXT NOT NULL,
 code TEXT NOT NULL UNIQUE CHECK(length(code)=6 AND code GLOB '[A-Z][0-9][0-9][0-9][0-9][0-9]'),
 PRIMARY KEY(tenant_id,student_id),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS student_code_normalized_lookup ON students(UPPER(REPLACE(REPLACE(student_code,'-',''),' ','')));
