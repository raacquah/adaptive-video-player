import { bufferedAhead } from "./playback-measurements.js";
import type { PlaybackObservation } from "./playback-measurements.js";

const schedule = [
  { atMs: 0, kbps: 5000 },
  { atMs: 15_000, kbps: 500 },
  { atMs: 75_000, kbps: 5000 },
];
const durationMs = 120_000;
const playheadSampleIntervalMs = 250;

type PlayheadSample = {
  atMs: number;
  currentTime: number;
  bufferedAhead: number;
  readyState: number;
  paused: boolean;
  lastFrameAtMs: number | null;
};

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

type ExperimentDependencies = {
  restart: (kbps: number) => AbortSignal | undefined;
  stop: () => void;
  setLimit: (kbps: number) => Promise<boolean>;
  observe: (listener?: (sample: PlaybackObservation) => void) => void;
};

export function setupNetworkExperiment(video: HTMLVideoElement, controls: {
  panel: HTMLElement;
  run: HTMLButtonElement;
  stop: HTMLButtonElement;
  status: HTMLElement;
  download: HTMLAnchorElement;
}, playback: ExperimentDependencies, now = () => performance.now()) {
  const document = video.ownerDocument;
  let finishRun: ((outcome: string, stopPlayback?: boolean) => void) | undefined;

  function setAvailable(selected: boolean): void {
    controls.panel.hidden = !selected;
    controls.run.disabled = !selected || typeof video.requestVideoFrameCallback !== "function";
    if (selected && typeof video.requestVideoFrameCallback !== "function") {
      controls.status.textContent = "This browser cannot report presented frames.";
    }
  }

  controls.stop.addEventListener("click", () => finishRun?.("Stopped"));
  controls.run.addEventListener("click", () => {
    if (finishRun) return;
    if (video.playbackRate !== 1) {
      controls.status.textContent = "Set playback speed to 1× before starting.";
      return;
    }

    controls.run.disabled = true;
    controls.stop.disabled = false;
    if (controls.download.href) URL.revokeObjectURL(controls.download.href);
    controls.download.removeAttribute("href");
    controls.download.hidden = true;
    const startedAt = new Date().toISOString();
    const start = now();
    const elapsed = () => now() - start;
    const phases: { atMs: number; kbps: number; acknowledgedMs: number | null }[] = [];
    const segments: { completedMs: number; bytes: number; elapsedMs: number }[] = [];
    const resolutions: { atMs: number; mediaTime: number; resolution: string }[] = [];
    const timeAtResolution: Record<string, number> = {};
    const buffer: { atMs: number; seconds: number }[] = [];
    const playheadSamples: PlayheadSample[] = [];
    const playbackEvents: { type: "waiting" | "playing"; atMs: number; currentTime: number }[] = [];
    let nextBufferSample = 0;
    let firstFrame: number | undefined;
    let lastFrame: { atMs: number; mediaTime: number; resolution: string } | undefined;
    let phaseTimer: ReturnType<typeof setTimeout> | undefined;
    let endTimer: ReturnType<typeof setTimeout> | undefined;
    let playheadTimer: ReturnType<typeof setInterval> | undefined;
    let signal: AbortSignal | undefined;
    const Abort = document.defaultView?.AbortController ?? AbortController;
    const listeners = new Abort();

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

    function finish(outcome: string, stopPlayback = true): void {
      if (finishRun !== finish) return;
      finishRun = undefined;
      const elapsedMs = elapsed();
      clearTimeout(phaseTimer);
      clearTimeout(endTimer);
      clearInterval(playheadTimer);
      listeners.abort();
      signal?.removeEventListener("abort", onPlaybackEnd);
      playback.observe();
      const bytes = segments.reduce((sum, segment) => sum + segment.bytes, 0);
      const stallIntervals = measurePlayheadStalls(playheadSamples, firstFrame);
      const stallMs = stallIntervals.reduce((sum, { startMs, endMs }) => sum + endMs - startMs, 0);
      const report = {
        outcome, startedAt, elapsedMs, schedule, phases,
        startupMs: firstFrame ?? null, stalls: stallIntervals.length, stallMs, stallIntervals,
        rebufferRatio: firstFrame !== undefined && elapsedMs > firstFrame ? stallMs / (elapsedMs - firstFrame) : null,
        renderedSwitches: Math.max(0, resolutions.length - 1),
        timeAtResolution, resolutions, buffer, playheadSamples, playbackEvents, segments,
        deliveredMbps: segments.length && elapsedMs > 0 ? bytes * 8 / elapsedMs / 1000 : null,
        segmentTiming: segments.length ? "hls.js completed video segments" : "Unavailable",
      };
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
      controls.download.href = URL.createObjectURL(blob);
      controls.download.hidden = false;
      controls.stop.disabled = true;
      controls.run.disabled = false;
      controls.status.textContent = outcome;
      if (stopPlayback) playback.stop();
    }

    function onPlaybackEnd(): void { finish("Playback ended or source changed", false); }

    function queuePhase(index: number): void {
      const phase = schedule[index];
      if (!phase) return;
      phaseTimer = setTimeout(async () => {
        if (finishRun !== finish) return;
        const applied = await playback.setLimit(phase.kbps);
        if (finishRun !== finish) return;
        if (!applied) { finish("The server could not apply the scheduled limit"); return; }
        phases.push({ ...phase, acknowledgedMs: elapsed() });
        controls.status.textContent = `Phase ${index + 1} of 3 · ${phase.kbps / 1000} Mbps`;
        queuePhase(index + 1);
      }, Math.max(0, phase.atMs - elapsed()));
    }

    finishRun = finish;
    const options = { signal: listeners.signal };
    video.addEventListener("waiting", () => {
      playbackEvents.push({ type: "waiting", atMs: elapsed(), currentTime: video.currentTime });
    }, options);
    video.addEventListener("playing", () => {
      playbackEvents.push({ type: "playing", atMs: elapsed(), currentTime: video.currentTime });
    }, options);
    video.addEventListener("pause", () => {
      if (firstFrame !== undefined && video.paused) finish("Playback paused");
    }, options);
    video.addEventListener("seeking", () => {
      if (firstFrame !== undefined && video.seeking) finish("Playback position changed");
    }, options);
    video.addEventListener("ratechange", () => {
      if (video.playbackRate !== 1) finish("Playback speed changed");
    }, options);
    video.addEventListener("ended", () => finish("Video ended before the experiment completed"), options);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) finish("Page became hidden");
    }, options);

    playback.observe((sample) => {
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
    });

    const initial = schedule[0]!;
    signal = playback.restart(initial.kbps);
    if (!signal || signal.aborted) { finish("Playback could not start"); return; }
    signal.addEventListener("abort", onPlaybackEnd, { once: true });
    phases.push({ ...initial, acknowledgedMs: null });
    controls.status.textContent = "Phase 1 of 3 · 5 Mbps";
    samplePlayhead();
    playheadTimer = setInterval(samplePlayhead, playheadSampleIntervalMs);
    queuePhase(1);
    endTimer = setTimeout(() => finish(phases.length === 3 && firstFrame !== undefined
      ? "Completed" : "The experiment ended without all phases or frames"), durationMs);
  });
  return { setAvailable };
}
