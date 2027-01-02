const sampleLifetimeMs = 10_000;
export type PlaybackObservation =
  | { kind: "frame"; width: number; height: number; mediaTime: number }
  | { kind: "segment"; bytes: number; elapsedMs: number };

export function bufferedAhead(ranges: TimeRanges, position: number): number {
  for (let i = 0; i < ranges.length; i++) {
    const end = ranges.end(i);
    if (position >= ranges.start(i) && position < end) return end - position;
  }
  return 0;
}

export function setupPlaybackMeasurements(video: HTMLVideoElement, display: {
  resolution: HTMLElement;
  buffer: HTMLElement;
  rate: HTMLElement;
}) {
  type Session = { native: boolean; frame?: number; expiry?: ReturnType<typeof setTimeout> };
  let current: Session | undefined;
  let observer: ((sample: PlaybackObservation) => void) | undefined;
  const frameCallbacks = typeof video.requestVideoFrameCallback === "function";

  function setResolution(width: number, height: number): void {
    const text = width > 0 && height > 0 ? `${width} × ${height}` : "N/A";
    if (display.resolution.textContent !== text) display.resolution.textContent = text;
  }

  function refresh(): void {
    if (!current) return;
    if (!frameCallbacks && video.readyState >= video.HAVE_CURRENT_DATA) {
      setResolution(video.videoWidth, video.videoHeight);
    }
    if (!video.readyState || !Number.isFinite(video.currentTime)) return;
    display.buffer.textContent = bufferedAhead(video.buffered, video.currentTime).toFixed(1);
  }

  function reset(): void {
    const previous = current;
    current = undefined;
    if (previous?.frame !== undefined) video.cancelVideoFrameCallback(previous.frame);
    clearTimeout(previous?.expiry);
    setResolution(0, 0);
    display.buffer.textContent = "N/A";
    display.rate.textContent = "N/A";
    display.rate.setAttribute("aria-label", "Media segment throughput");
  }

  function start(native: boolean): void {
    reset();
    const session: Session = { native };
    current = session;
    if (native) display.rate.setAttribute("aria-label", "Media segment throughput unavailable in native HLS");
    if (!frameCallbacks) return;
    function onFrame(_now: number, { width, height, mediaTime }: VideoFrameCallbackMetadata): void {
      if (current !== session) return;
      setResolution(width, height);
      observer?.({ kind: "frame", width, height, mediaTime });
      if (current !== session) return;
      session.frame = video.requestVideoFrameCallback(onFrame);
    }
    session.frame = video.requestVideoFrameCallback(onFrame);
  }

  function recordSegment(bytes: number, elapsedMs: number): void {
    if (!current || current.native || !Number.isFinite(bytes) || bytes <= 0 ||
        !Number.isFinite(elapsedMs) || elapsedMs <= 0) return;
    const mbps = bytes * 8 / elapsedMs / 1000;
    if (!Number.isFinite(mbps)) return;
    display.rate.textContent = mbps < 0.01 ? "<0.01" : mbps.toFixed(2);
    clearTimeout(current.expiry);
    current.expiry = setTimeout(() => { display.rate.textContent = "N/A"; }, sampleLifetimeMs);
    observer?.({ kind: "segment", bytes, elapsedMs });
  }

  for (const event of ["loadedmetadata", "loadeddata", "resize", "timeupdate", "progress", "seeking", "seeked", "ended"]) {
    video.addEventListener(event, refresh);
  }
  function observe(listener?: (sample: PlaybackObservation) => void): void {
    observer = listener;
  }

  function engine(): "native" | "hls.js" | null {
    if (!current) return null;
    return current.native ? "native" : "hls.js";
  }

  return { start, reset, refresh, recordSegment, observe, engine };
}
