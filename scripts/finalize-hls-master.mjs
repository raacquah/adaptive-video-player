import { readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const masterPath = join(process.argv[2], "master.m3u8");
const master = readFileSync(masterPath, "utf8");
const revised = master.replace(/(^#EXT-X-STREAM-INF:.*)\n([\w-]+\/index\.m3u8)$/gm, (_, attributes, reference) => {
  const playlistPath = join(dirname(masterPath), reference);
  const playlist = readFileSync(playlistPath, "utf8");
  const target = Number(/^#EXT-X-TARGETDURATION:(\d+)$/m.exec(playlist)?.[1]);
  const segments = [...playlist.matchAll(/^#EXTINF:([\d.]+),\n(segment-\d+\.m4s)$/gm)]
    .map(([, duration, name]) => ({
      seconds: Number(duration),
      bits: statSync(join(dirname(playlistPath), name)).size * 8,
    }));

  // HLS peak rate includes container overhead and uses contiguous segments
  // within 0.5 to 1.5 times the target duration (RFC 8216, section 4.1).
  let peakRate = 0;
  for (let first = 0; first < segments.length; first++) {
    let bits = 0;
    let seconds = 0;
    for (let next = first; next < segments.length; next++) {
      bits += segments[next].bits;
      seconds += segments[next].seconds;
      if (seconds > target * 1.5) break;
      if (seconds >= target * 0.5) peakRate = Math.max(peakRate, bits / seconds);
    }
  }
  if (!peakRate) throw new Error(`No peak bitrate could be measured for ${reference}`);
  const totalBits = segments.reduce((sum, segment) => sum + segment.bits, 0);
  const totalSeconds = segments.reduce((sum, segment) => sum + segment.seconds, 0);
  const measured = attributes
    .replace(/([:,]BANDWIDTH=)\d+/, `$1${Math.ceil(peakRate)}`)
    .replace(/(,AVERAGE-BANDWIDTH=)\d+/, `$1${Math.ceil(totalBits / totalSeconds)}`);
  return `${measured}\n${reference}`;
});
writeFileSync(masterPath, `${revised.trimEnd()}\n`);
