import { createSessionMeasurement } from "./session-measurements.js";
import type { ExperimentRendition, ReadSession, SessionStatus } from "./session-measurements.js";
export { measurePlayheadStalls } from "./session-measurements.js";
import type { setupPlaybackMeasurements } from "./playback-measurements.js";

const schedule = [
  { atMs: 0, kbps: 5000 },
  { atMs: 15_000, kbps: 500 },
  { atMs: 75_000, kbps: 5000 },
];
const durationMs = 120_000;
type ExperimentDependencies = {
  restart: (kbps: number, fixedHeight?: number) => AbortSignal | undefined;
  supportsFixedRendition?: () => boolean;
  stop: () => void;
  setLimit: (kbps: number) => Promise<boolean>;
  observe: ReturnType<typeof setupPlaybackMeasurements>["observe"];
  engine?: ReturnType<typeof setupPlaybackMeasurements>["engine"];
};

export function setupNetworkExperiment(video: HTMLVideoElement, controls: {
  panel: HTMLElement;
  run: HTMLButtonElement;
  stop: HTMLButtonElement;
  status: HTMLElement;
  download: HTMLAnchorElement;
  rendition?: HTMLSelectElement;
  renditionNote?: HTMLElement;
  onActiveStatus?: (status: string | null) => void;
  onSession?: (read: ReadSession) => void;
}, playback: ExperimentDependencies, now = () => performance.now()) {
  const document = video.ownerDocument;
  let finishRun: ((outcome: string) => void) | undefined;

  function setAvailable(selected: boolean): void {
    controls.panel.hidden = !selected;
    controls.run.disabled = !selected || typeof video.requestVideoFrameCallback !== "function";
    if (selected && typeof video.requestVideoFrameCallback !== "function") {
      controls.status.textContent = "This browser cannot report presented frames.";
    }
    const fixedAvailable = Boolean(playback.supportsFixedRendition?.());
    if (controls.renditionNote) controls.renditionNote.hidden = !selected || fixedAvailable;
    if (controls.rendition) {
      controls.rendition.disabled = !fixedAvailable || controls.run.disabled;
      if (!fixedAvailable) controls.rendition.value = "adaptive";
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
    const fixed = playback.supportsFixedRendition?.() ? controls.rendition?.value : undefined;
    const rendition: ExperimentRendition = fixed === "360p" || fixed === "720p" ? fixed : "adaptive";
    if (controls.rendition) controls.rendition.disabled = true;
    const initial = schedule[0]!;
    const measurement = createSessionMeasurement(video, "simulation", "synthetic-experiment", initial.kbps, now, rendition);
    const { elapsed } = measurement;
    let phaseTimer: ReturnType<typeof setTimeout> | undefined;
    let endTimer: ReturnType<typeof setTimeout> | undefined;
    let signal: AbortSignal | undefined;
    const Abort = document.defaultView?.AbortController ?? AbortController;
    const listeners = new Abort();
    let appliedPhases = 0;

    function finish(outcome: string, status: Exclude<SessionStatus, "running"> = "stopped", stopPlayback = true): void {
      if (finishRun !== finish) return;
      finishRun = undefined;
      clearTimeout(phaseTimer);
      clearTimeout(endTimer);
      listeners.abort();
      signal?.removeEventListener("abort", onPlaybackEnd);
      const {
        startedAt, elapsedMs, capChanges: phases, startupMs, stalls, stallMs, stallIntervals, rebufferRatio,
        renderedSwitches, timeAtResolution, resolutions, buffer, playheadSamples, playbackEvents,
        segments, deliveredMbps,
      } = measurement.finish(status, outcome);
      const report = {
        outcome, startedAt, elapsedMs, schedule, rendition, phases: appliedPhases ? phases : [],
        startupMs, stalls: stalls ?? 0, stallMs: stallMs ?? 0, stallIntervals, rebufferRatio,
        renderedSwitches: renderedSwitches ?? 0, timeAtResolution, resolutions, buffer, playheadSamples, playbackEvents, segments,
        deliveredMbps, segmentTiming: segments.length ? "hls.js completed video segments" : "Unavailable",
      };
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
      controls.download.href = URL.createObjectURL(blob);
      controls.download.hidden = false;
      controls.stop.disabled = true;
      controls.run.disabled = false;
      if (controls.rendition) controls.rendition.disabled = !playback.supportsFixedRendition?.();
      controls.status.textContent = outcome;
      controls.onActiveStatus?.(null);
      controls.onSession?.(measurement.read);
      if (stopPlayback) playback.stop();
    }

    function onPlaybackEnd(): void {
      if (signal?.reason === "playback-error") finish("Playback failed", "failed", false);
      else finish("Playback ended or source changed", "stopped", false);
    }

    function queuePhase(index: number): void {
      const phase = schedule[index];
      if (!phase) return;
      phaseTimer = setTimeout(async () => {
        if (finishRun !== finish) return;
        const applied = await playback.setLimit(phase.kbps);
        if (finishRun !== finish) return;
        if (!applied) { finish("The server could not apply the scheduled limit", "failed"); return; }
        appliedPhases++;
        measurement.acknowledgeCap({ ...phase, acknowledgedMs: elapsed() });
        controls.status.textContent = `Phase ${index + 1} of 3 · ${phase.kbps / 1000} Mbps`;
        controls.onActiveStatus?.(controls.status.textContent);
        queuePhase(index + 1);
      }, Math.max(0, phase.atMs - elapsed()));
    }

    finishRun = finish;
    const options = { signal: listeners.signal };
    video.addEventListener("pause", () => {
      if (measurement.hasPresentedFrame() && video.paused) finish("Playback paused");
    }, options);
    video.addEventListener("seeking", () => {
      if (measurement.hasPresentedFrame() && video.seeking) finish("Playback position changed");
    }, options);
    video.addEventListener("ratechange", () => {
      if (video.playbackRate !== 1) finish("Playback speed changed");
    }, options);
    video.addEventListener("ended", () => finish("Video ended before the experiment completed"), options);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) finish("Page became hidden");
    }, options);

    signal = playback.restart(initial.kbps, rendition === "adaptive" ? undefined : parseInt(rendition, 10));
    if (!signal || signal.aborted) { finish("Playback could not start", "failed"); return; }
    signal.addEventListener("abort", onPlaybackEnd, { once: true });
    appliedPhases = 1;
    measurement.startSampling(playback.observe, playback.engine?.());
    controls.status.textContent = "Phase 1 of 3 · 5 Mbps";
    controls.onActiveStatus?.(controls.status.textContent);
    controls.onSession?.(measurement.read);
    queuePhase(1);
    endTimer = setTimeout(() => {
      if (appliedPhases === schedule.length && measurement.hasPresentedFrame()) finish("Completed", "completed");
      else finish("The experiment ended without all phases or frames", "failed");
    }, durationMs);
  });
  return { setAvailable };
}
