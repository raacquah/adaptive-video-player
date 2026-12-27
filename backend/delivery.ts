import type { IncomingMessage, ServerResponse } from "node:http";
import { BandwidthBudget } from "./bandwidth.js";
import { serveMedia } from "./media.js";

const idleMs = 30 * 60 * 1000;
const maxSessions = 256;
const sessionRoute = /^\/delivery\/([a-f0-9]{32})(\/cap|\/(0|[1-9]\d{2,3})(\/media\/test\/[^?]+))$/;

function validLimit(kbps: number): boolean {
  return kbps === 0 || (kbps >= 500 && kbps <= 5000);
}

type Session = {
  budget: BandwidthBudget;
  abort: AbortController;
  transfers: number;
  touched: number;
};

export function createDelivery(root: string, now = Date.now) {
  const sessions = new Map<string, Session>();

  function getSession(id: string, initialKbps = 0): Session | undefined {
    const time = now();
    for (const [key, session] of sessions) {
      if (session.transfers === 0 && time - session.touched >= idleMs) sessions.delete(key);
    }
    let session = sessions.get(id);
    if (!session && sessions.size < maxSessions) {
      session = { budget: new BandwidthBudget(), abort: new AbortController(), transfers: 0, touched: time };
      session.budget.setLimit(initialKbps);
      sessions.set(id, session);
    }
    if (session) session.touched = time;
    return session;
  }

  function respond(response: ServerResponse, status: number, allow?: string): void {
    response.writeHead(status, {
      "Cache-Control": "no-store",
      ...(allow ? { Allow: allow } : {}),
    });
    response.end();
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
    const target = request.url ?? "";
    const path = target.split("?", 1)[0] ?? "";
    if (!path.startsWith("/delivery/")) return false;
    const query = target.slice(path.length + 1);
    const match = sessionRoute.exec(path);
    if (!match || match[0] !== path) {
      respond(response, 404);
      return true;
    }
    const id = match[1]!;
    const route = match[2]!;

    if (route === "/cap") {
      if (request.method === "DELETE") {
        sessions.get(id)?.abort.abort();
        sessions.delete(id);
        respond(response, 204);
        return true;
      }
      if (request.method !== "PUT") {
        respond(response, 405, "PUT, DELETE");
        return true;
      }
      const value = /^kbps=(0|[1-9]\d{2,3})$/.exec(query)?.[1];
      const kbps = Number(value);
      if (!value || !validLimit(kbps)) {
        respond(response, 400);
        return true;
      }
      const session = getSession(id);
      session?.budget.setLimit(kbps);
      respond(response, session ? 204 : 503);
      return true;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      respond(response, 405, "GET, HEAD");
      return true;
    }
    const initialKbps = Number(match[3]);
    if (!validLimit(initialKbps)) {
      respond(response, 400);
      return true;
    }
    const session = getSession(id, initialKbps);
    if (!session) {
      respond(response, 503);
      return true;
    }
    session.transfers++;
    try {
      await serveMedia(request, response, root, {
        pathname: match[4]!,
        budget: session.budget,
        signal: session.abort.signal,
      });
    } finally {
      session.transfers--;
      session.touched = now();
    }
    return true;
  }

  function close(): void {
    for (const session of sessions.values()) session.abort.abort();
    sessions.clear();
  }

  function counts(): { retainedSessions: number; activeTransfers: number } {
    let activeTransfers = 0;
    for (const session of sessions.values()) activeTransfers += session.transfers;
    return { retainedSessions: sessions.size, activeTransfers };
  }

  return { handle, close, counts };
}
