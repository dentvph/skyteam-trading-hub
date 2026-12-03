import { requireMember, requireTeam } from "./auth";
import { Env, HttpError, json, nowIso, randomToken, safeEqual } from "./util";

/**
 * Session plans: the SkyTeam indicator posts each pre-session plan, the daily confirmation / target
 * and live "BUY READY / SELL READY" triggers through a TradingView alert webhook. Members read them
 * in the Member Hub. The webhook key lives only in D1 (settings), never in the public repo.
 */
export const KINDS = ["daily", "asia", "london", "ny", "trigger", "note"] as const;
type Kind = (typeof KINDS)[number];
export const ROLES = ["price", "pool", "taken", "poi-top", "poi-bottom", "trigger", "entry", "sl", "tp"] as const;
const KEEP_ROWS = 500;
const KEY_SETTING = "plans_webhook_key";

interface Level { label: string; price: number; role: string }

async function webhookKey(env: Env, create: boolean): Promise<string> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?1").bind(KEY_SETTING).first<{ value: string }>();
  if (row?.value || !create) return row?.value || "";
  return rotate(env, "system");
}

async function rotate(env: Env, by: string): Promise<string> {
  const key = randomToken(24);
  await env.DB.prepare(`INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?1, ?2, ?3, ?4)
                        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .bind(KEY_SETTING, key, nowIso(), by).run();
  return key;
}

const clip = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "");
const num = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) && n > 0 && n < 1e9 ? n : null;
};

/** Parse what TradingView sends: our JSON format, or any plain-text alert (stored as a note). */
export function parsePlan(raw: string): { kind: Kind; symbol: string; side: string; grade: string; body: string; price: number | null; levels: Level[] } {
  let data: Record<string, unknown> | null = null;
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === "object" && !Array.isArray(v)) data = v as Record<string, unknown>;
  } catch { /* plain text */ }
  if (!data) {
    const body = clip(raw, 4000);
    if (!body) throw new HttpError(400, "Empty alert.");
    return { kind: "note", symbol: "", side: "", grade: "", body, price: null, levels: [] };
  }
  const kind = String(data.kind || "note").toLowerCase() as Kind;
  if (!KINDS.includes(kind)) throw new HttpError(400, `kind must be one of: ${KINDS.join(", ")}.`);
  const symbol = clip(data.symbol, 30).toUpperCase().replace(/[^A-Z0-9._!:-]/g, "");
  const side = ["buy", "sell"].includes(String(data.side).toLowerCase()) ? String(data.side).toLowerCase() : "";
  const grade = clip(data.grade, 4);
  const body = clip(data.text, 4000);
  if (!body) throw new HttpError(400, "text is required.");
  const levels: Level[] = [];
  if (Array.isArray(data.levels)) {
    for (const l of data.levels.slice(0, 40)) {
      if (!l || typeof l !== "object") continue;
      const o = l as Record<string, unknown>;
      const price = num(o.price);
      const role = String(o.role || "pool").toLowerCase();
      if (price === null || !(ROLES as readonly string[]).includes(role)) continue;
      levels.push({ label: clip(o.label, 40), price, role });
    }
  }
  return { kind, symbol, side, grade, body, price: num(data.price), levels };
}

/** POST /api/plans/webhook?key=… — TradingView alert webhook. */
export async function receive(env: Env, request: Request): Promise<Response> {
  const given = new URL(request.url).searchParams.get("key") || "";
  const key = await webhookKey(env, false);
  if (!key || !given || !safeEqual(given, key)) throw new HttpError(401, "Wrong or missing webhook key.");
  const raw = await request.text();
  if (raw.length > 16_000) throw new HttpError(413, "That alert is too large.");
  return store(env, parsePlan(raw));
}

async function store(env: Env, p: ReturnType<typeof parsePlan>): Promise<Response> {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO session_plans (kind, symbol, side, grade, body, price, levels, created_at)
                    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
      .bind(p.kind, p.symbol, p.side, p.grade, p.body, p.price, JSON.stringify(p.levels), nowIso()),
    env.DB.prepare(`DELETE FROM session_plans WHERE id <= (SELECT id FROM session_plans ORDER BY id DESC LIMIT 1 OFFSET ?1)`).bind(KEEP_ROWS),
  ]);
  return json({ ok: true, kind: p.kind });
}

interface Row { id: number; kind: string; symbol: string; side: string; grade: string; body: string; price: number | null; levels: string; created_at: string }
const shape = (r: Row) => ({
  id: r.id, kind: r.kind, symbol: r.symbol, side: r.side, grade: r.grade, text: r.body, price: r.price,
  levels: JSON.parse(r.levels || "[]") as Level[], createdAt: r.created_at,
});

/** GET /api/members/plans — latest plan of each kind per symbol, plus the last 24 h of triggers. */
export async function memberPlans(env: Env, request: Request): Promise<Response> {
  await requireMember(env, request);
  const latest = await env.DB.prepare(
    `SELECT p.* FROM session_plans p
     JOIN (SELECT symbol, kind, MAX(id) AS id FROM session_plans WHERE kind IN ('daily','asia','london','ny','note') GROUP BY symbol, kind) m
       ON m.id = p.id ORDER BY p.symbol, p.id DESC`,
  ).all<Row>();
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const triggers = await env.DB.prepare(
    `SELECT * FROM session_plans WHERE kind = 'trigger' AND created_at >= ?1 ORDER BY id DESC LIMIT 20`,
  ).bind(since).all<Row>();
  return json({ plans: latest.results.map(shape), triggers: triggers.results.map(shape) });
}

/** GET /api/crm/plans/webhook — owner sees the webhook address to paste into TradingView. */
export async function getWebhook(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const key = await webhookKey(env, true);
  return json({ url: `${new URL(request.url).origin}/api/plans/webhook?key=${key}` });
}

/** POST /api/crm/plans/webhook — owner makes a new key (the old address stops working). */
export async function rotateWebhook(env: Env, request: Request): Promise<Response> {
  const user = await requireTeam(env, request, ["owner"]);
  const key = await rotate(env, user.email);
  return json({ url: `${new URL(request.url).origin}/api/plans/webhook?key=${key}` });
}

/** POST /api/crm/plans — owner or manager posts a plan by hand (same format as the webhook). */
export async function postPlan(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, ["owner", "manager"]);
  const raw = await request.text();
  if (raw.length > 16_000) throw new HttpError(413, "That plan is too large.");
  const p = parsePlan(raw);
  if (p.kind === "note" && !raw.trim().startsWith("{")) throw new HttpError(400, "Send the plan as JSON.");
  return store(env, p);
}

/**
 * GET /api/plans/teaser — public homepage teaser: the latest plan per symbol with its bias and
 * picture shape, but never the prices or the copy-paste text (those stay in the Member Hub).
 * Levels are sent as positions 0–100 on the plan's own scale.
 */
export async function teaser(env: Env): Promise<Response> {
  const rows = await env.DB.prepare(
    `SELECT p.* FROM session_plans p
     JOIN (SELECT symbol, MAX(id) AS id FROM session_plans WHERE kind IN ('daily','asia','london','ny') AND symbol != '' GROUP BY symbol) m
       ON m.id = p.id ORDER BY p.symbol`,
  ).all<Row>();
  const plans = rows.results.map(r => {
    const levels = JSON.parse(r.levels || "[]") as Level[];
    const all = [...levels.map(l => l.price), ...(r.price ? [r.price] : [])];
    const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
    const pos = (v: number) => Math.round(((v - lo) / span) * 1000) / 10;
    return {
      kind: r.kind, symbol: r.symbol, side: r.side, grade: r.grade, createdAt: r.created_at,
      price: r.price ? pos(r.price) : null,
      levels: levels.filter(l => l.role !== "price").map(l => ({ label: l.label.replace(/\d[\d,]{2,}(\.\d+)?|\d+\.\d+/g, "").trim() || l.role, role: l.role, price: pos(l.price) })),
    };
  });
  return json({ plans }, 200, { "cache-control": "public, max-age=60" });
}
