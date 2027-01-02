import { parseCatalog } from "./video-details.js";
import type { VideoEntry } from "./video-details.js";
import { setupTheme } from "./theme.js";
import { setupTimeline, setupPlaybackControls, setupPlaybackToolbar } from "./player-controls.js";
import { setupDeliveryControls } from "./delivery-controls.js";
import { setupPlaybackMeasurements } from "./playback-measurements.js";
import { setupNetworkExperiment } from "./network-experiment.js";
import { setupNetworkTest } from "./network-test.js";
import { setupHistory } from "./history.js";
import { setupDiagnostics } from "./diagnostics.js";
import { setupPlayback } from "./playback.js";
import { setupFullscreen } from "./fullscreen.js";
import { setupDownloadTest } from "./download-test.js";
import { setupTour } from "./tour.js";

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
const fullscreenButton = element<HTMLButtonElement>("fullscreen-toggle");
const tabList = element("application-tabs");
const tabs = Array.from(tabList.querySelectorAll<HTMLButtonElement>('[role="tab"]'), (button) => ({
  button,
  panel: element(button.getAttribute("aria-controls")!),
}));
const selectedTabStorageKey = "abr-player:selected-tab";
function getSelectedTab(): (typeof tabs)[number] {
  try {
    const savedId = window.sessionStorage.getItem(selectedTabStorageKey);
    return tabs.find(({ button }) => button.id === savedId) ?? tabs[0]!;
  } catch (error) {
    console.error("Unable to restore the previously selected section:", error);
    return tabs[0]!;
  }
}
let selectedTab = getSelectedTab();
for (const tab of tabs) {
  const selected = tab === selectedTab;
  tab.button.setAttribute("aria-selected", String(selected));
  tab.button.tabIndex = selected ? 0 : -1;
  tab.panel.hidden = !selected;
}
tabList.style.setProperty("--tab-count", String(tabs.length));
tabList.style.setProperty("--tab-indicator-width", `${100 / tabs.length}%`);
function updateTabIndicator(tab: typeof selectedTab): void {
  tabList.style.setProperty("--tab-indicator-left", `${tabs.indexOf(tab) * 100 / tabs.length}%`);
}
function rememberSelectedTab(tab: typeof selectedTab): void {
  try {
    window.sessionStorage.setItem(selectedTabStorageKey, tab.button.id);
  } catch (error) {
    console.error("Unable to remember the selected section for refresh:", error);
  }
}
updateTabIndicator(selectedTab);
const activeExperiment = element("active-experiment");
const activeExperimentStatus = element("active-experiment-status");
const stopActiveExperiment = element<HTMLButtonElement>("stop-active-experiment");
const stopExperiment = element<HTMLButtonElement>("stop-experiment");
const networkTestToggle = element<HTMLButtonElement>("network-test-toggle");
const networkTestToggleLabel = element("network-test-toggle-label");
const networkTestToggleMobileLabel = element("network-test-toggle-label-mobile");
const networkTestResult = element("network-test-result");
const showPlaybackResults = element<HTMLButtonElement>("show-playback-results");
const playbackTestProgress = element<HTMLElement>("network-test-progress");
const connectionSpeedWidget = element<HTMLDetailsElement>("connection-speed-widget");
const connectionSpeedLabel = element("connection-speed-label");
const diagnostics = setupDiagnostics(element("panel-diagnostics"), (session, saved) => history.showSave(session, saved));
const history = setupHistory(element("panel-history"), {
  open(record) {
    diagnostics.showSaved(record.session, record.connectionLabel);
    selectTab(tabs.find(({ panel }) => panel.id === "panel-diagnostics")!);
  },
  removeFromDiagnostics: diagnostics.removeSaved,
  sourceName: (id) => catalog.find((entry) => entry.id === id)?.title ?? id,
});
if (selectedTab.panel.id === "panel-history") void history.refresh();

function updateActiveExperiment(): void {
  activeExperiment.hidden = !activeExperimentStatus.textContent || selectedTab.button.id === "tab-lab";
  if (activeExperiment.hidden && document.activeElement === stopActiveExperiment) selectedTab.button.focus();
}

function selectTab(tab: typeof selectedTab): void {
  if (tab === selectedTab || fullscreenButton.getAttribute("aria-pressed") === "true") return;
  const activate = (): void => {
    selectedTab.button.setAttribute("aria-selected", "false");
    selectedTab.button.tabIndex = -1;
    selectedTab.panel.hidden = true;
    selectedTab = tab;
    rememberSelectedTab(tab);
    tab.button.setAttribute("aria-selected", "true");
    tab.button.tabIndex = 0;
    tab.panel.hidden = false;
    updateTabIndicator(tab);
    tab.button.focus();
    updateActiveExperiment();
    diagnostics.update();
    if (tab.panel.id === "panel-history") void history.refresh();
  };
  const viewTransitions = document as Document & {
    startViewTransition?: (callback: () => void) => void;
  };
  if (document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches || !viewTransitions.startViewTransition) activate();
  else viewTransitions.startViewTransition(activate);
}

for (const [index, tab] of tabs.entries()) {
  tab.button.addEventListener("click", () => selectTab(tab));
  tab.button.addEventListener("keydown", (event) => {
    switch (event.key) {
      case "ArrowLeft": selectTab(tabs[(index + tabs.length - 1) % tabs.length]!); break;
      case "ArrowRight": selectTab(tabs[(index + 1) % tabs.length]!); break;
      case "Home": selectTab(tabs[0]!); break;
      case "End": selectTab(tabs[tabs.length - 1]!); break;
      default: return;
    }
    event.preventDefault();
  });
}
stopActiveExperiment.addEventListener("click", () => stopExperiment.click());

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
const downloadTest = setupDownloadTest(element("download-test-button"), element("download-test-value"),
  element("download-test-progress"), element("download-test-status"), element<HTMLTimeElement>("download-test-checked"),
  (): void => playback.stop());
