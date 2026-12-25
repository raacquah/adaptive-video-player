import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import { setupPlaybackControls, setupPlaybackToolbar, setupTimeline, formatPlaybackTime, PLAYBACK_SPEEDS } from "../frontend/src/player-controls.js";
import { setupTheme } from "../frontend/src/theme.js";
import { setupFullscreen } from "../frontend/src/fullscreen.js";

const html = readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8");
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test("saved theme is applied before the page stylesheet loads", () => {
  const bootstrap = html.match(/<script id="theme-bootstrap">([\s\S]*?)<\/script>/);
  assert.ok(bootstrap);
  assert.ok(html.indexOf('<script id="theme-bootstrap">') < html.indexOf('<link rel="stylesheet" href="/styles.css"'));

  const root = { dataset: {} as Record<string, string> };
  runInNewContext(bootstrap[1], {
    document: { documentElement: root },
    window: {
      localStorage: { getItem: (key: string) => key === "abr-player:theme" ? "dark" : "manual" },
      matchMedia: () => ({ matches: false }),
    },
  });
  assert.equal(root.dataset.theme, "dark");
  assert.equal(root.dataset.deliveryMode, "manual");
});

function page() {
  const window = new Window({
    url: "http://localhost:3000",
    settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true },
  });
  window.document.write(html);
  const get = (id: string) => window.document.getElementById(id)!;
  return { window, document: window.document, get };
}

test("theme choice is restored and toggled independently from system preference", () => {
  const { window, document, get } = page();
  window.localStorage.setItem("abr-player:theme", "dark");
  const button = get("theme-toggle") as unknown as HTMLButtonElement;
  const compactButton = get("compact-theme-toggle") as unknown as HTMLButtonElement;
  compactButton.disabled = false;
  setupTheme(button, compactButton);
  assert.equal(document.documentElement.dataset.theme, "dark");
  assert.equal(button.getAttribute("aria-label"), "Switch to light mode");
  assert.equal(compactButton.getAttribute("aria-label"), "Switch to light mode");
  compactButton.click();
  assert.equal(document.documentElement.dataset.theme, "light");
  assert.equal(window.localStorage.getItem("abr-player:theme"), "light");
  assert.equal(button.getAttribute("aria-pressed"), "false");
  assert.equal(button.getAttribute("aria-label"), "Switch to dark mode");
  assert.equal(compactButton.getAttribute("aria-pressed"), "false");
  button.click();
  assert.equal(document.documentElement.dataset.theme, "dark");
  assert.equal(compactButton.getAttribute("aria-pressed"), "true");
  window.happyDOM.abort();
});

test("sound and all eight speed steps update the media element and saved preferences", () => {
  const { window, get } = page();
  const video = get("video") as unknown as HTMLVideoElement;
  const sound = get("sound-toggle");
  const speed = get("playback-speed") as unknown as HTMLInputElement;
  const speedValue = get("playback-speed-value") as unknown as HTMLOutputElement;
  setupPlaybackControls(video, sound as unknown as HTMLButtonElement, speed, speedValue);
  assert.equal(video.muted, true);
  sound.click();
  assert.equal(video.muted, false);
  assert.equal(sound.getAttribute("aria-label"), "Turn sound off");
  assert.equal(window.localStorage.getItem("abr-player:muted"), "false");
  video.volume = 0;
  video.dispatchEvent(new window.Event("volumechange") as unknown as Event);
  assert.equal(sound.getAttribute("aria-label"), "Turn sound on");
  sound.click();
  assert.equal(video.muted, false);
  assert.equal(video.volume, 1);
  assert.equal(Number(speed.min), PLAYBACK_SPEEDS[0]);
  assert.equal(Number(speed.max), PLAYBACK_SPEEDS.at(-1));
  assert.equal(Number(speed.step), 0.25);
  for (const value of PLAYBACK_SPEEDS) {
    speed.value = String(value);
    speed.dispatchEvent(new window.Event("input") as unknown as Event);
    assert.equal(video.playbackRate, value);
    assert.equal(video.defaultPlaybackRate, value);
    assert.equal(window.localStorage.getItem("abr-player:playback-speed"), String(value));
  }
  assert.equal(speedValue.textContent, "2.0x");
  video.playbackRate = 1.25;
  video.dispatchEvent(new window.Event("ratechange") as unknown as Event);
  assert.equal(speed.value, "1.25");
  assert.equal(speedValue.textContent, "1.25x");
  window.happyDOM.abort();
});

