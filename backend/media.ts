import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { deliveryChunkSize } from "./bandwidth.js";
import type { BandwidthBudget } from "./bandwidth.js";

const mediaPrefix = "/media/test/";
const mediaPath = /^([a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(m3u8|mp4|m4s)$/;
const types = new Map([
  ["m3u8", "application/vnd.apple.mpegurl"],
  ["mp4", "video/mp4"],
  ["m4s", "video/iso.segment"],
]);

function byteRange(header: string | undefined, size: number) {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || !(match[1] || match[2])) return undefined;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start > end) return null;
  return { start, end };
}

export async function serveMedia(
  request: IncomingMessage,
  response: ServerResponse,
  root: string,
  delivery?: { pathname: string; budget: BandwidthBudget; signal: AbortSignal },
): Promise<boolean> {
  // Match the raw path before URL normalization can collapse dot segments.
  const pathname = delivery?.pathname ?? request.url?.split("?", 1)[0] ?? "";
  if (!pathname.startsWith(mediaPrefix)) return false;

  const headOnly = request.method === "HEAD";
  function notFound(): boolean {
    const body = "Not found\n";
    response.writeHead(404, {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(headOnly ? undefined : body);
    return true;
  }

  const relative = pathname.slice(mediaPrefix.length);
  const match = mediaPath.exec(relative);
  const contentType = match && types.get(match[2] ?? "");
  if (!contentType) return notFound();

  let file: FileHandle | undefined;
  try {
    const path = join(root, relative);
    // The owner-managed media tree must contain real directories and files.
    if (await realpath(path) !== path) return notFound();
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat();
    if (!info.isFile()) return notFound();
    if (response.destroyed) return true;
    if (delivery?.signal.aborted) {
      response.destroy();
      return true;
    }
    const range = headOnly || request.headers["if-range"] ? undefined : byteRange(request.headers.range, info.size);
    const headers = {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
    };
    if (range === null) {
      response.writeHead(416, { ...headers, "Content-Range": `bytes */${info.size}`, "Content-Length": 0 });
      response.end();
      return true;
    }
    const length = range ? range.end - range.start + 1 : info.size;
    const rangeHeaders = range ? { "Content-Range": `bytes ${range.start}-${range.end}/${info.size}` } : {};
    response.writeHead(range ? 206 : 200, { ...headers, ...rangeHeaders, "Content-Length": length });

    if (headOnly || length === 0) response.end();
    else {
      const stream = file.createReadStream({ ...range, highWaterMark: 64 * 1024 });
      // Pipeline propagates backpressure and destroys the reader on disconnect.
      if (delivery) {
        const disconnected = new AbortController();
        const onClose = () => disconnected.abort();
        const signal = AbortSignal.any([delivery.signal, disconnected.signal]);
        response.once("close", onClose);
        try {
          await pipeline(stream, async function* (source) {
            for await (const value of source) {
              const data = value as Buffer;
              for (let offset = 0; offset < data.length; offset += deliveryChunkSize) {
                const chunk = data.subarray(offset, offset + deliveryChunkSize);
                await delivery.budget.take(chunk.length, signal);
                yield chunk;
              }
            }
          }, response, { signal });
        } finally {
          response.removeListener("close", onClose);
        }
      } else {
        await pipeline(stream, response);
      }
    }
  } catch (error) {
    if (response.destroyed) return true;
    if (response.headersSent) response.destroy();
    else {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP") return notFound();
      console.error("Unable to serve a media file:", error);
      response.writeHead(500, { "Content-Length": 0, "Cache-Control": "no-store" });
      response.end();
    }
  } finally {
    await file?.close();
  }
  return true;
}
