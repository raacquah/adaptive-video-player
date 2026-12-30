import type { ReadSession, SessionRecord } from "./session-measurements.js";

const leftInset = 68;
const rightInset = 14;
const gapMs = 1_000;
type Point = { atMs: number; value: number | null };
type ChartEvent = { atMs: number; endMs?: number; kind: "stall" | "quality" | "cap"; label: string };

const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;
const resolutionLabel = (value: string) => value.replace("x", " × ");

export function diagnosticSeries(session: SessionRecord) {
  const levels = [...new Set(session.resolutions.map(({ resolution }) => resolution))]
    .sort((a, b) => Number(a.split("x")[1]) - Number(b.split("x")[1]) || parseInt(a) - parseInt(b));
  const observedFrames = new Set(session.resolutions.map(({ atMs }) => atMs));
  for (const sample of session.playheadSamples) {
    if (sample.lastFrameAtMs !== null) observedFrames.add(sample.lastFrameAtMs);
  }
  let change = 0;
  const resolution: Point[] = [];
  for (const atMs of [...observedFrames].sort((a, b) => a - b)) {
    while (change + 1 < session.resolutions.length && session.resolutions[change + 1]!.atMs <= atMs) change++;
    const observation = session.resolutions[change];
    if (observation && observation.atMs <= atMs) {
      resolution.push({ atMs, value: levels.indexOf(observation.resolution) });
    }
  }
  const throughput = session.segments.map(({ completedMs, bytes, elapsedMs }) =>
    ({ atMs: completedMs, value: bytes * 8 / elapsedMs / 1000 }));
  const buffer = session.playheadSamples.map(({ atMs, readyState, bufferedAhead }) =>
    ({ atMs, value: readyState === 0 ? null : bufferedAhead }));
  const events: ChartEvent[] = session.stallIntervals.map(({ startMs, endMs }) => ({
    atMs: startMs, endMs, kind: "stall", label: `Sampled stall · ${seconds(endMs - startMs)}`,
  }));
  for (const { atMs, resolution } of session.resolutions.slice(1)) {
    events.push({ atMs, kind: "quality", label: `Resolution changed to ${resolutionLabel(resolution)}` });
  }
  if (session.mode === "simulation") for (const { atMs, acknowledgedMs, kbps } of session.capChanges) {
    events.push({ atMs: acknowledgedMs ?? atMs, kind: "cap", label: kbps ? `Simulated cap · ${kbps / 1000} Mbps` : "Simulated cap removed" });
  }
  events.sort((a, b) => a.atMs - b.atMs);
  return { levels, throughput, resolution, buffer, events };
}

function latestPoint(points: readonly Point[], atMs: number, maxAge = gapMs): Point | undefined {
  for (let index = points.length - 1; index >= 0; index--) {
    const point = points[index]!;
    if (point.atMs <= atMs) return point.value !== null && atMs - point.atMs <= maxAge ? point : undefined;
  }
  return undefined;
}

function numberTicks(points: readonly Point[]) {
  const maximum = Math.max(0, ...points.map(({ value }) => value ?? 0));
  const step = maximum ? 10 ** Math.floor(Math.log10(maximum)) : 1;
  const top = Math.max(step, Math.ceil(maximum / step) * step);
  return [0, top / 2, top].map((value) => ({ value, label: Number(value.toPrecision(3)).toString() }));
}

type Plot = {
  canvas: HTMLCanvasElement;
  points: readonly Point[];
  mode: "dots" | "step" | "line";
  ticks: { value: number; label: string }[];
};
type PlotPalette = { text: string; grid: string; accent: string; stall: string; quality: string; cap: string };

