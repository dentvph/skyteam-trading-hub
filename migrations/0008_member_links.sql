-- Starter links for Member Hub → ACCM dashboard (team edits them later in CRM → Member Hub).
-- Only public site addresses here: no passwords, codes or member data.
INSERT OR IGNORE INTO settings (key, value, updated_at, updated_by) VALUES ('member_links',
 '[{"title":"ACCM","url":"https://accm.global/","note":"Your ACCM trading account: deposits, withdrawals and trading."},{"title":"Apex Traders dashboard","url":"https://apextraders.io/Dashboard","note":"Sign in with your Apex account."},{"title":"Apex Academy Elite resources","url":"https://apexacademyelite.app/app/resources","note":"Lessons and resources."},{"title":"Signal Summary","url":"https://signalsummary.org/","note":"Signal recap and summary."}]',
 '2026-12-13T07:00:00.000Z', 'dennis@skyteamtradinghub.com');
