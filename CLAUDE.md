# SkyTeam Trading Hub — working rules

Read this before changing anything. Every rule here comes from a real mistake we already made once.
Owner: Dennis (dennis@skyteamtradinghub.com). Managers: jong@ and support@. Time zone for everything: **Toronto (= New York)**.

## How the site fits together
- Cloudflare Worker (`worker/src`) + D1 (`migrations/`) + static pages (`site/`). Domain: skyteamtradinghub.com (no www yet).
- Push to `main` → GitHub Actions runs the tests, then deploys and applies migrations.
- **Contacts** = people from the website forms (video registration). They have **no ACCM UID**.
- **Member requests** = people who asked for Member Hub access with a UID. Members sign in with an emailed 6-digit code.
- **Beta** is a separate on/off per approved member (10 seats).
- **VIP** is a separate on/off per approved member (owner only, no seat limit). It opens **Lolo Ben's Masterclass**. The classes are never in this public repo: the owner uploads the file from DENOVIX in CRM → Member Hub, and they live in the D1 table `vip_classes`. The server gives a class only to a VIP.
- The Smart Terminal (Premium Beta) runs on Dennis's PC and is reached through the Cloudflare tunnel at terminal.skyteamtradinghub.com.
- **Coaches** sign in at `/coach` with a team-kind session; coach rights come only from an active row in `coaches` (added by the owner in CRM → Team access). Their images and videos live in the R2 bucket `skyteam-media` (binding `MEDIA`), served only to signed-in members and coaches via `/api/media/<key>`.

## Merging and pull requests
1. **Never merge without Dennis saying so in that message** ("merge 15", "complete all merge"). Earlier approvals don't carry over.
2. **Don't leave several PRs open that touch the same files** (`site/crm.js`, `site/hub.css`, `tests/e2e.test.mjs`). They conflict as soon as one is merged.
   Merge in order. After each merge, rebase the next PR on `main`, **keep both sides** of a conflict, re-run the tests, then merge.
3. When Dennis asks for a merge, also check whether other PRs are still open, and tell him.
4. After every merge, watch the deploy finish and confirm any migration was applied.

## Testing (run before every push)
- Local run: delete `.wrangler/state`, write `.dev.vars` with `SESSION_SECRET`, `DEV_SHOW_CODES=1` **and** `TERMINAL_SSO_SECRET`, apply migrations, start `wrangler dev --local --port 8787`, then `BASE=http://127.0.0.1:8787 node --test tests/*.test.mjs`.
- A test fails with "missing secret"? `TERMINAL_SSO_SECRET` wasn't exported in that shell. That's not a real bug.
- Port already in use: `pkill -f wrangler; pkill -f workerd` before starting again.
- The owner can request only **4 sign-in codes per 15 minutes**. Tests must use the shared `ownerSession()`, and browser screenshots should sign in through the API **once**, in a fresh state. Repeated sign-ins burn the limit and make everything look broken.
- Owner and member sessions in the same browser context interfere. Use separate browser contexts.
- **Every UI change gets a screenshot check** before it's called done. CSS classes like `.hidden` may not exist on that page.

## Things that went wrong before
- **"Already approved" bug.** Access requests matched on email **or** UID. They must match **both** before saying "approved".
  A partial match (same email or same UID as another member) goes to **⚠ needs a manual check** in Member requests, with Approve / Dismiss buttons. It must never be filed silently somewhere the admin doesn't look.
- **No dead ends for the admin.** If something can't be approved as-is, the screen must say why and offer the fix: approve with a corrected UID, or give member access from a contact.
- **Confusing labels.** "Members 0" in Contacts made Dennis think members were missing. Labels must say exactly what they count ("Joined as members" = contacts who became members). Empty lists say where to look instead.
- **Spam limit blocked a real person.** The old limit was 5 per hour per connection, counted even invalid clicks, and changing email didn't help. Now only complete requests count: 10 per hour per connection and 3 per hour per email, and the team is exempt while signed in to the CRM. Error messages say how long to wait.
- **Old ChatGPT site.** Its sign-ups were never moved over, so people "registered but don't show". Always **import first** (CRM → Import CSV, matched by email, no duplicates), check the counts, and only **then** delete the old site. Deleting is permanent.
- **Browser cache** showed the old site after the domain switch. Tell people to use Incognito or clear the site data.
- **DNS.** The domain must be on Cloudflare before the tunnel hostname works. Keep the email records:
  - the Spacemail MX/SPF/DKIM records;
  - the Resend records, with `send` and `rsend` set to **DNS only**.

## Secrets and privacy
- **The repo is public.** Never commit links with passwords (the Zoom link), API keys, tokens or member data.
  Team-editable values (Zoom link, schedule note) live in the D1 `settings` table, set in CRM → Member Hub. Secrets go in GitHub/Cloudflare secrets.
- **Free 3-minute classes** (CRM → Member Hub) are public videos in R2 under `classes/`, served by `/api/classes/<nn>.mp4`. Upload them there, never commit videos.
- Members' journals are private: the CRM never shows them.
- Exports and zips must not include `config.json`, `journal.json`, `member_access.csv` or `member_data/`.

## Talking with Dennis
- He writes fast and casually. When a word is unclear ("KOS", "here", "virtual", "limit"), ask **one** short question, or state the assumption in one line.
- Say **where** something lives (Contacts vs Member requests vs Member Hub tab) and the exact button names.
- Times in **Toronto**. US data comes out at 8:30 AM Toronto (9:30 PM Manila in winter), and FOMC at 2:00 PM.
- End with the next step he has to take: restart start.bat, reply "merge N", paste a link, and so on.
- Don't say something works on the live site unless it was checked there. Say what was tested where.
