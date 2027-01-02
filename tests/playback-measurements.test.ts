import assert from "node:assert/strict";
import test from "node:test";
import type { TestContext } from "node:test";
import { Window } from "happy-dom";
import { setupPlaybackMeasurements } from "../frontend/src/playback-measurements.ts";

function fixture(t: TestContext) {
  const window = new Window();
  t.after(() => window.happyDOM.abort());
  const element = (tag: string) => window.document.createElement(tag) as unknown as HTMLElement;
  const video = element("video") as HTMLVideoElement;
  const display = {
    resolution: element("dd"),
    buffer: element("span"),
    rate: element("span"),
  };
  return { video, display };
}

test("measurements follow presented frames and use only the buffer containing the playhead", (t) => {
  const { video, display } = fixture(t);
  let queued: VideoFrameRequestCallback | undefined;
  let requested = 0;
  let cancelled = 0;
  video.requestVideoFrameCallback = (callback) => { queued = callback; return ++requested; };
  video.cancelVideoFrameCallback = (handle) => { cancelled = handle; };
  Object.defineProperties(video, {
    readyState: { value: 3 },
    videoWidth: { value: 1280 },
    videoHeight: { value: 720 },
    buffered: { value: { length: 2, start: (i: number) => [0, 9][i], end: (i: number) => [5, 14][i] } },
  });
  const frame = (width: number, height: number) => queued!(0, { width, height } as VideoFrameCallbackMetadata);
  const measurements = setupPlaybackMeasurements(video, display);
  measurements.start(false);
  measurements.refresh();
  assert.equal(display.resolution.textContent, "N/A");
  assert.equal(display.buffer.textContent, "5.0");

  frame(640, 360);
  assert.equal(display.resolution.textContent, "640 × 360");
  video.currentTime = 6;
  measurements.refresh();
  assert.equal(display.buffer.textContent, "0.0");

  frame(1280, 720);
  assert.equal(display.resolution.textContent, "1280 × 720");
  video.currentTime = 11;
  measurements.refresh();
  assert.equal(display.buffer.textContent, "3.0");

  const obsolete = queued!;
  measurements.reset();
  assert.equal(cancelled, requested);
  measurements.start(false);
  obsolete(0, { width: 640, height: 360 } as VideoFrameCallbackMetadata);
  assert.equal(display.resolution.textContent, "N/A");
  assert.equal(display.buffer.textContent, "N/A");
  measurements.reset();
});

test("latest segment rate expires, rejects invalid timing and stays unavailable in native HLS", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { video, display } = fixture(t);
  Object.defineProperty(video, "requestVideoFrameCallback", { value: undefined });
  Object.defineProperties(video, {
    HAVE_CURRENT_DATA: { value: 2 },
    readyState: { value: 2 },
    videoWidth: { value: 960 },
    videoHeight: { value: 540 },
  });
  const measurements = setupPlaybackMeasurements(video, display);
  measurements.start(false);
  assert.equal(display.rate.getAttribute("aria-label"), "Media segment throughput");
  measurements.recordSegment(125_000, 0);
  measurements.recordSegment(NaN, 250);
  assert.equal(display.rate.textContent, "N/A");
  measurements.recordSegment(125_000, 1000);
  assert.equal(display.rate.textContent, "1.00");
  t.mock.timers.tick(9_999);
  measurements.recordSegment(125_000, 500);
  t.mock.timers.tick(9_999);
  assert.equal(display.rate.textContent, "2.00");
  t.mock.timers.tick(1);
  assert.equal(display.rate.textContent, "N/A");

  measurements.start(true);
  measurements.refresh();
  measurements.recordSegment(125_000, 1000);
  assert.equal(display.resolution.textContent, "960 × 540");
  assert.equal(display.rate.textContent, "N/A");
  assert.equal(display.rate.getAttribute("aria-label"), "Media segment throughput unavailable in native HLS");
  measurements.reset();
  assert.equal(display.rate.getAttribute("aria-label"), "Media segment throughput");
});
