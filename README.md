# Stream Bench

Stream Bench is a browser-based tool for checking connection speed and seeing how video plays over a changing connection.

## Demo GIFs

- Desktop: Add Loom GIF link here
- Mobile: Add Loom GIF link here

## How it works

- The manual connection speed check downloads up to 4 MB or runs for up to six seconds.
- During playback, the app reports video resolution, buffer ahead, and throughput from completed media segments. It does not run extra speed tests in the background.
- Auto and Manual modes let you compare adaptive playback with a selected delivery limit. Diagnostics, History, and Simulator provide playback reports, saved results, and controlled tests.
- Saved history stays in the current browser and device.

## Install and run

Requires Node.js 22 and npm. From the project directory:

```sh
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The development server rebuilds the app when source files change.

## Verify and build

```sh
npm run check
npm test
npm run build
npm start
```

`npm start` serves the production build on port 3000. Generating the optional local Simulator fixture requires FFmpeg:

```sh
bash scripts/generate-test-media.sh --experiment
```
