import assert from "node:assert/strict";
import test from "node:test";
import type { TestContext } from "node:test";
import type Hls from "hls.js";
import { Window } from "happy-dom";
import { setupPlayback } from "../frontend/src/playback.ts";

const first = "/media/test/first/master.m3u8";
const second = "/media/test/second/master.m3u8";

function player(t: TestContext) {
  const window = new Window({ url: "http://localhost" });
  t.after(() => window.happyDOM.abort());
  const video = window.document.createElement("video") as unknown as HTMLVideoElement;
  const play = window.document.createElement("button") as unknown as HTMLButtonElement;
  const placeholder = window.document.createElement("div") as unknown as HTMLElement;
  const status = window.document.createElement("p") as unknown as HTMLElement;
  const events: string[] = [];
  const attempts: Array<ReturnType<typeof Promise.withResolvers<void>>> = [];
  const engines: FakeHls[] = [];
  class FakeHls {
    static Events = { ERROR: "hlsError" };
    static isSupported = () => true;
    onError?: (event: string, data: { fatal: boolean }) => void;

    constructor() { engines.push(this); }
    on(_event: string, listener: FakeHls["onError"]) { this.onError = listener; }
    loadSource(source: string) { events.push(source); }
    attachMedia() { events.push("attach"); }
    destroy() { events.push("destroy"); }
    emitError(fatal: boolean) { this.onError?.("hlsError", { fatal }); }
  }
  video.play = () => {
    const attempt = Promise.withResolvers<void>();
    attempts.push(attempt);
    return attempt.promise;
  };
  video.pause = () => { events.push("pause"); };
  video.load = () => { events.push("load"); };
  return { video, play, placeholder, status, events, attempts, engines, FakeHls,
    setup: (hls?: typeof Hls) => setupPlayback(video, play, placeholder, status, hls) };
}

test("selection defers loading, repeated Play shares an attempt, and switching cancels stale callbacks", async (t) => {
  const p = player(t);
  const playback = p.setup(p.FakeHls as unknown as typeof Hls);
  playback.select(first);
  assert.equal(p.video.getAttribute("src"), null);
  assert.deepEqual(p.events, []);
  p.play.click();
  p.play.click();
  assert.deepEqual(p.events, [first, "attach"]);
  assert.equal(p.attempts.length, 1);

  playback.select(second);
  assert.deepEqual(p.events, [first, "attach", "pause", "destroy", "load"]);
  assert.equal(p.video.controls, false);
  assert.equal(p.placeholder.hidden, false);
  assert.equal(p.status.textContent, "Ready to play");
  p.play.click();
  p.engines[0].emitError(true);
  p.attempts[0].resolve();
  await Promise.resolve();
  assert.equal(p.placeholder.hidden, false);
  assert.equal(p.status.textContent, "Loading video…");
  assert.deepEqual(p.events.slice(-2), [second, "attach"]);

  p.attempts[1].resolve();
  await Promise.resolve();
  assert.equal(p.placeholder.hidden, true);
  assert.equal(p.video.controls, true);
  p.engines[1].emitError(false);
  assert.equal(p.video.controls, true);
  p.engines[1].emitError(true);
  assert.deepEqual(p.events.slice(-3), ["pause", "destroy", "load"]);
  assert.equal(p.placeholder.hidden, false);
  assert.match(p.status.textContent!, /Could not load/);
});

test("invalid, empty and unsupported sources do not start a session", (t) => {
  const p = player(t);
  const playback = p.setup();
  for (const [source, message] of [
    [null, /No video loaded/],
    ["https://example.org/master.m3u8", /invalid playlist/],
    ["/media/test/../outside.m3u8", /invalid playlist/],
    [first, /unavailable/],
  ] as const) {
    playback.select(source);
    p.play.click();
    assert.match(p.status.textContent!, message);
  }
  assert.deepEqual(p.events, []);
  assert.equal(p.attempts.length, 0);
  assert.equal(p.video.getAttribute("src"), null);
});

test("native playback retries a blocked play without replacing the source, then detaches on selection", async (t) => {
  const p = player(t);
  p.video.canPlayType = () => "maybe";
  const playback = p.setup();
  playback.select(first);
  p.play.click();
  assert.equal(p.video.getAttribute("src"), first);
  p.attempts[0].reject(new DOMException("Blocked", "NotAllowedError"));
  await Promise.resolve();
  assert.match(p.status.textContent!, /was blocked/);
  p.play.click();
  assert.equal(p.video.getAttribute("src"), first);
  playback.select(null);
  p.attempts[1].reject(new Error("Obsolete"));
  await Promise.resolve();
  assert.equal(p.video.getAttribute("src"), null);
  assert.deepEqual(p.events, ["pause", "load"]);
  assert.equal(p.status.textContent, "No video loaded");
});
