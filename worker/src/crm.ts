import { notices } from "./email";
import { betaCount } from "./beta";
import { createSession, endSession, requireTeam, startChallenge, teamRole, verifyChallenge } from "./auth";
import { Env, HttpError, clientIp, email, json, managerEmails, nowIso, ownerEmails, rateLimit, readJson, str, text } from "./util";

const LEAD_STATUSES = ["new", "contacted", "registered", "joined", "archived"];
const ALL = ["owner", "manager", "viewer"] as const;
const EDITORS = ["owner", "manager"] as const;

// ---- Sign-in ----

export async function teamAuthRequest(env: Env, request: Request): Promise<Response> {
  await rateLimit(env, `team-code-ip:${clientIp(request)}`, 10, 900);
  const body = await readJson(request);
  const address = email(body.email);
  const role = await teamRole(env, address);
  if (role) await rateLimit(env, `team-code:${address}`, 4, 900);
  return startChallenge(env, "team", role ? address : null, role ? address : null, address);
}

export async function teamAuthVerify(env: Env, request: Request): Promise<Response> {
  await rateLimit(env, `team-verify:${clientIp(request)}`, 20, 900);
  const body = await readJson(request);
  const subject = await verifyChallenge(env, "team", String(body.challenge || ""), String(body.code || "").trim());
  return createSession(env, request, "team", subject, { ok: true });
}

export const teamLogout = (env: Env, request: Request) => endSession(env, request, "team");

export async function teamMe(env: Env, request: Request): Promise<Response> {
  const user = await requireTeam(env, request, [...ALL]);
  return json({ user });
}

// ---- Leads ----

const IS_MEMBER = "EXISTS (SELECT 1 FROM members m WHERE m.email = LOWER(leads.email) AND m.status = 'approved')";

function leadFilters(url: URL) {
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  const status = url.searchParams.get("status") || "";
  const where: string[] = [];
  const args: unknown[] = [];
  if (q) {
    where.push("(name LIKE ? OR email LIKE ? OR phone LIKE ? OR country LIKE ? OR city LIKE ?)");
    const like = `%${q.replace(/[%_]/g, "")}%`;
    args.push(like, like, like, like, like);
  }
  if (LEAD_STATUSES.includes(status)) { where.push("status = ?"); args.push(status); }
  // Prospect / member separator: a contact counts as a member once an APPROVED member has the same email.
  const kind = url.searchParams.get("kind") || "";
  if (kind === "prospects") where.push(`NOT ${IS_MEMBER}`);
  if (kind === "members") where.push(IS_MEMBER);
  return { sql: where.length ? `WHERE ${where.join(" AND ")}` : "", args };
}

export async function listLeads(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, [...ALL]);
  const url = new URL(request.url);
  const { sql, args } = leadFilters(url);
  const page = Math.max(0, Number(url.searchParams.get("page")) || 0);
  const rows = await env.DB.prepare(
    `SELECT id, name, email, phone, country, city, email_opt_in, sms_opt_in, source, status, notes, created_at, updated_at,
            ${IS_MEMBER} AS is_member
     FROM leads ${sql} ORDER BY created_at DESC LIMIT 101 OFFSET ${page * 100}`,
  ).bind(...args).all();
  const counts = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM leads GROUP BY status").all<{ status: string; n: number }>();
  const split = await env.DB.prepare(`SELECT SUM(CASE WHEN ${IS_MEMBER} THEN 1 ELSE 0 END) AS members, COUNT(*) AS total FROM leads`)
    .first<{ members: number | null; total: number }>();
  return json({
    leads: rows.results.slice(0, 100),
    more: rows.results.length > 100,
    counts: Object.fromEntries(counts.results.map((c) => [c.status, c.n])),
    members: split?.members ?? 0,
    prospects: (split?.total ?? 0) - (split?.members ?? 0),
  });
}

