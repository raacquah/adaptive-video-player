# Milestones and test plan

Statuses distinguish automated checks, device checks and proposed benchmarks. Measured loopback results and proposed device runs are recorded below. Run `npm run check`, `npm test` and `npm run build` before comparing runs.

## Milestones

| Milestone | Status | Most important next improvement |
| --- | --- | --- |
| Baseline HLS | Synthetic fixture played and sought in desktop Chrome and on iPhone | Repeat the baseline on Android and cover an audio-bearing fixture. |
| Owner media | Silent 360p, 540p and 720p fMP4 renditions validated with FFprobe and decoded over HTTP | Check SDR appearance, seeking and fullscreen on devices. Investigate FFmpeg's multivariant packet warnings separately from the individually decodable renditions. |
| Session bandwidth | Auto, Manual and aggregate pacing verified with loopback requests | Verify live changes on Chrome and native iPhone Safari. |
| Live measurements | iPhone playback, network activity and live readouts confirmed | Compare hls.js readouts against a desktop request trace during rendition changes. |
| Repeatable network experiments | 150-second fixture, fresh-session Restart and timed cap schedule implemented | Collect complete desktop and iPhone traces and compare rendered switches and recovery. |
| Benchmarking and release | Short and sustained loopback delivery benchmarks implemented | Repeat behind a staged proxy before making hosting claims. |

## Automated tests

All 29 tests passed on 25 December 2026.

| File | Test | Most important next improvement |
| --- | --- | --- |
| `catalog-page.test.ts` | Measurements are stacked in the conditions sidebar | Recheck the layout on Chrome and Safari at small and large viewport widths. |
| `catalog-page.test.ts` | Player toolbar uses accessible icon controls and hides redundant helper copy | Verify accessible names and content with a screen reader. |
| `catalog-page.test.ts` | Replaceable catalog, safe labels, save and restore | Check keyboard focus and screen reader announcements through catalog changes. |
| `delivery-controls.test.ts` | Serialized rate changes and settings across source changes | Exercise failed rate updates followed by retry in a real browser. |
| `delivery-controls.test.ts` | Mode and rate restore after reload | Verify persistence in private browsing and after clearing site data. |
| `delivery-controls.test.ts` | Experiment limits apply without changing saved conditions | Verify restoration after stopping on a device. |
| `delivery-controls.test.ts` | Track clicks animate to the selected bandwidth step | Test mouse and touch adjustments in real browsers. |
| `delivery.test.ts` | Aggregate pacing, isolation, live updates, disconnects and expiry | Measure timing and fairness under many concurrent sessions. |
| `media.test.ts` | GET/HEAD, ranges, missing/private files, traversal, symlinks, and cancellation when a reader pauses during a 64 MiB transfer | Repeat the cancellation smoke check behind the eventual proxy. |
| `playback.test.ts` | Deferred load, duplicate Play and stale callbacks | Compare with requests observed in Chrome and native Safari. |
| `playback.test.ts` | Invalid, empty and unsupported sources | Verify actual error recovery after a missing segment or interrupted connection. |
| `playback.test.ts` | Native blocked Play retry and source cleanup | Repeat on a physical iPhone. |
| `playback.test.ts` | Restart destroys the prior source and opens a fresh delivery session | Confirm separate session URLs in browser Network. |
| `network-experiment.test.ts` | Timed cap changes, cancellation and JSON report | Collect completed real-device runs and compare timing with the browser trace. |
| `playback.test.ts` | Only current, completed main-video segments feed the readout | Compare real hls.js request timing with the visible rate. |
| `playback-measurements.test.ts` | Presented frame dimensions and continuous buffer, including gaps and reset | Verify during an actual rendition switch and after seeking into an unbuffered range. |
| `playback-measurements.test.ts` | Segment rate math, sample expiry, invalid timing and native limitations | Compare capped requests against browser timings and check display after the clip fully buffers. |
| `player-controls.test.ts` | Saved theme applies before the stylesheet | Record first paint in both themes on a cold page load. |
| `player-controls.test.ts` | Theme restore and toggle | Check synchronized controls and contrast on mobile. |
| `player-controls.test.ts` | Mute and all eight playback speeds | Play an audio-bearing fixture and check mute, pitch and speed on devices. |
| `player-controls.test.ts` | Playback toolbar hover timing and keyboard focus | Verify touch-device visibility and pointer behavior on devices. |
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
| Live measurements | Automated fixtures cover values and cleanup. iPhone playback and live readouts confirmed | Compare frame dimensions, buffer and hls.js request rate in desktop Chrome. |
| Timed cap experiment | Timer, cancellation and trace tested with a simulated browser clock | Complete the two-minute run on devices and retain the JSON for comparison. |

## Delivery benchmark

