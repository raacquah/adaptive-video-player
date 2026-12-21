interface SafariVideo extends HTMLVideoElement {
  webkitDisplayingFullscreen?: boolean;
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
}

export function setupFullscreen(
  shell: HTMLElement,
  surface: HTMLElement,
  video: SafariVideo,
  button: HTMLButtonElement,
  feedback: HTMLElement,
): void {
  const document = shell.ownerDocument;
  let busy = false;
  let lastTouchToggle = -Infinity;
  let lastTap: { time: number; x: number; y: number } | undefined;
  let touchStart: { id: number; x: number; y: number } | undefined;

  function isActive(): boolean {
    return document.fullscreenElement === shell || Boolean(video.webkitDisplayingFullscreen) || shell.classList.contains("expanded-player");
  }

  function render(): void {
    const active = isActive();
    button.textContent = active ? "Exit fullscreen" : "Fullscreen";
    button.setAttribute("aria-pressed", String(active));
    button.setAttribute("aria-label", active ? "Exit fullscreen" : "Enter fullscreen");
  }

  async function exit(): Promise<void> {
    if (document.fullscreenElement === shell) await document.exitFullscreen();
    else if (video.webkitDisplayingFullscreen) video.webkitExitFullscreen?.();
    shell.classList.remove("expanded-player");
    document.body.classList.remove("player-expanded");
    render();
  }

  async function toggle(): Promise<void> {
    if (busy) return;
    busy = true;
    feedback.textContent = "";
    try {
      if (isActive()) {
        await exit();
      } else if (typeof shell.requestFullscreen === "function" && document.fullscreenEnabled !== false) {
        await shell.requestFullscreen();
      } else if (video.webkitEnterFullscreen && video.readyState > 0) {
        // Older iPhone browsers expose fullscreen on the video itself.
        video.webkitEnterFullscreen();
      } else {
        shell.classList.add("expanded-player");
        document.body.classList.add("player-expanded");
        feedback.textContent = "Expanded view. This browser does not offer fullscreen here.";
      }
      render();
    } catch {
      feedback.textContent = "Fullscreen could not be changed. Try the fullscreen button or the video's own controls.";
    } finally {
      busy = false;
    }
  }

  button.addEventListener("click", () => { void toggle(); });
  document.addEventListener("fullscreenchange", render);
  video.addEventListener("webkitbeginfullscreen", render);
  video.addEventListener("webkitendfullscreen", render);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isActive()) {
      void exit().catch(() => { feedback.textContent = "Use the video's fullscreen control to exit."; });
    }
  });

  surface.addEventListener("dblclick", (event) => {
    // Touch can also generate a synthetic double-click; handle it only once.
    if (event.timeStamp - lastTouchToggle < 700) return;
    event.preventDefault();
    void toggle();
  });
  surface.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "touch" && event.isPrimary) {
      touchStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
    }
  });
  surface.addEventListener("pointercancel", () => { touchStart = undefined; lastTap = undefined; });
  surface.addEventListener("pointerup", (event) => {
    if (event.pointerType !== "touch" || !event.isPrimary || touchStart?.id !== event.pointerId) return;
    const moved = Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y);
    touchStart = undefined;
    // Let scrubbing and the native controls at the bottom keep their gestures.
    const bounds = surface.getBoundingClientRect();
    if (moved > 24 || event.clientY > bounds.bottom - 48) { lastTap = undefined; return; }
    const tap = { time: event.timeStamp, x: event.clientX, y: event.clientY };
    if (lastTap && tap.time - lastTap.time < 350 && Math.hypot(tap.x - lastTap.x, tap.y - lastTap.y) < 36) {
      event.preventDefault();
      lastTouchToggle = event.timeStamp;
      lastTap = undefined;
      void toggle();
    } else {
      lastTap = tap;
    }
  });
  render();
}
