import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import { createDelivery } from "./delivery.js";
import { createFeedbackHandler, FeedbackStore } from "./feedback.js";
import { serveMedia } from "./media.js";

const portValue = process.env.PORT ?? "3000";
const port = Number(portValue);
const host = process.env.HOST ?? "0.0.0.0";
const publicHost = process.env.AVP_PUBLIC_HOST === "1";
const maxMediaRequests = 32;
const mediaDeadlineMs = 30_000;
let activeMediaRequests = 0;
const downloadTestBytes = 4 * 1024 * 1024;
let downloadTestData: Buffer | undefined;
let activeDownloadTests = 0;
let downloadTestStarts: number[] = [];

if (!/^\d+$/.test(portValue) || !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a whole number between 1 and 65535.");
}

// Both development and production run dist/backend/server.js.
const frontendDirectory = new URL("../../frontend/", import.meta.url);
const mediaRoot = fileURLToPath(new URL("../../media/test", import.meta.url));
const delivery = createDelivery(mediaRoot);
export const getDeliveryCounts = delivery.counts;
const feedbackStorePath = process.env.AVP_FEEDBACK_FILE
  ?? fileURLToPath(new URL("../../.local-data/feedback.jsonl", import.meta.url));
const feedbackStore = new FeedbackStore(feedbackStorePath);
const handleFeedback = createFeedbackHandler(feedbackStore);
void feedbackStore.pruneExpired().catch((error: unknown) => {
  console.error("Unable to prune expired feedback submissions:", error);
});
const feedbackCleanupTimer = setInterval(() => {
  void feedbackStore.pruneExpired().catch((error: unknown) => {
    console.error("Unable to prune expired feedback submissions:", error);
  });
}, 24 * 60 * 60 * 1000).unref();
const browserScriptsDirectory = new URL("../frontend/", import.meta.url);

// Only these public files are served. Repository files are never request paths.
const pages = new Map([
  ["/", { file: new URL("index.html", frontendDirectory), contentType: "text/html; charset=utf-8" }],
  ["/feedback", { file: new URL("feedback.html", frontendDirectory), contentType: "text/html; charset=utf-8" }],
  ["/styles.css", { file: new URL("styles.css", frontendDirectory), contentType: "text/css; charset=utf-8" }],
  ["/video-catalog.json", { file: new URL("video-catalog.json", frontendDirectory), contentType: "application/json; charset=utf-8" }],
  ...["forest-rock", "windy-leaves", "metro-night", "suburb-train", "synthetic-experiment", "synthetic-motion", "synthetic-audio"].map((id) => [
    `/posters/${id}.jpg`,
    { file: new URL(`posters/${id}.jpg`, frontendDirectory), contentType: "image/jpeg" },
  ] as const),
  ["/vendor/hls.min.js", { file: new URL("../../node_modules/hls.js/dist/hls.min.js", import.meta.url), contentType: "text/javascript; charset=utf-8" }],
  ...["app", "feedback", "video-details", "theme", "player-controls", "fullscreen", "playback", "playback-measurements", "delivery-controls", "network-experiment", "session-measurements", "network-test", "download-test", "tour", "diagnostics", "history", "history-store", "history-export"].map((name) => [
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

function serveDownloadTest(response: ServerResponse, headOnly: boolean): void {
  if (!headOnly) {
    const now = performance.now();
    downloadTestStarts = downloadTestStarts.filter((start) => now - start < 60_000);
    if (activeDownloadTests >= 2 || downloadTestStarts.length >= 6) {
      response.setHeader("Retry-After", "60");
      send(response, 429, "text/plain; charset=utf-8", "Download test is busy\n", false);
      return;
    }
    downloadTestStarts.push(now);
    activeDownloadTests++;
    const deadline = setTimeout(() => response.destroy(), 10_000).unref();
    response.once("close", () => {
      clearTimeout(deadline);
      activeDownloadTests--;
    });
  }
  downloadTestData ??= randomBytes(downloadTestBytes);
  send(response, 200, "application/octet-stream", downloadTestData, headOnly);
}

async function handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (await delivery.handle(request, response)) return;
  const headOnly = request.method === "HEAD";

  if (request.method === "POST") {
    let pathname: string;
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      send(response, 400, "text/plain; charset=utf-8", "Bad request\n", false);
      return;
    }
    if (pathname === "/feedback") {
      await handleFeedback(request, response);
      return;
    }
  }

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
  if (pathname === "/download-test") {
    serveDownloadTest(response, headOnly);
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
}

function isMediaRequest(request: IncomingMessage): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const path = (request.url ?? "").split("?", 1)[0] ?? "";
  return path.startsWith("/media/test/")
    || (path.startsWith("/delivery/") && path.includes("/media/test/"));
}

const server = createServer(publicHost ? {
  headersTimeout: 10_000,
  requestTimeout: 15_000,
  connectionsCheckingInterval: 5_000,
} : {}, async (request, response) => {
  if (!publicHost || !isMediaRequest(request)) {
    await handleRequest(request, response);
    return;
  }

  if (activeMediaRequests >= maxMediaRequests) {
    response.setHeader("Retry-After", "1");
    send(response, 503, "text/plain; charset=utf-8", "Media server is busy\n", request.method === "HEAD");
    return;
  }

  activeMediaRequests++;
  const deadline = setTimeout(() => response.destroy(), mediaDeadlineMs).unref();
  try {
    await handleRequest(request, response);
  } finally {
    clearTimeout(deadline);
    activeMediaRequests--;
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
  clearInterval(feedbackCleanupTimer);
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
