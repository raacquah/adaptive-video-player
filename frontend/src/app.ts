import { normalizeDetails, parseCatalog, readDetails, resetDetails, saveDetails } from "./video-details.js";
import type { DetailsStorage, DisplayDetails, VideoEntry } from "./video-details.js";
import { setupTheme } from "./theme.js";
import { setupTimeline, setupPlaybackControls, setupPlaybackToolbar } from "./player-controls.js";
import { setupDeliveryControls } from "./delivery-controls.js";
import { setupPlaybackMeasurements } from "./playback-measurements.js";
import { setupNetworkExperiment } from "./network-experiment.js";
import { setupPlayback } from "./playback.js";
import { setupFullscreen } from "./fullscreen.js";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing page element: ${id}`);
  return found as T;
}

function createVideoOption(label: string, value: string): HTMLOptionElement {
  const option = document.createElement("option");
  option.textContent = label;
  option.value = value;
  return option;
}

const video = element<HTMLVideoElement>("video");
const playButton = element<HTMLButtonElement>("play-video");
const delivery = setupDeliveryControls(
  element<HTMLButtonElement>("delivery-auto"), element<HTMLButtonElement>("delivery-manual"),
  element("delivery-settings"), element<HTMLInputElement>("delivery-limit"),
  element("delivery-value"), element("controls-status"),
);
const measurements = setupPlaybackMeasurements(video, {
  resolution: element("measured-resolution"),
  buffer: element("measured-buffer"),
  rate: element("measured-rate"),
});
const playback = setupPlayback(video, playButton, element("video-placeholder"), element("video-status"),
  (window as Window & { Hls?: typeof import("hls.js").default }).Hls, delivery, measurements,
  element("buffering-indicator"));
const restartButton = element<HTMLButtonElement>("restart-video");
restartButton.addEventListener("click", () => playback.restart());
const experiment = setupNetworkExperiment(video, {
  panel: element("network-experiment"),
  run: element<HTMLButtonElement>("run-experiment"),
  stop: element<HTMLButtonElement>("stop-experiment"),
  status: element("experiment-status"),
  download: element<HTMLAnchorElement>("experiment-result"),
}, { restart: playback.restart, stop: playback.stop, setLimit: delivery.setExperimentLimit, observe: measurements.observe });
window.addEventListener("pagehide", () => playback.select(current?.playlistUrl ?? null));
setupTimeline(video, element<HTMLInputElement>("seek-bar"), element("buffered-track"), element("played-track"), element("played-time"), element("total-time"));
const compactHeader = element("compact-header");
const compactThemeToggle = element<HTMLButtonElement>("compact-theme-toggle");
const hero = document.querySelector(".page-header")!;
function updateHeader(): void {
  const visible = hero.getBoundingClientRect().bottom < 56;
  compactHeader.classList.toggle("visible", visible);
  compactHeader.setAttribute("aria-hidden", String(!visible));
  compactThemeToggle.disabled = !visible;
}
window.addEventListener("scroll", updateHeader, { passive: true });
window.addEventListener("resize", updateHeader);
updateHeader();
setupTheme(element<HTMLButtonElement>("theme-toggle"), compactThemeToggle);
setupPlaybackControls(
  video, element<HTMLButtonElement>("sound-toggle"), element<HTMLInputElement>("playback-speed"),
  element<HTMLOutputElement>("playback-speed-value"),
);
setupPlaybackToolbar(element("player-shell"));
setupFullscreen(
  element("player-shell"), element("video-surface"), video,
  element<HTMLButtonElement>("fullscreen-toggle"), element("player-feedback"),
);
const selector = element<HTMLSelectElement>("video-selection");
const heading = element<HTMLHeadingElement>("video-title");
const description = element<HTMLParagraphElement>("video-description");
const metadata = element<HTMLParagraphElement>("video-metadata");
const form = element<HTMLFormElement>("video-details-form");
const fields = element<HTMLFieldSetElement>("video-details-fields");
const titleInput = element<HTMLInputElement>("video-name");
const descriptionInput = element<HTMLTextAreaElement>("video-notes");
const resetButton = element<HTMLButtonElement>("reset-video-details");
const feedback = element<HTMLParagraphElement>("details-feedback");
const catalogStatus = element<HTMLParagraphElement>("catalog-status");
const sessionDetails = new Map<string, DisplayDetails>();
let catalog: VideoEntry[] = [];
let current: VideoEntry | undefined;
let storage: DetailsStorage | null = null;

try {
  storage = window.localStorage;
} catch {
  // Renaming still works for this visit if browser storage is unavailable.
}

function selectPlayback(): void {
  playback.select(current?.playlistUrl ?? null);
  restartButton.disabled = !current?.playlistUrl;
  experiment.setAvailable(current?.id === "synthetic-experiment");
}

function detailsFor(entry: VideoEntry): DisplayDetails {
  return sessionDetails.get(entry.id) ?? readDetails(entry, storage);
}

function renderDetails(): void {
  if (!current) return;
  const details = detailsFor(current);
  heading.textContent = details.title;
  description.textContent = details.description;
  description.hidden = !details.description;
  video.setAttribute("aria-label", details.title);
  titleInput.value = details.title;
  descriptionInput.value = details.description;

  for (const option of selector.options) {
    const entry = catalog.find((item) => item.id === option.value);
    if (entry) option.textContent = detailsFor(entry).title;
  }
}

function renderMetadata(): void {
  const parts: string[] = [];
  if (Number.isFinite(video.duration)) {
    const seconds = Math.floor(video.duration);
    parts.push(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
  }
  if (video.videoWidth > 0 && video.videoHeight > 0) {
    parts.push(`${video.videoWidth} × ${video.videoHeight}`);
  }
  metadata.textContent = parts.length ? parts.join(" · ") : "Duration and dimensions appear when video metadata is available";
}

selector.addEventListener("change", () => {
  current = catalog.find((entry) => entry.id === selector.value);
  selectPlayback();
  feedback.textContent = "";
  renderDetails();
  renderMetadata();
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!current) return;
  const details = normalizeDetails(current, { title: titleInput.value, description: descriptionInput.value });
  sessionDetails.set(current.id, details);
  const persisted = saveDetails(current, details, storage);
  renderDetails();
  feedback.textContent = persisted
    ? "Saved in this browser."
    : "Updated for this visit. Browser storage is unavailable, so changes will not survive a reload.";
});

resetButton.addEventListener("click", () => {
  if (!current) return;
  sessionDetails.set(current.id, normalizeDetails(current, null));
  const persisted = resetDetails(current, storage);
  renderDetails();
  feedback.textContent = persisted
    ? "Default name and description restored."
    : "Defaults restored for this visit. Browser storage could not be updated.";
});

video.addEventListener("loadedmetadata", renderMetadata);
video.addEventListener("durationchange", renderMetadata);
video.addEventListener("resize", renderMetadata);

async function loadCatalog(): Promise<void> {
  try {
    const response = await fetch("/video-catalog.json");
    if (!response.ok) throw new Error(`Catalog request failed (${response.status}).`);
    catalog = parseCatalog(await response.json());
    selector.replaceChildren();
    current = catalog[0];
    if (!current) {
      selector.add(createVideoOption("No videos available", ""));
      catalogStatus.textContent = "There are no videos in this collection yet.";
      return;
    }
    for (const entry of catalog) selector.add(createVideoOption(detailsFor(entry).title, entry.id));
    selector.value = current.id;
    selectPlayback();
    playButton.disabled = false;
    selector.disabled = false;
    fields.disabled = false;
    catalogStatus.textContent = "";
    renderDetails();
    renderMetadata();
  } catch (error) {
    console.error("Unable to load the video collection:", error);
    selector.replaceChildren(createVideoOption("Video list unavailable", ""));
    catalogStatus.textContent = "Could not load the video collection. Please refresh to try again.";
  }
}

void loadCatalog();
