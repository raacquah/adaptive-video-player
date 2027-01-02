import { createHistoryStore } from "./history-store.js";
import type { SavedSession } from "./history-store.js";
import { historyCsv } from "./history-export.js";
import type { SessionRecord } from "./session-measurements.js";

const modeLabel = (mode: SessionRecord["mode"]) => mode === "simulation" ? "Simulation" : "Video playback test";
const metric = (value: number | null, format: (value: number) => string) =>
  value === null ? "Unavailable" : format(value);
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

function storageError(error: unknown): string {
  const name = error instanceof Object && "name" in error ? error.name : "";
  switch (name) {
    case "ConstraintError": return "This session is already saved.";
    case "QuotaExceededError": return "Browser storage is full. Export or delete saved sessions before retrying.";
    case "VersionError": return "This browser has a newer history format.";
    default: return "History storage is unavailable in this browser. Try again or check browser storage settings.";
  }
}

export function setupHistory(panel: HTMLElement, actions: {
  open: (record: SavedSession) => void;
  removeFromDiagnostics: (id?: string) => void;
  sourceName: (id: string) => string;
}) {
  const document = panel.ownerDocument;
  const browser = document.defaultView!;
  const store = createHistoryStore(() => browser.indexedDB);
  const element = <T extends HTMLElement>(id: string) => document.getElementById(`history-${id}`) as T;
  const saveForm = element<HTMLFormElement>("save-form");
  const labelInput = element<HTMLInputElement>("connection-label");
  const saveButton = element<HTMLButtonElement>("save");
  const saveStatus = element("save-status");
  const list = element("list");
  const status = element("status");
  const empty = element("empty");
  const selectionHint = element("selection-hint");
  const controls = element("actions");
  const comparison = element("comparison");
  const clear = element<HTMLButtonElement>("clear");
  const json = element<HTMLButtonElement>("json");
  const csv = element<HTMLButtonElement>("csv");
  const checked = new Set<string>();
  let records: SavedSession[] = [];
  let items = new Map<string, HTMLInputElement>();
  let unreadable = 0;
  let shown: SessionRecord | undefined;
  let saving = false;
  let busy = false;
  let refreshId = 0;

  function showSave(session?: SessionRecord, isSaved?: boolean): void {
    const candidate = isSaved || session?.status === "running" ? undefined : session;
    if (candidate?.id !== shown?.id) {
      saveStatus.textContent = "";
      labelInput.value = "";
    }
    shown = candidate;
    saveForm.hidden = !shown;
    saveButton.disabled = saving;
  }

  saveForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!shown || saving) return;
    const session = shown;
    saving = saveButton.disabled = true;
    saveStatus.textContent = "Saving…";
    try {
      await store.save(session, labelInput.value);
      if (shown?.id === session.id) saveStatus.textContent = "Session saved to History.";
    } catch (error) {
      if (shown?.id === session.id) saveStatus.textContent = storageError(error);
    } finally {
      saving = saveButton.disabled = false;
    }
  });

  function date(session: SessionRecord): string {
    return new Date(session.startedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "medium" });
  }

  function title({ connectionLabel, session }: SavedSession): string {
    return connectionLabel || actions.sourceName(session.sourceId);
  }

  function selectedRecords(): SavedSession[] {
    return records.filter((record) => checked.has(record.id));
  }

  function renderComparison(selected: readonly SavedSession[]): void {
    comparison.hidden = selected.length !== 2;
    comparison.replaceChildren();
    if (selected.length !== 2) return;
    const table = document.createElement("table");
    table.createCaption().textContent = "Compare two sessions";
    const heading = table.createTHead().insertRow();
    for (const text of ["Metric", ...selected.map(title)]) {
      const cell = document.createElement("th");
      cell.scope = "col";
      cell.textContent = text;
      heading.append(cell);
    }
    const body = table.createTBody();
    const metrics: [string, (session: SessionRecord) => string][] = [
      ["Date", date],
      ["Video", (session) => actions.sourceName(session.sourceId)],
      ["Mode", (session) => modeLabel(session.mode)],
      ["Rendition policy", (session) => session.rendition && session.rendition !== "adaptive"
        ? `Fixed ${session.rendition}` : "Adaptive"],
      ["Outcome", (session) => session.outcome],
      ["Duration", (session) => seconds(session.elapsedMs)],
      ["Startup", (session) => metric(session.startupMs, (value) => `${Math.round(value)} ms`)],
      ["Sampled stall time", (session) => metric(session.stallMs, seconds)],
      ["Share of time spent waiting", (session) => metric(session.rebufferRatio, (value) => `${(value * 100).toFixed(1)}%`)],
      ["Last observed resolution", (session) => session.resolutions.at(-1)?.resolution.replace("x", " × ") ?? "Unavailable"],
      ["Resolution switches", (session) => metric(session.renderedSwitches, String)],
      ["Mean observed media rate", (session) => metric(session.deliveredMbps, (value) => `${value.toFixed(2)} Mbps`)],
    ];
    for (const [label, read] of metrics) {
      const row = body.insertRow();
      const name = document.createElement("th");
      name.scope = "row";
      name.textContent = label;
      row.append(name);
      for (const { session } of selected) row.insertCell().textContent = read(session);
    }
    comparison.append(table);
  }

  function updateSelection(): void {
    const selected = selectedRecords();
    for (const [id, checkbox] of items) {
      checkbox.checked = checked.has(id);
      checkbox.disabled = selected.length >= 2 && !checked.has(id);
    }
    const scope = selected.length ? "selected" : "all";
    json.textContent = `Export ${scope} JSON`;
    csv.textContent = `Export ${scope} CSV`;
    renderComparison(selected);
  }

  function render(): void {
    const knownIds = new Set(records.map((record) => record.id));
    for (const id of checked) if (!knownIds.has(id)) checked.delete(id);
    items = new Map();
    controls.hidden = !records.length && !unreadable;
    json.disabled = csv.disabled = !records.length;
    empty.hidden = Boolean(records.length || unreadable);
    selectionHint.hidden = records.length < 2;
    list.replaceChildren(...records.map((record) => {
      const item = document.createElement("li");
      item.className = "history-item";
      const label = document.createElement("label");
      label.className = "history-selection";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.setAttribute("aria-label", `Select ${title(record)} from ${date(record.session)} for comparison`);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked && checked.size < 2) checked.add(record.id);
        else checked.delete(record.id);
        updateSelection();
      });
      items.set(record.id, checkbox);
      const info = document.createElement("span");
      const name = document.createElement("strong");
      name.textContent = title(record);
      const details = document.createElement("small");
      details.textContent = `${date(record.session)} · ${modeLabel(record.session.mode)} · ${record.session.outcome}`;
      info.append(name, document.createElement("br"), details);
      label.append(checkbox, info);
      const buttons = document.createElement("div");
      buttons.className = "history-item-actions";
      const button = (text: string, run: () => void) => {
        const control = document.createElement("button");
        control.type = "button";
        control.className = "details-reset history-button";
        control.textContent = text;
        control.setAttribute("aria-label", `${text} ${title(record)} from ${date(record.session)}`);
        control.addEventListener("click", run);
        return control;
      };
      buttons.append(button("View", () => actions.open(record)), button("Delete", () => {
        if (!busy && browser.confirm("Delete this saved session?")) void remove(record.id);
      }));
      item.append(label, buttons);
      return item;
    }));
    updateSelection();
  }

  async function refresh(message = ""): Promise<void> {
    const request = ++refreshId;
    status.textContent = message || "Loading saved sessions…";
    try {
      const result = await store.list();
      if (request !== refreshId) return;
      ({ records, unreadable } = result);
      render();
      const notice = unreadable ? `${unreadable} saved ${unreadable === 1 ? "record could" : "records could"} not be opened.` : "";
      status.textContent = [message, notice].filter(Boolean).join(" ");
    } catch (error) {
      if (request === refreshId) status.textContent = [message, storageError(error)].filter(Boolean).join(" ");
    }
  }

  async function remove(id?: string): Promise<void> {
    busy = true;
    clear.disabled = true;
    try {
      if (id) await store.remove(id);
      else await store.clear();
      actions.removeFromDiagnostics(id);
      await refresh(id ? "Session deleted." : "History cleared.");
      if (!panel.hidden) status.focus();
    } catch (error) {
      status.textContent = storageError(error);
    } finally {
      busy = clear.disabled = false;
    }
  }

  function download(format: "json" | "csv"): void {
    const selected = selectedRecords();
    const data = selected.length ? selected : records;
    if (!data.length) return;
    const content = format === "json" ? JSON.stringify({ version: 1, records: data }, null, 2) : historyCsv(data);
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([content], { type: format === "json" ? "application/json" : "text/csv;charset=utf-8" }));
    link.href = url;
    link.download = `video-session-history.${format}`;
    document.body.append(link);
    link.click();
    link.remove();
    browser.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  clear.addEventListener("click", () => {
    if (!busy && browser.confirm("Clear all saved sessions from this browser?")) void remove();
  });
  json.addEventListener("click", () => download("json"));
  csv.addEventListener("click", () => download("csv"));
  return { showSave, refresh };
}
