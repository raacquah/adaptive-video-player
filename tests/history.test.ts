import assert from "node:assert/strict";
import test from "node:test";
import { Window } from "happy-dom";
import { createHistoryStore, isSavedSession } from "../frontend/src/history-store.ts";
import { historyCsv } from "../frontend/src/history-export.ts";
import { createSessionMeasurement } from "../frontend/src/session-measurements.ts";

test("history validates versioned finished reports and preserves missing readings", async (t) => {
  const window = new Window();
  t.after(() => window.happyDOM.abort());
  const video = window.document.createElement("video") as unknown as HTMLVideoElement;
  const capture = createSessionMeasurement(video, "uncapped", "fixture", 0, () => 0);
  const running = capture.read();
  const session = capture.finish("stopped", "Stopped");
  const record = { id: session.id, savedAt: session.startedAt, connectionLabel: "Library WiFi", session };
  assert.equal(isSavedSession(record), true);
  assert.equal(isSavedSession({ ...record, session: running }), false);
  assert.equal(isSavedSession({ ...record, session: { ...session, version: 2 } }), false);
  assert.equal(isSavedSession({ ...record, session: { ...session, resolutions: [{ resolution: null }] } }), false);
  assert.equal(isSavedSession({ ...record, session: { ...session, mode: "simulation", rendition: "720p" } }), true);
  assert.equal(isSavedSession({ ...record, session: { ...session, rendition: "720p" } }), false);
  const csv = historyCsv([{ ...record, connectionLabel: '=SUM(1,2) "guest"' }]);
  assert.ok(csv.includes('"\'=SUM(1,2) ""guest"""'));
  assert.ok(csv.endsWith(',"","","","",""\r\n'));
});

test("denied IndexedDB access rejects as an independent history operation", async () => {
  const store = createHistoryStore(() => { throw new DOMException("Denied", "SecurityError"); });
  await assert.rejects(store.list(), { name: "SecurityError" });
});
