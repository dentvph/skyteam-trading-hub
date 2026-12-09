import { notifyCoachPost } from "./push";
import { REMEMBER_DAYS, createSession, requireMember, requireTeam, sessionSubject, startChallenge, verifyChallenge } from "./auth";
import { Env, HttpError, clientIp, email, json, nowIso, randomToken, rateLimit, readJson, safeEqual, str, text } from "./util";

/**
 * Coaches: profiles + Facebook-style feeds in the Member Hub.
 * - The owner adds coaches in CRM → Team access. Coaches sign in at /coach with an emailed code
 *   (a "team" session; coach rights come only from an active row in `coaches`).
 * - Coaches post text, images, an uploaded video or a YouTube link, with a trend per timeframe,
 *   or automatically through their own TradingView webhook.
 * - Approved members pick a coach, like posts and ask questions in the comments; coaches reply.
 */

export const TIMEFRAMES = ["D", "4H", "1H", "15m", "5m", "1m"] as const;
const TRENDS = ["bull", "bear", "neutral"];
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_VIDEO = 95 * 1024 * 1024;
const PAGE = 20;

interface Coach {
  id: number; email: string; name: string; headline: string; bio: string; markets: string; accent: string;
  avatar_key: string; cover_key: string; webhook_key: string; active: number;
}
type Media = { type: "image" | "video"; key: string } | { type: "youtube"; id: string };

const mediaUrl = (key: string) => (key ? `/api/media/${key}` : "");
const publicCoach = (c: Coach) => ({
  id: c.id, name: c.name, headline: c.headline, bio: c.bio, markets: c.markets, accent: c.accent,
  avatar: mediaUrl(c.avatar_key), cover: mediaUrl(c.cover_key),
});

// ---------- Owner: add / remove coaches (CRM → Team access) ----------

export async function listCoachesAdmin(env: Env, request: Request): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const rows = await env.DB.prepare(
    `SELECT c.id, c.email, c.name, c.active, c.created_at,
            (SELECT COUNT(*) FROM coach_posts p WHERE p.coach_id = c.id) AS posts
     FROM coaches c ORDER BY c.active DESC, c.name`,
  ).all();
  return json({ coaches: rows.results });
}

export async function saveCoachAdmin(env: Env, request: Request): Promise<Response> {
  const user = await requireTeam(env, request, ["owner"]);
  const body = await readJson(request);
  const address = email(body.email);
  const name = str(body.name, "Coach name", { min: 2, max: 80, required: true });
  await env.DB.prepare(
    `INSERT INTO coaches (email, name, webhook_key, added_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(email) DO UPDATE SET active = 1, name = CASE WHEN coaches.name = '' THEN excluded.name ELSE coaches.name END`,
  ).bind(address, name, randomToken(24), user.email, nowIso()).run();
  return json({ ok: true });
}

export async function setCoachActive(env: Env, request: Request, id: number): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const body = await readJson(request);
  const active = body.active ? 1 : 0;
  const row = await env.DB.prepare("UPDATE coaches SET active = ?1 WHERE id = ?2 RETURNING email").bind(active, id).first<{ email: string }>();
  if (!row) throw new HttpError(404, "Coach not found.");
  return json({ ok: true, active: !!active });
}

/** Owner edits a coach's name and sign-in email. Posts stay with the coach. */
export async function updateCoachAdmin(env: Env, request: Request, id: number): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const body = await readJson(request);
  const address = email(body.email);
  const name = str(body.name, "Coach name", { min: 2, max: 80, required: true });
  const clash = await env.DB.prepare("SELECT id FROM coaches WHERE email = ?1 AND id != ?2").bind(address, id).first();
  if (clash) throw new HttpError(409, "Another coach already uses that email.");
  const row = await env.DB.prepare("UPDATE coaches SET name = ?1, email = ?2 WHERE id = ?3 RETURNING id").bind(name, address, id).first();
  if (!row) throw new HttpError(404, "Coach not found.");
  return json({ ok: true });
}

