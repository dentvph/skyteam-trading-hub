import { requireTeam } from "./auth";
import { Env, HttpError, json, text } from "./util";

/**
 * Free 3-minute classes: public videos on the home page and in the Member Hub.
 * The owner uploads them in CRM → Member Hub. They live in the R2 bucket (never in this public repo), with the title
 * kept on the file itself, so there is no database table. Anyone may watch them, and Facebook can fetch them.
 */
const PREFIX = "classes/";
const MAX_VIDEO = 95 * 1024 * 1024;
const MAX_IMAGE = 2 * 1024 * 1024;
const FILE = /^(\d{2})\.(mp4|jpg)$/;

function bucket(env: Env): R2Bucket {
  if (!env.MEDIA) throw new HttpError(503, "Video uploads aren't switched on yet (Cloudflare R2).");
  return env.MEDIA;
}

export async function listClasses(env: Env): Promise<Response> {
  if (!env.MEDIA) return json({ classes: [] });
  const { objects } = await env.MEDIA.list({ prefix: PREFIX, limit: 1000, include: ["customMetadata"] });
  const files = new Map(objects.map(o => [o.key.slice(PREFIX.length), o]));
  const classes = [];
  for (const [name, o] of files) {
    const m = FILE.exec(name);
    if (!m || m[2] !== "mp4") continue;
    const poster = files.get(`${m[1]}.jpg`);
    classes.push({
      number: Number(m[1]), title: decodeURIComponent(o.customMetadata?.title || "") || `Class ${Number(m[1])}`,
      seconds: Number(o.customMetadata?.seconds) || 0, bytes: o.size,
      video: `/api/classes/${name}`, poster: poster ? `/api/classes/${m[1]}.jpg?v=${poster.etag.slice(0, 8)}` : "",
    });
  }
  classes.sort((a, b) => a.number - b.number);
  return json({ classes }, 200, { "cache-control": "public, max-age=60" });
}

/** GET or HEAD /api/classes/<nn>.mp4 or .jpg. Public. Range is needed for iPhones and for seeking. */
export async function serveClass(env: Env, request: Request, name: string): Promise<Response> {
  const m = FILE.exec(name);
  const head = m && env.MEDIA ? await env.MEDIA.head(PREFIX + name) : null;
  if (!m || !head || !env.MEDIA) return json({ error: "Not found." }, 404);
  const total = head.size;
  const headers = new Headers({
    "content-type": m[2] === "mp4" ? "video/mp4" : "image/jpeg", "cache-control": "public, max-age=3600",
    "accept-ranges": "bytes", etag: head.httpEtag, "x-content-type-options": "nosniff", "content-length": String(total),
  });
  if (request.method === "HEAD") return new Response(null, { headers });
  const r = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");
  if (r && (r[1] || r[2])) {
    const start = r[1] ? Number(r[1]) : Math.max(0, total - Number(r[2]));
    const end = r[1] && r[2] ? Math.min(Number(r[2]), total - 1) : total - 1;
    if (start >= total || end < start) return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
    const part = await env.MEDIA.get(PREFIX + name, { range: { offset: start, length: end - start + 1 } });
    if (!part) return json({ error: "Not found." }, 404);
    headers.set("content-range", `bytes ${start}-${end}/${total}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(part.body, { status: 206, headers });
  }
  const all = await env.MEDIA.get(PREFIX + name);
  return all ? new Response(all.body, { headers }) : json({ error: "Not found." }, 404);
}

/** PUT /api/crm/classes/<nn>.mp4?title=…&seconds=… or <nn>.jpg. Raw file body, owner only. */
export async function saveClass(env: Env, request: Request, name: string): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const m = FILE.exec(name);
  if (!m || m[1] === "00") throw new HttpError(400, "The class number must be from 1 to 99.");
  const video = m[2] === "mp4";
  const size = Number(request.headers.get("content-length") || 0);
  if (!size || !request.body) throw new HttpError(411, "The upload had no size. Please try again.");
  if (size > (video ? MAX_VIDEO : MAX_IMAGE)) throw new HttpError(413, video ? "Class videos can be up to 95 MB." : "The cover picture is too big.");
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== (video ? "video/mp4" : "image/jpeg")) throw new HttpError(415, "Use MP4 videos.");
  const q = new URL(request.url).searchParams;
  const title = video ? text(q.get("title"), "Title", 90) : "";
  if (video && !title) throw new HttpError(400, "Give the class a title.");
  const seconds = String(Math.min(7200, Math.max(0, Math.round(Number(q.get("seconds")) || 0))));
  await bucket(env).put(PREFIX + name, request.body, {
    httpMetadata: { contentType: type }, customMetadata: video ? { title: encodeURIComponent(title), seconds } : {},
  });
  return json({ ok: true });
}

export async function deleteClass(env: Env, request: Request, id: number): Promise<Response> {
  await requireTeam(env, request, ["owner"]);
  const n = String(id).padStart(2, "0");
  await bucket(env).delete([`${PREFIX}${n}.mp4`, `${PREFIX}${n}.jpg`]);
  return json({ ok: true });
}
