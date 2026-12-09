// Web Push for coach-post alerts (members switch them on/off per device in the Member Hub).
// Standards: VAPID (RFC 8292) with an ES256 JWT, payload encryption aes128gcm (RFC 8291 / RFC 8188).
// Keys: VAPID_PUBLIC_KEY (base64url, 65-byte uncompressed P-256 point) and VAPID_PRIVATE_KEY (base64url "d").
import { requireMember } from "./auth";
import { Env, HttpError, json, nowIso, readJson } from "./util";

const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ""; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const unb64u = (s: string) => {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(pad); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

export function pushConfigured(env: Env): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

async function vapidKey(env: Env): Promise<CryptoKey> {
  const pub = unb64u(env.VAPID_PUBLIC_KEY!);
  const jwk: JsonWebKey = { kty: "EC", crv: "P-256", d: env.VAPID_PRIVATE_KEY!, x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

async function vapidAuth(env: Env, endpoint: string): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(enc.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || "mailto:support@skyteamtradinghub.com" })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await vapidKey(env), enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

/** Encrypt a payload for one subscription (RFC 8291, aes128gcm, single record). */
export async function encryptPayload(p256dh: string, auth: string, plaintext: Uint8Array): Promise<Uint8Array> {
  const uaPublic = unb64u(p256dh), authSecret = unb64u(auth);
  const local = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  // Workers types name the ECDH peer key "$public"; the runtime takes "public".
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm, local.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));
  const rs = new Uint8Array(4); new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

interface Sub { id: number; endpoint: string; p256dh: string; auth: string }

/** Send one message to one subscription. Returns false when the subscription is gone (404/410). */
async function sendOne(env: Env, sub: Sub, message: unknown): Promise<boolean> {
  const body = await encryptPayload(sub.p256dh, sub.auth, enc.encode(JSON.stringify(message)));
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: { authorization: await vapidAuth(env, sub.endpoint), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "86400", urgency: "high" },
    body,
  });
  return !(res.status === 404 || res.status === 410);
}

/** Tell every member with alerts on about a new coach post. Runs after the response (waitUntil). */
export async function notifyCoachPost(env: Env, post: { id: number; coachName: string; symbol: string; side: string; body: string }): Promise<void> {
  if (!pushConfigured(env)) return;
  const subs = await env.DB.prepare(
    "SELECT s.id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN members m ON m.id = s.member_id WHERE m.status = 'approved'",
  ).all<Sub>();
  const head = [post.symbol, post.side ? post.side.toUpperCase() : ""].filter(Boolean).join(" ");
  const message = {
    title: `🎙 ${post.coachName}${head ? ` · ${head}` : ""}`,
    body: (post.body || "New coach post").replace(/\s+/g, " ").slice(0, 140),
    url: `/members?tab=coaches#post-${post.id}`,
    tag: `post-${post.id}`,
    side: post.side || "",
  };
  const gone: number[] = [];
  await Promise.all(subs.results.map(async (s) => {
    try { if (!(await sendOne(env, s, message))) gone.push(s.id); } catch { /* one bad endpoint never stops the rest */ }
  }));
  if (gone.length) await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id IN (${gone.map(() => "?").join(",")})`).bind(...gone).run();
}

// ---------- Member endpoints ----------

export async function pushKey(env: Env): Promise<Response> {
  return json({ key: pushConfigured(env) ? env.VAPID_PUBLIC_KEY : null });
}

function validEndpoint(env: Env, endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.protocol === "https:") return true;
    return env.DEV_SHOW_CODES === "1" && u.hostname === "127.0.0.1"; // local tests only
  } catch { return false; }
}

export async function pushSubscribe(env: Env, request: Request): Promise<Response> {
  const m = await requireMember(env, request);
  if (!pushConfigured(env)) throw new HttpError(503, "Alerts aren't switched on yet. Please try again later.");
  const body = await readJson(request);
  const sub = (body.subscription ?? {}) as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  const endpoint = String(sub.endpoint || ""), p256dh = String(sub.keys?.p256dh || ""), auth = String(sub.keys?.auth || "");
  if (!validEndpoint(env, endpoint) || endpoint.length > 1000 || !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh) || !/^[A-Za-z0-9_-]{16,32}$/.test(auth)) {
    throw new HttpError(400, "This browser sent an invalid alert subscription. Try again, or use Chrome / Safari.");
  }
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (member_id, endpoint, p256dh, auth, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT(endpoint) DO UPDATE SET member_id = excluded.member_id, p256dh = excluded.p256dh, auth = excluded.auth`,
  ).bind(m.id, endpoint, p256dh, auth, nowIso()).run();
  return json({ ok: true });
}

export async function pushUnsubscribe(env: Env, request: Request): Promise<Response> {
  const m = await requireMember(env, request);
  const body = await readJson(request);
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE member_id = ?1 AND endpoint = ?2").bind(m.id, String(body.endpoint || "")).run();
  return json({ ok: true });
}
