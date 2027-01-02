import assert from "node:assert/strict";
import test from "node:test";
import { parseCatalog } from "../frontend/src/video-details.js";

const first = { id: "first", title: "First video", description: "Owner description", playlistUrl: null };
test("catalog rejects duplicate identities and invalid entries", () => {
  assert.throws(() => parseCatalog([first, first]));
  assert.throws(() => parseCatalog([{ ...first, id: "" }]));
  assert.throws(() => parseCatalog([{ ...first, playlistUrl: 42 }]));
  assert.deepEqual(parseCatalog([]), []);
  assert.equal(parseCatalog([{ ...first, title: " " }])[0]?.title, "Untitled video");
});