export async function updateLead(env: Env, request: Request, id: number): Promise<Response> {
  await requireTeam(env, request, [...EDITORS]);
  const body = await readJson(request);
  const sets: string[] = [];
  const args: unknown[] = [];
  if (body.status !== undefined) {
    if (!LEAD_STATUSES.includes(String(body.status))) throw new HttpError(400, "Unknown status.");
    sets.push("status = ?"); args.push(body.status);
  }
  if (body.notes !== undefined) { sets.push("notes = ?"); args.push(text(body.notes, "Notes", 4000)); }
  if (!sets.length) throw new HttpError(400, "Nothing to update.");
  sets.push("updated_at = ?"); args.push(nowIso());
  const res = await env.DB.prepare(`UPDATE leads SET ${sets.join(", ")} WHERE id = ?`).bind(...args, id).run();
  if (!res.meta.changes) throw new HttpError(404, "Contact not found.");
  return json({ ok: true });
}

export async function deleteLead(env: Env, request: Request, id: number): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  await env.DB.prepare("DELETE FROM leads WHERE id = ?1").bind(id).run();
  return json({ ok: true });
}

const csvCell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formulas
  return `"${s.replace(/"/g, '""')}"`;
};

export async function exportLeads(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const { sql, args } = leadFilters(new URL(request.url));
  const rows = await env.DB.prepare(
    `SELECT id, created_at, name, email, phone, country, city, status, email_opt_in, sms_opt_in, source, notes FROM leads ${sql} ORDER BY created_at DESC`,
  ).bind(...args).all();
  const cols = ["id", "created_at", "name", "email", "phone", "country", "city", "status", "email_opt_in", "sms_opt_in", "source", "notes"];
  const csv = [cols.join(","), ...rows.results.map((r) => cols.map((c) => csvCell((r as Record<string, unknown>)[c])).join(","))].join("\r\n");
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="skyteam-leads-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    },
  });
}

/** Owner-only import of contacts from another system (e.g. the old site). Matches by email: an email
 *  that is already a contact is skipped, so running the same file twice adds nobody twice. */
export async function importLeads(env: Env, request: Request): Promise<Response> {
  const user = await requireTeam(env, request, ["owner"]);
  const body = await readJson(request, 1_500_000);
  const rows = Array.isArray(body.rows) ? body.rows : null;
  if (!rows || !rows.length) throw new HttpError(400, "No rows to import.");
  if (rows.length > 2000) throw new HttpError(400, "Import at most 2,000 contacts at a time.");
  const label = text(body.source, "Source", 60) || "import";
  const existing = new Set(
    (await env.DB.prepare("SELECT lower(email) AS e FROM leads").all<{ e: string }>()).results.map((r) => r.e),
  );
  const now = nowIso();
  const added: string[] = [], skipped: string[] = [], errors: string[] = [];
  const stmts: D1PreparedStatement[] = [];
  rows.forEach((raw: Record<string, unknown>, i: number) => {
    const line = `Row ${i + 1}`;
    try {
      const r = raw && typeof raw === "object" ? raw : {};
      const address = email(r.email);
      const key = address.toLowerCase();
      if (existing.has(key)) { skipped.push(address); return; }
      const name = str(r.name, "Name", { min: 1, max: 120, required: true });
      let created = typeof r.created_at === "string" && r.created_at.trim() ? new Date(r.created_at.trim()) : new Date(now);
      if (isNaN(created.getTime())) created = new Date(now);
      const yes = (v: unknown) => v === true || /^(1|yes|true|y)$/i.test(String(v ?? "").trim());
      const source = text(r.source, "Source", 80);
      stmts.push(env.DB.prepare(
        `INSERT INTO leads (request_id, name, email, phone, country, city, consent_version, consent_at, email_opt_in, sms_opt_in,
                            source, status, notes, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'imported', ?7, ?8, ?9, ?10, 'new', ?11, ?7, ?12)`,
      ).bind(`import-${crypto.randomUUID()}`, name, address, text(r.phone, "Phone", 40), text(r.country, "Country", 80) || "Unknown",
        text(r.city, "City", 80) || null, created.toISOString(), yes(r.email_opt_in) ? 1 : 0, yes(r.sms_opt_in) ? 1 : 0,
        `${label}${source ? `:${source}` : ""}`.slice(0, 120), `${text(r.notes, "Notes", 2000)} [Imported by ${user.email}]`.trim(), now));
      existing.add(key); added.push(address);
    } catch (err) {
      errors.push(`${line}: ${err instanceof HttpError ? err.message : "could not read this row"}`);
    }
  });
  for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  return json({ added: added.length, skipped, errors });
}

