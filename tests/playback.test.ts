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
  const bufferingIndicator = window.document.createElement("div") as unknown as HTMLElement;
  let paused = true;
  Object.defineProperty(video, "paused", { configurable: true, get: () => paused });
  const events: string[] = [];
  const attempts: Array<ReturnType<typeof Promise.withResolvers<void>>> = [];
  const engines: FakeHls[] = [];
  class FakeHls {
    static Events = {
      ERROR: "hlsError", FRAG_LOADED: "loaded", FRAG_BUFFERED: "buffered",
      MANIFEST_PARSED: "parsed", LEVEL_SWITCHING: "switching",
    };
    static isSupported = () => true;
    listeners = new Map<string, (event: string, data: unknown) => void>();

    startLevel = -1;
    loadLevel = -1;
    constructor(readonly config?: Partial<Hls["config"]>) { engines.push(this); }
    on(event: string, listener: (event: string, data: unknown) => void) { this.listeners.set(event, listener); }
    loadSource(source: string) { events.push(source); }
    attachMedia() { events.push("attach"); }
    startLoad() { events.push("start-load"); }
    destroy() { events.push("destroy"); }
    emit(event: string, data?: unknown) { this.listeners.get(event)?.(event, data); }
    emitError(fatal: boolean) { this.emit("hlsError", { fatal }); }
  }
  video.play = () => {
    paused = false;
    const attempt = Promise.withResolvers<void>();
    attempts.push(attempt);
    return attempt.promise;
  };
  video.pause = () => { paused = true; events.push("pause"); };
  video.load = () => { events.push("load"); };
  return { video, play, placeholder, status, bufferingIndicator, events, attempts, engines, FakeHls,
    setup: (hls?: typeof Hls, metrics?: Parameters<typeof setupPlayback>[6]) =>
      setupPlayback(video, play, placeholder, status, hls, undefined, metrics, bufferingIndicator) };
}

