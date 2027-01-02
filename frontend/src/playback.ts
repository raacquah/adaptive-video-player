import type Hls from "hls.js";
import type { setupPlaybackMeasurements } from "./playback-measurements.js";

type HlsConstructor = typeof Hls;
const playlistPath = /^\/media\/test\/(?:[\w-]+\/)*[\w-]+\.m3u8$/;

type Session = {
  engine?: Hls;
  pending: boolean;
  buffering: boolean;
  lifetime: AbortController;
  onError: () => void;
  onWaiting: () => void;
  onPlaying: () => void;
  onPause: () => void;
  onEnded: () => void;
};

export function setupPlayback(
  video: HTMLVideoElement,
  playButton: HTMLButtonElement,
  placeholder: HTMLElement,
  status: HTMLElement,
  hls: HlsConstructor | undefined,
  delivery?: { select: (hasSource: boolean) => void; open: (source: string, overrideLimit?: number) => string; close: () => void },
  measurements?: ReturnType<typeof setupPlaybackMeasurements>,
  bufferingIndicator?: HTMLElement,
  beforePlay?: () => void,
) {
  let source: string | null = null;
  let session: Session | undefined;

  function playbackEngine(native: boolean): HlsConstructor | undefined {
    return native && typeof MediaSource === "undefined" ? undefined : hls?.isSupported() ? hls : undefined;
  }

  function reset(message: string, reason?: "playback-error"): void {
    const previous = session;
    session = undefined;
    if (previous) {
      previous.lifetime.abort(reason);
      measurements?.reset();
      video.removeEventListener("error", previous.onError);
      video.removeEventListener("waiting", previous.onWaiting);
      video.removeEventListener("playing", previous.onPlaying);
      video.removeEventListener("pause", previous.onPause);
      video.removeEventListener("ended", previous.onEnded);
      video.pause();
      previous.engine?.destroy();
      video.removeAttribute("src");
      video.load();
      delivery?.close();
    }
    if (bufferingIndicator) bufferingIndicator.hidden = true;
    video.controls = false;
    placeholder.hidden = false;
    placeholder.dataset.state = "idle";
    status.textContent = message;
  }

  function select(playlistUrl: string | null): void {
    source = playlistUrl;
    reset(source ? "Ready to play" : "No video loaded");
    delivery?.select(Boolean(source && playlistPath.test(source)));
  }

  async function play(overrideLimit?: number, fixedHeight?: number): Promise<void> {
    if (session?.pending) return;
    if (!source) {
      status.textContent = "No video loaded";
      return;
    }
    // Catalog sources are owner-managed, same-origin media routes.
    if (!playlistPath.test(source)) {
      status.textContent = "This video has an invalid playlist URL";
      return;
    }
    const native = Boolean(video.canPlayType("application/vnd.apple.mpegurl"));
    // Prefer native HLS on devices with native HLS and no regular MediaSource.
    const engine = playbackEngine(native);
    if (!engine && fixedHeight !== undefined) {
      status.textContent = "Fixed rendition playback requires hls.js.";
      return;
    }
    if (!session && !engine && !native) {
      status.textContent = "HLS playback is unavailable in this browser";
      return;
    }

    beforePlay?.();
    const active: Session = session ?? {
      pending: false,
      buffering: false,
      lifetime: new AbortController(),
      onError() {
        if (session === active) reset("Could not load this video. Press Play to try again", "playback-error");
      },
      onWaiting() {
        if (session !== active || video.paused || video.ended) return;
        active.buffering = true;
        if (!active.pending && bufferingIndicator) bufferingIndicator.hidden = false;
      },
      onPlaying() {
        if (session !== active) return;
        active.buffering = false;
        if (bufferingIndicator) bufferingIndicator.hidden = true;
      },
      onPause() {
        if (session !== active) return;
        active.buffering = false;
        if (bufferingIndicator) bufferingIndicator.hidden = true;
      },
      onEnded() {
        if (session !== active) return;
        active.buffering = false;
        if (bufferingIndicator) bufferingIndicator.hidden = true;
      },
    };
    const starting = !session;
    session = active;
    active.pending = true;
    placeholder.dataset.state = "loading";
    status.textContent = "Loading video…";

    try {
      if (starting) {
        const playlist = delivery?.open(source, overrideLimit) ?? source;
        measurements?.start(!engine);
        video.addEventListener("error", active.onError);
        video.addEventListener("waiting", active.onWaiting);
        video.addEventListener("playing", active.onPlaying);
        video.addEventListener("pause", active.onPause);
        video.addEventListener("ended", active.onEnded);
        if (engine) {
          // A bounded buffer lets the scheduled slow phase affect an experiment run.
          active.engine = !overrideLimit
            ? new engine()
            : new engine({
              maxBufferLength: 12, maxMaxBufferLength: 12,
              ...(fixedHeight !== undefined && { autoStartLoad: false, preserveManualLevelOnError: true }),
            });
          if (fixedHeight !== undefined) {
            const fixedEngine = active.engine;
            fixedEngine.on(engine.Events.LEVEL_SWITCHING, (_event, { height }) => {
              if (session === active && height !== fixedHeight) {
                reset("The player could not maintain the selected rendition.", "playback-error");
              }
            });
            fixedEngine.on(engine.Events.MANIFEST_PARSED, (_event, { levels }) => {
              if (session !== active) return;
              const selected = levels.findIndex(({ height }) => height === fixedHeight);
              if (selected < 0) {
                reset(`This video does not have a ${fixedHeight}p rendition.`, "playback-error");
                return;
              }
              fixedEngine.startLevel = selected;
              fixedEngine.loadLevel = selected;
              fixedEngine.startLoad();
            });
          }
          active.engine.on(engine.Events.ERROR, (_event, data) => {
            if (data.fatal) active.onError();
          });
          if (measurements) {
            active.engine.on(engine.Events.FRAG_LOADED, (_event, { frag, part }) => {
              if (session !== active || frag.type !== "main" || typeof frag.sn !== "number" || part) return;
              const { aborted, loaded, loading } = frag.stats;
              if (!aborted) measurements.recordSegment(loaded, loading.end - loading.start);
            });
            active.engine.on(engine.Events.FRAG_BUFFERED, () => {
              if (session === active) measurements.refresh();
            });
          }
          active.engine.loadSource(playlist);
          if (session !== active) return;
          active.engine.attachMedia(video);
        } else {
          video.src = playlist;
        }
      }

      if (session !== active) return;
      await video.play();
      if (session !== active) return;
      video.controls = true;
      const moveFocus = video.ownerDocument.activeElement === playButton;
      status.textContent = "";
      placeholder.hidden = true;
      if (bufferingIndicator) bufferingIndicator.hidden = !(active.buffering && !video.paused && !video.ended);
      if (moveFocus) video.focus({ preventScroll: true });
    } catch (error) {
      if (session !== active) return;
      if (error instanceof Error && error.name === "NotAllowedError") {
        if (overrideLimit === 0) {
          reset("Playback was blocked. Try starting the test again.", "playback-error");
          return;
        }
        active.buffering = false;
        if (bufferingIndicator) bufferingIndicator.hidden = true;
        placeholder.dataset.state = "idle";
        status.textContent = "Playback was blocked. Press Play to try again";
      } else {
        active.onError();
      }
    } finally {
      active.pending = false;
    }
  }

  video.controls = false;
  playButton.addEventListener("click", () => { void play(); });
  function stop(): void {
    reset(source ? "Ready to play" : "No video loaded");
  }

  function restart(overrideLimit?: number, fixedHeight?: number): AbortSignal | undefined {
    stop();
    void play(overrideLimit, fixedHeight);
    return session?.lifetime.signal;
  }

  return {
    select, stop, restart, startNetworkTest: () => restart(0),
    supportsFixedRendition: () => Boolean(playbackEngine(Boolean(video.canPlayType("application/vnd.apple.mpegurl")))),
  };
}
