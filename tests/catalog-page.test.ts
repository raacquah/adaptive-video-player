import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";

test("playback measurements are stacked in the conditions sidebar", async () => {
  const window = new Window({ settings: { disableCSSFileLoading: true } });
  window.document.write(readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8"));

  try {
    const measurements = window.document.querySelector(".playback-measurements");
    assert.ok(measurements);
    assert.equal(measurements.parentElement?.tagName, "ASIDE");
    assert.deepEqual(
      Array.from(measurements.querySelectorAll("dt"), (item) => item.textContent?.trim()),
      ["Video resolution", "Buffered video", "Recent download speed"],
    );
    assert.equal(measurements.getAttribute("aria-label"), "Playback measurements");
    assert.equal(measurements.querySelector("h2"), null);
  } finally {
    await window.happyDOM.abort();
  }
});

test("player toolbar uses accessible icon controls and hides unnecessary helper copy", async () => {
  const window = new Window({ settings: { disableCSSFileLoading: true } });
  window.document.write(readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8"));

  try {
    const get = (id: string) => window.document.getElementById(id);
    assert.equal(get("sound-toggle")?.querySelector("svg") !== null, true);
    assert.equal(get("restart-video")?.querySelector("svg") !== null, true);
    assert.equal(get("fullscreen-toggle")?.querySelector("svg") !== null, true);
    assert.equal(get("sound-toggle")?.getAttribute("aria-label"), "Turn sound on");
    assert.equal(get("playback-speed")?.getAttribute("type"), "range");
    assert.equal(get("measured-rate")?.parentElement?.nextElementSibling, null);
    assert.equal(window.document.querySelector(".section-heading span"), null);
    assert.doesNotMatch(window.document.body.textContent ?? "", /See how connection speed|Use your connection as it is|Auto uses your available connection speed|The limit applies to all downloads/);
  } finally {
    await window.happyDOM.abort();
  }
});

test("the page loads a replaceable catalog, saves safe labels per video and restores defaults", async () => {
  const window = new Window({
    url: "http://localhost:3000",
    settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true },
  });
  window.document.write(readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8"));
  const keys = ["window", "document", "fetch"];
  const saved = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const calls: string[] = [];
  Object.defineProperties(globalThis, {
    window: { value: window, configurable: true, writable: true },
    document: { value: window.document, configurable: true, writable: true },
    fetch: { value: async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify([
        { id: "alpha", title: "First default", description: "First notes", playlistUrl: null },
        { id: "beta", title: "Second default", description: "", playlistUrl: "/media/test/second/master.m3u8" },
      ]), { headers: { "Content-Type": "application/json" } });
    }, configurable: true, writable: true },
  });

  try {
    await import("../frontend/src/app.ts");
    await new Promise<void>((resolve) => setImmediate(resolve));
    const get = (id: string) => window.document.getElementById(id)!;
    const selector = get("video-selection") as unknown as HTMLSelectElement;
    assert.equal(selector.options.length, 2);
    assert.equal(get("video-title").textContent, "First default");

    (get("video-name") as unknown as HTMLInputElement).value = "<img src=x onerror=alert(1)>";
    (get("video-notes") as unknown as HTMLTextAreaElement).value = "Personal notes";
    get("video-details-form").dispatchEvent(new window.Event("submit", { cancelable: true }));
    assert.equal(get("video-title").textContent, "<img src=x onerror=alert(1)>");
    assert.equal(get("video-title").querySelector("img"), null);
    assert.equal(selector.selectedOptions[0]?.textContent, "<img src=x onerror=alert(1)>");
    assert.equal(get("details-feedback").textContent, "Saved in this browser.");

    selector.value = "beta";
    selector.dispatchEvent(new window.Event("change") as unknown as Event);
    assert.equal(get("video-title").textContent, "Second default");
    assert.equal(get("video-status").textContent, "Ready to play");
    assert.equal(get("video").getAttribute("src"), null);
    assert.deepEqual(calls, ["/video-catalog.json"]);
    selector.value = "alpha";
    selector.dispatchEvent(new window.Event("change") as unknown as Event);
    assert.equal(get("video-description").textContent, "Personal notes");
    get("reset-video-details").click();
    assert.equal(get("video-title").textContent, "First default");
    assert.equal(get("video-description").textContent, "First notes");
    assert.equal(get("video").getAttribute("src"), null);
    assert.deepEqual(calls, ["/video-catalog.json"]);
  } finally {
    for (const key of keys) {
      const descriptor = saved.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await window.happyDOM.abort();
  }
});