/** Owner removes a coach for good: their posts, likes, questions and uploaded files go too. */
export async function deleteCoachAdmin(env: Env, request: Request, id: number): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const coach = await env.DB.prepare("SELECT id FROM coaches WHERE id = ?1").bind(id).first();
  if (!coach) throw new HttpError(404, "Coach not found.");
  const files = await env.DB.prepare("SELECT key FROM media WHERE coach_id = ?1").bind(id).all<{ key: string }>();
  const posts = "SELECT id FROM coach_posts WHERE coach_id = ?1";
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM post_likes WHERE post_id IN (${posts})`).bind(id),
    env.DB.prepare(`DELETE FROM post_comments WHERE post_id IN (${posts})`).bind(id),
    env.DB.prepare("DELETE FROM coach_posts WHERE coach_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM media WHERE coach_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM coaches WHERE id = ?1").bind(id),
  ]);
  const keys = files.results.map((f) => f.key);
  if (keys.length && env.MEDIA) await env.MEDIA.delete(keys).catch(() => {});
  return json({ ok: true });
}

// ---------- Coach sign-in (/coach) ----------

async function activeCoachByEmail(env: Env, address: string): Promise<Coach | null> {
  return env.DB.prepare("SELECT * FROM coaches WHERE email = ?1 AND active = 1").bind(address).first<Coach>();
}

export async function coachAuthRequest(env: Env, request: Request): Promise<Response> {
  await rateLimit(env, `coach-code-ip:${clientIp(request)}`, 10, 900);
  const body = await readJson(request);
  const address = email(body.email);
  const coach = await activeCoachByEmail(env, address);
  if (coach) await rateLimit(env, `coach-code:${address}`, 4, 900);
  return startChallenge(env, "team", coach ? address : null, coach ? address : null, coach?.name || "");
}

export async function coachAuthVerify(env: Env, request: Request): Promise<Response> {
  await rateLimit(env, `coach-verify:${clientIp(request)}`, 20, 900);
  const body = await readJson(request);
  const subject = await verifyChallenge(env, "team", String(body.challenge || ""), String(body.code || "").trim());
  const remember = body.remember === false ? false : { days: REMEMBER_DAYS.coach };
  return createSession(env, request, "team", subject, { ok: true }, remember);
}

/** A coach is signed in either through the Member Hub (one sign-in for everything) or the older coach sign-in. */
async function requireCoach(env: Env, request: Request): Promise<Coach> {
  const memberId = await sessionSubject(env, request, "member");
  if (memberId) {
    const m = await env.DB.prepare("SELECT email FROM members WHERE id = ?1 AND status = 'approved'").bind(Number(memberId)).first<{ email: string }>();
    const coach = m ? await activeCoachByEmail(env, m.email) : null;
    if (coach) return coach;
  }
  const subject = await sessionSubject(env, request, "team");
  if (!subject && !memberId) throw new HttpError(401, "Please sign in through the Member Hub.");
  const coach = subject ? await activeCoachByEmail(env, subject) : null;
  if (!coach) throw new HttpError(403, "Your account isn't a SkyTeam coach yet. Ask Dennis to switch on Coach for you in the CRM.");
  return coach;
}

/** Owner switches Coach on/off for an approved member (like Beta). The coach page uses the member's name and email. */
export async function setMemberCoach(env: Env, request: Request, memberId: number): Promise<Response> {
  const user = await requireTeam(env, request, ["owner"]);
  const body = await readJson(request);
  const m = await env.DB.prepare("SELECT name, email, status FROM members WHERE id = ?1").bind(memberId).first<{ name: string; email: string; status: string }>();
  if (!m) throw new HttpError(404, "Member not found.");
  if (body.on) {
    if (m.status !== "approved") throw new HttpError(400, "Approve the member first, then switch on Coach.");
    await env.DB.prepare(
      `INSERT INTO coaches (email, name, webhook_key, added_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(email) DO UPDATE SET active = 1`,
    ).bind(m.email, m.name, randomToken(24), user.email, nowIso()).run();
  } else {
    await env.DB.prepare("UPDATE coaches SET active = 0 WHERE email = ?1").bind(m.email).run();
  }
  return json({ ok: true });
}

export async function coachMe(env: Env, request: Request): Promise<Response> {
  const c = await requireCoach(env, request);
  return json({
    ...publicCoach(c), email: c.email,
    webhookUrl: `${new URL(request.url).origin}/api/coach/webhook?key=${c.webhook_key}`,
    mediaReady: !!env.MEDIA,
  });
}

const HEX = /^#[0-9a-fA-F]{6}$/;
async function ownMediaKey(env: Env, coach: Coach, value: unknown, kind: "image" | "video"): Promise<string> {
  const key = typeof value === "string" ? value.trim() : "";
  if (!key) return "";
  const row = await env.DB.prepare("SELECT kind FROM media WHERE key = ?1 AND coach_id = ?2").bind(key, coach.id).first<{ kind: string }>();
  if (!row || row.kind !== kind) throw new HttpError(400, `That ${kind} isn't one of your uploads.`);
  return key;
}

