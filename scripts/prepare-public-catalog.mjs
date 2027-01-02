import assert from "node:assert/strict";
import { lstat, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const sampleVariants = ["360p", "540p", "720p"];
const packages = new Map([
  ["forest-rock", { variants: sampleVariants, segmentCount: 17 }],
  ["windy-leaves", { variants: sampleVariants, segmentCount: 17 }],
  ["metro-night", { variants: sampleVariants, segmentCount: 60 }],
  ["suburb-train", { variants: sampleVariants, segmentCount: 59 }],
  ["synthetic-experiment", { variants: ["360p", "720p"], segmentCount: 75 }],
]);
const mediaRoot = "media/test";
const catalog = JSON.parse(await readFile("frontend/video-catalog.json", "utf8"));
const publicEntries = catalog.filter(({ id }) => packages.has(id));
assert.deepEqual(publicEntries.map(({ id }) => id), [...packages.keys()]);
assert.deepEqual((await readdir(mediaRoot)).sort(), [...packages.keys()].sort());

async function playlist(file) {
  assert((await lstat(file)).isFile(), file);
  const lines = (await readFile(file, "utf8")).trim().split(/\r?\n/);
  assert.equal(lines[0], "#EXTM3U", file);
  return lines;
}

function references(lines) {
  return lines.filter((line) => line && !line.startsWith("#"));
}

for (const { id, playlistUrl } of publicEntries) {
  const { variants, segmentCount } = packages.get(id);
  const directory = join(mediaRoot, id);
  assert.equal(playlistUrl, `/media/test/${id}/master.m3u8`);
  assert((await lstat(directory)).isDirectory(), directory);
  assert.deepEqual((await readdir(directory)).sort(), [...variants, "master.m3u8"]);
  const master = await playlist(join(directory, "master.m3u8"));
  assert.deepEqual(references(master), variants.map((variant) => `${variant}/index.m3u8`));
  assert.equal(master.filter((line) => line.startsWith("#EXT-X-STREAM-INF:")).length, variants.length);
  assert(!master.some((line) => line.includes("URI=")), directory);

  for (const variant of variants) {
    const rendition = join(directory, variant);
    assert((await lstat(rendition)).isDirectory(), rendition);
    const lines = await playlist(join(rendition, "index.m3u8"));
    assert(lines.includes("#EXT-X-ENDLIST"), rendition);
    const segments = references(lines);
    assert.equal(segments.length, segmentCount, rendition);
    assert.equal(new Set(segments).size, segments.length, rendition);
    assert(segments.every((name) => /^segment-\d{3}\.m4s$/.test(name)), rendition);
    const uriLines = lines.filter((line) => line.includes("URI="));
    assert.equal(uriLines.length, 1, rendition);
    const init = /^#EXT-X-MAP:URI="(init(?:_\w+)?\.mp4)"$/.exec(uriLines[0]);
    assert(init, rendition);
    const objects = [init[1], ...segments];
    assert.deepEqual((await readdir(rendition)).sort(), ["index.m3u8", ...objects].sort());
    for (const name of objects) {
      const file = join(rendition, name);
      const info = await lstat(file);
      assert(info.isFile() && info.size > 0, file);
    }
  }
}

process.stdout.write(`${JSON.stringify(publicEntries, null, 2)}\n`);