test("the playback toolbar appears for two seconds after mouse hover and stays available to keyboard focus", () => {
  const { window, get } = page();
  const shell = get("player-shell");
  let expire: (() => void) | undefined;
  Object.defineProperty(window, "setTimeout", {
    configurable: true,
    value: (callback: () => void, delay: number) => {
      assert.equal(delay, 2000);
      expire = callback;
      return 1;
    },
  });
  Object.defineProperty(window, "clearTimeout", { configurable: true, value: () => undefined });
  setupPlaybackToolbar(shell as unknown as HTMLElement);
  shell.dispatchEvent(new window.PointerEvent("pointermove", { pointerType: "mouse" }));
  assert.equal(shell.classList.contains("controls-visible"), true);
  assert.ok(expire);
  expire();
  assert.equal(shell.classList.contains("controls-visible"), false);
  get("sound-toggle").dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
  assert.equal(shell.classList.contains("controls-visible"), true);
  window.happyDOM.abort();
});

function fullscreenPage(native: boolean) {
  const state = page();
  const shell = state.get("player-shell") as unknown as HTMLElement;
  const surface = state.get("video-surface") as unknown as HTMLElement;
  const button = state.get("fullscreen-toggle");
  const video = state.get("video") as unknown as HTMLVideoElement;
  const feedback = state.get("player-feedback");
  let requests = 0;
  Object.defineProperty(state.document, "fullscreenEnabled", { value: native, configurable: true });
  Object.defineProperty(state.document, "fullscreenElement", { value: null, writable: true, configurable: true });
  const change = (value: HTMLElement | null) => {
    Object.defineProperty(state.document, "fullscreenElement", { value, writable: true, configurable: true });
    state.document.dispatchEvent(new state.window.Event("fullscreenchange"));
  };
  shell.requestFullscreen = async () => { requests++; change(shell); };
  state.document.exitFullscreen = async () => { change(null); };
  surface.getBoundingClientRect = () => ({ top: 0, left: 0, bottom: 300, right: 500, width: 500, height: 300, x: 0, y: 0, toJSON() {} });
  setupFullscreen(shell, surface, video, button as unknown as HTMLButtonElement, feedback as unknown as HTMLElement);
  return { ...state, shell, surface, button, feedback, change, requests: () => requests };
}

test("fullscreen button, Escape and browser-initiated exit stay synchronized", async () => {
  const state = fullscreenPage(true);
  state.button.click();
  await settle();
  assert.equal(state.document.fullscreenElement, state.shell);
  assert.equal(state.button.getAttribute("aria-label"), "Exit fullscreen");
  state.document.dispatchEvent(new state.window.KeyboardEvent("keydown", { key: "Escape" }));
  await settle();
  assert.equal(state.document.fullscreenElement, null);
  assert.equal(state.button.getAttribute("aria-label"), "Enter fullscreen");
  state.button.click();
  await settle();
  state.change(null);
  assert.equal(state.button.getAttribute("aria-pressed"), "false");
  state.window.happyDOM.abort();
});

