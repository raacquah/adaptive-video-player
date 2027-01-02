export interface VideoEntry {
  id: string;
  playlistUrl: string | null;
  title: string;
  description: string;
}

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
