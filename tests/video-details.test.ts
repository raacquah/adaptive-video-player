import assert from "node:assert/strict";
import test from "node:test";
import { normalizeDetails, parseCatalog, readDetails, resetDetails, saveDetails } from "../frontend/src/video-details.js";

const first = { id: "first", title: "First video", description: "Owner description", playlistUrl: null };
const second = { id: "second", title: "Second video", description: "", playlistUrl: "/media/second/master.m3u8" };

function memoryStorage() {
  const entries = new Map<string, string>();
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
    removeItem: (key: string) => { entries.delete(key); },
  };
}

test("renames survive catalog reordering without changing the owner data or another video", () => {
  const storage = memoryStorage();
  assert.equal(saveDetails(first, { title: "My name", description: "My notes" }, storage), true);
  const reordered = parseCatalog([second, first]);
  assert.equal(readDetails(reordered[0]!, storage).title, "Second video");
  assert.deepEqual(readDetails(reordered[1]!, storage), { title: "My name", description: "My notes" });
  assert.equal(first.title, "First video");
  assert.equal(resetDetails(first, storage), true);
  assert.deepEqual(readDetails(first, storage), { title: "First video", description: "Owner description" });
});

test("malformed saved data and unavailable storage leave defaults usable", () => {
  const storage = memoryStorage();
  saveDetails(first, { title: "Personal name", description: "" }, storage);
  for (const key of storage.entries.keys()) storage.entries.set(key, "{broken");
  assert.equal(readDetails(first, storage).title, first.title);
  const blocked = {
    getItem() { throw new Error("Blocked"); },
    setItem() { throw new Error("Blocked"); },
    removeItem() { throw new Error("Blocked"); },
  };
  assert.equal(readDetails(first, blocked).title, first.title);
  assert.equal(saveDetails(first, first, blocked), false);
  assert.equal(resetDetails(first, blocked), false);
  assert.equal(saveDetails(first, first, null), false);
});

test("blank names restore the default while descriptions can be cleared", () => {
  assert.deepEqual(normalizeDetails(first, { title: "   ", description: "" }), { title: first.title, description: "" });
  assert.equal(normalizeDetails(first, { title: "x".repeat(200) }).title.length, 120);
  assert.equal(normalizeDetails(first, { description: "x".repeat(600) }).description.length, 500);
});

test("catalog rejects duplicate identities and invalid entries", () => {
  assert.throws(() => parseCatalog([first, first]));
  assert.throws(() => parseCatalog([{ ...first, id: "" }]));
  assert.throws(() => parseCatalog([{ ...first, playlistUrl: 42 }]));
  assert.deepEqual(parseCatalog([]), []);
  assert.equal(parseCatalog([{ ...first, title: " " }])[0]?.title, "Untitled video");
});
