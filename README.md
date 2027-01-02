# Stream Bench

<img width="1455" height="796" alt="image" src="https://github.com/user-attachments/assets/cd6c4870-56b8-478f-a4ca-496f79c6ec07" />

Stream Bench checks connection speed and shows how video plays under changing network conditions.

Play a sample video and inspect its seek timeline and buffered ranges. The player supports light and dark themes, mute, playback speed and fullscreen. Auto and Manual control server delivery speed. The player shows frame dimensions, buffered seconds ahead and media-segment throughput.

## Project layout

```text
frontend/
  index.html              Page structure and controls
  styles.css              Layout, fonts and themes
  video-catalog.json      Owner-managed video names and source references
  src/
    app.ts                Connects the page, catalog and controls
    video-details.ts      Catalog validation
    playback.ts           HLS selection, startup and cleanup
    playback-measurements.ts  Frame dimensions, buffering and segment rate
    network-experiment.ts     Timed caps and local playback trace
    delivery-controls.ts  Auto/Manual mode and bandwidth slider
    player-controls.ts    Timeline, sound and playback speed
    fullscreen.ts         Fullscreen buttons and gestures
    theme.ts              Light/dark preference
  tsconfig.json           Browser TypeScript settings
backend/
  server.ts               Explicit public routes and health endpoint
  media.ts                Scoped media delivery and byte ranges
  delivery.ts             Playback sessions and rate updates
  bandwidth.ts            Shared byte budget and FIFO scheduling
  tsconfig.json           Server TypeScript settings
scripts/                  Synthetic and owner media preparation
tests/                    DOM, playback lifecycle and HTTP checks
nodemon.json              Development file watching
dist/                     Generated JavaScript; ignored by Git
```

Edit files in `frontend/` and `backend/`. Files under `dist/` are rebuilt from them.

## Run locally

Requires Node.js 22 and npm. Generating the Simulation Lab fixture requires FFmpeg with the libx264 encoder. Run these commands from the project directory.

```sh
npm ci
bash scripts/generate-test-media.sh --experiment
npm run dev
```

