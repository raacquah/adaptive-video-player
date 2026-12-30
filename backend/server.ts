import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { createDelivery } from "./delivery.js";
import { serveMedia } from "./media.js";

const portValue = process.env.PORT ?? "3000";
const port = Number(portValue);
const host = process.env.HOST ?? "0.0.0.0";

if (!/^\d+$/.test(portValue) || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a whole number between 1 and 65535.");
}

// Both development and production run dist/backend/server.js.
const frontendDirectory = new URL("../../frontend/", import.meta.url);
const mediaRoot = fileURLToPath(new URL("../../media/test", import.meta.url));
const delivery = createDelivery(mediaRoot);
export const getDeliveryCounts = delivery.counts;
const browserScriptsDirectory = new URL("../frontend/", import.meta.url);

// Only these public files are served. Repository files are never request paths.
const pages = new Map([
  ["/", { file: new URL("index.html", frontendDirectory), contentType: "text/html; charset=utf-8" }],
  ["/styles.css", { file: new URL("styles.css", frontendDirectory), contentType: "text/css; charset=utf-8" }],
  ["/video-catalog.json", { file: new URL("video-catalog.json", frontendDirectory), contentType: "application/json; charset=utf-8" }],
  ["/vendor/hls.min.js", { file: new URL("../../node_modules/hls.js/dist/hls.min.js", import.meta.url), contentType: "text/javascript; charset=utf-8" }],
  ...["app", "video-details", "theme", "player-controls", "fullscreen", "playback", "playback-measurements", "delivery-controls", "network-experiment", "session-measurements", "network-test", "diagnostics", "history", "history-store", "history-export"].map((name) => [
    `/scripts/${name}.js`,
    { file: new URL(`${name}.js`, browserScriptsDirectory), contentType: "text/javascript; charset=utf-8" },
  ] as const),
]);

function send(
  response: ServerResponse,
  status: number,
  contentType: string,
  body: string | Buffer,
  headOnly: boolean,
): void {
  response.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(headOnly ? undefined : body);
}

const server = createServer(async (request, response) => {
  if (await delivery.handle(request, response)) return;
  const headOnly = request.method === "HEAD";

  if (request.method !== "GET" && !headOnly) {
    response.setHeader("Allow", "GET, HEAD");
    send(response, 405, "text/plain; charset=utf-8", "Method not allowed\n", false);
    return;
  }

  if (await serveMedia(request, response, mediaRoot)) return;

  let pathname: string;
  try {
    pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  } catch {
    send(response, 400, "text/plain; charset=utf-8", "Bad request\n", headOnly);
    return;
  }

  if (pathname === "/health") {
    send(response, 200, "application/json; charset=utf-8", '{"status":"ok"}\n', headOnly);
    return;
  }

  const page = pages.get(pathname);
  if (!page) {
    send(response, 404, "text/plain; charset=utf-8", "Not found\n", headOnly);
    return;
  }

  try {
    const body = await readFile(page.file);
    send(response, 200, page.contentType, body, headOnly);
  } catch (error) {
    console.error("Unable to serve a public file:", error);
    send(response, 500, "text/plain; charset=utf-8", "Unable to load the page\n", headOnly);
  }
});

server.on("error", (error) => {
  console.error("Server failed:", error.message);
  process.exitCode = 1;
});

server.listen(port, host, () => {
  console.info(`Adaptive video player: http://localhost:${port}`);
  console.info(`Listening on ${host}:${port}`);
});

function shutdown(): void {
  delivery.close();
  server.close((error) => {
    if (error) {
      console.error("Unable to close the server:", error.message);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
