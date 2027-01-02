import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { setupNetworkTest } from "../frontend/src/network-test.ts";
import type { PlaybackObservation } from "../frontend/src/playback-measurements.ts";
import type { ReadSession } from "../frontend/src/session-measurements.ts";

test("uncapped recording keeps native metrics unavailable and cleans up on stops and playback failure", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const window = new Window();
  t.after(() => window.happyDOM.abort());
  const video = window.document.createElement("video") as unknown as HTMLVideoElement;
  Object.defineProperties(video, {
    playbackRate: { value: 1 },
    readyState: { value: 2 },
    currentTime: { value: 2 },
    buffered: { value: { length: 1, start: () => 0, end: () => 7 } },
    seeking: { value: true },
  });
  let reader: ReadSession | undefined;
  let observer: ((sample: PlaybackObservation) => void) | undefined;
  let lifetime = new AbortController();
  let stops = 0;
  let engine: "native" | "hls.js" = "native";
  const progress: (number | null)[] = [];
  const run = setupNetworkTest(video, {
    startNetworkTest() { lifetime = new AbortController(); return lifetime.signal; },
    stop() { stops++; lifetime.abort(); },
  }, {
    engine: () => engine,
    observe(listener) { observer = listener; },
  }, (read) => { reader = read; }, (value) => { progress.push(value); });

  run.start("motion");
  assert.equal(progress[0], 0);
  const initial = reader?.();
  assert.equal(initial?.status, "running");
  assert.equal(initial?.sourceId, "motion");
  assert.equal(initial?.mode, "uncapped");
  assert.equal(initial?.engine, "native");
  assert.deepEqual(initial?.capChanges, [{ atMs: 0, kbps: 0, acknowledgedMs: null }]);
  assert.equal(initial?.deliveredMbps, null);
  assert.equal(initial?.startupMs, null);
  assert.equal(initial?.stallMs, null);
  assert.equal(initial?.segmentTiming, "Unavailable");
  assert.equal(initial?.playheadSamples[0]?.bufferedAhead, 5);
  t.mock.timers.tick(250);
  run.stop();
  const stopped = reader?.();
  assert.equal(stopped?.status, "stopped");
  assert.equal(progress.at(-1), null);
  assert.equal(observer, undefined);
  t.mock.timers.tick(120_000);
  assert.equal(reader?.(), stopped);
  assert.equal(stopped?.playheadSamples.length, 2);
  assert.equal(stops, 1);

  engine = "hls.js";
  run.start("motion");
  observer?.({ kind: "segment", bytes: 250_000, elapsedMs: 1_000 });
  lifetime.abort("playback-error");
  const failed = reader?.();
  assert.equal(failed?.status, "failed");
  assert.equal(progress.at(-1), null);
  assert.equal(failed?.segmentTiming, "Observed");
  assert.deepEqual(failed?.segments.map(({ bytes, elapsedMs }) => ({ bytes, elapsedMs })), [
    { bytes: 250_000, elapsedMs: 1_000 },
  ]);
  assert.notEqual(initial?.id, failed?.id);
  assert.equal(observer, undefined);
  assert.equal(stops, 1);

  run.start("audio");
  video.dispatchEvent(new window.Event("seeking") as unknown as Event);
  assert.equal(reader?.().status, "running");
  video.dispatchEvent(new window.Event("playing") as unknown as Event);
  video.dispatchEvent(new window.Event("seeking") as unknown as Event);
  assert.equal(reader?.().outcome, "Playback position changed");
  assert.equal(stops, 2);
});