test("selection defers loading, repeated Play shares an attempt, and switching cancels stale callbacks", async (t) => {
  const p = player(t);
  const playback = p.setup(p.FakeHls as unknown as typeof Hls);
  playback.select(first);
  assert.equal(p.video.getAttribute("src"), null);
  assert.equal(p.placeholder.dataset.state, "idle");
  assert.deepEqual(p.events, []);
  p.play.click();
  p.play.click();
  assert.equal(p.placeholder.dataset.state, "loading");
  assert.deepEqual(p.events, [first, "attach"]);
  assert.equal(p.attempts.length, 1);

  playback.select(second);
  assert.deepEqual(p.events, [first, "attach", "pause", "destroy", "load"]);
  assert.equal(p.video.controls, false);
  assert.equal(p.placeholder.hidden, false);
  assert.equal(p.placeholder.dataset.state, "idle");
  assert.equal(p.status.textContent, "Ready to play");
  p.play.click();
  assert.equal(p.placeholder.dataset.state, "loading");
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
  assert.equal(p.placeholder.dataset.state, "idle");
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

test("mid-play buffering indicator appears while waiting and clears when playback resumes or stops", async (t) => {
  const p = player(t);
  const playback = p.setup(p.FakeHls as unknown as typeof Hls);
  playback.select(first);
  p.play.click();
  p.video.dispatchEvent(new p.video.ownerDocument.defaultView!.Event("waiting"));
  assert.equal(p.bufferingIndicator.hidden, true);

  p.attempts[0].resolve();
  await Promise.resolve();
  assert.equal(p.placeholder.hidden, true);
  assert.equal(p.bufferingIndicator.hidden, false);

  p.video.dispatchEvent(new p.video.ownerDocument.defaultView!.Event("playing"));
  assert.equal(p.bufferingIndicator.hidden, true);
  p.video.dispatchEvent(new p.video.ownerDocument.defaultView!.Event("waiting"));
  assert.equal(p.bufferingIndicator.hidden, false);
  p.video.dispatchEvent(new p.video.ownerDocument.defaultView!.Event("pause"));
  assert.equal(p.bufferingIndicator.hidden, true);

  p.video.dispatchEvent(new p.video.ownerDocument.defaultView!.Event("waiting"));
  assert.equal(p.bufferingIndicator.hidden, false);
  playback.select(second);
  assert.equal(p.bufferingIndicator.hidden, true);
});

test("only current completed main video segments reach the live measurements", (t) => {
  const p = player(t);
  const readings: number[][] = [];
  const actions: string[] = [];
  const playback = p.setup(p.FakeHls as unknown as typeof Hls, {
    start: (native) => actions.push(native ? "native" : "hls.js"),
    reset: () => actions.push("reset"),
    refresh: () => actions.push("refresh"),
    observe: () => {},
    recordSegment: (bytes, elapsedMs) => readings.push([bytes, elapsedMs]),
  });
  const data = (type = "main", sn: number | string = 1, aborted = false) =>
    ({ frag: { type, sn, stats: { aborted, loaded: 50_000, loading: { start: 100, end: 500 } } }, part: null });
  playback.select(first);
  p.play.click();
  p.engines[0].emit("loaded", data("audio"));
  p.engines[0].emit("loaded", data("main", "initSegment"));
  p.engines[0].emit("loaded", data("main", 1, true));
  p.engines[0].emit("loaded", { ...data(), part: {} });
  p.engines[0].emit("loaded", data());
  p.engines[0].emit("buffered");
  assert.deepEqual(readings, [[50_000, 400]]);
  assert.deepEqual(actions, ["hls.js", "refresh"]);

  playback.select(second);
  p.play.click();
  p.engines[0].emit("loaded", data());
  p.engines[0].emit("buffered");
  assert.deepEqual(readings, [[50_000, 400]]);
  assert.deepEqual(actions, ["hls.js", "refresh", "reset", "hls.js"]);
  playback.select(null);
});

test("Restart destroys the previous playback and immediately opens a fresh delivery session", (t) => {
  const p = player(t);
  const opened: string[] = [];
  let closed = 0;
  const playback = setupPlayback(p.video, p.play, p.placeholder, p.status,
    p.FakeHls as unknown as typeof Hls, {
      select: () => {},
      open: (source, limit) => {
        const scoped = `/delivery/${opened.length}/${limit ?? 0}${source}`;
        opened.push(scoped);
        return scoped;
      },
      close: () => { closed++; },
    }, undefined, p.bufferingIndicator);
  playback.select(first);
  assert.equal(opened.length, 0);
  p.play.click();
  const initial = opened[0];
  const signal = playback.restart(5000);
  assert(signal && !signal.aborted);
  assert.equal(opened.length, 2);
  assert.notEqual(opened[1], initial);
  assert.match(opened[1], /\/5000\//);
  assert.deepEqual(p.events, [initial, "attach", "pause", "destroy", "load", opened[1], "attach"]);
  assert.equal(closed, 1);
  playback.stop();
  assert.equal(signal.aborted, true);
});

test("fixed experiment selects its rendition before media loading and fails if the engine switches", (t) => {
  const p = player(t);
  const playback = p.setup(p.FakeHls as unknown as typeof Hls);
  playback.select(first);
  assert.equal(playback.supportsFixedRendition(), true);
  const lifetime = playback.restart(5000, 720);
  assert.ok(lifetime);
  const engine = p.engines[0]!;
  assert.equal(engine.config?.autoStartLoad, false);
  assert.equal(engine.config?.preserveManualLevelOnError, true);
  assert.ok(!p.events.includes("start-load"));
  engine.emit("parsed", { levels: [{ height: 360 }, { height: 720 }] });
  assert.equal(engine.startLevel, 1);
  assert.equal(engine.loadLevel, 1);
  assert.equal(p.events.at(-1), "start-load");
  engine.emit("switching", { height: 360 });
  assert.equal(lifetime.reason, "playback-error");
  assert.equal(p.video.getAttribute("src"), null);

  const unavailable = playback.restart(5000, 720);
  p.engines[1]!.emit("parsed", { levels: [{ height: 360 }] });
  assert.equal(unavailable?.reason, "playback-error");
  assert.match(p.status.textContent ?? "", /does not have a 720p rendition/);
});
