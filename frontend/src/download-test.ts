const maxBytes = 4 * 1024 * 1024;
const maxDurationMs = 6_000;
const minPartialBytes = 64 * 1024;

export function setupDownloadTest(
  button: HTMLButtonElement,
  value: HTMLElement,
  progress: HTMLProgressElement,
  status: HTMLElement,
  lastChecked: HTMLTimeElement,
  stopPlayback: () => void,
) {
  const document = button.ownerDocument;
  const browser = document.defaultView!;
  let stopRun: (() => void) | undefined;

  async function start(): Promise<void> {
    if (document.hidden) return;
    stopPlayback();
    const abort = new AbortController();
    const started = performance.now();
    let bytes = 0;

    function render(): string {
      const elapsed = performance.now() - started;
      const mbps = elapsed > 0 ? bytes * 8 / elapsed / 1_000 : 0;
      const estimate = mbps < 0.1 ? "<0.1" : mbps.toFixed(mbps < 10 ? 1 : 0);
      if (bytes > 0) value.textContent = estimate;
      progress.value = bytes;
      return estimate;
    }

    function finish(message: string, measured = false): void {
      if (abort.signal.aborted) return;
      status.textContent = measured ? "Complete" : message;
      if (measured) {
        const checkedAt = new Date();
        lastChecked.dateTime = checkedAt.toISOString();
        lastChecked.textContent = checkedAt.toLocaleString(undefined, {
          month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
        });
      }
      if (measured) render();
      if (!measured) value.textContent = "N/A";
      abort.abort();
      browser.clearInterval(tick);
      browser.clearTimeout(deadline);
      stopRun = undefined;
      progress.hidden = true;
      button.textContent = measured ? "Check again" : "Check speed";
    }

    stopRun = () => finish("Download check stopped.");
    status.textContent = "Checking…";
    value.textContent = "N/A";
    progress.max = maxBytes;
    progress.value = 0;
    progress.hidden = false;
    button.textContent = "Stop";
    const tick = browser.setInterval(render, 100);
    const deadline = browser.setTimeout(() => {
      finish("Too little data arrived to estimate your speed. Try again.", bytes >= minPartialBytes);
    }, maxDurationMs);

    try {
      const response = await fetch("/download-test", { cache: "no-store", redirect: "error", signal: abort.signal });
      if (response.status === 429) {
        finish("The download check is busy. Try again in a minute.");
        return;
      }
      if (!response.ok || !response.body || response.headers.get("content-type") !== "application/octet-stream") {
        throw new Error("Download check unavailable");
      }
      const reader = response.body.getReader();
      try {
        while (!abort.signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) {
            if (bytes !== maxBytes) throw new Error("Incomplete download");
            finish("", true);
            return;
          }
          bytes += chunk.value.byteLength;
          if (bytes > maxBytes) throw new Error("Download exceeded its size limit");
        }
      } finally {
        reader.releaseLock();
      }
    } catch {
      finish("The download check could not finish. Try again.");
    }
  }

  function stop(): void { stopRun?.(); }
  button.addEventListener("click", () => {
    if (stopRun) stop();
    else void start();
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });
  browser.addEventListener("pagehide", stop);
  return { stop };
}
