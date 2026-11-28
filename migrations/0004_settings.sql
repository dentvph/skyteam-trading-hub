-- Team-editable settings shown in the Member Hub (e.g. the live trading room link).
-- Values live only in the database, never in the (public) repository.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
