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
const sustainedSessions = 32;
const mixedCapsKbps = [500, 1000, 5000];

async function runServer() {
  // The development server and browser state are independent of this child process.
  const { getDeliveryCounts } = await import("../dist/backend/server.js");
  const loop = monitorEventLoopDelay({ resolution: 10 });
  let cpu = process.cpuUsage();
  let initialRss = process.memoryUsage.rss();
  let peakRss = initialRss;
  let peakRetainedSessions = null;
  const sampler = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
    if (peakRetainedSessions !== null) {
      peakRetainedSessions = Math.max(peakRetainedSessions, getDeliveryCounts().retainedSessions);
    }
  }, 50);
  sampler.unref();
  loop.enable();
  process.on("message", (command) => {
    if (command === "counts") process.send(getDeliveryCounts());
    if (command === "begin" || command === "begin-churn") {
      cpu = process.cpuUsage();
      initialRss = peakRss = process.memoryUsage.rss();
      peakRetainedSessions = command === "begin-churn" ? getDeliveryCounts().retainedSessions : null;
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
        ...(peakRetainedSessions === null ? {} : { peakSampledRetainedSessions: peakRetainedSessions }),
      });
    }
  });
}

function percentile(values, p) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * p) - 1] ?? null;
}

async function runSustained({ seconds, capsKbps, rotate, session, download, disconnect, remove, sample }) {
  const capped = Array.from({ length: sustainedSessions }, session);
  const uncapped = session();
  const groups = new Map(capsKbps.map((capKbps) => [capKbps, {
    cappedSessions: 0, completionTimes: [], sessionRates: [], disconnects: 0,
  }]));
  const autoTimes = [];
  const failureExamples = [];
  let failedRequests = 0;
  let disconnects = 0;
  let rotations = 0;

  async function measure(operation) {
    try {
      return await operation();
    } catch (error) {
      failedRequests++;
      if (failureExamples.length < 5) failureExamples.push(error.message);
      return null;
    }
  }

  await sample(rotate ? "begin-churn" : "begin");
  const started = performance.now();
  const deadline = started + seconds * 1000;
  const workers = capped.map(async (_, index) => {
    const capKbps = capsKbps[index % capsKbps.length];
    const group = groups.get(capKbps);
    group.cappedSessions++;
    let pairs = 0;
    while (performance.now() < deadline) {
      const path = capped[index];
      const began = performance.now();
      const transfers = await Promise.all([0, sampleBytes].map((offset) =>
        measure(() => download(path, capKbps, offset)),
      ));
      group.completionTimes.push(...transfers.filter(Boolean).map(({ elapsedMs }) => elapsedMs));
      if (transfers.every(Boolean)) {
        group.sessionRates.push(2 * sampleBytes * 8 / (performance.now() - began) / 1000);
      }
      pairs++;
      // Stagger disconnects so sessions continue to overlap throughout the run.
      if ((pairs + index) % 10 === 0 && performance.now() < deadline) {
        if (await measure(() => disconnect(path, capKbps))) {
          disconnects++;
          group.disconnects++;
          if (rotate && await measure(() => remove(path)) !== null) {
            capped[index] = session();
            rotations++;
          }
        }
      }
    }
  });
  const autoWorker = (async () => {
    while (performance.now() < deadline) {
      const began = performance.now();
      const transfer = await measure(() => download(uncapped, 0));
      if (transfer) autoTimes.push(transfer.elapsedMs);
      const wait = Math.min(began + 1000, deadline) - performance.now();
      if (wait > 0) await delay(wait);
    }
  })();
  await Promise.all([...workers, autoWorker]);
  const elapsedMs = performance.now() - started;
  const resources = await sample("end");
  const beforeFinalDeletion = rotate ? await sample("counts") : null;
  await Promise.all([...capped, uncapped].map((path) => measure(() => remove(path))));
  const afterFinalDeletion = rotate ? await sample("counts") : null;
  const cappedTimes = Array.from(groups.values()).flatMap((group) => group.completionTimes);
  const sessionRates = Array.from(groups.values()).flatMap((group) => group.sessionRates);
  const byCap = Array.from(groups, ([capKbps, group]) => ({
    capKbps,
    cappedSessions: group.cappedSessions,
    completedCappedRequests: group.completionTimes.length,
    plannedDisconnectsCompleted: group.disconnects,
    medianSessionMbps: percentile(group.sessionRates, 0.5),
    p95CompletionMs: percentile(group.completionTimes, 0.95),
  }));

  return {
    requestedSeconds: seconds,
    elapsedMs,
    cappedSessions: capped.length,
    uncappedSessions: 1,
    completedCappedRequests: cappedTimes.length,
    completedUncappedRequests: autoTimes.length,
    plannedDisconnectsCompleted: disconnects,
    failedRequests,
    failureExamples,
    medianSessionMbps: percentile(sessionRates, 0.5),
    aggregateCappedMbps: cappedTimes.length * sampleBytes * 8 / elapsedMs / 1000,
    p95CappedCompletionMs: percentile(cappedTimes, 0.95),
    medianConcurrentAutoMs: percentile(autoTimes, 0.5),
    p95ConcurrentAutoMs: percentile(autoTimes, 0.95),
    resources,
    ...(byCap.length > 1 ? { byCap } : {}),
    ...(rotate ? { retention: { rotations, beforeFinalDeletion, afterFinalDeletion } } : {}),
  };
}

