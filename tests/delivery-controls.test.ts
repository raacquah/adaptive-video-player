import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";
import { setupDeliveryControls } from "../frontend/src/delivery-controls.ts";

test("delivery controls serialize updates and preserve the selected condition across source changes", async (t) => {
  const window = new Window({
    settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true },
  });
  window.document.write(readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8"));
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await window.happyDOM.abort();
  });

  const calls: { url: string; method: string | undefined; response: PromiseWithResolvers<Response> }[] = [];
  globalThis.fetch = async (url, options) => {
    const response = Promise.withResolvers<Response>();
    calls.push({ url: String(url), method: options?.method, response });
    return response.promise;
  };
  const get = <T extends HTMLElement>(id: string) => window.document.getElementById(id) as unknown as T;
  const auto = get<HTMLButtonElement>("delivery-auto");
  const manual = get<HTMLButtonElement>("delivery-manual");
  const slider = get<HTMLInputElement>("delivery-limit");
  const settings = get("delivery-settings");
  const controls = setupDeliveryControls(auto, manual, settings, slider, get("delivery-value"), get("controls-status"));
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(auto.disabled, true);
  const source = "/media/test/example/master.m3u8";
  controls.select(true);
  const scoped = controls.open(source);
  const path = scoped.slice(0, -source.length - 2);
  assert.match(path, /^\/delivery\/[a-f0-9]{32}$/);
  assert.equal(auto.getAttribute("aria-pressed"), "true");
  assert.equal(settings.getAttribute("aria-hidden"), "true");
  assert.equal(calls.length, 0);

  manual.click();
  assert.equal(settings.getAttribute("aria-hidden"), "false");
  assert.equal(settings.inert, false);
  assert.equal(calls[0].url, `${path}/cap?kbps=1500`);
  for (const value of ["750", "1000"]) {
    slider.value = value;
    slider.dispatchEvent(new window.Event("input") as unknown as Event);
  }
  assert.equal(calls.length, 1);
  calls[0].response.resolve(new Response(null, { status: 204 }));
  await settle();
  assert.equal(calls[1].url, `${path}/cap?kbps=1000`);
  assert.equal(slider.getAttribute("aria-valuetext"), "1 Mbps");

  controls.close();
  controls.select(false);
  assert.equal(auto.disabled, true);
  controls.select(true);
  manual.click();
  const next = controls.open(source);
  assert.notEqual(next, scoped);
  assert.match(next, /\/1000\/media\/test\//);
  assert.equal(manual.getAttribute("aria-pressed"), "true");
  calls[1].response.resolve(new Response(null, { status: 204 }));
  await settle();
  assert.equal(calls[2].method, "DELETE");
  assert.equal(calls[2].url, `${path}/cap`);
  calls[2].response.resolve(new Response(null, { status: 204 }));
  assert.equal(settings.getAttribute("aria-hidden"), "false");
});

