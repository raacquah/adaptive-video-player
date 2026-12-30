import type { SavedSession } from "./history-store.js";

function csvCell(value: string | number | null): string {
  const raw = String(value ?? "");
  const text = typeof value === "string" && /^(?:\s*[=+@-]|[\t\r\n])/.test(raw) ? "'" + raw : raw;
  return '"' + text.replaceAll('"', '""') + '"';
}

export function historyCsv(records: readonly SavedSession[]): string {
  const header = ["schema_version", "session_id", "started_at", "ended_at", "source_id", "connection_label",
    "mode", "rendition", "status", "outcome", "elapsed_ms", "startup_ms", "sampled_stall_ms", "rebuffer_ratio",
    "resolution_switches", "mean_observed_media_mbps"];
  const data = records.map(({ connectionLabel, session }) => [
    session.version, session.id, session.startedAt, session.endedAt, session.sourceId, connectionLabel,
    session.mode, session.rendition ?? null, session.status, session.outcome, session.elapsedMs, session.startupMs, session.stallMs,
    session.rebufferRatio, session.renderedSwitches, session.deliveredMbps,
  ]);
  return [header, ...data].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
