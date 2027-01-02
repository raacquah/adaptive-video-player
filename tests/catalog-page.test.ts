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
    assert.equal(window.document.querySelector(".video-library")?.previousElementSibling?.classList.contains("player-shell"), true);
    assert.deepEqual(
      Array.from(measurements.querySelectorAll("dt"), (item) => item.querySelector(".metric-label-full")?.textContent?.trim()),
      ["Video resolution", "Buffered video", "Media segment throughput"],
    );
    assert.deepEqual(
      Array.from(measurements.querySelectorAll("dt"), (item) => item.getAttribute("aria-label")),
      ["Video resolution", "Buffered video", "Media segment throughput"],
    );
    assert.deepEqual(
      Array.from(measurements.querySelectorAll(".metric-label-mobile"), (item) => item.textContent?.trim()),
      ["Resolution", "Buffer", "Media throughput"],
    );
    assert.equal(measurements.getAttribute("aria-label"), "Playback measurements");
    assert.equal(measurements.querySelector("h2"), null);
    assert.equal(window.document.getElementById("measured-buffer")?.parentElement?.textContent?.trim(), "N/A seconds");
    assert.equal(window.document.getElementById("measured-rate")?.parentElement?.textContent?.trim(), "N/A Mbps");
  } finally {
    await window.happyDOM.abort();
  }
});

