-- Sports quant desk paper blotter: one row per staged combo ticket, owned by an administrator. Nothing here is sent to Kalshi.
-- legs_json holds each leg's market ticker, side, label, model probability and entry price; src/server/routes/sports-desk.ts also creates this table on first use.
CREATE TABLE IF NOT EXISTS sports_desk_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  source TEXT NOT NULL,
  status TEXT NOT NULL,
  stake REAL NOT NULL,
  contracts INTEGER NOT NULL,
  cost_per_contract REAL NOT NULL,
  model_prob REAL NOT NULL,
  market_prob REAL NOT NULL,
  legs_json TEXT NOT NULL,
  settled_at INTEGER,
  pnl REAL
);
CREATE INDEX IF NOT EXISTS sports_desk_tickets_user ON sports_desk_tickets (user_id, created_at);
