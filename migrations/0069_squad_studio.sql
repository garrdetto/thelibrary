-- Silly Squad Studio: the "Write a scene" messages between the owner and the chat on their PC (also created on first use).
CREATE TABLE IF NOT EXISTS squad_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, from_pc INTEGER NOT NULL, body TEXT NOT NULL, scene TEXT, reply_key TEXT UNIQUE, created_at INTEGER NOT NULL, delivered_at INTEGER);
CREATE TABLE IF NOT EXISTS squad_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
