import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";

const fixture = "/media/test/synthetic-motion/720p/segment-000.m4s";
const sampleBytes = 65_536;
const repetitions = 3;
const loads = [1, 8, 32];

async function runServer() {
  const loop = monitorEventLoopDelay({ resolution: 10 });
  let cpu = process.cpuUsage();
  let initialRss = process.memoryUsage.rss();
  let peakRss = initialRss;
  const sampler = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
  }, 50);
  sampler.unref();
  loop.enable();
  process.on("message", (command) => {
    if (command === "begin") {
      cpu = process.cpuUsage();
      initialRss = peakRss = process.memoryUsage.rss();
      loop.reset();
      process.send({ ready: true });
    }
    if (command === "end") {
      const usage = process.cpuUsage(cpu);
      const finalRss = process.memoryUsage.rss();
      process.send({
        cpuMs: (usage.user + usage.system) / 1000,
        initialRssBytes: initialRss,
        peakRssBytes: Math.max(peakRss, finalRss),
        finalRssBytes: finalRss,
        eventLoopP95Ms: loop.count ? loop.percentile(95) / 1e6 : null,
      });
    }
  });
  // The development server and browser state are independent of this child process.
  await import("../dist/backend/server.js");
}

function percentile(values, p) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * p) - 1];
}

async function runBenchmark() {
  const source = await readFile(new URL(`..${fixture}`, import.meta.url)).catch((error) => {
    if (error.code === "ENOENT") throw new Error("Generate the short fixture with bash scripts/generate-test-media.sh first.");
    throw error;
  });
  if (source.length < 2 * sampleBytes) throw new Error("The fixture segment is smaller than the two benchmark ranges.");
  const port = process.env.BENCHMARK_PORT ?? "3211";
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("BENCHMARK_PORT must be a port from 1 to 65535.");
  }
  const capKbps = Number(process.env.BENCHMARK_CAP_KBPS ?? "1000");
  if (!Number.isInteger(capKbps) || capKbps < 500 || capKbps > 5000) {
    throw new Error("BENCHMARK_CAP_KBPS must be an integer from 500 to 5000.");
  }
  const base = `http://127.0.0.1:${port}`;
  const child = fork(new URL(import.meta.url), ["--server"], {
    env: { ...process.env, HOST: "127.0.0.1", PORT: port },
    stdio: ["ignore", "pipe", "inherit", "ipc"],
  });
  const exited = once(child, "exit");
  let started = false;
  let startupLog = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    startupLog += chunk;
    started ||= startupLog.includes(`Listening on 127.0.0.1:${port}\n`);
  });
  async function sample(command) {
    const result = once(child, "message", { signal: AbortSignal.timeout(5000) });
    child.send(command);
    return (await result)[0];
  }
  const http = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  const session = () => `${base}/delivery/${randomBytes(16).toString("hex")}`;
  async function remove(path) {
    const response = await http(`${path}/cap`, { method: "DELETE" });
    if (response.status !== 204) throw new Error(`Session cleanup returned HTTP ${response.status}`);
  }
  async function download(path, kbps, offset = 0) {
    const start = performance.now();
    const response = await http(`${path}/${kbps}${fixture}`, {
      headers: { Range: `bytes=${offset}-${offset + sampleBytes - 1}` },
    });
    const headersMs = performance.now() - start;
    const data = Buffer.from(await response.arrayBuffer());
    if (response.status !== 206 || !data.equals(source.subarray(offset, offset + sampleBytes))) {
      throw new Error(`Incorrect range response (HTTP ${response.status}, ${data.length} bytes)`);
    }
    return { headersMs, elapsedMs: performance.now() - start };
  }

  try {
    const deadline = performance.now() + 5000;
    while (!started && child.exitCode === null && performance.now() < deadline) await delay(25);
    if (!started) throw new Error(`The benchmark server could not start on port ${port}.`);
    await (await http(`${base}/health`)).json();

    const warmup = session();
    await download(warmup, 0);
    const autoBaselineMs = [];
    for (let i = 0; i < repetitions; i++) autoBaselineMs.push((await download(warmup, 0)).elapsedMs);
    await remove(warmup);

    const scenarios = [];
    for (const count of loads) {
      const requestTimes = [];
      const sessionRates = [];
      const completionSpread = [];
      const autoTimes = [];
      const roundRates = [];
      await sample("begin");
      for (let repeat = 0; repeat < repetitions; repeat++) {
        const capped = Array.from({ length: count }, session);
        const uncapped = session();
        const roundStarted = performance.now();
        await Promise.all([
          ...capped.map(async (path) => {
            const began = performance.now();
            const transfers = await Promise.all([download(path, capKbps), download(path, capKbps, sampleBytes)]);
            requestTimes.push(...transfers);
            sessionRates.push(2 * sampleBytes * 8 / (performance.now() - began) / 1000);
            completionSpread.push(Math.abs(transfers[0].elapsedMs - transfers[1].elapsedMs));
          }),
          download(uncapped, 0).then(({ elapsedMs }) => autoTimes.push(elapsedMs)),
        ]);
        roundRates.push(count * 2 * sampleBytes * 8 / (performance.now() - roundStarted) / 1000);
        await Promise.all([...capped, uncapped].map(remove));
      }
      scenarios.push({
        cappedSessions: count,
        completedRequests: requestTimes.length + autoTimes.length,
        medianSessionMbps: percentile(sessionRates, 0.5),
        lowestSessionMbps: Math.min(...sessionRates),
        medianAggregateCappedMbps: percentile(roundRates, 0.5),
        p95HeadersMs: percentile(requestTimes.map(({ headersMs }) => headersMs), 0.95),
        p95CompletionMs: percentile(requestTimes.map(({ elapsedMs }) => elapsedMs), 0.95),
        p95PairedCompletionSpreadMs: percentile(completionSpread, 0.95),
        medianConcurrentAutoMs: percentile(autoTimes, 0.5),
        resources: await sample("end"),
      });
    }

    const cancelled = session();
    const response = await http(`${cancelled}/500${fixture}`);
    if (response.status !== 200) throw new Error(`Cancellation probe returned HTTP ${response.status}`);
    const reader = response.body.getReader();
    const first = await reader.read();
    if (first.done || first.value.length >= source.length) throw new Error("No partial transfer to cancel.");
    await reader.cancel();
    const afterCancellation = await download(cancelled, 500);
    await remove(cancelled);
    console.log(JSON.stringify({
      environment: { node: process.version, platform: process.platform, arch: process.arch, parallelism: availableParallelism() },
      workload: { fixture, sampleBytes, capKbps, repetitions, requestsPerCappedSession: 2, uncappedClients: 1 },
      autoBaselineMedianMs: percentile(autoBaselineMs, 0.5),
      scenarios,
      cancellation: { cancelledAfterBytes: first.value.length, nextRequestMs: afterCancellation.elapsedMs },
    }, null, 2));
  } finally {
    if (child.connected) child.disconnect();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await exited;
  }
}

if (process.argv[2] === "--server" && process.send) await runServer();
else await runBenchmark();
