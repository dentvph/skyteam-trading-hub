-- Lolo Ben's Masterclass: VIP members only. The repository is public, so the classes live only in this database
-- (the owner uploads them once in CRM > Member Hub). VIP is a separate on/off per approved member, like Beta.
ALTER TABLE members ADD COLUMN vip INTEGER NOT NULL DEFAULT 0;
ALTER TABLE members ADD COLUMN vip_at TEXT;
ALTER TABLE members ADD COLUMN vip_by TEXT;
CREATE TABLE IF NOT EXISTS vip_classes (
  n INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
