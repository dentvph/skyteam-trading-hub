import { DurableObject } from "cloudflare:workers";
import { requireMember, teamRole } from "./auth";
import { Env, HttpError, json } from "./util";

/**
 * Member chat rooms (Telegram-style). One Durable Object per room keeps the messages (its own SQLite)
 * and the open WebSocket connections, so new messages reach everyone instantly.
 * Only signed-in, approved members can connect. Coaches and the owner/managers are moderators.
 */
export const ROOMS = [
  { id: "lounge", name: "General lounge", icon: "💬", about: "Say hi, share wins and lessons.", postRole: "member" },
  { id: "gold", name: "Gold (XAUUSD)", icon: "🥇", about: "Gold ideas, levels and questions.", postRole: "member" },
  { id: "nas", name: "NAS100", icon: "📈", about: "Nasdaq ideas, levels and questions.", postRole: "member" },
  { id: "news", name: "Announcements", icon: "📢", about: "Updates from the coaches and the SkyTeam team.", postRole: "moderator" },
] as const;
type RoomId = (typeof ROOMS)[number]["id"];

const MAX_LEN = 1000;
const PAGE = 60;
const BURST = 5; // messages per 10 seconds per person
const BURST_MS = 10_000;

interface ChatUser { id: number; name: string; role: "member" | "coach" | "team"; canPost: boolean; canModerate: boolean }
interface Attachment extends ChatUser { sent: number[] }
type Row = { [k: string]: SqlStorageValue; id: number; member_id: number; name: string; role: string; body: string; created_at: string; deleted: number };

/** "Maria Decada" → "Maria D." so full surnames aren't shown to every member. */
export function chatName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Member";
  return parts.length === 1 ? parts[0] : `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}

async function chatUser(env: Env, request: Request, room: (typeof ROOMS)[number]): Promise<ChatUser> {
  const m = await requireMember(env, request);
  const coach = await env.DB.prepare("SELECT name FROM coaches WHERE email = ?1 AND active = 1").bind(m.email).first<{ name: string }>();
  const staff = await teamRole(env, m.email);
  const canModerate = !!coach || staff === "owner" || staff === "manager";
  const role = staff === "owner" || staff === "manager" ? "team" : coach ? "coach" : "member";
  return {
    id: m.id,
    name: coach?.name || chatName(m.name),
    role,
    canModerate,
    canPost: room.postRole === "member" || canModerate,
  };
}

function findRoom(id: string | null) {
  const room = ROOMS.find(r => r.id === id);
  if (!room) throw new HttpError(404, "That chat room doesn't exist.");
  return room;
}

/** GET /api/chat/rooms — the room list, with what this member may do in each. */
export async function listRooms(env: Env, request: Request): Promise<Response> {
  const out = [];
  for (const r of ROOMS) {
    const u = await chatUser(env, request, r);
    out.push({ id: r.id, name: r.name, icon: r.icon, about: r.about, canPost: u.canPost, canModerate: u.canModerate });
  }
  return json({ rooms: out });
}

/** GET /api/chat/ws?room=… (WebSocket upgrade). Handled before the normal router: the 101 response must pass through untouched. */
export async function connect(env: Env, request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return json({ error: "Open this from the Member Hub chat." }, 426);
  // Browsers always send Origin on WebSockets: refuse other sites (stops cross-site WebSocket hijacking).
  if (request.headers.get("origin") !== url.origin) return json({ error: "This request must come from the SkyTeam website." }, 403);
  try {
    const room = findRoom(url.searchParams.get("room"));
    const user = await chatUser(env, request, room);
    const stub = env.CHAT.get(env.CHAT.idFromName(room.id));
    // A fresh request: the only identity the room trusts is the one set here, after the session check.
    return stub.fetch(new Request(`https://chat.internal/${room.id}`, {
      headers: { upgrade: "websocket", "x-chat-user": encodeURIComponent(JSON.stringify(user)) },
    }));
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    throw error;
  }
}

