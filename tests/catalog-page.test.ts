import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Window } from "happy-dom";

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
