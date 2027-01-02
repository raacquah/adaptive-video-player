import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname } from "node:path";

const maxTitleLength = 120;
const maxDescriptionLength = 5000;
const maxRequestBytes = 24 * 1024;
const maxStoredRecords = 1000;
const maxStoreBytes = 32 * 1024 * 1024;
const maxRequestsPerMinute = 30;
const maxActiveRequests = 4;

export interface FeedbackRecord {
  id: string;
  submittedAt: string;
  title: string;
  description: string;
}

export class FeedbackStoreFullError extends Error {
  constructor() {
    super("Feedback storage has reached its limit.");
    this.name = "FeedbackStoreFullError";
  }
}

class FeedbackRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "FeedbackRequestError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFeedbackRecord(value: unknown): value is FeedbackRecord {
  return isRecord(value)
    && typeof value.id === "string"
    && typeof value.submittedAt === "string"
    && Number.isFinite(Date.parse(value.submittedAt))
    && typeof value.title === "string"
    && value.title.length > 0
    && value.title.length <= maxTitleLength
    && typeof value.description === "string"
    && value.description.length > 0
    && value.description.length <= maxDescriptionLength;
}

function retentionCutoff(now: Date): number {
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 2);
  return cutoff.getTime();
}

export class FeedbackStore {
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  pruneExpired(now = new Date()): Promise<void> {
    return this.serialize(async () => {
      const records = await this.readRecords();
      const cutoff = retentionCutoff(now);
      const retained = records.filter((record) => Date.parse(record.submittedAt) > cutoff);
      if (retained.length !== records.length) await this.writeRecords(retained);
    });
  }

  add(title: string, description: string, now = new Date()): Promise<FeedbackRecord> {
    return this.serialize(async () => {
      const cutoff = retentionCutoff(now);
      const retained = (await this.readRecords())
        .filter((record) => Date.parse(record.submittedAt) > cutoff);
      const record: FeedbackRecord = {
        id: randomUUID(),
        submittedAt: now.toISOString(),
        title,
        description,
      };
      const next = [...retained, record];
      const serialized = this.serializeRecords(next);
      if (next.length > maxStoredRecords || Buffer.byteLength(serialized) > maxStoreBytes) {
        throw new FeedbackStoreFullError();
      }
      await this.writeSerialized(serialized);
      return record;
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  private async readRecords(): Promise<FeedbackRecord[]> {
    let content: string;
    try {
      content = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }

    return content.split("\n").filter(Boolean).map((line, index) => {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch (error) {
        throw new Error(`Feedback storage has invalid JSON on line ${index + 1}.`, { cause: error });
      }
      if (!isFeedbackRecord(value)) {
        throw new Error(`Feedback storage has an invalid record on line ${index + 1}.`);
      }
      return value;
    });
  }

  private serializeRecords(records: FeedbackRecord[]): string {
    return records.length ? `${records.map((record) => JSON.stringify(record)).join("\n")}\n` : "";
  }

  private async writeRecords(records: FeedbackRecord[]): Promise<void> {
    await this.writeSerialized(this.serializeRecords(records));
  }

  private async writeSerialized(content: string): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const temporaryPath = `${this.filePath}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    try {
      await rename(temporaryPath, this.filePath);
    } catch (error) {
      await unlink(temporaryPath).catch((cleanupError: unknown) => {
        console.error("Unable to remove the temporary feedback file:", cleanupError);
      });
      throw error;
    }
  }
}

function readRequestBody(request: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    request.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += data.length;
      if (size > maxRequestBytes) {
        settled = true;
        chunks.length = 0;
        reject(new FeedbackRequestError(413, "Feedback is larger than the 24 KB request limit."));
        return;
      }
      chunks.push(data);
    });
    request.once("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, size));
    });
    request.once("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function parseFeedbackPayload(body: Buffer): { title: string; description: string } {
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    throw new FeedbackRequestError(400, "Submit feedback as valid JSON.");
  }
  if (!isRecord(value)) throw new FeedbackRequestError(400, "Feedback must include a title and description.");

  const title = typeof value.title === "string" ? value.title.trim() : "";
  const description = typeof value.description === "string" ? value.description.trim() : "";
  if (!title) throw new FeedbackRequestError(400, "Add a short title.");
  if (title.length > maxTitleLength) throw new FeedbackRequestError(400, `The title must be ${maxTitleLength} characters or fewer.`);
  if (!description) throw new FeedbackRequestError(400, "Add a description.");
  if (description.length > maxDescriptionLength) throw new FeedbackRequestError(400, `The description must be ${maxDescriptionLength} characters or fewer.`);
  return { title, description };
}

function sendJson(response: ServerResponse, status: number, body: Record<string, string>): void {
  if (response.destroyed) return;
  const content = Buffer.from(JSON.stringify(body));
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": content.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(content);
}

export function createFeedbackHandler(store: FeedbackStore): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  let requestStarts: number[] = [];
  let activeRequests = 0;

  return async (request, response) => {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      sendJson(response, 405, { error: "Method not allowed." });
      return;
    }

    const now = Date.now();
    requestStarts = requestStarts.filter((started) => now - started < 60_000);
    if (activeRequests >= maxActiveRequests || requestStarts.length >= maxRequestsPerMinute) {
      request.resume();
      response.setHeader("Retry-After", "60");
      sendJson(response, 429, { error: "Feedback is temporarily busy. Please try again later." });
      return;
    }
    requestStarts.push(now);
    activeRequests++;

    try {
      const contentType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
      if (contentType !== "application/json") {
        request.resume();
        throw new FeedbackRequestError(415, "Submit feedback as JSON.");
      }
      const contentLength = Number(request.headers["content-length"]);
      if (Number.isFinite(contentLength) && contentLength > maxRequestBytes) {
        request.resume();
        throw new FeedbackRequestError(413, "Feedback is larger than the 24 KB request limit.");
      }

      const { title, description } = parseFeedbackPayload(await readRequestBody(request));
      await store.add(title, description);
      sendJson(response, 201, { status: "received" });
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof FeedbackRequestError) {
        sendJson(response, error.status, { error: error.message });
      } else if (error instanceof FeedbackStoreFullError) {
        sendJson(response, 503, { error: "Feedback storage is full. Please try again later." });
      } else {
        console.error("Unable to process a feedback submission:", error);
        sendJson(response, 500, { error: "Feedback could not be saved. Please try again later." });
      }
    } finally {
      activeRequests--;
    }
  };
}
