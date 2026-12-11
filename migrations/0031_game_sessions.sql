-- Short-lived multiplayer rooms; tokens are stored only as SHA-256 digests.
CREATE TABLE game_sessions (
 id TEXT PRIMARY KEY, game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
 game_url TEXT NOT NULL, host_session_hash TEXT NOT NULL REFERENCES sessions(id_hash) ON DELETE CASCADE,
 host_token_hash TEXT NOT NULL UNIQUE, join_code_hash TEXT NOT NULL UNIQUE,
 state TEXT NOT NULL DEFAULT 'lobby' CHECK(state IN ('lobby','ready','running','finished')),
 config_nonce TEXT NOT NULL DEFAULT '', question_count INTEGER NOT NULL DEFAULT 0,
 seconds_per_question INTEGER NOT NULL DEFAULT 20, max_players INTEGER NOT NULL DEFAULT 30,
 round_index INTEGER NOT NULL DEFAULT 0, round_started_at INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX game_sessions_expiry ON game_sessions(expires_at);
CREATE TABLE game_session_questions (
 session_id TEXT NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
 position INTEGER NOT NULL, source_id TEXT NOT NULL, attribution TEXT NOT NULL, question_json TEXT NOT NULL CHECK(json_valid(question_json)),
 PRIMARY KEY(session_id,position)
);
CREATE TABLE game_players (
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES game_sessions(id) ON DELETE CASCADE,
 token_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(session_id,id)
);
CREATE INDEX game_players_room ON game_players(session_id);
CREATE TABLE game_answers (
 session_id TEXT NOT NULL, player_id TEXT NOT NULL, position INTEGER NOT NULL,
 selected_json TEXT NOT NULL CHECK(json_valid(selected_json)), score REAL NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(session_id,player_id,position),
 FOREIGN KEY(session_id,player_id) REFERENCES game_players(session_id,id) ON DELETE CASCADE,
 FOREIGN KEY(session_id,position) REFERENCES game_session_questions(session_id,position) ON DELETE CASCADE
);
