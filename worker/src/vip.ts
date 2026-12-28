import { requireMember, requireTeam } from "./auth";
import { notices } from "./email";
import { Env, HttpError, json, nowIso, rateLimit, readJson } from "./util";

/** Lolo Ben's Masterclass for VIP members. Titles are for every member; a class itself only leaves the server for a VIP. */
const MAX_CLASS = 1_800_000; // a D1 row holds at most 2 MB
const MAX_CLASSES = 60;

async function isVip(env: Env, id: number): Promise<boolean> {
  const row = await env.DB.prepare("SELECT vip FROM members WHERE id = ?1 AND status = 'approved'").bind(id).first<{ vip: number }>();
  return row?.vip === 1;
}

export async function vipStatus(env: Env, id: number) {
  const c = await env.DB.prepare("SELECT COUNT(*) AS n FROM vip_classes").first<{ n: number }>();
  return { vip: await isVip(env, id), loloBen: c?.n ?? 0 };
}

export async function listClasses(env: Env, request: Request): Promise<Response> {
  const m = await requireMember(env, request);
  const rows = await env.DB.prepare("SELECT n, title, minutes FROM vip_classes ORDER BY n").all();
  return json({ vip: await isVip(env, m.id), classes: rows.results });
}

export async function readClass(env: Env, request: Request, n: number): Promise<Response> {
  const m = await requireMember(env, request);
  if (!(await isVip(env, m.id))) throw new HttpError(403, "Lolo Ben's Masterclass is for VIP members only.");
  await rateLimit(env, `vip-class:${m.id}`, 60, 3600);
  const row = await env.DB.prepare("SELECT n, title, minutes, body FROM vip_classes WHERE n = ?1").bind(n).first<{ n: number; title: string; minutes: number; body: string }>();
  if (!row) throw new HttpError(404, "That class is not here yet.");
  return json({ n: row.n, title: row.title, minutes: row.minutes, reader: m.name, ...JSON.parse(row.body) });
}

/** Owner only: turn VIP on or off for an approved member. There is no seat limit. */
export async function setVip(env: Env, request: Request, id: number): Promise<Response> {
  const user = await requireTeam(env, request, ["owner"]);
  const on = (await readJson(request)).on === true;
  const member = await env.DB.prepare("SELECT name, email, status, vip FROM members WHERE id = ?1").bind(id).first<{ name: string; email: string; status: string; vip: number }>();
  if (!member) throw new HttpError(404, "Member not found.");
  if (on && member.status !== "approved") throw new HttpError(400, "Approve the member first.");
  await env.DB.prepare("UPDATE members SET vip = ?1, vip_at = ?2, vip_by = ?3 WHERE id = ?4").bind(on ? 1 : 0, nowIso(), user.email, id).run();
  const ready = (await env.DB.prepare("SELECT COUNT(*) AS n FROM vip_classes").first<{ n: number }>())?.n ?? 0;
  const emailed = on && !member.vip && ready > 0 ? await notices.vip(env, request, member) : false;
  return json({ ok: true, emailed });
}

export async function classesAdmin(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, ["owner", "manager"]);
  const rows = await env.DB.prepare("SELECT n, title, minutes, updated_at, updated_by FROM vip_classes ORDER BY n").all();
  const v = await env.DB.prepare("SELECT COUNT(*) AS n FROM members WHERE vip = 1 AND status = 'approved'").first<{ n: number }>();
  return json({ classes: rows.results, vips: v?.n ?? 0 });
}

/** One class of the uploaded file. Checked piece by piece, so only known fields are stored. */
export async function saveClass(env: Env, request: Request, n: number): Promise<Response> {
  const user = await requireTeam(env, request, ["owner"]);
  if (n < 1 || n > MAX_CLASSES) throw new HttpError(400, "That class number is not possible.");
  const b = await readJson(request, MAX_CLASS + 200_000);
  const bad = () => new HttpError(400, "This is not the Lolo Ben class file from DENOVIX.");
  const word = (v: unknown, max: number): string => { if (typeof v !== "string" || v.length > max) throw bad(); return v; };
  const list = (v: unknown, max: number): unknown[] => { if (!Array.isArray(v) || v.length > max) throw bad(); return v; };
  const boards = list(b.boards, 80).map((s) => { const t = word(s, 400_000); if (!t.startsWith("<svg") || /<script|<foreignObject|\bon\w+\s*=|javascript:|href\s*=/i.test(t)) throw bad(); return t; });
  const steps = list(b.steps, 300).map((x) => {
    const s = x as Record<string, unknown>, o: Record<string, unknown> = {};
    if (s.h !== undefined) o.h = word(s.h, 200);
    if (s.x !== undefined) o.x = word(s.x, 1500);
    if (s.list !== undefined) o.list = list(s.list, 20).map((i) => word(i, 300));
    if (s.b !== undefined) { if (!Number.isInteger(s.b) || (s.b as number) < 0 || (s.b as number) >= boards.length) throw bad(); o.b = s.b; }
    if (s.q !== undefined) {
      const q = list(s.q, 3), options = list(q[0], 4).map((i) => word(i, 300));
      if (!Number.isInteger(q[1]) || (q[1] as number) < 0 || (q[1] as number) >= options.length) throw bad();
      o.q = [options, q[1], word(q[2], 600)];
    }
    return o;
  });
  const title = word(b.title, 120).trim();
  if (!title || !steps.length) throw bad();
  const minutes = Math.max(0, Math.min(240, Math.round(Number(b.minutes) || 0)));
  const body = JSON.stringify({ boards, steps });
  if (new TextEncoder().encode(body).length > MAX_CLASS) throw new HttpError(413, `Class ${n} is too large.`);
  await env.DB.prepare(`INSERT INTO vip_classes (n, title, minutes, body, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
    ON CONFLICT(n) DO UPDATE SET title = excluded.title, minutes = excluded.minutes, body = excluded.body, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .bind(n, title, minutes, body, nowIso(), user.email).run();
  return json({ ok: true });
}