test("delivery mode and manual limit are restored after a page reload", async (t) => {
  const createWindow = () => new Window({
    url: "http://localhost:3000",
    settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true },
  });

  const windows: Window[] = [];
  t.after(async () => { await Promise.all(windows.map((window) => window.happyDOM.abort())); });

  function controlsFor(window: Window) {
    window.document.write(readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8"));
    const get = <T extends HTMLElement>(id: string) => window.document.getElementById(id) as unknown as T;
    const auto = get<HTMLButtonElement>("delivery-auto");
    const manual = get<HTMLButtonElement>("delivery-manual");
    const slider = get<HTMLInputElement>("delivery-limit");
    const settings = get("delivery-settings");
    const value = get("delivery-value");
    const controls = setupDeliveryControls(auto, manual, settings, slider, value, get("controls-status"));
    return { auto, manual, slider, settings, value, controls };
  }

  const firstWindow = createWindow();
  windows.push(firstWindow);
  const first = controlsFor(firstWindow);
  first.controls.select(true);
  first.manual.click();
  first.slider.value = "1000";
  first.slider.dispatchEvent(new firstWindow.Event("input") as unknown as Event);
  assert.equal(firstWindow.localStorage.getItem("abr-player:delivery-mode"), "manual");
  assert.equal(firstWindow.localStorage.getItem("abr-player:delivery-limit"), "1000");

  const manualWindow = createWindow();
  windows.push(manualWindow);
  manualWindow.localStorage.setItem("abr-player:delivery-mode", firstWindow.localStorage.getItem("abr-player:delivery-mode")!);
  manualWindow.localStorage.setItem("abr-player:delivery-limit", firstWindow.localStorage.getItem("abr-player:delivery-limit")!);
  const manualState = controlsFor(manualWindow);
  manualState.controls.select(true);
  assert.equal(manualState.manual.getAttribute("aria-pressed"), "true");
  assert.equal(manualState.settings.getAttribute("aria-hidden"), "false");
  assert.equal(manualState.settings.inert, false);
  assert.equal(manualState.slider.value, "1000");
  assert.match(manualState.controls.open("/media/test/example/master.m3u8"), /\/1000\/media\/test\//);

  first.auto.click();
  assert.equal(firstWindow.localStorage.getItem("abr-player:delivery-mode"), "auto");

  const autoWindow = createWindow();
  windows.push(autoWindow);
  autoWindow.localStorage.setItem("abr-player:delivery-mode", firstWindow.localStorage.getItem("abr-player:delivery-mode")!);
  autoWindow.localStorage.setItem("abr-player:delivery-limit", firstWindow.localStorage.getItem("abr-player:delivery-limit")!);
  const autoState = controlsFor(autoWindow);
  assert.equal(autoState.auto.getAttribute("aria-pressed"), "true");
  assert.equal(autoState.manual.getAttribute("aria-pressed"), "false");
  assert.equal(autoState.settings.getAttribute("aria-hidden"), "true");
  assert.equal(autoState.settings.inert, true);

  const source = "/media/test/example/master.m3u8";
  for (const [mode, saved, expected] of [
    ["manual", "750", 800],
    ["manual", "1750", 1800],
    ["manual", "760", 1500],
    ["manual", "5250", 1500],
    ["auto", "4750", 4800],
  ] as const) {
    const restoredWindow = createWindow();
    windows.push(restoredWindow);
    restoredWindow.localStorage.setItem("abr-player:delivery-mode", mode);
    restoredWindow.localStorage.setItem("abr-player:delivery-limit", saved);
    const restored = controlsFor(restoredWindow);
    restored.controls.select(true);
    if (mode === "auto") {
      assert.equal(restored.auto.getAttribute("aria-pressed"), "true");
      restored.manual.click();
    }
    assert.equal(restored.slider.value, String(expected), `restoring ${saved} kbps`);
    assert.equal(restored.value.textContent, `${expected / 1000} Mbps`);
    assert.equal(restored.slider.getAttribute("aria-valuetext"), restored.value.textContent);
    assert.match(restored.controls.open(source), new RegExp(`/${expected}/media/test/`));
  }
});

test("experiment caps apply to one session without overwriting the saved delivery setting", async (t) => {
  const window = new Window({ url: "http://localhost:3000" });
  const originalFetch = globalThis.fetch;
  t.after(async () => { globalThis.fetch = originalFetch; await window.happyDOM.abort(); });
  globalThis.fetch = async () => new Response(null, { status: 204 });
  window.localStorage.setItem("abr-player:delivery-mode", "manual");
  window.localStorage.setItem("abr-player:delivery-limit", "1750");
  const get = <T extends HTMLElement>(tag: string) => window.document.createElement(tag) as unknown as T;
  const auto = get<HTMLButtonElement>("button");
  const manual = get<HTMLButtonElement>("button");
  const slider = get<HTMLInputElement>("input");
  slider.type = "range";
  slider.min = "500";
  slider.max = "5000";
  slider.step = "100";
  slider.defaultValue = "1500";
  const controls = setupDeliveryControls(auto, manual, get("div"), slider, get("span"), get("p"));
  const source = "/media/test/example/master.m3u8";
  controls.select(true);
  assert.match(controls.open(source, 5000), /\/5000\/media/);
  assert.equal(auto.disabled, true);
  assert.equal(slider.disabled, true);
  assert.equal(await controls.setExperimentLimit(500), true);
  assert.equal(slider.value, "500");
  assert.equal(window.localStorage.getItem("abr-player:delivery-limit"), "1750");
  controls.close();
  assert.equal(slider.value, "1800");
  assert.match(controls.open(source, 0), /\/0\/media/);
  assert.equal(manual.disabled, true);
  assert.equal(slider.disabled, true);
  assert.equal(await controls.setExperimentLimit(500), false);
  assert.equal(window.localStorage.getItem("abr-player:delivery-mode"), "manual");
  assert.equal(window.localStorage.getItem("abr-player:delivery-limit"), "1750");
  controls.close();
  assert.match(controls.open(source), /\/1800\/media/);
  assert.equal(auto.disabled, false);
});

test("clicking away from the bandwidth thumb animates its value to the selected step", async (t) => {
  const window = new Window({
    settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true },
  });
  window.document.write(readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8"));
  t.after(() => window.happyDOM.abort());

  const get = <T extends HTMLElement>(id: string) => window.document.getElementById(id) as unknown as T;
  const slider = get<HTMLInputElement>("delivery-limit");
  const frames: Array<(time: number) => void> = [];
  Object.defineProperty(window, "requestAnimationFrame", {
    configurable: true,
    value: (callback: (time: number) => void) => { frames.push(callback); return frames.length; },
  });
  Object.defineProperty(window, "cancelAnimationFrame", { configurable: true, value: () => undefined });
  slider.getBoundingClientRect = () => ({
    left: 0, top: 0, right: 100, bottom: 44, width: 100, height: 44, x: 0, y: 0, toJSON() {},
  });
  const controls = setupDeliveryControls(
    get("delivery-auto"), get("delivery-manual"), get("delivery-settings"), slider,
    get("delivery-value"), get("controls-status"),
  );
  controls.select(true);
  const pointer = new window.PointerEvent("pointerdown", {
    button: 0, clientX: 100, pointerType: "mouse", cancelable: true,
  });
  slider.dispatchEvent(pointer);
  assert.equal(pointer.defaultPrevented, true);
  assert.equal(frames.length, 1);
  assert.equal(slider.value, "1500");
  frames.shift()!(1000);
  frames.shift()!(1220);
  assert.equal(slider.value, "5000");
  assert.equal(get("delivery-value").textContent, "5 Mbps");
});