export async function saveCoachProfile(env: Env, request: Request): Promise<Response> {
  const c = await requireCoach(env, request);
  const body = await readJson(request);
  const name = str(body.name, "Name", { min: 2, max: 80, required: true });
  const headline = str(body.headline, "Headline", { max: 120 });
  const bio = text(body.bio, "About", 1500);
  const markets = str(body.markets, "Markets", { max: 120 });
  const accent = HEX.test(String(body.accent || "")) ? String(body.accent) : "#1f6feb";
  const avatar = await ownMediaKey(env, c, body.avatar, "image");
  const cover = await ownMediaKey(env, c, body.cover, "image");
  await env.DB.prepare(
    "UPDATE coaches SET name=?1, headline=?2, bio=?3, markets=?4, accent=?5, avatar_key=?6, cover_key=?7 WHERE id=?8",
  ).bind(name, headline, bio, markets, accent, avatar, cover, c.id).run();
  return json({ ok: true });
}

export async function rotateCoachWebhook(env: Env, request: Request): Promise<Response> {
  const c = await requireCoach(env, request);
  const key = randomToken(24);
  await env.DB.prepare("UPDATE coaches SET webhook_key = ?1 WHERE id = ?2").bind(key, c.id).run();
  return json({ webhookUrl: `${new URL(request.url).origin}/api/coach/webhook?key=${key}` });
}

// ---------- Media: upload (coach) and serve (members + coaches) ----------

