export function setupDeliveryControls(
  auto: HTMLButtonElement,
  manual: HTMLButtonElement,
  settings: HTMLElement,
  slider: HTMLInputElement,
  value: HTMLElement,
  status: HTMLElement,
) {
  type Session = { path: string; applied: number; desired: number; updating?: Promise<void> };
  const browser = auto.ownerDocument.defaultView;
  let storage: Storage | null = null;
  let savedMode: string | null = null;
  let manualLimit = Number(slider.defaultValue);
  const minimum = Number(slider.min);
  const maximum = Number(slider.max);
  const step = Number(slider.step) || 1;
  try {
    storage = browser?.localStorage ?? null;
    savedMode = storage?.getItem("abr-player:delivery-mode") ?? null;
    const savedLimit = Number(storage?.getItem("abr-player:delivery-limit"));
    if (Number.isInteger(savedLimit) && savedLimit >= minimum && savedLimit <= maximum
      && (savedLimit - minimum) % step === 0) {
      manualLimit = savedLimit;
    }
  } catch { /* Delivery preferences are optional. */ }
  slider.value = String(manualLimit);
  let current: Session | undefined;
  let available = false;
  let planned = savedMode === "manual" ? manualLimit : 0;

  function remember(kbps: number): void {
    if (!storage) return;
    try {
      storage.setItem("abr-player:delivery-mode", kbps ? "manual" : "auto");
      if (kbps) {
        storage.setItem("abr-player:delivery-limit", String(kbps));
        manualLimit = kbps;
      }
    } catch { /* Delivery preferences are optional. */ }
  }

  function render(message?: string): void {
    const manualMode = Boolean(current?.desired ?? planned);
    auto.ownerDocument.documentElement.dataset.deliveryMode = manualMode ? "manual" : "auto";
    auto.disabled = manual.disabled = !available;
    auto.classList.toggle("selected", !manualMode);
    manual.classList.toggle("selected", manualMode);
    auto.setAttribute("aria-pressed", String(!manualMode));
    manual.setAttribute("aria-pressed", String(manualMode));
    settings.inert = !manualMode;
    settings.setAttribute("aria-hidden", String(!manualMode));
    const rate = `${Number(slider.value) / 1000} Mbps`;
    value.textContent = rate;
    slider.setAttribute("aria-valuetext", rate);
    status.textContent = message ?? (available
      ? manualMode ? "The limit applies to all downloads for this playback" : "Auto uses your available connection speed"
      : "Select a video to change delivery conditions.");
  }

  async function update(session: Session): Promise<void> {
    while (current === session && session.applied !== session.desired) {
      const kbps = session.desired;
      try {
        const response = await fetch(`${session.path}/cap?kbps=${kbps}`, { method: "PUT" });
        if (!response.ok) throw new Error("Delivery update failed");
        session.applied = kbps;
      } catch {
        if (current === session) {
          session.desired = session.applied;
          if (session.applied) slider.value = String(session.applied);
          remember(session.applied);
          render("Could not change delivery. Try again.");
        }
        return;
      }
    }
    if (current === session) render();
  }

  function choose(kbps: number): void {
    if (!available) return;
    if (!current) {
      planned = kbps;
      remember(kbps);
      render();
      return;
    }
    if (current.desired === kbps) return;
    const session = current;
    session.desired = kbps;
    remember(kbps);
    render("Applying delivery settings…");
    if (!session.updating) {
      // Serialize updates and send only the latest slider value after each response.
      session.updating = update(session).finally(() => { session.updating = undefined; });
    }
  }

  function open(source: string): string {
    // getRandomValues is available on a development server accessed over LAN HTTP.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const path = `/delivery/${id}`;
    current = { path, applied: planned, desired: planned };
    render();
    return `${path}/${planned}${source}`;
  }

  function close(): void {
    const previous = current;
    current = undefined;
    if (previous) planned = previous.desired;
    render();
    if (!previous) return;
    void Promise.resolve(previous.updating)
      .then(() => fetch(`${previous.path}/cap`, { method: "DELETE", keepalive: true }))
      .catch(() => { /* The server also expires idle sessions. */ });
  }

  function select(hasSource: boolean): void {
    available = hasSource;
    render();
  }

  auto.addEventListener("click", () => choose(0));
  manual.addEventListener("click", () => choose(Number(slider.value)));
  slider.addEventListener("input", () => choose(Number(slider.value)));
  render();
  return { select, open, close };
}
