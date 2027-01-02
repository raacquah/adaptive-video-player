# Streaming Speed Test

Streaming Speed Test is a browser-based tool for checking connection speed and seeing how video plays over a changing connection.

## Demo GIFs

- Desktop
 <div>
    <a href="https://www.loom.com/share/55529a19a7ab4b82a89956da05fddd2d">
      <p>Desktop Browser Demo</p>
    </a>
    <a href="https://www.loom.com/share/55529a19a7ab4b82a89956da05fddd2d">
      <img style="max-width:300px;" src="https://www.loom.com/v1/videos/55529a19a7ab4b82a89956da05fddd2d/thumbnail.gif">
    </a>
  </div>


- Mobile
<div>
    <a href="https://www.loom.com/share/abe118f949144a5b8acb9ffc33349cb5">
      <p>Mobile Browser Demo</p>
    </a>
    <a href="https://www.loom.com/share/abe118f949144a5b8acb9ffc33349cb5">
      <img style="max-width:300px;" src="https://www.loom.com/v1/videos/abe118f949144a5b8acb9ffc33349cb5/thumbnail.gif">
    </a>
  </div>
  
## How it works

- The manual connection speed check downloads up to 4 MB or runs for up to six seconds.
- During playback, the app reports video resolution, buffer ahead, and throughput from completed media segments. It does not run extra speed tests in the background.
- Auto and Manual modes let you compare adaptive playback with a selected delivery limit. Diagnostics, History, and Simulator provide playback reports, saved results, and controlled tests.
- Saved history stays in the current browser and device.

## Feedback and privacy

The optional Feedback page accepts a title of up to 120 characters and a description of up to 5,000 characters (24 KB maximum request). Submissions are stored on the server in `.local-data/feedback.jsonl`, are not exposed through a public read endpoint, and are removed after two years when the server's local storage remains available. Storage is limited to 1,000 submissions and 32 MB; hosts with ephemeral storage can lose submissions earlier. No name or email is requested, but hosting providers may retain operational request logs. Do not submit personal, confidential, or account details.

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