/** POST /api/coach/media — raw file body; Content-Type says what it is. */
export async function uploadMedia(env: Env, request: Request): Promise<Response> {
  const c = await requireCoach(env, request);
  if (!env.MEDIA) throw new HttpError(503, "Image and video uploads aren't switched on yet. Paste a YouTube link for now.");
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const kind = IMAGE_TYPES.includes(type) ? "image" : VIDEO_TYPES.includes(type) ? "video" : null;
  if (!kind) throw new HttpError(415, "Upload a JPG, PNG, WebP or GIF image, or an MP4, WebM or MOV video.");
  const size = Number(request.headers.get("content-length") || 0);
  const max = kind === "image" ? MAX_IMAGE : MAX_VIDEO;
  if (!size) throw new HttpError(411, "The upload had no size. Please try again.");
  if (size > max) throw new HttpError(413, kind === "image" ? "Images can be up to 8 MB." : "Videos can be up to 95 MB. For longer videos, upload to YouTube and paste the link.");
  await rateLimit(env, `coach-upload:${c.id}`, 60, 3600);
  const key = `${c.id}-${randomToken(18)}`;
  await env.MEDIA.put(key, request.body, { httpMetadata: { contentType: type, cacheControl: "private, max-age=86400" } });
  await env.DB.prepare("INSERT INTO media (key, coach_id, kind, mime, bytes, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(key, c.id, kind, type, size, nowIso()).run();
  return json({ ok: true, key, kind, url: mediaUrl(key) });
}

/** GET /api/media/<key> — signed-in members or coaches only. Supports Range for video seeking. */
export async function serveMedia(env: Env, request: Request, key: string): Promise<Response> {
  if (!/^\d{1,9}-[A-Za-z0-9_-]{20,40}$/.test(key)) return json({ error: "Not found." }, 404);
  const member = await sessionSubject(env, request, "member");
  const team = member ? null : await sessionSubject(env, request, "team");
  if (!member && !team) return json({ error: "Please sign in." }, 401);
  if (!env.MEDIA) return json({ error: "Not found." }, 404);
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") || "");
  const head = await env.MEDIA.head(key);
  if (!head) return json({ error: "Not found." }, 404);
  const total = head.size;
  const headers = new Headers({
    "content-type": head.httpMetadata?.contentType || "application/octet-stream",
    "cache-control": "private, max-age=86400", "accept-ranges": "bytes", "x-content-type-options": "nosniff",
  });
  if (range) {
    const start = Number(range[1]);
    const end = range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
    if (start >= total || end < start) return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
    const obj = await env.MEDIA.get(key, { range: { offset: start, length: end - start + 1 } });
    if (!obj) return json({ error: "Not found." }, 404);
    headers.set("content-range", `bytes ${start}-${end}/${total}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(obj.body, { status: 206, headers });
  }
  const obj = await env.MEDIA.get(key);
  if (!obj) return json({ error: "Not found." }, 404);
  headers.set("content-length", String(total));
  return new Response(obj.body, { headers });
}

// ---------- Posts ----------

export function youtubeId(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return "";
  let u: URL;
  try { u = new URL(s); } catch { throw new HttpError(400, "Paste the full YouTube link."); }
  const host = u.hostname.replace(/^www\.|^m\./, "");
  let id = "";
  if (host === "youtu.be") id = u.pathname.slice(1);
  else if (host === "youtube.com") id = u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)/) || [])[1] || "";
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) throw new HttpError(400, "That doesn't look like a YouTube video link.");
  return id;
}

export function cleanTrend(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const tf of TIMEFRAMES) {
    const v = String((raw as Record<string, unknown>)[tf] || "").toLowerCase();
    if (TRENDS.includes(v)) out[tf] = v;
  }
  return out;
}

const cleanSymbol = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase().replace(/[^A-Z0-9._!:-]/g, "").slice(0, 20) : "");
const cleanSide = (v: unknown) => (["buy", "sell"].includes(String(v).toLowerCase()) ? String(v).toLowerCase() : "");

export async function createPost(env: Env, request: Request, ctx?: ExecutionContext): Promise<Response> {
  const c = await requireCoach(env, request);
  const body = await readJson(request);
  const postBody = text(body.body, "Post", 5000);
  const media: Media[] = [];
  if (Array.isArray(body.images)) {
    if (body.images.length > 6) throw new HttpError(400, "Up to 6 images per post.");
    for (const k of body.images) media.push({ type: "image", key: await ownMediaKey(env, c, k, "image") });
  }
  if (body.video) media.push({ type: "video", key: await ownMediaKey(env, c, body.video, "video") });
  const yt = youtubeId(body.youtube);
  if (yt) media.push({ type: "youtube", id: yt });
  if (!postBody && !media.length) throw new HttpError(400, "Write something or add an image or video.");
  await rateLimit(env, `coach-post:${c.id}`, 60, 3600);
  const row = await env.DB.prepare(
    `INSERT INTO coach_posts (coach_id, body, symbol, side, trend, media, source, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'manual', ?7) RETURNING id`,
  ).bind(c.id, postBody, cleanSymbol(body.symbol), cleanSide(body.side), JSON.stringify(cleanTrend(body.trend)), JSON.stringify(media), nowIso())
    .first<{ id: number }>();
  alertMembers(ctx, env, { id: row!.id, coachName: c.name, symbol: cleanSymbol(body.symbol), side: cleanSide(body.side), body: postBody });
  return json({ ok: true, id: row!.id });
}

/** Push "new coach post" to members with alerts on, after the response is sent. */
function alertMembers(ctx: ExecutionContext | undefined, env: Env, post: { id: number; coachName: string; symbol: string; side: string; body: string }) {
  const job = notifyCoachPost(env, post).catch(() => {});
  if (ctx) ctx.waitUntil(job);
}

/** POST /api/coach/webhook?key=… — a coach's TradingView alert becomes a post. */
export async function coachWebhook(env: Env, request: Request, ctx?: ExecutionContext): Promise<Response> {
  const given = new URL(request.url).searchParams.get("key") || "";
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(given)) throw new HttpError(401, "Wrong or missing webhook key.");
  const c = await env.DB.prepare("SELECT * FROM coaches WHERE webhook_key = ?1 AND active = 1").bind(given).first<Coach>();
  if (!c || !safeEqual(given, c.webhook_key)) throw new HttpError(401, "Wrong or missing webhook key.");
  const raw = await request.text();
  if (raw.length > 16_000) throw new HttpError(413, "That alert is too large.");
  let data: Record<string, unknown> = {};
  try { const v = JSON.parse(raw); if (v && typeof v === "object" && !Array.isArray(v)) data = v; } catch { data = { text: raw }; }
  const postBody = (typeof data.text === "string" ? data.text : "").replace(/\r\n/g, "\n").trim().slice(0, 5000);
  if (!postBody) throw new HttpError(400, "text is required.");
  await rateLimit(env, `coach-hook:${c.id}`, 120, 3600);
  const row = await env.DB.prepare(
    `INSERT INTO coach_posts (coach_id, body, symbol, side, trend, media, source, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, '[]', 'indicator', ?6) RETURNING id`,
  ).bind(c.id, postBody, cleanSymbol(data.symbol), cleanSide(data.side), JSON.stringify(cleanTrend(data.trend)), nowIso()).first<{ id: number }>();
  alertMembers(ctx, env, { id: row!.id, coachName: c.name, symbol: cleanSymbol(data.symbol), side: cleanSide(data.side), body: postBody });
  return json({ ok: true });
}

export async function deletePost(env: Env, request: Request, id: number): Promise<Response> {
  const c = await requireCoach(env, request);
  const post = await env.DB.prepare("SELECT coach_id FROM coach_posts WHERE id = ?1").bind(id).first<{ coach_id: number }>();
  if (!post || post.coach_id !== c.id) throw new HttpError(404, "Post not found.");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM post_likes WHERE post_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM post_comments WHERE post_id = ?1").bind(id),
    env.DB.prepare("DELETE FROM coach_posts WHERE id = ?1").bind(id),
  ]);
  return json({ ok: true });
}

// ---------- Feeds ----------

interface PostRow { id: number; coach_id: number; body: string; symbol: string; side: string; trend: string; media: string; source: string; created_at: string; likes: number; comments: number; liked: number }

function shapeMedia(raw: string) {
  return (JSON.parse(raw || "[]") as Media[]).map(m => (m.type === "youtube" ? m : { type: m.type, url: mediaUrl(m.key) }));
}

async function loadComments(env: Env, postIds: number[]) {
  if (!postIds.length) return new Map<number, unknown[]>();
  const rows = await env.DB.prepare(
    `SELECT pc.id, pc.post_id, pc.author_kind, pc.author_id, pc.body, pc.created_at,
            CASE pc.author_kind WHEN 'coach' THEN (SELECT name FROM coaches WHERE id = pc.author_id)
                                ELSE (SELECT name FROM members WHERE id = pc.author_id) END AS author_name
     FROM post_comments pc WHERE pc.post_id IN (${postIds.map(() => "?").join(",")}) ORDER BY pc.id`,
  ).bind(...postIds).all<{ id: number; post_id: number; author_kind: string; author_id: number; body: string; created_at: string; author_name: string | null }>();
  const map = new Map<number, unknown[]>();
  for (const r of rows.results) {
    // Members show as first name + last initial.
    const parts = (r.author_name || "Member").trim().split(/\s+/);
    const name = r.author_kind === "coach" ? (r.author_name || "Coach") : parts.length > 1 ? `${parts[0]} ${parts.at(-1)![0]}.` : parts[0];
    const list = map.get(r.post_id) || [];
    list.push({ id: r.id, author: name, authorKind: r.author_kind, authorId: r.author_id, body: r.body, createdAt: r.created_at });
    map.set(r.post_id, list);
  }
  return map;
}

async function feed(env: Env, opts: { coachId: number | null; memberId: number; sort: string; before: number; symbol?: string }) {
  const where: string[] = ["c.active = 1"];
  const binds: unknown[] = [opts.memberId];
  if (opts.coachId) { where.push(`p.coach_id = ?${binds.length + 1}`); binds.push(opts.coachId); }
  if (opts.symbol) { where.push(`p.symbol LIKE ?${binds.length + 1}`); binds.push(`${opts.symbol}%`); }
  let order = "p.id DESC";
  if (opts.sort === "trending") {
    where.push(`p.created_at >= ?${binds.length + 1}`);
    binds.push(new Date(Date.now() - 7 * 86_400_000).toISOString());
    order = "(likes + 2 * comments) DESC, p.id DESC";
  } else if (opts.before) { where.push(`p.id < ?${binds.length + 1}`); binds.push(opts.before); }
  const rows = await env.DB.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM post_likes l WHERE l.post_id = p.id) AS likes,
            (SELECT COUNT(*) FROM post_comments k WHERE k.post_id = p.id) AS comments,
            EXISTS(SELECT 1 FROM post_likes l WHERE l.post_id = p.id AND l.member_id = ?1) AS liked
     FROM coach_posts p JOIN coaches c ON c.id = p.coach_id
     WHERE ${where.join(" AND ")} ORDER BY ${order} LIMIT ${PAGE}`,
  ).bind(...binds).all<PostRow>();
  const comments = await loadComments(env, rows.results.map(r => r.id));
  return rows.results.map(r => ({
    id: r.id, coachId: r.coach_id, body: r.body, symbol: r.symbol, side: r.side, trend: JSON.parse(r.trend || "{}"),
    media: shapeMedia(r.media), source: r.source, createdAt: r.created_at, likes: r.likes, liked: !!r.liked,
    commentCount: r.comments, comments: comments.get(r.id) || [],
  }));
}

/** GET /api/members/coaches — active coaches for the dropdown. */
export async function memberCoaches(env: Env, request: Request): Promise<Response> {
  await requireMember(env, request);
  const rows = await env.DB.prepare("SELECT * FROM coaches WHERE active = 1 ORDER BY name").all<Coach>();
  return json({ coaches: rows.results.map(publicCoach) });
}

/** GET /api/members/feed?coach=ID&sort=latest|trending&before=ID */
export async function memberFeed(env: Env, request: Request): Promise<Response> {
  const m = await requireMember(env, request);
  const q = new URL(request.url).searchParams;
  const posts = await feed(env, { coachId: Number(q.get("coach")) || null, memberId: m.id, sort: q.get("sort") === "trending" ? "trending" : "latest", before: Number(q.get("before")) || 0, symbol: cleanSymbol(q.get("symbol") || "") });
  return json({ posts, memberId: m.id });
}

/** GET /api/coach/feed — the coach's own posts with all questions. */
export async function coachFeed(env: Env, request: Request): Promise<Response> {
  const c = await requireCoach(env, request);
  const q = new URL(request.url).searchParams;
  const posts = await feed(env, { coachId: c.id, memberId: 0, sort: "latest", before: Number(q.get("before")) || 0 });
  return json({ posts });
}

async function postExists(env: Env, id: number) {
  const row = await env.DB.prepare("SELECT p.coach_id FROM coach_posts p JOIN coaches c ON c.id = p.coach_id WHERE p.id = ?1 AND c.active = 1")
    .bind(id).first<{ coach_id: number }>();
  if (!row) throw new HttpError(404, "Post not found.");
  return row;
}

export async function toggleLike(env: Env, request: Request, id: number): Promise<Response> {
  const m = await requireMember(env, request);
  await postExists(env, id);
  const del = await env.DB.prepare("DELETE FROM post_likes WHERE post_id = ?1 AND member_id = ?2").bind(id, m.id).run();
  if (!del.meta.changes) await env.DB.prepare("INSERT INTO post_likes (post_id, member_id, created_at) VALUES (?1, ?2, ?3)").bind(id, m.id, nowIso()).run();
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM post_likes WHERE post_id = ?1").bind(id).first<{ n: number }>();
  return json({ liked: !del.meta.changes, likes: n?.n || 0 });
}

export async function memberComment(env: Env, request: Request, id: number): Promise<Response> {
  const m = await requireMember(env, request);
  await postExists(env, id);
  const body = await readJson(request);
  const msg = text(body.body, "Question", 1000);
  if (!msg) throw new HttpError(400, "Write your question first.");
  await rateLimit(env, `member-comment:${m.id}`, 30, 3600);
  await env.DB.prepare("INSERT INTO post_comments (post_id, author_kind, author_id, body, created_at) VALUES (?1, 'member', ?2, ?3, ?4)")
    .bind(id, m.id, msg, nowIso()).run();
  return json({ ok: true });
}

export async function coachComment(env: Env, request: Request, id: number): Promise<Response> {
  const c = await requireCoach(env, request);
  const post = await postExists(env, id);
  if (post.coach_id !== c.id) throw new HttpError(403, "You can reply only on your own posts.");
  const body = await readJson(request);
  const msg = text(body.body, "Reply", 2000);
  if (!msg) throw new HttpError(400, "Write your reply first.");
  await env.DB.prepare("INSERT INTO post_comments (post_id, author_kind, author_id, body, created_at) VALUES (?1, 'coach', ?2, ?3, ?4)")
    .bind(id, c.id, msg, nowIso()).run();
  return json({ ok: true });
}

/** Members delete their own comments; coaches delete any comment on their own posts. */
export async function deleteComment(env: Env, request: Request, id: number): Promise<Response> {
  const row = await env.DB.prepare(
    "SELECT pc.author_kind, pc.author_id, p.coach_id FROM post_comments pc JOIN coach_posts p ON p.id = pc.post_id WHERE pc.id = ?1",
  ).bind(id).first<{ author_kind: string; author_id: number; coach_id: number }>();
  if (!row) throw new HttpError(404, "Comment not found.");
  const memberSubject = await sessionSubject(env, request, "member");
  let allowed = false;
  if (memberSubject) { const m = await requireMember(env, request); allowed = row.author_kind === "member" && row.author_id === m.id; }
  if (!allowed) {
    const teamSubject = await sessionSubject(env, request, "team");
    if (teamSubject) { const c = await activeCoachByEmail(env, teamSubject); allowed = !!c && c.id === row.coach_id; }
  }
  if (!allowed) throw new HttpError(403, "You can delete only your own comments.");
  await env.DB.prepare("DELETE FROM post_comments WHERE id = ?1").bind(id).run();
  return json({ ok: true });
}
