import assert from "node:assert/strict";
import test from "node:test";
import { diagnosticSeries } from "../frontend/src/diagnostics.ts";
import type { SessionRecord } from "../frontend/src/session-measurements.ts";

test("diagnostic series preserve missing buffer samples and align recorded events on the elapsed clock", () => {
  const session: SessionRecord = {
    version: 1,
    id: "session",
    sourceId: "synthetic-experiment",
    mode: "simulation",
    status: "stopped",
    outcome: "Stopped",
    startedAt: "2026-12-30T10:00:00.000Z",
    endedAt: "2026-12-30T10:00:05.000Z",
    elapsedMs: 5000,
    capChanges: [{ atMs: 0, kbps: 5000, acknowledgedMs: null }, { atMs: 3000, kbps: 500, acknowledgedMs: 3020 }],
    engine: "hls.js",
    frameCallbacks: true,
    startupMs: 500,
    stalls: 1,
    stallMs: 750,
    stallIntervals: [{ startMs: 2000, endMs: 2750 }],
    rebufferRatio: 1 / 6,
    renderedSwitches: 1,
    timeAtResolution: {},
    resolutions: [
      { atMs: 500, mediaTime: 0, resolution: "1280x720" },
      { atMs: 3000, mediaTime: 1, resolution: "640x360" },
    ],
    buffer: [],
    playheadSamples: [
      { atMs: 250, currentTime: 0, bufferedAhead: 0, paused: false, readyState: 0, lastFrameAtMs: null },
      { atMs: 750, currentTime: 0.25, bufferedAhead: 1.75, paused: false, readyState: 4, lastFrameAtMs: 740 },
      { atMs: 2000, currentTime: 1, bufferedAhead: 0, paused: false, readyState: 2, lastFrameAtMs: 740 },
      { atMs: 3250, currentTime: 1.25, bufferedAhead: 1, paused: false, readyState: 4, lastFrameAtMs: 3240 },
    ],
    playbackEvents: [{ atMs: 2000, currentTime: 1, type: "waiting" }],
    segments: [{ completedMs: 420, bytes: 125_000, elapsedMs: 400 }],
    deliveredMbps: 0.2,
    segmentTiming: "Observed",
  };
  const series = diagnosticSeries(session);
  assert.deepEqual(series.throughput, [{ atMs: 420, value: 2.5 }]);
  assert.deepEqual(series.levels, ["640x360", "1280x720"]);
  assert.deepEqual(series.resolution, [
    { atMs: 500, value: 1 }, { atMs: 740, value: 1 }, { atMs: 3000, value: 0 }, { atMs: 3240, value: 0 },
  ]);
  assert.deepEqual(series.buffer.map(({ value }) => value), [null, 1.75, 0, 1]);
  assert.deepEqual(series.events.map(({ atMs, kind, endMs }) => [atMs, kind, endMs]), [
    [0, "cap", undefined], [2000, "stall", 2750], [3000, "quality", undefined], [3020, "cap", undefined],
  ]);
  const uncapped = diagnosticSeries({ ...session, mode: "uncapped", engine: "native", segments: [] });
  assert.equal(uncapped.throughput.length, 0);
  assert.equal(uncapped.events.some(({ kind }) => kind === "cap"), false);
});
