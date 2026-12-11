-- Bounded, compressed private profile photo; never retain the original.
CREATE TABLE student_profile_photos (
 tenant_id TEXT NOT NULL,
 student_id TEXT NOT NULL,
 image_b64 TEXT NOT NULL CHECK(length(image_b64) BETWEEN 24 AND 300000),
 width INTEGER NOT NULL CHECK(width BETWEEN 1 AND 768),
 height INTEGER NOT NULL CHECK(height BETWEEN 1 AND 768),
 version TEXT NOT NULL,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,student_id),
 FOREIGN KEY(tenant_id,student_id) REFERENCES students(tenant_id,id) ON DELETE CASCADE
);
