-- Shared learning concepts with two independently worded variants.
-- Private answer material is seeded for the authorized tenant, not in public source.
CREATE TABLE academy_learning_concepts(
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 id TEXT NOT NULL,lesson TEXT NOT NULL,answer_key TEXT NOT NULL,
 duel_json TEXT NOT NULL CHECK(json_valid(duel_json)),
 daily_json TEXT NOT NULL CHECK(json_valid(daily_json)),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN(0,1)),
 created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id),
 UNIQUE(tenant_id,answer_key),
 CHECK(json_extract(duel_json,'$.title')<>json_extract(daily_json,'$.title'))
);
CREATE INDEX academy_concepts_active ON academy_learning_concepts(tenant_id,active,id);
CREATE TABLE academy_concept_cutover(
 tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
 start_day TEXT NOT NULL CHECK(length(start_day)=10)
);
CREATE TABLE academy_daily_question_archive(
 tenant_id TEXT NOT NULL,day TEXT NOT NULL,slot INTEGER NOT NULL,
 source_id TEXT NOT NULL,content_json TEXT NOT NULL,archived_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,day,slot),
 FOREIGN KEY(tenant_id) REFERENCES tenants(id) ON DELETE CASCADE
);
CREATE TRIGGER academy_concept_validate_insert BEFORE INSERT ON academy_learning_concepts
WHEN json_array_length(NEW.duel_json,'$.correct')<>1 OR json_array_length(NEW.daily_json,'$.correct')<>1
 OR NOT EXISTS(SELECT 1 FROM json_each(NEW.duel_json,'$.options') WHERE json_extract(value,'$.id')=json_extract(NEW.duel_json,'$.correct[0]') AND json_extract(value,'$.text')=NEW.answer_key)
 OR NOT EXISTS(SELECT 1 FROM json_each(NEW.daily_json,'$.options') WHERE json_extract(value,'$.id')=json_extract(NEW.daily_json,'$.correct[0]') AND json_extract(value,'$.text')=NEW.answer_key)
BEGIN SELECT RAISE(ABORT,'Concept variants must have the same answer'); END;
CREATE TRIGGER academy_concept_validate_update BEFORE UPDATE OF duel_json,daily_json,answer_key ON academy_learning_concepts
WHEN json_array_length(NEW.duel_json,'$.correct')<>1 OR json_array_length(NEW.daily_json,'$.correct')<>1
 OR NOT EXISTS(SELECT 1 FROM json_each(NEW.duel_json,'$.options') WHERE json_extract(value,'$.id')=json_extract(NEW.duel_json,'$.correct[0]') AND json_extract(value,'$.text')=NEW.answer_key)
 OR NOT EXISTS(SELECT 1 FROM json_each(NEW.daily_json,'$.options') WHERE json_extract(value,'$.id')=json_extract(NEW.daily_json,'$.correct[0]') AND json_extract(value,'$.text')=NEW.answer_key)
BEGIN SELECT RAISE(ABORT,'Concept variants must have the same answer'); END;
