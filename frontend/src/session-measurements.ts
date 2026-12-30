import { bufferedAhead } from "./playback-measurements.js";
import type { PlaybackObservation } from "./playback-measurements.js";

const sampleIntervalMs = 250;

type PlayheadSample = {
  atMs: number;
  currentTime: number;
  bufferedAhead: number;
  readyState: number;
  paused: boolean;
  lastFrameAtMs: number | null;
};

export type CapChange = { atMs: number; kbps: number; acknowledgedMs: number | null };
export type SessionStatus = "running" | "completed" | "stopped" | "failed";
export type ExperimentRendition = "adaptive" | "360p" | "720p";
type Observe = (listener?: (sample: PlaybackObservation) => void) => void;

export function measurePlayheadStalls(
  samples: readonly Pick<PlayheadSample, "atMs" | "currentTime" | "paused">[],
  firstFrameAtMs: number | undefined,
): { startMs: number; endMs: number }[] {
  const intervals: { startMs: number; endMs: number }[] = [];
  if (firstFrameAtMs === undefined) return intervals;

  for (const [index, sample] of samples.entries()) {
    const previous = samples[index - 1];
    if (!previous || previous.atMs < firstFrameAtMs || sample.atMs <= previous.atMs ||
        previous.paused || sample.paused || sample.currentTime !== previous.currentTime) continue;

    const last = intervals.at(-1);
    if (last?.endMs === previous.atMs) last.endMs = sample.atMs;
    else intervals.push({ startMs: previous.atMs, endMs: sample.atMs });
  }
  return intervals;
}

export function createSessionMeasurement(
  video: HTMLVideoElement,
  mode: "uncapped" | "simulation",
  sourceId: string,
  initialKbps: number,
  now = () => performance.now(),
  rendition?: ExperimentRendition,
) {
  const start = now();
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0")).join("");
  const startedAt = new Date().toISOString();
  const elapsed = () => now() - start;
  const capChanges: CapChange[] = [{ atMs: 0, kbps: initialKbps, acknowledgedMs: null }];
  const segments: { completedMs: number; bytes: number; elapsedMs: number }[] = [];
  const resolutions: { atMs: number; mediaTime: number; resolution: string }[] = [];
  const timeAtResolution: Record<string, number> = {};
  const buffer: { atMs: number; seconds: number }[] = [];
  const playheadSamples: PlayheadSample[] = [];
  const playbackEvents: { type: "waiting" | "playing"; atMs: number; currentTime: number }[] = [];
  const frameCallbacks = typeof video.requestVideoFrameCallback === "function";
  let lastFrame: { atMs: number; mediaTime: number; resolution: string } | undefined;
  let firstFrame: number | undefined;
  let nextBufferSample = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let detach: (() => void) | undefined;
  let engine: "native" | "hls.js" | null = null;
  let finished: ReturnType<typeof snapshot> | undefined;

  function samplePlayhead(): void {
    const { currentTime, buffered, readyState, paused } = video;
    playheadSamples.push({
      atMs: elapsed(),
      currentTime,
      bufferedAhead: bufferedAhead(buffered, currentTime),
      readyState,
      paused,
      lastFrameAtMs: lastFrame?.atMs ?? null,
    });
  }

  function record(sample: PlaybackObservation): void {
    const atMs = elapsed();
    if (sample.kind === "segment") {
      segments.push({ completedMs: atMs, bytes: sample.bytes, elapsedMs: sample.elapsedMs });
      return;
    }
    if (sample.width <= 0 || sample.height <= 0 || !Number.isFinite(sample.mediaTime)) return;
    firstFrame ??= atMs;
    if (atMs >= nextBufferSample) {
      buffer.push({ atMs, seconds: bufferedAhead(video.buffered, sample.mediaTime) });
      nextBufferSample = atMs + 1000;
    }
    const resolution = `${sample.width}x${sample.height}`;
    if (lastFrame) {
      const previous = lastFrame.resolution;
      timeAtResolution[previous] = (timeAtResolution[previous] ?? 0)
        + Math.max(0, sample.mediaTime - lastFrame.mediaTime);
    }
    if (lastFrame?.resolution !== resolution) resolutions.push({ atMs, mediaTime: sample.mediaTime, resolution });
    lastFrame = { atMs, mediaTime: sample.mediaTime, resolution };
  }

  function startSampling(observe: Observe, playbackEngine: typeof engine = null): void {
    engine = playbackEngine;
    const Abort = video.ownerDocument.defaultView?.AbortController ?? AbortController;
    const listeners = new Abort();
    for (const type of ["waiting", "playing"] as const) {
      video.addEventListener(type, () => playbackEvents.push({
        type, atMs: elapsed(), currentTime: video.currentTime,
      }), { signal: listeners.signal });
    }
    observe(record);
    detach = () => { listeners.abort(); observe(); };
    samplePlayhead();
    timer = setInterval(samplePlayhead, sampleIntervalMs);
  }

  function snapshot(status: SessionStatus, outcome: string, endedAt: string | null) {
    const elapsedMs = elapsed();
    const bytes = segments.reduce((sum, segment) => sum + segment.bytes, 0);
    const stallIntervals = measurePlayheadStalls(playheadSamples, firstFrame);
    const stallMs = stallIntervals.reduce((sum, { startMs, endMs }) => sum + endMs - startMs, 0);
    return {
      version: 1 as const, id, sourceId, mode, startedAt, endedAt, status, outcome, elapsedMs,
      ...(rendition && { rendition }),
      capChanges: capChanges.slice(), engine, frameCallbacks,
      startupMs: firstFrame ?? null,
      stalls: firstFrame === undefined ? null : stallIntervals.length,
      stallMs: firstFrame === undefined ? null : stallMs,
      stallIntervals,
      rebufferRatio: firstFrame !== undefined && elapsedMs > firstFrame ? stallMs / (elapsedMs - firstFrame) : null,
      renderedSwitches: firstFrame === undefined ? null : Math.max(0, resolutions.length - 1),
      timeAtResolution: { ...timeAtResolution },
      resolutions: resolutions.slice(), buffer: buffer.slice(), playheadSamples: playheadSamples.slice(),
      playbackEvents: playbackEvents.slice(), segments: segments.slice(),
      deliveredMbps: segments.length && elapsedMs > 0 ? bytes * 8 / elapsedMs / 1000 : null,
      segmentTiming: segments.length ? "Observed" as const : "Unavailable" as const,
    };
  }

  function read() {
    return finished ?? snapshot("running", "Running", null);
  }

  function finish(status: Exclude<SessionStatus, "running">, outcome: string) {
    clearInterval(timer);
    detach?.();
    detach = undefined;
    finished ??= snapshot(status, outcome, new Date().toISOString());
    return finished;
  }

  return {
    elapsed, startSampling, read, finish,
    hasPresentedFrame: () => firstFrame !== undefined,
    acknowledgeCap: (phase: CapChange) => capChanges.push(phase),
  };
}

export type SessionRecord = ReturnType<ReturnType<typeof createSessionMeasurement>["read"]>;
export type ReadSession = () => SessionRecord;
