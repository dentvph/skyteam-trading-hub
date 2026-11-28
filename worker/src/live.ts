import { requireMember, requireTeam } from "./auth";
import { Env, HttpError, json, nowIso, readJson, text } from "./util";

/** Live trading room (Zoom) shown to approved members. Stored in D1 so the link and passcode stay out of the repo. */
const KEYS = ["zoom_url", "zoom_note"] as const;

async function read(env: Env): Promise<Record<string, string>> {
  const rows = await env.DB.prepare(`SELECT key, value, updated_at, updated_by FROM settings WHERE key IN (${KEYS.map(() => "?").join(",")})`)
    .bind(...KEYS).all<{ key: string; value: string; updated_at: string; updated_by: string }>();
  const out: Record<string, string> = {};
  for (const r of rows.results) { out[r.key] = r.value; out.updated_at = r.updated_at; out.updated_by = r.updated_by; }
  return out;
}

/** Accept only real Zoom meeting links, and drop tracking junk (fbclid, #success…). */
export function cleanZoomUrl(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return "";
  let u: URL;
  try { u = new URL(s); } catch { throw new HttpError(400, "That doesn't look like a link. Paste the full Zoom invite link."); }
  if (u.protocol !== "https:" || !(u.hostname === "zoom.us" || u.hostname.endsWith(".zoom.us")))
    throw new HttpError(400, "Please paste a zoom.us meeting link (https://…zoom.us/j/…).");
  const pwd = u.searchParams.get("pwd");
  const clean = new URL(u.origin + u.pathname);
  if (pwd) clean.searchParams.set("pwd", pwd);
  return clean.toString();
}

export async function memberLive(env: Env, request: Request): Promise<Response> {
  await requireMember(env, request);
  const s = await read(env);
  return json({ zoomUrl: s.zoom_url || "", note: s.zoom_note || "" });
}

export async function getLiveSettings(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, ["owner", "manager"]);
  const s = await read(env);
  return json({ zoomUrl: s.zoom_url || "", note: s.zoom_note || "", updatedAt: s.updated_at || "", updatedBy: s.updated_by || "" });
}

export async function saveLiveSettings(env: Env, request: Request): Promise<Response> {
  const user = await requireTeam(env, request, ["owner", "manager"]);
  const body = await readJson(request);
  const url = cleanZoomUrl(body.zoomUrl);
  const note = text(body.note, "Schedule note", 300);
  const now = nowIso();
  await env.DB.batch(([["zoom_url", url], ["zoom_note", note]] as const).map(([k, v]) =>
    env.DB.prepare(`INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
      .bind(k, v, now, user.email)));
  return json({ ok: true, zoomUrl: url, note });
}