async function checkDisconnectRetention({ path, capKbps, disconnect, remove, sample }) {
  const duringTransfer = await disconnect(path, capKbps, () => sample("counts"));
  const deadline = performance.now() + 2000;
  let afterDisconnect = await sample("counts");
  while (afterDisconnect.activeTransfers > 0 && performance.now() < deadline) {
    await delay(10);
    afterDisconnect = await sample("counts");
  }
  await remove(path);
  const afterDeletion = await sample("counts");
  const passed = duringTransfer.retainedSessions === 1 && duringTransfer.activeTransfers === 1
    && afterDisconnect.retainedSessions === 1 && afterDisconnect.activeTransfers === 0
    && afterDeletion.retainedSessions === 0;
  return { duringTransfer, afterDisconnect, afterDeletion, passed };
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
  const sustainedSeconds = Number(process.env.BENCHMARK_SUSTAINED_SECONDS ?? "0");
  if (!Number.isSafeInteger(sustainedSeconds) || sustainedSeconds < 0) {
    throw new Error("BENCHMARK_SUSTAINED_SECONDS must be a nonnegative integer.");
  }
  const rotate = process.env.BENCHMARK_ROTATE_SESSIONS === "1";
  const mixed = process.env.BENCHMARK_MIXED_CAPS === "1";
  if (rotate && sustainedSeconds === 0) throw new Error("Session rotation requires a sustained duration.");
  if (mixed && sustainedSeconds === 0) throw new Error("Mixed caps require a sustained duration.");
  const capsKbps = mixed ? mixedCapsKbps : [capKbps];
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
  async function disconnect(path, kbps, beforeCancel) {
    const response = await http(`${path}/${kbps}${fixture}`);
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error(`Cancellation probe returned HTTP ${response.status}`);
    }
    const reader = response.body.getReader();
    const first = await reader.read();
    try {
      if (first.done || first.value.length >= source.length) throw new Error("No partial transfer to cancel.");
      return beforeCancel ? await beforeCancel() : first.value.length;
    } finally {
      await reader.cancel();
    }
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

    const environment = { node: process.version, platform: process.platform, arch: process.arch, parallelism: availableParallelism() };
    const autoBaselineMedianMs = percentile(autoBaselineMs, 0.5);
    if (sustainedSeconds > 0) {
      const disconnectRetention = rotate
        ? await checkDisconnectRetention({ path: session(), capKbps: capsKbps[0], disconnect, remove, sample })
        : null;
      const sustained = await runSustained({
        seconds: sustainedSeconds, capsKbps, rotate, session, download, disconnect, remove, sample,
      });
      console.log(JSON.stringify({
        environment,
        workload: { fixture, sampleBytes, ...(mixed ? { capsKbps } : { capKbps }) },
        autoBaselineMedianMs,
        ...(rotate ? { disconnectRetention } : {}),
        sustained,
      }, null, 2));
      if (sustained.failedRequests || (rotate && (
        !disconnectRetention.passed || sustained.retention.afterFinalDeletion.retainedSessions !== 0
        || sustained.resources.peakSampledRetainedSessions > sustainedSessions + 1
        || sustained.retention.beforeFinalDeletion.retainedSessions > sustainedSessions + 1
      ))) process.exitCode = 1;
      return;
    }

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
    const cancelledAfterBytes = await disconnect(cancelled, 500);
    const afterCancellation = await download(cancelled, 500);
    await remove(cancelled);
    console.log(JSON.stringify({
      environment,
      workload: { fixture, sampleBytes, capKbps, repetitions, requestsPerCappedSession: 2, uncappedClients: 1 },
      autoBaselineMedianMs,
      scenarios,
      cancellation: { cancelledAfterBytes, nextRequestMs: afterCancellation.elapsedMs },
    }, null, 2));
  } finally {
    if (child.connected) child.disconnect();
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await exited;
  }
}

if (process.argv[2] === "--server" && process.send) await runServer();
else await runBenchmark();
