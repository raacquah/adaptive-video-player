import { performance } from "node:perf_hooks";

export const deliveryChunkSize = 16 * 1024;

type Grant = {
  bytes: number;
  finish: () => void;
};

// One FIFO per playback session. A stream queues only its next chunk.
export class BandwidthBudget {
  private bytesPerMs = 0;
  private credit = 0;
  private updated = performance.now();
  private queue: Grant[] = [];
  private timer: NodeJS.Timeout | undefined;

  setLimit(kbps: number): void {
    const rate = kbps / 8;
    if (this.bytesPerMs === rate) return;
    this.bytesPerMs = rate;
    this.credit = 0;
    this.updated = performance.now();
    this.service();
  }

  take(bytes: number, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.bytesPerMs === 0) return Promise.resolve();

    return new Promise((resolve, reject) => {
      const grant: Grant = { bytes, finish };
      const onAbort = () => {
        this.queue.splice(this.queue.indexOf(grant), 1);
        reject(signal.reason);
        this.service();
      };
      function finish() {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }

      signal.addEventListener("abort", onAbort, { once: true });
      this.queue.push(grant);
      this.service();
    });
  }

  private service(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const now = performance.now();
    this.credit = Math.min(deliveryChunkSize, this.credit + (now - this.updated) * this.bytesPerMs);
    this.updated = now;
    let next = this.queue[0];
    while (next && (this.bytesPerMs === 0 || next.bytes <= this.credit)) {
      if (this.bytesPerMs !== 0) this.credit -= next.bytes;
      this.queue.shift();
      next.finish();
      next = this.queue[0];
    }
    if (next) {
      const delay = Math.ceil((next.bytes - this.credit) / this.bytesPerMs);
      this.timer = setTimeout(() => this.service(), delay);
    }
  }
}
