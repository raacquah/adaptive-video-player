import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { measurePlayheadStalls, setupNetworkExperiment } from "../frontend/src/network-experiment.ts";
import type { PlaybackObservation } from "../frontend/src/playback-measurements.ts";
import type { ReadSession } from "../frontend/src/session-measurements.ts";

test("experiment schedules both cap changes and exports observed playback and request metrics", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval", "setTimeout"], now: 0 });
  const window = new Window();
  t.after(() => window.happyDOM.abort());
  const create = <T extends HTMLElement>(name: string) => window.document.createElement(name) as unknown as T;
  const video = create<HTMLVideoElement>("video");
  let readSession: ReadSession | undefined;
  const controls = {
    panel: create("section"),
    run: create<HTMLButtonElement>("button"),
    stop: create<HTMLButtonElement>("button"),
    status: create("p"),
    download: create<HTMLAnchorElement>("a"),
    onSession(read: ReadSession) { readSession = read; },
  };
  let currentTime = 0;
  let advancingSince: number | undefined;
  let readyState = 4;
  let bufferedEnd = 3;
  let bufferReads = 0;
  Object.defineProperties(video, {
    currentTime: { get: () => currentTime + (advancingSince === undefined ? 0 : (Date.now() - advancingSince) / 1000) },
    readyState: { get: () => readyState },
    buffered: {
      get() {
        bufferReads++;
        return { length: 1, start: () => 0, end: () => bufferedEnd };
      },
    },
    paused: { value: false },
    requestVideoFrameCallback: { value: () => 1 },
  });
  let observe: ((sample: PlaybackObservation) => void) | undefined;
  let lifetime = new AbortController();
  const caps: number[] = [];
  let stops = 0;
  const experiment = setupNetworkExperiment(video, controls, {
    restart(kbps) { caps.push(kbps); lifetime = new AbortController(); return lifetime.signal; },
    stop() { stops++; lifetime.abort(); },
    async setLimit(kbps) { caps.push(kbps); return true; },
    observe(listener) { observe = listener; },
  }, () => Date.now());

  function tick(delta: number): void {
    const end = Date.now() + delta;
    while (Date.now() < end) {
      const nextSample = 250 - Date.now() % 250;
      t.mock.timers.tick(Math.min(nextSample, end - Date.now()));
    }
  }
  function frame(width: number, height: number, mediaTime: number): void {
    observe?.({ kind: "frame", width, height, mediaTime });
  }

  experiment.setAvailable(true);
  controls.run.click();
  assert.deepEqual(caps, [5000]);
  assert.equal(controls.run.disabled, true);
  assert.equal(readSession?.().status, "running");
  tick(400);
  frame(640, 360, 0);
  advancingSince = Date.now();
  video.dispatchEvent(new window.Event("playing") as unknown as Event);
  tick(1000);
  currentTime = 1;
  advancingSince = undefined;
  frame(1280, 720, 1);
  readyState = 2;
  bufferedEnd = 1;
  video.dispatchEvent(new window.Event("waiting") as unknown as Event);
  tick(100);
  tick(250);
  readyState = 4;
  bufferedEnd = 3;
  currentTime = 1.04;
  tick(250);
  video.dispatchEvent(new window.Event("playing") as unknown as Event);
  frame(1280, 720, 1.04);
  advancingSince = Date.now();
  observe?.({ kind: "segment", bytes: 150_000, elapsedMs: 1200 });
  tick(13_000);
  await Promise.resolve();
  assert.deepEqual(caps, [5000, 500]);
  tick(60_000);
  await Promise.resolve();
  assert.deepEqual(caps, [5000, 500, 5000]);
  tick(45_000);
  assert.equal(stops, 1);
  assert.equal(controls.status.textContent, "Completed");

  const report = await (await fetch(controls.download.href)).json();
  t.after(() => URL.revokeObjectURL(controls.download.href));
  assert.deepEqual(report.phases.map((phase: { acknowledgedMs: number | null }) => phase.acknowledgedMs), [null, 15_000, 75_000]);
  assert.equal(report.startupMs, 400);
  assert.equal(report.stalls, 1);
  assert.equal(report.stallMs, 250);
  assert.deepEqual(report.stallIntervals, [{ startMs: 1500, endMs: 1750 }]);
  assert.equal(report.rebufferRatio, 250 / 119_600);
  assert.equal(report.renderedSwitches, 1);
  assert.equal(report.deliveredMbps, 0.01);
  const session = readSession?.();
  assert.equal(session?.status, "completed");
  assert.equal(session?.mode, "simulation");
  assert.deepEqual(session?.capChanges, report.phases);
  assert.deepEqual(session?.segments, report.segments);
  assert.equal(report.timeAtResolution["640x360"], 1);
  assert.deepEqual(report.playbackEvents, [
    { type: "playing", atMs: 400, currentTime: 0 },
    { type: "waiting", atMs: 1400, currentTime: 1 },
    { type: "playing", atMs: 2000, currentTime: 1.04 },
  ]);
  assert.deepEqual(report.playheadSamples.filter(({ atMs }: { atMs: number }) => atMs >= 1500 && atMs <= 2000), [
    { atMs: 1500, currentTime: 1, bufferedAhead: 0, readyState: 2, paused: false, lastFrameAtMs: 1400 },
    { atMs: 1750, currentTime: 1, bufferedAhead: 0, readyState: 2, paused: false, lastFrameAtMs: 1400 },
    { atMs: 2000, currentTime: 1.04, bufferedAhead: 1.96, readyState: 4, paused: false, lastFrameAtMs: 1400 },
  ]);

  controls.run.click();
  lifetime.abort();
  const readsAtAbort = bufferReads;
  tick(120_000);
  assert.equal(bufferReads, readsAtAbort);
  assert.equal(stops, 1);
  assert.equal(controls.status.textContent, "Playback ended or source changed");
  assert.deepEqual(caps, [5000, 500, 5000, 5000]);
});

test("stationary iPhone playhead remains stalled after a playing event and isolated frame", () => {
  const samples = [
    { atMs: 47_134, currentTime: 46.606, paused: false, lastFrameAtMs: 47_119 },
    { atMs: 47_386, currentTime: 46.809, paused: false, lastFrameAtMs: 47_319 },
    { atMs: 56_710, currentTime: 46.809, paused: false, lastFrameAtMs: 47_319 },
    { atMs: 56_962, currentTime: 46.809, paused: false, lastFrameAtMs: 56_819 },
    { atMs: 75_610, currentTime: 46.809, paused: false, lastFrameAtMs: 56_819 },
    { atMs: 75_862, currentTime: 46.893, paused: false, lastFrameAtMs: 75_856 },
  ];
  assert.deepEqual(measurePlayheadStalls(samples, 260), [{ startMs: 47_386, endMs: 75_610 }]);
});