function drawPlot(
  { canvas, points, mode, ticks }: Plot,
  spanMs: number,
  cursorMs: number,
  events: readonly ChartEvent[],
  colors: PlotPalette,
  scale: number,
): void {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= leftInset + rightInset || height < 20) return;
  const context = canvas.getContext("2d");
  if (!context) return;
  const scaledWidth = Math.round(width * scale);
  const scaledHeight = Math.round(height * scale);
  if (canvas.width !== scaledWidth) canvas.width = scaledWidth;
  if (canvas.height !== scaledHeight) canvas.height = scaledHeight;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  const top = 10;
  const bottom = height - 10;
  const right = width - rightInset;
  const plotWidth = right - leftInset;
  const x = (ms: number) => leftInset + ms / spanMs * plotWidth;
  const maximum = ticks.at(-1)?.value || 1;
  const y = (value: number) => maximum === 1 && ticks.length === 1 ? (top + bottom) / 2
    : bottom - value / maximum * (bottom - top);

  context.globalAlpha = 0.18;
  context.fillStyle = colors.stall;
  for (const event of events) {
    if (event.endMs === undefined) continue;
    context.fillRect(x(event.atMs), top, Math.max(1, x(event.endMs) - x(event.atMs)), bottom - top);
  }
  context.globalAlpha = 1;

  context.font = "11px system-ui";
  context.textAlign = "right";
  context.textBaseline = "middle";
  context.strokeStyle = colors.grid;
  context.fillStyle = colors.text;
  context.lineWidth = 1;
  context.beginPath();
  for (const { value, label } of ticks) {
    const py = y(value);
    context.fillText(label, leftInset - 6, py, leftInset - 8);
    context.moveTo(leftInset, py);
    context.lineTo(right, py);
  }
  for (let index = 0; index <= 4; index++) {
    const px = x(spanMs * index / 4);
    context.moveTo(px, top);
    context.lineTo(px, bottom);
  }
  context.stroke();

  for (const { atMs, endMs, kind } of events) {
    if (endMs !== undefined) continue;
    context.strokeStyle = kind === "cap" ? colors.cap : colors.quality;
    context.setLineDash(kind === "cap" ? [2, 3] : [5, 4]);
    context.beginPath();
    context.moveTo(x(atMs), top);
    context.lineTo(x(atMs), bottom);
    context.stroke();
  }

  context.setLineDash([]);
  context.strokeStyle = colors.quality;
  context.fillStyle = colors.quality;
  context.lineWidth = 2;
  let previous: Point | undefined;
  for (const point of points) {
    if (point.value === null) { previous = undefined; continue; }
    const px = x(point.atMs);
    const py = y(point.value);
    if (mode !== "dots" && previous?.value != null && point.atMs - previous.atMs <= gapMs) {
      context.beginPath();
      context.moveTo(x(previous.atMs), y(previous.value));
      if (mode === "step") context.lineTo(px, y(previous.value));
      context.lineTo(px, py);
      context.stroke();
    } else {
      context.beginPath();
      context.arc(px, py, mode === "dots" ? 3 : 2, 0, 2 * Math.PI);
      context.fill();
    }
    previous = point;
  }

  context.strokeStyle = colors.accent;
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(x(cursorMs), top);
  context.lineTo(x(cursorMs), bottom);
  context.stroke();
}

