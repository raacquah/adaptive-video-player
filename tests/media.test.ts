import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, realpath, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { createServer, get } from "node:http";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { serveMedia } from "../backend/media.ts";

test("media GET, HEAD, ranges, missing/private files, symlink escapes and cancellation", { timeout: 10_000 }, async (t) => {
  const directory = await mkdtemp(join(await realpath(tmpdir()), "abr-http-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, "public");
  await mkdir(root);
  await writeFile(join(root, "master.m3u8"), "#EXTM3U\n");
  await writeFile(join(root, "init.mp4"), "0123456789");
  await writeFile(join(root, "large.m4s"), "");
  await truncate(join(root, "large.m4s"), 64 * 1024 * 1024);
  await writeFile(join(directory, "private.m3u8"), "private");
  await symlink(join(directory, "private.m3u8"), join(root, "link.m3u8"));
  await symlink(directory, join(root, "outside"));

  const cancelled = Promise.withResolvers<boolean>();
  const server = createServer(async (req, res) => {
    if (!await serveMedia(req, res, root)) res.writeHead(404).end();
    if (req.url?.endsWith("/large.m4s")) cancelled.resolve(!res.writableFinished);
  }).listen(0, "127.0.0.1");
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}`;

  const master = await fetch(`${base}/media/test/master.m3u8`);
  assert.equal(master.status, 200);
  assert.equal(master.headers.get("content-type"), "application/vnd.apple.mpegurl");
  assert.equal(master.headers.get("content-length"), "8");
  assert.equal(await master.text(), "#EXTM3U\n");

  const head = await fetch(`${base}/media/test/init.mp4`, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "video/mp4");
  assert.equal(head.headers.get("content-length"), "10");
  assert.equal(await head.text(), "");

  for (const [range, expectedRange, body] of [
    ["bytes=2-4", "bytes 2-4/10", "234"],
    ["bytes=-2", "bytes 8-9/10", "89"],
    ["bytes=7-", "bytes 7-9/10", "789"],
  ]) {
    const partial = await fetch(`${base}/media/test/init.mp4`, { headers: { Range: range } });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get("content-range"), expectedRange);
    assert.equal(partial.headers.get("content-length"), String(body.length));
    assert.equal(await partial.text(), body);
  }
  const unsatisfiable = await fetch(`${base}/media/test/init.mp4`, { headers: { Range: "bytes=100-" } });
  assert.equal(unsatisfiable.status, 416);
  assert.equal(unsatisfiable.headers.get("content-range"), "bytes */10");
  assert.equal(await unsatisfiable.text(), "");

  for (const path of [
    "/media/test/missing.m3u8", "/AGENTS.md", "/.local/agent-context/requirements.md",
    "/media/test/../private.m3u8", "/media/test/%2e%2e/private.m3u8",
    "/media/test/outside/private.m3u8", "/media/test/link.m3u8", "/media/test/package.json",
  ]) {
    // Use the raw path so the client doesn't normalize away traversal components.
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      get({ host: "127.0.0.1", port: address.port, path }, resolve).on("error", reject);
    });
    assert.equal(response.statusCode, 404, path);
    response.resume();
  }

  const slowClient = await new Promise<ReturnType<typeof get>>((resolve, reject) => {
    const client = get(`${base}/media/test/large.m4s`, (response) => {
      assert.equal(response.statusCode, 200);
      assert.equal(response.headers["content-type"], "video/iso.segment");
      response.once("data", () => {
        response.pause();
        resolve(client);
      });
      response.on("error", reject);
    });
    client.on("error", reject);
  });
  // Let the large transfer encounter backpressure before closing the client.
  await delay(100);
  assert.equal(slowClient.destroyed, false);
  slowClient.destroy();
  assert.equal(await cancelled.promise, true);
  assert.equal(await (await fetch(`${base}/media/test/init.mp4`)).text(), "0123456789");
});