test("double-tap enters and exits fullscreen without a synthetic double-click reversing it", async () => {
  const state = fullscreenPage(true);
  function touch(type: string, time: number) {
    const event = new state.window.PointerEvent(type, { pointerType: "touch", pointerId: 1, isPrimary: true, clientX: 100, clientY: 100 });
    Object.defineProperty(event, "timeStamp", { value: time });
    state.surface.dispatchEvent(event as unknown as Event);
  }
  touch("pointerdown", 100); touch("pointerup", 120);
  touch("pointerdown", 240); touch("pointerup", 260);
  await settle();
  assert.equal(state.document.fullscreenElement, state.shell);
  const synthetic = new state.window.MouseEvent("dblclick");
  Object.defineProperty(synthetic, "timeStamp", { value: 270 });
  state.surface.dispatchEvent(synthetic as unknown as Event);
  await settle();
  assert.equal(state.requests(), 1);
  assert.equal(state.document.fullscreenElement, state.shell);
  touch("pointerdown", 1000); touch("pointerup", 1020);
  touch("pointerdown", 1140); touch("pointerup", 1160);
  await settle();
  assert.equal(state.document.fullscreenElement, null);
  state.window.happyDOM.abort();
});

test("expanded-view fallback exits cleanly and fullscreen denial is reported", async () => {
  const fallback = fullscreenPage(false);
  fallback.button.click();
  await settle();
  assert.equal(fallback.shell.classList.contains("expanded-player"), true);
  fallback.document.dispatchEvent(new fallback.window.KeyboardEvent("keydown", { key: "Escape" }));
  await settle();
  assert.equal(fallback.document.body.classList.contains("player-expanded"), false);
  assert.equal(fallback.shell.classList.contains("expanded-player"), false);
  fallback.window.happyDOM.abort();

  const denied = fullscreenPage(true);
  denied.shell.requestFullscreen = async () => { throw new Error("Denied"); };
  denied.button.click();
  await settle();
  assert.match(denied.feedback.textContent, /could not be changed/);
  assert.equal(denied.button.getAttribute("aria-pressed"), "false");
  denied.window.happyDOM.abort();
});

test("timeline handles unknown duration, disjoint buffered ranges, seeking and source reset", async () => {
  const window = new Window();
  try {
    const create = <T extends HTMLElement>(tag: string) => window.document.createElement(tag) as unknown as T;
    const video = create<HTMLVideoElement>("video");
    const seek = create<HTMLInputElement>("input");
    seek.type = "range";
    seek.min = "0";
    seek.step = "any";
    const buffered = create("div");
    const played = create("div");
    const elapsed = create("span");
    const total = create("span");
    let duration = Infinity;
    Object.defineProperties(video, {
      duration: { get: () => duration },
      buffered: { value: { length: 2, start: (i: number) => [0, 6][i], end: (i: number) => [4, 12][i] } },
    });
    const emit = (event: string) => video.dispatchEvent(new window.Event(event) as unknown as Event);

    setupTimeline(video, seek, buffered, played, elapsed, total);
    assert.equal(seek.disabled, true);
    assert.equal(total.textContent, "0:00");
    assert.equal(buffered.childElementCount, 0);
    duration = 10;
    emit("loadedmetadata");
    assert.equal(seek.disabled, false);
    assert.equal(total.textContent, "0:10");
    assert.equal(buffered.childElementCount, 2);
    const secondRange = buffered.children[1] as HTMLElement;
    assert.equal(secondRange.style.left, "60%");
    assert.equal(secondRange.style.width, "40%");
    seek.value = "5.5";
    seek.dispatchEvent(new window.Event("input") as unknown as Event);
    assert.equal(video.currentTime, 5.5);
    assert.equal(elapsed.textContent, "0:05");
    assert(Math.abs(Number.parseFloat(played.style.width) - 55) < 0.001);
    duration = NaN;
    emit("emptied");
    assert.equal(seek.disabled, true);
    assert.equal(elapsed.textContent, "0:00");
    assert.equal(total.textContent, "0:00");
    assert.equal(played.style.width, "0%");
    assert.equal(buffered.childElementCount, 0);
    assert.equal(formatPlaybackTime(-2), "0:00");
    assert.equal(formatPlaybackTime(3661.8), "1:01:01");
  } finally {
    await window.happyDOM.abort();
  }
});
