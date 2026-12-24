import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createDelivery } from "../backend/delivery.ts";

test("delivery shares a limit, isolates sessions, updates active transfers and expires idle limits", { timeout: 10_000 }, async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), "abr-delivery-"));
  const data = Buffer.alloc(512 * 1024, 42);
  await writeFile(join(root, "segment.m4s"), data);
  let now = 0;
  const delivery = createDelivery(root, () => now);
  const server = createServer(async (request, response) => {
    if (!await delivery.handle(request, response)) response.writeHead(404).end();
  }).listen(0, "127.0.0.1");
  t.after(async () => {
    delivery.close();
    server.closeAllConnections();
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/delivery/`;
  const session = base + "a".repeat(32);
  const other = base + "b".repeat(32);
  const setCap = (path: string, kbps: number) => fetch(`${path}/cap?kbps=${kbps}`, { method: "PUT" });
  const segment = (path: string, init?: RequestInit, initialKbps = 0) => fetch(`${path}/${initialKbps}/media/test/segment.m4s`, init);
  const partial = async (path: string, initialKbps = 0) => {
    const response = await segment(path, { headers: { Range: "bytes=0-65535" } }, initialKbps);
    assert.equal(response.status, 206);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), data.subarray(0, 65536));
    return performance.now();
  };

  assert.equal((await fetch(`${session}/cap`)).status, 405);
  assert.equal((await setCap(session, 499)).status, 400);
  assert.equal((await setCap(session, 1000)).status, 204);
  const start = performance.now();
  const [first, second, independent] = await Promise.all([partial(session), partial(session), partial(other, 1000)]);
  assert(Math.max(first, second) - start >= 900, "Both requests must share the same 1 Mbps budget");
  assert(Math.abs(first - second) < 425, "Both requests make progress while sharing the budget");
  assert(Math.max(first, second) - independent >= 250, "The other session has a separate budget");
  assert(independent - start >= 425, "The initial session limit applies to the first request");

  assert.equal((await setCap(session, 500)).status, 204);
  const ongoing = await segment(session);
  const reader = ongoing.body!.getReader();
  const { value, done } = await reader.read();
  assert.equal(done, false);
  assert(value?.length);
  const resumed = performance.now();
  assert.equal((await setCap(session, 0)).status, 204);
  let total = value.length;
  for (;;) {
    const result = await reader.read();
    if (result.done) break;
    total += result.value.length;
  }
  assert.equal(total, data.length);
  assert(performance.now() - resumed < 1500, "Auto releases an in-flight request without restarting it");

  // A disconnect removes queued work, so these smaller requests remain serviceable.
  assert.equal((await setCap(session, 500)).status, 204);
  const disconnect = new AbortController();
  const cancelled = await segment(session, { signal: disconnect.signal });
  const cancelledReader = cancelled.body!.getReader();
  await cancelledReader.read();
  disconnect.abort();
  await assert.rejects(cancelledReader.read(), { name: "AbortError" });
  assert.equal((await setCap(session, 1000)).status, 204);
  await partial(session);

  const deleted = await segment(session);
  assert.equal((await fetch(`${session}/cap`, { method: "DELETE" })).status, 204);
  await assert.rejects(deleted.arrayBuffer());

  assert.equal((await setCap(other, 500)).status, 204);
  now += 31 * 60 * 1000;
  const expiredAt = performance.now();
  assert.deepEqual(Buffer.from(await (await segment(other)).arrayBuffer()), data);
  assert(performance.now() - expiredAt < 1500, "An expired idle limit returns to Auto");
});
