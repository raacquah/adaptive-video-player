# Milestones and test plan

Statuses distinguish automated checks, device checks and proposed benchmarks. The benchmarks below have no performance results yet. Run `npm run check`, `npm test` and `npm run build` before comparing runs.

## Milestones

| Milestone | Status | Most important next improvement |
| --- | --- | --- |
| Baseline HLS | Synthetic fixture played and sought in desktop Chrome and on iPhone | Repeat the baseline on Android and cover an audio-bearing fixture. |
| Owner media | Silent 360p, 540p and 720p fMP4 renditions validated with FFprobe and decoded over HTTP | Check SDR appearance, seeking and fullscreen on devices. Investigate FFmpeg's multivariant packet warnings separately from the individually decodable renditions. |
| Session bandwidth | Auto, Manual and aggregate pacing verified with loopback requests | Verify live changes on Chrome and native iPhone Safari. |
| Live measurements | Frame resolution, contiguous buffer and hls.js segment timing implemented | Compare readouts with a device trace, including seeking, rendition changes and the native HLS unavailable state. |
| Repeatable network experiments | Proposed | Use a longer fixture and restart with a fresh session before each fast–slow–fast run. |
| Benchmarking and release | Proposed | Establish repeatable results before publishing performance claims or deploying. |

## Automated tests

All 22 tests passed on 23 December 2026.

| File | Test | Most important next improvement |
| --- | --- | --- |
| `catalog-page.test.ts` | Replaceable catalog, safe labels, save and restore | Check keyboard focus and screen reader announcements through catalog changes. |
| `delivery-controls.test.ts` | Serialized rate changes and settings across source changes | Exercise failed rate updates followed by retry in a real browser. |
| `delivery-controls.test.ts` | Mode and rate restore after reload | Verify persistence in private browsing and after clearing site data. |
| `delivery.test.ts` | Aggregate pacing, isolation, live updates, disconnects and expiry | Measure timing and fairness under many concurrent sessions. |
| `media.test.ts` | GET/HEAD, ranges, missing/private files, traversal, symlinks and cancellation | Exercise large transfers to slow clients and measure memory after cancellation. |
| `playback.test.ts` | Deferred load, duplicate Play and stale callbacks | Compare with requests observed in Chrome and native Safari. |
| `playback.test.ts` | Invalid, empty and unsupported sources | Verify actual error recovery after a missing segment or interrupted connection. |
| `playback.test.ts` | Native blocked Play retry and source cleanup | Repeat on a physical iPhone. |
| `playback.test.ts` | Only current, completed main-video segments feed the readout | Compare real hls.js request timing with the visible rate. |
| `playback-measurements.test.ts` | Presented frame dimensions and continuous buffer, including gaps and reset | Verify during an actual rendition switch and after seeking into an unbuffered range. |
| `playback-measurements.test.ts` | Segment rate math, sample expiry, invalid timing and native limitations | Compare capped requests against browser timings and check display after the clip fully buffers. |
| `player-controls.test.ts` | Saved theme applies before the stylesheet | Record first paint in both themes on a cold page load. |
| `player-controls.test.ts` | Theme restore and toggle | Check synchronized controls and contrast on mobile. |
| `player-controls.test.ts` | Mute and all eight playback speeds | Play an audio-bearing fixture and check mute, pitch and speed on devices. |
| `player-controls.test.ts` | Fullscreen button, Escape and browser-initiated exit | Check the same events in desktop Chrome and native Safari. |
| `player-controls.test.ts` | Double-tap deduplication | Verify touch behavior on iPhone and Android. |
| `player-controls.test.ts` | Expanded view fallback and fullscreen denial | Check focus restoration and scroll position in the fallback. |
| `player-controls.test.ts` | Timeline with unknown duration, disjoint buffer, seeking and reset | Record a native seek spanning an unbuffered gap. |
| `video-details.test.ts` | Renames survive reorder and remain isolated by ID | Test migration if the catalog's storage schema changes. |
| `video-details.test.ts` | Malformed or unavailable storage | Check behavior with browser storage blocked. |
| `video-details.test.ts` | Blank title restores default and description can be cleared | Exercise validation with Unicode and long pasted labels. |
| `video-details.test.ts` | Duplicate IDs and invalid catalog entries | Exercise the catalog error message with a malformed response. |

## Integration and device checks

| Check | Evidence or status | Most important next improvement |
| --- | --- | --- |
| Health, catalog, assets and HLS delivery | Verified on loopback | Run the same smoke checks behind any eventual deployment proxy. |
| Synthetic and owner encodes | Codec, dimensions, color tags, manifest references and segment alignment verified with FFprobe and packet checks | Add a reproducible package validator runnable alongside the generators. |
| Synthetic playback | Chrome and iPhone checks reported for explicit Play, seek, buffer, speed, fullscreen and source reset | Repeat with the new readouts enabled. |
| Owner video and live cap changes | Owner segments decoded and sought via FFmpeg over HTTP. Native and Chrome UI checks are open | Start at 1 Mbps, switch to Auto during a request, verify position and buffer persist, and check SDR appearance. |
| Live measurements | Automated fixtures cover values and cleanup. Device comparison is open | Compare frame dimensions, continuous buffered seconds, request rate, expiry and native unavailable behavior. |

## Proposed benchmarks

| Benchmark | Proposed method | Improvement the result should guide |
| --- | --- | --- |
| Startup latency | Time Play to first presented frame; repeat cold and warm under Auto and fixed caps | Reduce slow startup and compare initial rendition choices. |
| Fast–slow–fast adaptation | On longer media, run a fixed cap schedule from fresh sessions and log rendered switches, time at each resolution and switch delay | Choose a meaningful slow phase and diagnose conservative recovery or oscillation. |
| Stalls and rebuffer ratio | Count post-start stalls, exclude user pauses and seeks, and divide total stall time by playing plus stall time | Reduce playback interruptions under sustained pressure. |
| Delivered bitrate and segment latency | Record completed media bytes, request timing and rendered rendition separately. Report medians and tail latency | Locate slow requests and calibrate the readout against actual delivery. |
| Rate accuracy, fairness and isolation | Repeat one and multiple concurrent requests per session across the slider range, along with uncapped sessions | Tune grant size and fairness without slowing unrelated sessions. |
| Concurrent load and cancellation | Increase concurrent clients and disconnect mid-transfer. Track throughput, errors, CPU, RSS, event-loop delay and retained sessions | Identify capacity limits and cleanup regressions. |
| Cache and restart | Compare fresh and repeated sessions and check network requests after a controlled restart | Preserve repeatability when the player or browser already has buffered media. |
| Proxy behavior | Compare loopback and staged delivery for chunk pacing, caching and time to first byte | Detect proxy buffering before selecting a host. |
| Device and accessibility regression | Repeat the same trace in Chrome, iPhone Safari and Android; verify keyboard and screen reader behavior | Prioritize browser-specific fixes and preserve explicit unavailable states. |