export class ChatRoom extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0
    )`);
  }

  async fetch(request: Request): Promise<Response> {
    const user = JSON.parse(decodeURIComponent(request.headers.get("x-chat-user") || "null")) as ChatUser | null;
    if (!user) return new Response("Missing user", { status: 400 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ ...user, sent: [] } satisfies Attachment);
    server.send(JSON.stringify({ type: "hello", me: { id: user.id, canPost: user.canPost, canModerate: user.canModerate }, messages: this.page() }));
    this.presence();
    return new Response(null, { status: 101, webSocket: client });
  }

  private page(before?: number) {
    const rows = this.sql.exec<Row>(
      before ? "SELECT * FROM messages WHERE id < ? ORDER BY id DESC LIMIT ?" : "SELECT * FROM messages ORDER BY id DESC LIMIT ?",
      ...(before ? [before, PAGE] : [PAGE]),
    ).toArray();
    return rows.reverse().map(r => this.view(r));
  }

  private view(r: Row) {
    return r.deleted
      ? { id: r.id, memberId: r.member_id, name: r.name, role: r.role, at: r.created_at, deleted: true }
      : { id: r.id, memberId: r.member_id, name: r.name, role: r.role, at: r.created_at, body: r.body };
  }

  private broadcast(msg: unknown, except?: WebSocket) {
    const data = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      try { ws.send(data); } catch { /* closing */ }
    }
  }

  /** Number of different members connected (one person with two tabs counts once). */
  private presence(leaving?: WebSocket) {
    const ids = new Set<number>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === leaving) continue;
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a) ids.add(a.id);
    }
    this.broadcast({ type: "presence", online: ids.size }, leaving);
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const me = ws.deserializeAttachment() as Attachment;
    const fail = (error: string) => ws.send(JSON.stringify({ type: "error", error }));
    let msg: Record<string, unknown>;
    try { msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)); } catch { return fail("That message couldn't be read."); }

    if (msg.type === "older") {
      const before = Number(msg.before);
      if (!Number.isInteger(before) || before < 1) return;
      return ws.send(JSON.stringify({ type: "older", messages: this.page(before) }));
    }

    if (msg.type === "send") {
      if (!me.canPost) return fail("Only coaches and the SkyTeam team post in this room.");
      const body = typeof msg.body === "string" ? msg.body.replace(/\r\n/g, "\n").trim() : "";
      if (!body) return;
      if (body.length > MAX_LEN) return fail(`Messages can be up to ${MAX_LEN} characters.`);
      const now = Date.now();
      me.sent = me.sent.filter(t => now - t < BURST_MS);
      if (me.sent.length >= BURST) return fail("Slow down a little: wait a few seconds before sending again.");
      me.sent.push(now);
      ws.serializeAttachment(me);
      const at = new Date(now).toISOString();
      const row = this.sql.exec<Row>(
        "INSERT INTO messages (member_id, name, role, body, created_at) VALUES (?, ?, ?, ?, ?) RETURNING *",
        me.id, me.name, me.role, body, at,
      ).one();
      return this.broadcast({ type: "message", message: this.view(row), clientId: typeof msg.clientId === "string" ? msg.clientId.slice(0, 40) : undefined });
    }

    if (msg.type === "delete") {
      const id = Number(msg.id);
      const row = this.sql.exec<Row>("SELECT * FROM messages WHERE id = ?", id).toArray()[0];
      if (!row || row.deleted) return;
      if (row.member_id !== me.id && !me.canModerate) return fail("You can only delete your own messages.");
      this.sql.exec("UPDATE messages SET deleted = 1, body = '' WHERE id = ?", id);
      return this.broadcast({ type: "deleted", id });
    }
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye"); } catch { /* already closed */ }
    this.presence(ws);
  }

  async webSocketError(ws: WebSocket) {
    this.presence(ws);
  }
}

export type { RoomId };
