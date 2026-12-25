import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { setupNetworkExperiment } from "../frontend/src/network-experiment.ts";
import type { PlaybackObservation } from "../frontend/src/playback-measurements.ts";

test("experiment schedules both cap changes and exports observed playback and request metrics", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const window = new Window();
  t.after(() => window.happyDOM.abort());
  const create = <T extends HTMLElement>(name: string) => window.document.createElement(name) as unknown as T;
  const video = create<HTMLVideoElement>("video");
  const controls = {
    panel: create("section"),
    run: create<HTMLButtonElement>("button"),
    stop: create<HTMLButtonElement>("button"),
    status: create("p"),
    download: create<HTMLAnchorElement>("a"),
  };
  Object.defineProperties(video, {
    paused: { value: false },
    requestVideoFrameCallback: { value: () => 1 },
  });
  let time = 0;
  let observe: ((sample: PlaybackObservation) => void) | undefined;
  let lifetime = new AbortController();
  const caps: number[] = [];
  let stops = 0;
  const experiment = setupNetworkExperiment(video, controls, {
    restart(kbps) { caps.push(kbps); lifetime = new AbortController(); return lifetime.signal; },
    stop() { stops++; lifetime.abort(); },
    async setLimit(kbps) { caps.push(kbps); return true; },
    observe(listener) { observe = listener; },
  }, () => time);

  function tick(delta: number): void { time += delta; t.mock.timers.tick(delta); }
  function frame(width: number, height: number, mediaTime: number): void {
    observe?.({ kind: "frame", width, height, mediaTime });
  }

  experiment.setAvailable(true);
  controls.run.click();
  assert.deepEqual(caps, [5000]);
  assert.equal(controls.run.disabled, true);
  tick(400);
  frame(640, 360, 0);
  tick(1000);
  frame(1280, 720, 1);
  video.dispatchEvent(new window.Event("waiting") as unknown as Event);
  tick(600);
  frame(1280, 720, 1.04);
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
  assert.equal(report.stallMs, 600);
  assert.equal(report.rebufferRatio, 600 / 119_600);
  assert.equal(report.renderedSwitches, 1);
  assert.equal(report.deliveredMbps, 0.01);
  assert.equal(report.timeAtResolution["640x360"], 1);

  controls.run.click();
  lifetime.abort();
  tick(120_000);
  assert.equal(stops, 1);
  assert.equal(controls.status.textContent, "Playback ended or source changed");
  assert.deepEqual(caps, [5000, 500, 5000, 5000]);
});
