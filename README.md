# Adaptive Video Player

<img width="1192" height="798" alt="adaptive-video-player-homepage" src="https://github.com/user-attachments/assets/47f0ea40-e1e4-4f69-9c52-eceeb032af27" />

A browser video player for testing how connection speed affects video quality and buffering.

The interface supports a video collection, editable display details, light and dark themes, sound, playback speed and fullscreen controls. Video loading, adaptive playback and delivery limits are still being built; the player is currently empty and Auto/Manual are disabled.

## Project layout

```text
frontend/
  index.html              Page structure and controls
  styles.css              Layout, fonts and themes
  video-catalog.json      Owner-managed video names and source references
  src/
    app.ts                Connects the page, catalog and controls
    video-details.ts      Catalog validation and personal display details
    player-controls.ts    Sound and playback speed
    fullscreen.ts         Fullscreen buttons and gestures
    theme.ts              Light/dark preference
  tsconfig.json           Browser TypeScript settings
backend/
  server.ts               HTTP routes and health endpoint
  tsconfig.json           Server TypeScript settings
tests/                    Catalog and control checks
nodemon.json              Development file watching
dist/                     Generated JavaScript; ignored by Git
```

Edit files in `frontend/` and `backend/`. Files under `dist/` are rebuilt from them.

## Run locally

Requires Node.js 22 and npm. From the project directory:

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). Nodemon rebuilds the TypeScript and restarts the server when you save changes in `frontend/` or `backend/`. Refresh the browser to see the changes. Stop the server with Ctrl+C.

Nodemon watches saved files; it does not save editor buffers. Enable Auto Save in your editor if you want that too.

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

The player is independent of the original test recording. Owners manage entries in `frontend/video-catalog.json`, each with a stable `id`, default `title`, `description` and `playlistUrl`. A null playlist URL means the video has not been connected yet.

Visitors can select an entry, edit its display name and description, and restore the owner's defaults. Changes are saved per video in that browser only. They do not modify media files or other visitors' labels. Use a new ID when replacing a video with different content.

Duration and dimensions come from the video when metadata is available. They are not editable labels. The playback target is prepared HLS media with browser-supported codecs; arbitrary MOV or MP4 files may need conversion and packaging first. Uploads and server-side conversion are not implemented.

## Player controls

- Light/dark mode follows the device preference initially and remembers an explicit choice.
- Sound can be turned on or off. A video without an audio track remains silent.
- Speed options: 0.25x, 0.50x, 0.75x, 1.0x, 1.25x, 1.5x, 1.75x and 2.0x.
- Toggle fullscreen with the button, a double-click or a double-tap on the video area. Escape exits where the browser delivers keyboard events. Native iPhone fullscreen can use the browser's own controls and gestures. Browsers without a suitable fullscreen API use an expanded page view.

The page uses Onest for controls, Radio Canada Big for headings and Pontano Sans for supporting text, loaded through Google Fonts with local/system fallbacks.

## Playback milestone

- Connect prepared HLS video through hls.js. The first test package will offer 360p, 540p and 720p; the interface will read available qualities from the stream.
- Start in Auto mode and wait for the viewer to press Play before downloading video.
- In Manual mode, apply a bandwidth limit on the server so slower delivery can cause quality changes or buffering.
- Keep playback and buffered video intact when the limit changes.
- Show playing quality, buffered seconds and recent download speed at the bottom of the page.

Controls will sit beside the video on wide screens and below it on mobile. Each playback session will have its own delivery limit.

## Stack

- HTML, CSS and TypeScript for the interface
- Node.js and TypeScript for the server
- hls.js for adaptive playback (planned)
- H.264 video in SDR, packaged as CMAF-compatible fragmented MP4 segments with HLS playlists

## Next steps

Build and verify playback with real delivery limits on desktop and iPhone, then publish the first demo. Layout refinement, a restart button and playback history will follow in later iterations.

Hosting must remain free. Render's free web service is the current deployment candidate.
