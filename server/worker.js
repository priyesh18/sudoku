// Live race relay: one Durable Object per room code holds the players' WebSockets and referees the race.
import { DurableObject } from "cloudflare:workers";
import { reduce, view } from "./room.js";

// Only the sudoku site (and local dev) may use this Worker's free quota.
const ORIGIN = /^(https:\/\/priyesh18\.github\.io|https:\/\/games\.priyeshpatel\.me|http:\/\/localhost(:\d+)?)$/;

export default {
  fetch(req, env) {
    const code = new URL(req.url).pathname.match(/^\/room\/([A-Z0-9]{4,12})$/)?.[1];
    if (!code || req.headers.get("Upgrade") !== "websocket") return new Response("Not found", { status: 404 });
    if (!ORIGIN.test(req.headers.get("Origin") ?? "")) return new Response("Forbidden", { status: 403 });
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
  },
};

export class Room extends DurableObject {
  fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server); // hibernation API: idle rooms cost nothing
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, data) {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg?.type === "join" && typeof msg.id === "string") ws.serializeAttachment({ id: msg.id });
    const id = ws.deserializeAttachment()?.id;
    if (id) await this.apply(id, msg, ws);
  }

  async webSocketClose(ws) {
    const id = ws.deserializeAttachment()?.id;
    // A phone that reconnected already has a newer socket; only mark it gone when none is left.
    const others = this.ctx.getWebSockets().some((w) => w !== ws && w.deserializeAttachment()?.id === id);
    if (id && !others) await this.apply(id, { type: "leave" });
  }

  webSocketError(ws) { return this.webSocketClose(ws); }

  async apply(id, msg, ws) {
    const room = (await this.ctx.storage.get("room")) ?? {};
    const error = reduce(room, id, msg, Date.now());
    if (error) return ws?.send(JSON.stringify({ error }));
    await this.ctx.storage.put("room", room);
    const state = JSON.stringify(view(room, Date.now()));
    for (const w of this.ctx.getWebSockets()) try { w.send(state); } catch {}
  }
}