// ---- Members (UID review + approvals) ----

export async function listMembers(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, [...ALL]);
  const status = new URL(request.url).searchParams.get("status") || "";
  const valid = ["pending", "approved", "rejected", "revoked"].includes(status);
  // Extra views: beta testers (approved + seat) and new requests from the last 7 days.
  const where = valid ? "WHERE status = ?1"
    : status === "beta" ? "WHERE beta = 1 AND status = 'approved'"
    : status === "vip" ? "WHERE vip = 1 AND status = 'approved'"
    : status === "new" ? "WHERE created_at >= ?1" : "";
  const args = valid ? [status] : status === "new" ? [new Date(Date.now() - 7 * 86400_000).toISOString()] : [];
  const rows = await env.DB.prepare(
    `SELECT id, name, email, vt_uid, status, admin_note, created_at, reviewed_at, reviewed_by, beta, vip,
       EXISTS (SELECT 1 FROM coaches c WHERE c.email = members.email AND c.active = 1) AS coach FROM members
     ${where} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 500`,
  ).bind(...args).all();
  // Requests whose email or UID clashed with an existing member are filed as Contacts; show them here too.
  const reviews = await env.DB.prepare(
    `SELECT id, name, email, notes, created_at FROM leads
     WHERE source = 'Member access request (needs review)' AND status NOT IN ('archived', 'joined') ORDER BY created_at DESC LIMIT 50`,
  ).all();
  return json({ members: rows.results, reviews: reviews.results, ...(await betaCount(env)) });
}

export async function reviewMember(env: Env, request: Request, id: number): Promise<Response> {
  const user = await requireTeam(env, request, [...EDITORS]);
  const body = await readJson(request);
  const map: Record<string, string> = { approve: "approved", reject: "rejected", revoke: "revoked" };
  const status = map[String(body.action)];
  if (!status) throw new HttpError(400, "Unknown action.");
  const note = text(body.note, "Note", 1000);
  const before = await env.DB.prepare("SELECT name, email, status FROM members WHERE id = ?1").bind(id).first<{ name: string; email: string; status: string }>();
  const res = await env.DB.prepare(
    // Leaving "approved" also frees the member's Premium Beta seat and ends VIP.
    "UPDATE members SET status = ?1, admin_note = ?2, reviewed_at = ?3, reviewed_by = ?4, beta = CASE WHEN ?1 = 'approved' THEN beta ELSE 0 END, vip = CASE WHEN ?1 = 'approved' THEN vip ELSE 0 END WHERE id = ?5",
  ).bind(status, note, nowIso(), user.email, id).run();
  if (!res.meta.changes) throw new HttpError(404, "Member not found.");
  if (status !== "approved") {
    // End any open member sessions straight away.
    await env.DB.prepare("DELETE FROM sessions WHERE kind = 'member' AND subject = ?1").bind(String(id)).run();
  }
  const emailed = status === "approved" && before && before.status !== "approved" ? await notices.approved(env, request, before) : false;
  return json({ ok: true, emailed });
}

