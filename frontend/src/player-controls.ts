export const PLAYBACK_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export function setupPlaybackControls(
  video: HTMLVideoElement,
  soundButton: HTMLButtonElement,
  speedSlider: HTMLInputElement,
  speedValue: HTMLOutputElement,
): void {
  const browser = video.ownerDocument.defaultView;
  let muted = true;
  let speed = 1;
  try {
    muted = browser?.localStorage.getItem("abr-player:muted") !== "false";
    const savedSpeed = Number(browser?.localStorage.getItem("abr-player:playback-speed"));
    if (PLAYBACK_SPEEDS.some((value) => value === savedSpeed)) speed = savedSpeed;
  } catch { /* Keep usable defaults when browser storage is unavailable. */ }

  function savePreference(key: string, value: string): void {
    try { browser?.localStorage.setItem(`abr-player:${key}`, value); } catch { /* Playback does not depend on storage. */ }
  }

  function showSound(): void {
    const soundOff = video.muted || video.volume === 0;
    soundButton.setAttribute("aria-pressed", String(!soundOff));
    soundButton.setAttribute("aria-label", soundOff ? "Turn sound on" : "Turn sound off");
    savePreference("muted", String(soundOff));
  }

  function showSpeed(): void {
    // Native video controls can also change playback speed.
    const supported = PLAYBACK_SPEEDS.some((value) => value === video.playbackRate);
    speedSlider.value = supported ? String(video.playbackRate) : "";
    const label = supported
      ? `${Number.isInteger(video.playbackRate) ? video.playbackRate.toFixed(1) : video.playbackRate}x`
      : "Custom";
    speedValue.value = label;
    speedValue.textContent = label;
    speedSlider.setAttribute("aria-valuetext", label);
    if (supported) savePreference("playback-speed", String(video.playbackRate));
  }

  video.muted = muted;
  video.defaultPlaybackRate = speed;
  video.playbackRate = speed;
  soundButton.addEventListener("click", () => {
    const soundOff = video.muted || video.volume === 0;
    video.muted = !soundOff;
    if (soundOff && video.volume === 0) video.volume = 1;
    showSound();
  });
  speedSlider.addEventListener("input", () => {
    const value = Number(speedSlider.value);
    if (PLAYBACK_SPEEDS.some((speed) => speed === value)) {
      video.defaultPlaybackRate = value;
      video.playbackRate = value;
    }
    showSpeed();
  });
  video.addEventListener("volumechange", showSound);
  video.addEventListener("ratechange", showSpeed);
  showSound();
  showSpeed();
}

export function setupPlaybackToolbar(shell: HTMLElement): void {
  const browser = shell.ownerDocument.defaultView;
  let hideTimer: number | undefined;

  function showTemporarily(): void {
    if (!browser) return;
    browser.clearTimeout(hideTimer);
    shell.classList.add("controls-visible");
    hideTimer = browser.setTimeout(() => {
      if (!shell.matches(":focus-within")) shell.classList.remove("controls-visible");
    }, 2000);
  }

  shell.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") showTemporarily();
  });
  shell.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse") showTemporarily();
  });
  shell.addEventListener("focusin", () => {
    browser?.clearTimeout(hideTimer);
    shell.classList.add("controls-visible");
  });
  shell.addEventListener("focusout", (event) => {
    if (!shell.contains(event.relatedTarget as Node | null)) showTemporarily();
  });
}

export function formatPlaybackTime(seconds: number): string {
  const whole = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = Math.floor(whole / 60);
  const remainder = String(whole % 60).padStart(2, "0");
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${remainder}` : `${minutes}:${remainder}`;
}

export function setupTimeline(
  video: HTMLVideoElement,
  seek: HTMLInputElement,
  buffered: HTMLElement,
  played: HTMLElement,
  elapsed: HTMLElement,
  total: HTMLElement,
): void {
  function render(): void {
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const position = duration && Number.isFinite(video.currentTime) ? Math.min(duration, Math.max(0, video.currentTime)) : 0;
    seek.disabled = !duration;
    seek.max = String(duration);
    seek.value = String(position);
    seek.setAttribute("aria-valuetext", `${formatPlaybackTime(position)} of ${formatPlaybackTime(duration)}`);
    elapsed.textContent = formatPlaybackTime(position);
    total.textContent = formatPlaybackTime(duration);
    played.style.width = `${duration ? position / duration * 100 : 0}%`;
    buffered.replaceChildren();
    if (!duration) return;
    for (let i = 0; i < video.buffered.length; i++) {
      const start = Math.max(0, Math.min(duration, video.buffered.start(i)));
      const end = Math.max(start, Math.min(duration, video.buffered.end(i)));
      const range = buffered.ownerDocument.createElement("span");
      range.style.left = `${start / duration * 100}%`;
      range.style.width = `${(end - start) / duration * 100}%`;
      buffered.append(range);
    }
  }
  seek.addEventListener("input", () => {
    if (seek.disabled || !Number.isFinite(video.duration)) return;
    const target = Number(seek.value);
    if (Number.isFinite(target)) video.currentTime = Math.max(0, Math.min(video.duration, target));
    render();
  });
  for (const event of ["loadedmetadata", "durationchange", "timeupdate", "progress", "seeking", "seeked", "emptied", "ended"]) {
    video.addEventListener(event, render);
  }
  render();
}
