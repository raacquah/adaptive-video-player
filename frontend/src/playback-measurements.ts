const sampleLifetimeMs = 10_000;
const rateDescription = "Last completed video segment";

export function setupPlaybackMeasurements(video: HTMLVideoElement, display: {
  status: HTMLElement;
  resolution: HTMLElement;
  buffer: HTMLElement;
  rate: HTMLElement;
  rateDescription: HTMLElement;
}) {
  type Session = { native: boolean; frame?: number; expiry?: ReturnType<typeof setTimeout> };
  let current: Session | undefined;
  const frameCallbacks = typeof video.requestVideoFrameCallback === "function";

  function setResolution(width: number, height: number): void {
    const text = width > 0 && height > 0 ? `${width} × ${height}` : "—";
    if (display.resolution.textContent !== text) display.resolution.textContent = text;
  }

  function refresh(): void {
    if (!current) return;
    if (!frameCallbacks && video.readyState >= video.HAVE_CURRENT_DATA) {
      setResolution(video.videoWidth, video.videoHeight);
    }
    if (!video.readyState || !Number.isFinite(video.currentTime)) return;
    const ranges = video.buffered;
    const position = video.currentTime;
    let seconds = 0;
    for (let i = 0; i < ranges.length; i++) {
      const end = ranges.end(i);
      if (position >= ranges.start(i) && position < end) { seconds = end - position; break; }
    }
    display.buffer.textContent = seconds.toFixed(1);
  }

  function reset(): void {
    const previous = current;
    current = undefined;
    if (previous?.frame !== undefined) video.cancelVideoFrameCallback(previous.frame);
    clearTimeout(previous?.expiry);
    display.status.textContent = "Waiting for playback";
    setResolution(0, 0);
    display.buffer.textContent = "—";
    display.rate.textContent = "—";
    display.rateDescription.textContent = rateDescription;
  }

  function start(native: boolean): void {
    reset();
    const session: Session = { native };
    current = session;
    display.status.textContent = "Monitoring playback";
    if (native) display.rateDescription.textContent = "Download timing unavailable in native HLS";
    if (!frameCallbacks) return;
    function onFrame(_now: number, { width, height }: VideoFrameCallbackMetadata): void {
      if (current !== session) return;
      setResolution(width, height);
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
    current.expiry = setTimeout(() => { display.rate.textContent = "—"; }, sampleLifetimeMs);
  }

  for (const event of ["loadedmetadata", "loadeddata", "resize", "timeupdate", "progress", "seeking", "seeked", "ended"]) {
    video.addEventListener(event, refresh);
  }
  return { start, reset, refresh, recordSegment };
}
