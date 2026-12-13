import { requireMember, requireTeam } from "./auth";
import { Env, HttpError, json, nowIso, readJson, text } from "./util";

/** "ACCM dashboard" links shown in the Member Hub. Stored in D1 settings, edited in CRM → Member Hub, served only to signed-in members. */
const KEY = "member_links";
const MAX = 12;
export interface MemberLink { title: string; url: string; note: string }

export function cleanLinks(raw: unknown): MemberLink[] {
  if (!Array.isArray(raw)) throw new HttpError(400, "Send the links as a list.");
  if (raw.length > MAX) throw new HttpError(400, `Up to ${MAX} links, please.`);
  return raw.map((r, i) => {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const n = `Link ${i + 1}`;
    const title = text(o.title, `${n} name`, 60);
    const note = text(o.note, `${n} note`, 140);
    const s = text(o.url, `${n} address`, 500);
    let u: URL;
    try { u = new URL(s); } catch { throw new HttpError(400, `${n}: that doesn't look like a web address (start it with https://).`); }
    if (u.protocol !== "https:") throw new HttpError(400, `${n}: the address must start with https://`);
    return { title: title || u.hostname.replace(/^www\./, ""), url: u.toString(), note };
  });
}

async function read(env: Env) {
  const row = await env.DB.prepare("SELECT value, updated_at, updated_by FROM settings WHERE key = ?1").bind(KEY)
    .first<{ value: string; updated_at: string; updated_by: string }>();
  let links: MemberLink[] = [];
  try { links = row ? JSON.parse(row.value) : []; } catch { links = []; }
  return { links, updatedAt: row?.updated_at || "", updatedBy: row?.updated_by || "" };
}

export async function memberLinks(env: Env, request: Request): Promise<Response> {
  await requireMember(env, request);
  return json({ links: (await read(env)).links });
}

export async function getLinksAdmin(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, ["owner", "manager"]);
  return json(await read(env));
}

export async function saveLinksAdmin(env: Env, request: Request): Promise<Response> {
  const user = await requireTeam(env, request, ["owner", "manager"]);
  const links = cleanLinks((await readJson(request)).links);
  await env.DB.prepare(`INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
                        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .bind(KEY, JSON.stringify(links), nowIso(), user.email).run();
  return json({ ok: true, links });
}
