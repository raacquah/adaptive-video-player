export interface DisplayDetails {
  title: string;
  description: string;
}

export interface VideoEntry extends DisplayDetails {
  id: string;
  playlistUrl: string | null;
}

export type DetailsStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseCatalog(value: unknown): VideoEntry[] {
  if (!Array.isArray(value)) throw new Error("The video catalog must be a list.");

  const ids = new Set<string>();
  return value.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(entry.id) ||
      ids.has(entry.id) ||
      typeof entry.title !== "string" ||
      typeof entry.description !== "string" ||
      !(entry.playlistUrl === null || (typeof entry.playlistUrl === "string" && entry.playlistUrl.trim()))
    ) {
      throw new Error("Each video needs a unique ID, title, description and playlist URL (or null).");
    }

    ids.add(entry.id);
    return {
      id: entry.id,
      title: entry.title.trim().slice(0, 120) || "Untitled video",
      description: entry.description.trim().slice(0, 500),
      playlistUrl: entry.playlistUrl === null ? null : entry.playlistUrl.trim(),
    };
  });
}

function storageKey(video: VideoEntry): string {
  // Stable IDs keep a visitor's labels attached to the right video after reordering.
  return `abr-player:video-details:v1:${video.id}`;
}

export function normalizeDetails(video: VideoEntry, value: unknown): DisplayDetails {
  if (!isRecord(value)) return { title: video.title, description: video.description };
  return {
    title: typeof value.title === "string" ? value.title.trim().slice(0, 120) || video.title : video.title,
    description: typeof value.description === "string" ? value.description.trim().slice(0, 500) : video.description,
  };
}

export function readDetails(video: VideoEntry, storage: DetailsStorage | null): DisplayDetails {
  try {
    const saved = storage?.getItem(storageKey(video));
    return normalizeDetails(video, saved ? JSON.parse(saved) : null);
  } catch {
    return normalizeDetails(video, null);
  }
}

export function saveDetails(video: VideoEntry, details: DisplayDetails, storage: DetailsStorage | null): boolean {
  if (!storage) return false;
  try {
    storage.setItem(storageKey(video), JSON.stringify(normalizeDetails(video, details)));
    return true;
  } catch {
    return false;
  }
}

export function resetDetails(video: VideoEntry, storage: DetailsStorage | null): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(storageKey(video));
    return true;
  } catch {
    return false;
  }
}