Run `npm run --silent benchmark:delivery` after building and generating the short synthetic fixture. Each load level runs three times against a disposable loopback process. Every capped session concurrently reads two distinct 64 KiB ranges of the same 720p segment, while one additional session runs uncapped. Each response is checked byte for byte. CPU and resident memory are sampled in the server process, and the event-loop monitor uses 10 ms resolution. The latency percentiles use nearest rank.

Run `BENCHMARK_SUSTAINED_SECONDS=180 npm run --silent benchmark:delivery` for three minutes with 32 persistent capped sessions and one uncapped comparison session. The capped sessions repeat the paired ranges and cancel a separate full-segment transfer after its first chunk about once every ten pairs. The uncapped session requests one range about once per second. The JSON reports completed requests, successful cancellations, failures, latency, throughput and server resources. Aggregate throughput counts completed capped range bytes across the measured wall time, including cancellation and the time for in-flight requests to finish.

Add `BENCHMARK_ROTATE_SESSIONS=1` to the sustained command to delete and replace each capped session ID after its planned disconnect. An isolated probe reports retained sessions and active transfers during a transfer, after cancellation and after deletion. During sustained load, the child process samples retained sessions every 50 ms and reports counts before and after final cleanup. Session counts are read through the benchmark's process channel.

Run `BENCHMARK_SUSTAINED_SECONDS=30 BENCHMARK_MIXED_CAPS=1 npm run --silent benchmark:delivery` to interleave 11 sessions at 0.5 Mbps, 11 at 1 Mbps and 10 at 5 Mbps. The JSON reports the request count, median paired throughput and p95 request completion time for each cap. For a matching single-cap comparison, use the same duration and set `BENCHMARK_CAP_KBPS` to 500, 1000 or 5000 in separate runs.

Add `BENCHMARK_UNEQUAL_RANGES=1` to pair a 16 KiB range with a 112 KiB range. Each pair still transfers 128 KiB, and the client alternates which request it submits first. For each cap, the JSON reports median and p95 completion by range size and counts how many completed pairs finished the shorter read first. The uncapped probe still reads 64 KiB.

Set `BENCHMARK_CAPPED_SESSIONS=64` or `96` to change the sustained load. It defaults to 32 and accepts up to 255 capped sessions, leaving one slot for the uncapped probe. For a scaling comparison, run each count separately with the same duration and options.

Observed on 24 December 2026 with Node 22.14.0 on arm64 macOS and 8 available CPUs, at a 1 Mbps cap.

| Capped sessions | Completed requests | Median per session | p95 capped request completion | Median uncapped request | Server peak RSS |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 9 | 0.992 Mbps | 1,059 ms | 1.92 ms | 58.2 MiB |
| 8 | 51 | 0.989 Mbps | 1,063 ms | 5.67 ms | 55.2 MiB |
| 32 | 195 | 0.976 Mbps | 1,086 ms | 8.83 ms | 74.2 MiB |

The uncapped baseline median was 1.57 ms. At 32 capped sessions, aggregate capped throughput was 31.00 Mbps, server CPU time was 302 ms across the three rounds, and p95 event-loop delay was 11.43 ms. At 500 kbps, a separate cancellation probe stopped after 16 KiB and completed the next 64 KiB request in 1.05 seconds. Two additional runs at 0.5 and 5 Mbps also completed all 255 measured requests each. At 32 sessions the medians were 0.496 and 4.707 Mbps, respectively. At 5 Mbps the observed medians across load levels were 4.68–4.75 Mbps. The highest cap is the best starting point for profiling timer and chunk overhead. Both benchmark modes use one warm local file.

## Proposed benchmarks

| Benchmark | Proposed method | Improvement the result should guide |
| --- | --- | --- |
| Startup latency | Time Play to first presented frame; repeat cold and warm under Auto and fixed caps | Reduce slow startup and compare initial rendition choices. |
| Fast–slow–fast adaptation | On longer media, run a fixed cap schedule from fresh sessions and log rendered switches, time at each resolution and switch delay | Choose a meaningful slow phase and diagnose conservative recovery or oscillation. |
| Stalls and rebuffer ratio | Count post-start stalls, exclude user pauses and seeks, and divide total stall time by playing plus stall time | Reduce playback interruptions under sustained pressure. |
| Delivered bitrate and segment latency | Record completed media bytes, request timing and rendered rendition separately. Report medians and tail latency | Locate slow requests and calibrate the readout against actual delivery. |
| Cache and restart | Compare fresh and repeated sessions and check network requests after a controlled restart | Preserve repeatability when the player or browser already has buffered media. |
| Proxy behavior | Compare loopback and staged delivery for chunk pacing, caching and time to first byte | Detect proxy buffering before selecting a host. |
| Device and accessibility regression | Repeat the same trace in Chrome, iPhone Safari and Android; verify keyboard and screen reader behavior | Prioritize browser-specific fixes and preserve explicit unavailable states. |
