import type { SessionRecord } from "./session-measurements.js";

const storeName = "sessions";
export const connectionLabelLimit = 60;

export type SavedSession = {
  id: string;
  savedAt: string;
  connectionLabel: string;
  session: SessionRecord;
};

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const nullableNumber = (value: unknown) => value === null || number(value);
const timestamp = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));
const resolution = (value: unknown) => typeof value === "string" && /^\d{1,6}x\d{1,6}$/.test(value);
const rows = (values: unknown, check: (row: Record<string, unknown>) => boolean) =>
  Array.isArray(values) && values.every((row) => object(row) && check(row));

export function isSavedSession(value: unknown): value is SavedSession {
  if (!object(value) || typeof value.id !== "string" || !value.id ||
      typeof value.connectionLabel !== "string" || value.connectionLabel.length > connectionLabelLimit ||
      !timestamp(value.savedAt) || !object(value.session)) return false;
  const session = value.session;
  return session.version === 1 && session.id === value.id && typeof session.sourceId === "string" &&
    typeof session.outcome === "string" && timestamp(session.startedAt) && timestamp(session.endedAt) &&
    (session.mode === "uncapped" || session.mode === "simulation") &&
    (session.rendition === undefined || (session.mode === "simulation" &&
      (session.rendition === "adaptive" || session.rendition === "360p" || session.rendition === "720p"))) &&
    (session.status === "completed" || session.status === "stopped" || session.status === "failed") &&
    (session.engine === "native" || session.engine === "hls.js" || session.engine === null) &&
    typeof session.frameCallbacks === "boolean" && number(session.elapsedMs) &&
    [session.startupMs, session.stalls, session.stallMs, session.rebufferRatio,
      session.renderedSwitches, session.deliveredMbps].every(nullableNumber) &&
    (session.segmentTiming === "Observed" || session.segmentTiming === "Unavailable") &&
    object(session.timeAtResolution) && Object.values(session.timeAtResolution).every(number) &&
    rows(session.capChanges, (row) => number(row.atMs) && number(row.kbps) && nullableNumber(row.acknowledgedMs)) &&
    rows(session.stallIntervals, (row) => number(row.startMs) && number(row.endMs) && row.endMs >= row.startMs) &&
    rows(session.resolutions, (row) => number(row.atMs) && number(row.mediaTime) && resolution(row.resolution)) &&
    rows(session.buffer, (row) => number(row.atMs) && number(row.seconds)) &&
    rows(session.playheadSamples, (row) => number(row.atMs) && number(row.currentTime) && number(row.bufferedAhead) &&
      number(row.readyState) && typeof row.paused === "boolean" && nullableNumber(row.lastFrameAtMs)) &&
    rows(session.playbackEvents, (row) => number(row.atMs) && number(row.currentTime) &&
      (row.type === "waiting" || row.type === "playing")) &&
    rows(session.segments, (row) => number(row.completedMs) && number(row.bytes) && number(row.elapsedMs) && row.elapsedMs > 0);
}

export function createHistoryStore(factory: () => IDBFactory = () => globalThis.indexedDB) {
  function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = factory().open("abr-player-history", 1);
      let blocked = false;
      request.onblocked = () => {
        blocked = true;
        reject(new Error("History database upgrade blocked"));
      };
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName, { keyPath: "id" });
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) db.close();
        else resolve(db);
      };
    });
  }

  async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, mode);
        const request = run(transaction.objectStore(storeName));
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error("History operation interrupted"));
      });
    } finally {
      db.close();
    }
  }

  return {
    async list() {
      const stored: unknown[] = await transact("readonly", (store) => store.getAll());
      const records = stored.filter(isSavedSession);
      records.sort((a, b) => Date.parse(b.session.startedAt) - Date.parse(a.session.startedAt));
      return { records, unreadable: stored.length - records.length };
    },
    async save(session: SessionRecord, connectionLabel: string) {
      const record = { id: session.id, savedAt: new Date().toISOString(), connectionLabel: connectionLabel.trim(), session };
      if (!isSavedSession(record)) throw new Error("Only valid finished sessions can be saved");
      await transact("readwrite", (store) => store.add(record));
    },
    remove: (id: string) => transact("readwrite", (store) => store.delete(id)),
    clear: () => transact("readwrite", (store) => store.clear()),
  };
}
