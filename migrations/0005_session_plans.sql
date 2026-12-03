-- Session plans posted by the SkyTeam indicator (TradingView alert webhook) and shown in the Member Hub.
-- kind: daily | asia | london | ny | trigger | note
CREATE TABLE IF NOT EXISTS session_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL DEFAULT '',
  grade TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  price REAL,
  levels TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS session_plans_lookup ON session_plans (symbol, kind, id);