Open [localhost:3000](http://localhost:3000). Nodemon rebuilds the TypeScript and restarts the server when you save changes in `frontend/` or `backend/`. Refresh the browser to see the changes. Stop the server with Ctrl+C.

The four sample videos come with prepared playback files. The command above generates the ignored Simulation Lab fixture under `media/test/synthetic-experiment/`. Generate the optional local test fixtures with `bash scripts/generate-test-media.sh` and `bash scripts/generate-test-media.sh --audio`. Move an existing fixture directory aside before regenerating it.

To check types and run the compiled application:

```sh
npm run check
npm test
npm run build
npm start
```

Stop the development server before running `npm start`, since both use port 3000. To use a different port on macOS or Linux, run `PORT=3001 npm run dev`.

The server listens on `0.0.0.0` by default. Set `HOST=127.0.0.1` to restrict it to your computer.

[localhost:3000/health](http://localhost:3000/health) returns `{"status":"ok"}` when the server is running. This checks the server, not video readiness.

## Video collection

Visitors can choose Forest Rock, Windy Leaves, Metro Night, or Suburb Train. The owner sets their read-only names and descriptions in `frontend/video-catalog.json`. Use a new `id` when replacing a video with different content so saved playback results still refer to the right clip.

Duration and dimensions come from the video when metadata is available. They are not editable labels. Connect prepared HLS media using a same-origin playlist under `/media/test/`. The server publishes playlists, MP4 init files and fMP4 segments from that media directory. Keep private files outside it. Uploads and server-side conversion are outside the current scope.

## Prepare a silent sample video

Use an SDR BT.709 16:9 source of at least 720p and FFmpeg with libx264. Keep originals and intermediate files in a private directory. The script writes 360p, 540p, and 720p variants with aligned two-second segments. Use 25 or 30 as the output frame rate.

```sh
bash scripts/prepare-sample-media.sh /path/to/source.mp4 /path/to/private/output 30
```

The Render build packages the four approved encodes and generates the Simulation Lab fixture during the build. It checks the catalog, playlists, and referenced files before copying them into the runtime image.

## Player controls

- Light/dark mode follows the device preference initially and remembers an explicit choice.
- Sound can be turned on or off. A video without an audio track remains silent.
- Speed options: 0.25x, 0.50x, 0.75x, 1.0x, 1.25x, 1.5x, 1.75x and 2.0x.
- Toggle fullscreen with the button, a double-click or a double-tap on the video area. Escape exits where the browser delivers keyboard events. Native iPhone fullscreen can use the browser's own controls and gestures. Browsers without a suitable fullscreen API use an expanded page view.

The page uses Plus Jakarta Sans for headings and Inter for all other text, loaded through Google Fonts with system fallbacks.

## Delivery conditions

Auto starts without a server cap. Select **Manual** to set a limit from 0.5 to 5 Mbps. You can set it before Play to limit the first request or adjust it during playback. The server updates the shared byte budget for all requests in that session while the player keeps the same source, position and buffer.

The player scopes the playlist URL to the playback session, so relative playlist, init and segment URLs stay in the same session in both hls.js and native HLS. A FIFO queue grants chunks of at most 16 KiB under one aggregate rate. Each transfer respects HTTP backpressure and removes its pending work on disconnect. Idle session settings expire after 30 minutes. A new request after expiry uses the initial mode encoded in the playback URL.

## Playback and verification

Choose **Synthetic HLS test pattern** and press **Play**. The 10-second silent H.264 SDR fixture has 360p and 720p variants with five aligned two-second fMP4 segments per variant. hls.js handles adaptive selection on supported Media Source browsers. Native HLS is preferred on browsers that offer it without regular Media Source support and used as a fallback where hls.js is unsupported. Native playback and diagnostics depend on the browser.

Selecting a different video stops the current stream and clears the timeline. Each selection waits for Play before requesting media. The server streams files with bounded reads and supports GET, HEAD and single byte ranges. The compiled browser modules and the local hls.js bundle have explicit asset routes.

`npm test` covers the catalog, timeline and player controls using a DOM simulator, exercises the mocked playback lifecycle, and sends real HTTP requests to test media delivery, aggregate limits, concurrent session isolation, live limit changes and cancellation. FFprobe verified the fixture's codec, color tags, durations and aligned keyframes. FFmpeg decoded both renditions over the local HTTP server.

For a browser check, open the Network panel and filter for `/media/test/`. Select the fixture and confirm the panel stays empty until Play. After playback starts, check duration, seeking, buffer display, pause/resume, speed, mute and fullscreen. Select another entry and check that playback resets and a new selection waits for Play. The fixture is silent. Physical iPhone Safari playback and sustained quality switching under controlled bandwidth require separate checks.

### Audio and video sync

Generate the optional 12-second H.264/AAC fixture with `bash scripts/generate-test-media.sh --audio`. Select **Audio sync fixture** and play at **1×** in Chrome or iPhone Safari. Unmute the player and listen for a beep each time the white square appears. Mute for one pulse to confirm the square continues without sound, then unmute to confirm the beep returns. Set the speed to **1.5×** and seek to about **0:06**. Check the next three pulses for matching sound and picture. The fixture uses synthetic test tones.

## Live measurements

Resolution comes from frames submitted for display, with the video element’s intrinsic dimensions as a fallback. Buffered video counts only the continuous range ahead of the current position. Media-segment throughput uses the latest completed hls.js video segment and includes request time. It clears after 10 seconds without a sample. Native HLS still reports resolution and buffering, with segment timing marked unavailable. See [frame callbacks](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback) and [buffered ranges](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/buffered).

[Milestones, test coverage and proposed benchmarks](TESTING.md)

## Repeatable network experiment

Generate the silent 150-second fixture once with FFmpeg.

```sh
bash scripts/generate-test-media.sh --experiment
```

Choose **Network experiment fixture**, keep playback speed at **1×**, and select **Run experiment**. Keep the tab visible for the run. The app opens a fresh session, starts at **5 Mbps**, drops to **0.5 Mbps** at 15 seconds, returns to **5 Mbps** at 75 seconds, and ends the run at 120 seconds. The temporary caps leave your saved Auto or Manual preference intact.

Download the run JSON to compare startup, stalls, rebuffer ratio, frame resolution, time at each resolution, buffered seconds, and completed segment timings. The file records actual acknowledgments for live cap changes and labels interrupted runs. Native HLS omits segment timing. The experiment limits the hls.js buffer target to 12 seconds. Native HLS controls its own buffer.

The stall summary counts intervals between post-start samples where the unpaused playhead stays at the same `currentTime`. The report exports those intervals as `stallIntervals` and uses their combined duration for the stall total and rebuffer ratio. Samples are taken about every 250 ms, so short stalls between samples can be missed. Use the raw `playbackEvents`, `lastFrameAtMs`, `bufferedAhead` and `readyState` to investigate what happened during an interval. Compare stall totals across reports that use the same measurement method.

Outside an experiment, **Restart** clears the existing stream and immediately starts a new session for the same source and delivery setting. Run comparisons from the same browser, device and connection. Use completed runs with all three phases for comparisons.

## Delivery benchmark

Build the app and run the local benchmark with the short synthetic fixture available.

```sh
npm run build
npm run --silent benchmark:delivery > delivery-benchmark.json
```

The benchmark starts its own loopback server on port 3211. Set `BENCHMARK_PORT` to use a different port and `BENCHMARK_CAP_KBPS` to change the default cap of 1000 kbps. The JSON includes throughput, request latency, server CPU and memory, event-loop delay and a cancellation check. See the [workload and measured results](TESTING.md#delivery-benchmark).

## Next steps

Collect repeatable experiment traces in desktop Chrome and iPhone Safari, and extend the delivery benchmark with sustained load and a staged proxy. Any deployment must stay within the free budget.