export function setupDiagnostics(panel: HTMLElement, onDisplay: (session?: SessionRecord, isSaved?: boolean) => void = () => {}) {
  const document = panel.ownerDocument;
  const browser = document.defaultView!;
  const element = <T extends HTMLElement>(id: string) => document.getElementById(`diagnostic-${id}`) as T;
  const report = element("report");
  const caption = element("session");
  const picker = element("session-picker");
  const select = element<HTMLSelectElement>("session-select");
  const cursor = element<HTMLInputElement>("cursor");
  const cursorTime = element("time");
  const inspection = element("at-time");
  const eventPicker = element("event-picker");
  const eventSelect = element<HTMLSelectElement>("event-select");
  const axis = element("axis");
  const summary = ["startup", "stalls", "ratio", "switches"].map(element);
  const notes = ["throughput-note", "resolution-note", "buffer-note"].map(element);
  const plots = ["throughput", "resolution", "buffer"].map((name) => element<HTMLCanvasElement>(name));
  let live: ReadSession | undefined;
  let last: SessionRecord | undefined;
  let saved: { session: SessionRecord; label: string } | undefined;
  let session: SessionRecord | undefined;
  let series: ReturnType<typeof diagnosticSeries> | undefined;
  let spanMs = 4000;
  let cursorMs = 0;
  let follow = true;
  let timer: number | undefined;
  let eventsKey = "";
  let axisSpan = 0;

  function draw(): void {
    if (panel.hidden || !series) return;
    const style = browser.getComputedStyle(report);
    const css = (name: string) => style.getPropertyValue(name).trim();
    const colors = {
      text: css("--muted"), grid: css("--border"), accent: css("--accent"),
      quality: css("--chart-quality"), cap: css("--chart-cap"), stall: css("--chart-stall"),
    };
    const resolutionTicks = series.levels.map((level, value) => ({ value, label: level.replace("x", "×") }));
    const definitions: Plot[] = [
      { canvas: plots[0]!, points: series.throughput, mode: "dots", ticks: numberTicks(series.throughput) },
      { canvas: plots[1]!, points: series.resolution, mode: "step", ticks: resolutionTicks },
      { canvas: plots[2]!, points: series.buffer, mode: "line", ticks: numberTicks(series.buffer) },
    ];
    for (const plot of definitions) drawPlot(plot, spanMs, cursorMs, series.events, colors, Math.min(2, browser.devicePixelRatio));
  }

  function showCursor(): void {
    if (!session || !series) return;
    cursor.value = String(cursorMs / 1000);
    cursor.setAttribute("aria-valuetext", seconds(cursorMs));
    cursorTime.textContent = seconds(cursorMs);
    const transfer = latestPoint(series.throughput, cursorMs, Infinity);
    const frame = latestPoint(series.resolution, cursorMs);
    const buffer = latestPoint(series.buffer, cursorMs);
    const cap = series.events.filter(({ kind, atMs }) => kind === "cap" && atMs <= cursorMs).at(-1);
    const stall = series.events.some(({ kind, atMs, endMs }) =>
      kind === "stall" && atMs <= cursorMs && endMs! > cursorMs);
    inspection.textContent = [
      transfer?.value != null ? `Latest segment: ${transfer.value.toFixed(2)} Mbps at ${seconds(transfer.atMs)}` : "Segment throughput unavailable",
      frame?.value != null ? `Resolution: ${resolutionLabel(series.levels[frame.value]!)}` : "Resolution unavailable at this time",
      buffer?.value != null ? `Buffer ahead: ${buffer.value.toFixed(2)} s` : "Buffer unavailable at this time",
      ...(cap ? [cap.label] : []),
      ...(stall ? ["Inside a sampled stall"] : []),
    ].join(" · ");
    draw();
  }

  function inspect(atMs: number): void {
    if (!session) return;
    cursorMs = Math.max(0, Math.min(session.elapsedMs, atMs));
    follow = cursorMs >= session.elapsedMs;
    showCursor();
  }

  function refresh(): void {
    if (panel.hidden) return;
    const viewingSaved = select.value === "saved" && saved;
    const next = viewingSaved ? viewingSaved.session : (select.value === "last" && last) || live?.() || last;
    onDisplay(next, Boolean(viewingSaved));
    if (!next) {
      report.hidden = true;
      caption.textContent = "Start a network test or simulation to measure a session.";
      return;
    }
    if (session?.id !== next.id) follow = true;
    session = next;
    series = diagnosticSeries(next);
    report.hidden = false;
    const mode = next.mode !== "simulation" ? "Uncapped network test"
      : next.rendition && next.rendition !== "adaptive" ? `Simulation (fixed ${next.rendition})` : "Simulation";
    caption.textContent = viewingSaved && viewingSaved.label ? `${viewingSaved.label} · ${mode} · ${next.outcome}` : `${mode} · ${next.outcome}`;
    const values = [
      next.startupMs === null ? "Unavailable" : `${Math.round(next.startupMs)} ms`,
      next.stallMs === null ? "Unavailable" : seconds(next.stallMs),
      next.rebufferRatio === null ? "Unavailable" : `${(next.rebufferRatio * 100).toFixed(1)}%`,
      next.renderedSwitches === null ? "Unavailable" : String(next.renderedSwitches),
    ];
    summary.forEach((node, index) => { node.textContent = values[index]!; });
    notes[0]!.textContent = next.engine === "native" ? "Unavailable in native HLS"
      : series.throughput.length ? "Mbps per completed segment" : "No completed segments";
    notes[1]!.textContent = series.resolution.length ? "Width × height in pixels" : "No presented frame readings";
    notes[2]!.textContent = series.buffer.some(({ value }) => value !== null) ? "Contiguous seconds" : "No buffer readings";
    element("cap-legend").hidden = next.mode !== "simulation";

    spanMs = Math.max(4000, Math.ceil(next.elapsedMs / 4000) * 4000);
    if (spanMs !== axisSpan) {
      axisSpan = spanMs;
      axis.replaceChildren(...Array.from({ length: 5 }, (_, index) => {
        const tick = document.createElement("span");
        tick.textContent = `${spanMs * index / 4000} s`;
        return tick;
      }));
    }
    cursor.max = String(next.elapsedMs / 1000);
    cursor.disabled = next.elapsedMs === 0;
    cursorMs = follow ? next.elapsedMs : Math.min(cursorMs, next.elapsedMs);
    const key = JSON.stringify(series.events);
    if (key !== eventsKey) {
      eventsKey = key;
      const options = [{ value: "", label: "Select an event" }, ...series.events.map(({ atMs, label }) => ({
        value: String(atMs), label: `${seconds(atMs)} · ${label}`,
      }))];
      eventSelect.replaceChildren(...options.map(({ value, label }) => {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        return option;
      }));
      eventPicker.hidden = series.events.length === 0;
    }
    showCursor();
  }

  function update(): void {
    if (timer !== undefined) browser.clearInterval(timer);
    timer = undefined;
    if (panel.hidden || document.hidden) return;
    refresh();
    if (live && select.value === "current") timer = browser.setInterval(refresh, 1_000);
  }

  function updatePicker(): void {
    const options = Array.from(select.options);
    const available = [Boolean(live), Boolean(last), Boolean(saved)];
    options.forEach((option, index) => { option.hidden = option.disabled = !available[index]; });
    picker.hidden = available.filter(Boolean).length < 2;
  }

  function setSession(read: ReadSession): void {
    const record = read();
    if (record.status === "running") {
      live = read;
      if (select.value !== "saved") select.value = "current";
    } else {
      live = undefined;
      last = record;
      if (select.value !== "saved") select.value = "last";
    }
    updatePicker();
    update();
  }

  function showSaved(session: SessionRecord, label: string): void {
    saved = { session, label };
    updatePicker();
    select.value = "saved";
    update();
  }

  function removeSaved(id?: string): void {
    if (!saved || (id && id !== saved.session.id)) return;
    const wasSelected = select.value === "saved";
    saved = undefined;
    updatePicker();
    if (wasSelected) select.value = live ? "current" : "last";
    update();
  }

  select.addEventListener("change", update);
  cursor.addEventListener("input", () => inspect(Number(cursor.value) * 1000));
  cursor.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") inspect(cursorMs - 250);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") inspect(cursorMs + 250);
    else return;
    event.preventDefault();
  });
  eventSelect.addEventListener("change", () => {
    if (eventSelect.value !== "") inspect(Number(eventSelect.value));
    eventSelect.value = "";
  });
  for (const canvas of plots) canvas.addEventListener("click", (event) => {
    const bounds = canvas.getBoundingClientRect();
    const width = bounds.width - leftInset - rightInset;
    if (width > 0) inspect((event.clientX - bounds.left - leftInset) / width * spanMs);
  });
  document.addEventListener("visibilitychange", update);
  if (browser.ResizeObserver) new browser.ResizeObserver(draw).observe(report);
  new browser.MutationObserver(draw).observe(document.documentElement, { attributeFilter: ["data-theme"] });

  return { setSession, update, showSaved, removeSaved };
}