test("player toolbar uses accessible icon controls and hides unnecessary helper copy", async () => {
  const window = new Window({ settings: { disableCSSFileLoading: true } });
  window.document.write(readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8"));

  try {
    const get = (id: string) => window.document.getElementById(id);
    assert.equal(window.document.title, "Streaming Speed Test");
    assert.equal(get("compact-header")?.querySelector("span")?.textContent, "Streaming Speed Test");
    assert.equal(window.document.querySelector("h1")?.textContent, "Streaming Speed Test");
    assert.equal(get("tour-speed-title")?.textContent, "Welcome to Streaming Speed Test");
    assert.equal(window.document.querySelectorAll(".tour-actions button").length, 3);
    assert.equal(get("sound-toggle")?.querySelector("svg") !== null, true);
    assert.equal(get("restart-video")?.querySelector("svg") !== null, true);
    assert.equal(get("fullscreen-toggle")?.querySelector("svg") !== null, true);
    assert.equal(get("sound-toggle")?.getAttribute("aria-label"), "Turn sound on");
    assert.equal(get("playback-speed")?.getAttribute("type"), "range");
    assert.equal(get("measured-rate")?.parentElement?.nextElementSibling, null);
    assert.equal(get("quick-tour")?.closest(".connection-check"), null);
    assert.equal(get("connection-speed-widget")?.tagName, "DETAILS");
    assert.equal(get("connection-speed-widget")?.hasAttribute("open"), false);
    assert.equal(get("connection-speed-widget")?.querySelector("summary")?.getAttribute("aria-controls"), "connection-check-panel");
    assert.equal(get("download-test-note")?.classList.contains("sr-only"), false);
    assert.equal(get("download-test-note")?.textContent, "Downloads up to 4 MB and stops video in this app.");
    assert.equal(get("download-test-checked")?.textContent, "Not yet");
    assert.equal(get("tab-lab")?.textContent, "Simulator");
    assert.equal(window.document.querySelector(".section-heading span"), null);
    assert.doesNotMatch(window.document.body.textContent ?? "", /See how connection speed|Use your connection as it is|Auto uses your available connection speed|The limit applies to all downloads/);
  } finally {
    await window.happyDOM.abort();
  }
});

test("the compact bounded connection check stays separate from playback throughput", async () => {
  const window = new Window({
    url: "http://localhost:3000",
    settings: { disableJavaScriptEvaluation: true, disableJavaScriptFileLoading: true, disableCSSFileLoading: true },
  });
  window.document.write(readFileSync(new URL("../frontend/index.html", import.meta.url), "utf8"));
  const media = window.document.getElementById("video")!;
  Object.defineProperty(media, "canPlayType", { value: () => "probably" });
  Object.defineProperty(media, "play", { value: () => Promise.resolve() });
  const keys = ["window", "document", "fetch"];
  const saved = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const calls: string[] = [];
  let downloadSignal: AbortSignal | null | undefined;
  let holdDownload = false;
  window.sessionStorage.setItem("abr-player:selected-tab", "tab-lab");
  window.localStorage.setItem("abr-player:video-details:v1:alpha", JSON.stringify({ title: "Old nickname" }));
  Object.defineProperties(globalThis, {
    window: { value: window, configurable: true, writable: true },
    document: { value: window.document, configurable: true, writable: true },
    fetch: { value: async (url: string, options?: RequestInit) => {
      calls.push(url);
      if (url === "/download-test") {
        downloadSignal = options?.signal;
        if (holdDownload) return new Promise((_, reject) => {
          downloadSignal?.addEventListener("abort", () => reject(downloadSignal?.reason), { once: true });
        });
        return new Response(new Uint8Array(4 * 1024 * 1024), {
          headers: { "Content-Type": "application/octet-stream" },
        });
      }
      return new Response(JSON.stringify([
        { id: "alpha", title: "First default", description: "First notes", playlistUrl: null },
        { id: "beta", title: "Second default", description: "<img src=x>", thumbnailUrl: "/posters/beta.jpg", playlistUrl: "/media/test/second/master.m3u8" },
      ]), { headers: { "Content-Type": "application/json" } });
    }, configurable: true, writable: true },
  });

  try {
    await import("../frontend/src/app.ts");
    await new Promise<void>((resolve) => setImmediate(resolve));
    const get = (id: string) => window.document.getElementById(id)!;
    const playerTab = get("tab-player");
    const diagnosticsTab = get("tab-diagnostics");
    const historyTab = get("tab-history");
    const labTab = get("tab-lab");
    const tabList = get("application-tabs");
    const video = get("video");
    const networkTestToggle = get("network-test-toggle") as unknown as HTMLButtonElement;
    const networkTestToggleLabel = get("network-test-toggle-label");
    const networkTestToggleMobileLabel = get("network-test-toggle-label-mobile");
    assert.equal(playerTab.getAttribute("aria-selected"), "false");
    assert.equal(labTab.getAttribute("aria-selected"), "true");
    assert.equal(get("panel-player").hidden, true);
    assert.equal(get("panel-lab").hidden, false);
    assert.ok(networkTestToggle.querySelector(".network-test-icon-play"));
    assert.ok(networkTestToggle.querySelector(".network-test-icon-pause"));
    assert.equal(networkTestToggle.getAttribute("aria-label"), "Start video playback test");
    assert.equal(networkTestToggleMobileLabel?.textContent, "Start test");
    assert.equal(networkTestToggle.parentElement?.id, "network-test-actions");
    assert.equal(get("network-test-actions").closest("#connection-speed-widget")?.id, "connection-speed-widget");
    assert.equal(get("panel-player").contains(get("network-test-actions")), false);
    assert.equal(get("video-poster").hidden, true);
    assert.equal(get("network-test-progress").hidden, true);
    assert.equal(get("download-test-value").textContent, "N/A");
    assert.equal(get("stop-network-test"), null);
    function pressTabKey(tab: typeof playerTab, key: string): void {
      const event = new window.KeyboardEvent("keydown", { key, cancelable: true });
      tab.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
    }
    playerTab.click();
    assert.equal(playerTab.getAttribute("aria-selected"), "true");
    assert.equal(window.sessionStorage.getItem("abr-player:selected-tab"), "tab-player");
    pressTabKey(playerTab, "ArrowRight");
    assert.equal(window.document.activeElement, diagnosticsTab);
    assert.equal(tabList.style.getPropertyValue("--tab-indicator-left"), "25%");
    assert.equal(window.sessionStorage.getItem("abr-player:selected-tab"), "tab-diagnostics");
    assert.equal(get("panel-player").hidden, true);
    assert.equal(get("panel-diagnostics").hidden, false);
    assert.equal(playerTab.tabIndex, -1);
    historyTab.click();
    assert.equal(tabList.style.getPropertyValue("--tab-indicator-left"), "50%");
    assert.equal(get("panel-history").hidden, false);
    assert.equal(get("panel-diagnostics").hidden, true);
    pressTabKey(historyTab, "End");
    assert.equal(tabList.style.getPropertyValue("--tab-indicator-left"), "75%");
    assert.equal(window.document.activeElement, labTab);
    assert.equal(get("panel-lab").hidden, false);
    pressTabKey(labTab, "ArrowRight");
    assert.equal(tabList.style.getPropertyValue("--tab-indicator-left"), "0%");
    assert.equal(window.document.activeElement, playerTab);
    assert.equal(playerTab.tabIndex, 0);
    assert.equal(get("panel-player").hidden, false);
    assert.equal(get("panel-lab").hidden, true);
    assert.equal(get("video"), video);
    assert.deepEqual(calls, ["/video-catalog.json"]);
    const selector = get("video-selection") as unknown as HTMLSelectElement;
    assert.equal(selector.options.length, 2);
    assert.equal(get("video-title").textContent, "First default");

    assert.equal(get("video-details-form"), null);
    assert.equal(selector.selectedOptions[0]?.textContent, "First default");
    labTab.click();
    get("choose-experiment-video").click();
    assert.equal(get("panel-player").hidden, false);
    assert.equal(selector.value, "alpha");
    assert.equal(get("video").getAttribute("src"), null);

    selector.value = "beta";
    selector.dispatchEvent(new window.Event("change") as unknown as Event);
    assert.equal(get("video-title").textContent, "Second default");
    assert.equal(get("video-description").textContent, "<img src=x>");
    assert.equal(get("video-description").querySelector("img"), null);
    assert.equal(get("video-poster").getAttribute("src"), "/posters/beta.jpg");
    assert.equal(get("video-poster").hidden, false);
    assert.equal(get("video-status").textContent, "Ready to play");
    assert.equal(get("video").getAttribute("src"), null);
    assert.deepEqual(calls, ["/video-catalog.json"]);
    selector.value = "alpha";
    selector.dispatchEvent(new window.Event("change") as unknown as Event);
    assert.equal(get("video-title").textContent, "First default");
    assert.equal(get("video-description").textContent, "First notes");
    assert.equal(get("video").getAttribute("src"), null);
    assert.deepEqual(calls, ["/video-catalog.json"]);

    selector.value = "beta";
    selector.dispatchEvent(new window.Event("change") as unknown as Event);
    get("connection-speed-widget").setAttribute("open", "");
    get("download-test-button").click();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(calls.filter((url) => url === "/download-test").length, 1);
    assert.equal(get("download-test-status").textContent, "Complete");
    assert.match(get("download-test-checked").getAttribute("datetime") ?? "", /^\d{4}-\d\d-\d\dT/);
    assert.notEqual(get("download-test-checked").textContent, "Not yet");
    const lastCheckedAt = get("download-test-checked").getAttribute("datetime");
    assert.equal(video.getAttribute("src"), null);
    holdDownload = true;
    get("download-test-button").click();
    assert.equal(downloadSignal?.aborted, false);
    assert.equal(get("download-test-progress").hidden, false);
    assert.equal(get("download-test-status").textContent, "Checking…");
    networkTestToggle.click();
    assert.equal(downloadSignal?.aborted, true);
    assert.equal(get("download-test-status").textContent, "Download check stopped.");
    assert.equal(get("download-test-progress").hidden, true);
    assert.equal(get("download-test-value").textContent, "N/A");
    assert.equal(get("download-test-checked").getAttribute("datetime"), lastCheckedAt);
    assert.equal(networkTestToggleLabel.textContent, "Stop video playback test");
    assert.equal(networkTestToggleMobileLabel?.textContent, "Stop test");
    assert.equal(networkTestToggle.getAttribute("aria-label"), "Stop video playback test");
    assert.equal(networkTestToggle.disabled, false);
    assert.equal(get("network-test-result").textContent, "Video playback test running");
    assert.equal(get("network-test-progress").hidden, false);
    assert.equal(get("network-test-progress").getAttribute("aria-valuenow"), "0");
    assert.equal(get("connection-speed-widget").hasAttribute("open"), true);
    assert.equal(get("connection-speed-label").textContent, "Connection speed test. Video playback test running.");
    assert.equal(calls.filter((url) => url === "/download-test").length, 2);
    diagnosticsTab.click();
    assert.equal(get("panel-diagnostics").hidden, false);
    assert.equal(get("diagnostic-report").hidden, false);
    assert.equal(get("diagnostic-throughput-note").textContent, "Unavailable in this browser");
    assert.match(get("diagnostic-at-time").textContent ?? "", /Buffer unavailable at this time/);
    networkTestToggle.click();
    assert.equal(networkTestToggleLabel.textContent, "Start video playback test");
    assert.equal(networkTestToggleMobileLabel?.textContent, "Start test");
    assert.equal(networkTestToggle.getAttribute("aria-label"), "Start video playback test");
    assert.equal(get("network-test-progress").hidden, true);
    assert.equal(networkTestToggle.dataset.running, "false");
    assert.equal(get("network-test-result").textContent, "Video playback test · Stopped.");
    assert.equal(networkTestToggle.parentElement?.id, "network-test-actions");
    assert.equal(get("diagnostic-session").textContent, "Video playback test · Stopped");
    networkTestToggle.click();
    assert.equal(get("diagnostic-session-picker").hidden, false);
    const reportSelect = get("diagnostic-session-select") as unknown as HTMLSelectElement;
    reportSelect.value = "last";
    reportSelect.dispatchEvent(new window.Event("change"));
    assert.equal(get("diagnostic-session").textContent, "Video playback test · Stopped");
    assert.equal(networkTestToggle.dataset.running, "true");
    networkTestToggle.click();
  } finally {
    const toggle = window.document.getElementById("network-test-toggle");
    if (toggle?.dataset.running === "true") toggle.click();
    for (const key of keys) {
      const descriptor = saved.get(key);
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await window.happyDOM.abort();
  }
});
