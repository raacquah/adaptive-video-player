import { createSessionMeasurement } from "./session-measurements.js";
import type { ReadSession, SessionStatus } from "./session-measurements.js";
import type { setupPlaybackMeasurements } from "./playback-measurements.js";

const durationMs = 120_000;

export function setupNetworkTest(video: HTMLVideoElement, playback: {
  startNetworkTest: () => AbortSignal | undefined;
  stop: () => void;
}, measurements: Pick<ReturnType<typeof setupPlaybackMeasurements>, "engine" | "observe">,
  onSession: (read: ReadSession) => void,
  onProgress: (progress: number | null) => void = () => {},
) {
  const document = video.ownerDocument;
  let stopRun: (() => void) | undefined;

  function start(sourceId: string): void {
    if (stopRun || video.playbackRate !== 1 || document.hidden) return;
    const measurement = createSessionMeasurement(video, "uncapped", sourceId, 0);
    const signal = playback.startNetworkTest();
    if (!signal || signal.aborted) {
      measurement.finish("failed", "Playback could not start");
      onSession(measurement.read);
      return;
    }

    let playing = false;
    const Abort = document.defaultView?.AbortController ?? AbortController;
    const listeners = new Abort();
    const options = { signal: listeners.signal };
    const startedAt = performance.now();
    let progressTimer: ReturnType<typeof setInterval> | undefined;
    measurement.startSampling(measurements.observe, measurements.engine());

    function finish(status: Exclude<SessionStatus, "running">, outcome: string, reset = true): void {
      if (!stopRun) return;
      stopRun = undefined;
      clearTimeout(end);
      clearInterval(progressTimer);
      onProgress(null);
      listeners.abort();
      signal?.removeEventListener("abort", onAbort);
      measurement.finish(status, outcome);
      if (reset) playback.stop();
      onSession(measurement.read);
    }

    function onAbort(): void {
      if (signal?.reason === "playback-error") finish("failed", "Playback failed", false);
      else finish("stopped", "Playback restarted or source changed", false);
    }

    stopRun = () => finish("stopped", "Stopped");
    const updateProgress = (): void => {
      onProgress(Math.min(100, (performance.now() - startedAt) / durationMs * 100));
    };
    onProgress(0);
    progressTimer = setInterval(updateProgress, 100);
    signal.addEventListener("abort", onAbort, { once: true });
    video.addEventListener("playing", () => { playing = true; }, options);
    video.addEventListener("pause", () => {
      if (playing && video.paused && !video.ended) finish("stopped", "Playback paused");
    }, options);
    video.addEventListener("seeking", () => {
      // The engine can seek to the first decodable timestamp during startup.
      if (video.seeking && (playing || measurement.hasPresentedFrame())) finish("stopped", "Playback position changed");
    }, options);
    video.addEventListener("ratechange", () => {
      if (video.playbackRate !== 1) finish("stopped", "Playback speed changed");
    }, options);
    video.addEventListener("ended", () => finish("completed", "Video ended"), options);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) finish("stopped", "Page became hidden");
    }, options);

    const end = setTimeout(() => {
      if (playing || measurement.hasPresentedFrame()) finish("completed", "Two-minute test completed");
      else finish("failed", "Playback did not start within two minutes");
    }, durationMs);
    onSession(measurement.read);
  }

  return { start, stop: () => stopRun?.() };
}