/** Add an already-verified member directly (e.g. moving members over from the old site). */
export async function addMember(env: Env, request: Request): Promise<Response> {
  const user = await requireTeam(env, request, [...EDITORS]);
  const body = await readJson(request);
  const name = str(body.name, "Name", { min: 2, max: 120, required: true });
  const address = email(body.email);
  const uid = str(body.uid, "ACCM UID", { min: 3, max: 64, required: true });
  const now = nowIso();
  try {
    await env.DB.prepare(
      `INSERT INTO members (name, email, vt_uid, status, admin_note, consent_at, created_at, reviewed_at, reviewed_by)
       VALUES (?1, ?2, ?3, 'approved', ?4, ?5, ?5, ?5, ?6)`,
    ).bind(name, address, uid, text(body.note, "Note", 1000), now, user.email).run();
  } catch {
    throw new HttpError(409, "That email or UID is already on file. Find it in the list and approve it there.");
  }
  return json({ ok: true, emailed: await notices.approved(env, request, { name, email: address }) });
}

/** Approve a member access request that was filed for review (email or UID clashed with another member).
 *  The team confirms or corrects the UID; the contact is then marked Joined. */
export async function approveLead(env: Env, request: Request, id: number): Promise<Response> {
  const user = await requireTeam(env, request, [...EDITORS]);
  const body = await readJson(request);
  const lead = await env.DB.prepare("SELECT id, name, email, notes FROM leads WHERE id = ?1").bind(id).first<{ id: number; name: string; email: string; notes: string }>();
  if (!lead) throw new HttpError(404, "Contact not found.");
  const uid = str(body.uid, "ACCM UID", { min: 3, max: 64, required: true });
  if (!/^[A-Za-z0-9-]{3,64}$/.test(uid)) throw new HttpError(400, "The UID should only contain letters, numbers or dashes.");
  const address = email(lead.email);
  const taken = await env.DB.prepare("SELECT email, vt_uid, status FROM members WHERE email = ?1 OR vt_uid = ?2")
    .bind(address, uid).all<{ email: string; vt_uid: string; status: string }>();
  for (const m of taken.results) {
    if (m.vt_uid === uid && m.email !== address)
      throw new HttpError(409, `UID ${uid} already belongs to ${m.email} (${m.status}). Check which person really owns it: fix or revoke that member first, or enter the correct UID.`);
    if (m.email === address)
      throw new HttpError(409, `${address} is already a member (${m.status}) with UID ${m.vt_uid}. Approve that record in the list instead.`);
  }
  const now = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO members (name, email, vt_uid, status, admin_note, consent_at, created_at, reviewed_at, reviewed_by)
       VALUES (?1, ?2, ?3, 'approved', 'Approved from a review request', ?4, ?4, ?4, ?5)`,
    ).bind(lead.name, address, uid, now, user.email),
    env.DB.prepare("UPDATE leads SET status = 'joined', notes = ?1, updated_at = ?2 WHERE id = ?3")
      .bind(`${lead.notes || ""} [Approved as member with UID ${uid} by ${user.email}]`.trim(), now, id),
  ]);
  return json({ ok: true, emailed: await notices.approved(env, request, { name: lead.name, email: address }) });
}

// ---- Team access (owner only) ----

export async function listTeam(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const rows = await env.DB.prepare("SELECT email, role, added_by, created_at FROM team ORDER BY created_at").all();
  return json({ owners: ownerEmails(env), managers: managerEmails(env), team: rows.results });
}

export async function saveTeam(env: Env, request: Request): Promise<Response> {
  const user = await requireTeam(env, request, ["owner"]);
  const body = await readJson(request);
  const address = email(body.email);
  const role = String(body.role);
  if (!["manager", "viewer"].includes(role)) throw new HttpError(400, "Choose manager or viewer.");
  if (ownerEmails(env).includes(address) || managerEmails(env).includes(address)) throw new HttpError(400, "That person already has access in the site settings.");
  await env.DB.prepare(
    "INSERT INTO team (email, role, added_by, created_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(email) DO UPDATE SET role = ?2",
  ).bind(address, role, user.email, nowIso()).run();
  return json({ ok: true });
}

export async function removeTeam(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const address = email(new URL(request.url).searchParams.get("email"));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM team WHERE email = ?1").bind(address),
    env.DB.prepare("DELETE FROM sessions WHERE kind = 'team' AND subject = ?1").bind(address),
  ]);
  return json({ ok: true });
}