const playback = setupPlayback(video, playButton, element("video-placeholder"), element("video-status"),
  (window as Window & { Hls?: typeof import("hls.js").default }).Hls, delivery, measurements,
  element("buffering-indicator"), downloadTest.stop);
setupTour(element("quick-tour"), element("tour-dialog"));
const restartButton = element<HTMLButtonElement>("restart-video");
restartButton.addEventListener("click", () => playback.restart());
const networkTest = setupNetworkTest(video, playback, measurements, (read) => {
  const session = read();
  const running = session.status === "running";
  networkTestToggle.dataset.running = String(running);
  networkTestToggleLabel.textContent = running ? "Stop video playback test" : "Start video playback test";
  networkTestToggleMobileLabel.textContent = running ? "Stop test" : "Start test";
  connectionSpeedLabel.textContent = running ? "Connection speed test. Video playback test running." : "Connection speed test";
  if (running) connectionSpeedWidget.open = true;
  networkTestToggle.setAttribute("aria-label", running ? "Stop video playback test" : "Start video playback test");
  networkTestToggle.disabled = !running && !current?.playlistUrl;
  const interruptions = session.stallMs === null ? ""
    : session.stallMs > 0 ? ` Pauses added up to ${(session.stallMs / 1000).toFixed(1)} seconds.` : " No pauses detected.";
  networkTestResult.textContent = running
    ? "Video playback test running"
    : `Video playback test · ${session.outcome}.${interruptions}`;
  showPlaybackResults.hidden = running;
  diagnostics.setSession(read);
}, (progress) => {
  playbackTestProgress.hidden = progress === null;
  if (progress === null) return;
  playbackTestProgress.style.setProperty("--progress", String(progress));
  playbackTestProgress.setAttribute("aria-valuenow", String(Math.round(progress)));
});
showPlaybackResults.addEventListener("click", () => selectTab(tabs.find(({ panel }) => panel.id === "panel-diagnostics")!));
networkTestToggle.addEventListener("click", () => {
  if (networkTestToggle.dataset.running === "true") {
    networkTest.stop();
    return;
  }
  if (!current?.playlistUrl) return;
  if (video.playbackRate !== 1) {
    networkTestResult.textContent = "Set playback speed to 1× before starting.";
    return;
  }
  networkTest.start(current.id);
});
const experiment = setupNetworkExperiment(video, {
  panel: element("network-experiment"),
  run: element<HTMLButtonElement>("run-experiment"),
  stop: stopExperiment,
  status: element("experiment-status"),
  download: element<HTMLAnchorElement>("experiment-result"),
  rendition: element<HTMLSelectElement>("experiment-rendition"),
  renditionNote: element("experiment-rendition-note"),
  onActiveStatus(status) {
    activeExperimentStatus.textContent = status ? `Simulation running · ${status}` : "";
    updateActiveExperiment();
  },
  onSession: diagnostics.setSession,
}, {
  restart: playback.restart, stop: playback.stop, setLimit: delivery.setExperimentLimit,
  supportsFixedRendition: playback.supportsFixedRendition,
  observe: measurements.observe, engine: measurements.engine,
});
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
  fullscreenButton, element("player-feedback"),
);
const selector = element<HTMLSelectElement>("video-selection");
element<HTMLButtonElement>("choose-experiment-video").addEventListener("click", () => selectTab(tabs[0]!));
const heading = element<HTMLHeadingElement>("video-title");
const description = element<HTMLParagraphElement>("video-description");
const metadata = element<HTMLParagraphElement>("video-metadata");
const catalogStatus = element<HTMLParagraphElement>("catalog-status");
const poster = element<HTMLImageElement>("video-poster");
const experimentSourceHint = element("experiment-source-hint");
let catalog: VideoEntry[] = [];
let current: VideoEntry | undefined;

function selectPlayback(): void {
  playback.select(current?.playlistUrl ?? null);
  restartButton.disabled = !current?.playlistUrl;
  networkTestToggle.disabled = !current?.playlistUrl;
  const experimentSelected = current?.id === "synthetic-experiment";
  experimentSourceHint.hidden = experimentSelected;
  experiment.setAvailable(experimentSelected);
}

function renderDetails(): void {
  if (!current) return;
  heading.textContent = current.title;
  description.textContent = current.description;
  description.hidden = !current.description;
  video.setAttribute("aria-label", current.title);
  if (current.thumbnailUrl) {
    poster.src = current.thumbnailUrl;
    poster.hidden = false;
  } else {
    poster.removeAttribute("src");
    poster.hidden = true;
  }
}

poster.addEventListener("error", () => {
  console.error("Unable to load the selected video's thumbnail:", poster.src);
  poster.removeAttribute("src");
  poster.hidden = true;
});

function renderMetadata(): void {
  const parts: string[] = [];
  if (Number.isFinite(video.duration)) {
    const seconds = Math.floor(video.duration);
    parts.push(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
  }
  if (video.videoWidth > 0 && video.videoHeight > 0) {
    parts.push(`${video.videoWidth} × ${video.videoHeight}`);
  }
  metadata.textContent = parts.length ? parts.join(" · ") : "Duration and dimensions load with the video.";
}

selector.addEventListener("change", () => {
  current = catalog.find((entry) => entry.id === selector.value);
  selectPlayback();
  renderDetails();
  renderMetadata();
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
    for (const entry of catalog) selector.add(createVideoOption(entry.title, entry.id));
    selector.value = current.id;
    selectPlayback();
    playButton.disabled = false;
    selector.disabled = false;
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
