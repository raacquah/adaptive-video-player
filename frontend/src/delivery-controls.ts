export function setupDeliveryControls(
  auto: HTMLButtonElement,
  manual: HTMLButtonElement,
  settings: HTMLElement,
  slider: HTMLInputElement,
  value: HTMLElement,
  status: HTMLElement,
) {
  type Session = { override: "simulation" | "uncapped" | undefined; path: string; applied: number; desired: number; updating?: Promise<void> };
  const browser = auto.ownerDocument.defaultView;
  let storage: Storage | null = null;
  let savedMode: string | null = null;
  let manualLimit = Number(slider.defaultValue);
  const minimum = Number(slider.min);
  const maximum = Number(slider.max);
  const step = Number(slider.step) || 1;
  const legacyStepKbps = 250;
  try {
    storage = browser?.localStorage ?? null;
    savedMode = storage?.getItem("abr-player:delivery-mode") ?? null;
    const savedLimit = Number(storage?.getItem("abr-player:delivery-limit"));
    if (Number.isInteger(savedLimit) && savedLimit >= minimum && savedLimit <= maximum
      && ((savedLimit - minimum) % step === 0 || savedLimit % legacyStepKbps === 0)) {
      // Use the same supported step for the slider and the first delivery request.
      manualLimit = minimum + Math.round((savedLimit - minimum) / step) * step;
    }
  } catch { /* Delivery preferences are optional. */ }
  slider.value = String(manualLimit);
  let current: Session | undefined;
  let available = false;
  let planned = savedMode === "manual" ? manualLimit : 0;

  function remember(kbps: number): void {
    if (kbps) manualLimit = kbps;
    if (!storage) return;
    try {
      storage.setItem("abr-player:delivery-mode", kbps ? "manual" : "auto");
      if (kbps) storage.setItem("abr-player:delivery-limit", String(kbps));
    } catch { /* Delivery preferences are optional. */ }
  }

  function render(message?: string): void {
    const manualMode = Boolean(current?.desired ?? planned);
    auto.ownerDocument.documentElement.dataset.deliveryMode = manualMode ? "manual" : "auto";
    auto.disabled = manual.disabled = !available || Boolean(current?.override);
    slider.disabled = Boolean(current?.override);
    auto.classList.toggle("selected", !manualMode);
    manual.classList.toggle("selected", manualMode);
    auto.setAttribute("aria-pressed", String(!manualMode));
    manual.setAttribute("aria-pressed", String(manualMode));
    settings.inert = !manualMode;
    settings.setAttribute("aria-hidden", String(!manualMode));
    const rate = `${Number(slider.value) / 1000} Mbps`;
    value.textContent = rate;
    slider.setAttribute("aria-valuetext", rate);
    status.textContent = message ?? (current?.override === "uncapped" ? "Video playback test uses no speed limit" : "");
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
          if (!session.override) remember(session.applied);
          render("Could not change delivery. Try again.");
        }
        return;
      }
    }
    if (current === session) render();
  }

  function choose(kbps: number): void {
    if (!available || current?.override) return;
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

  async function setExperimentLimit(kbps: number): Promise<boolean> {
    const session = current;
    if (session?.override !== "simulation") return false;
    session.desired = kbps;
    slider.value = String(kbps);
    render("Applying delivery settings…");
    session.updating = update(session);
    await session.updating;
    return current === session && session.applied === kbps;
  }

  function open(source: string, overrideLimit?: number): string {
    // getRandomValues is available on a development server accessed over LAN HTTP.
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const path = `/delivery/${id}`;
    const kbps = overrideLimit ?? planned;
    const override = overrideLimit === undefined ? undefined : overrideLimit === 0 ? "uncapped" : "simulation";
    current = { path, applied: kbps, desired: kbps, override };
    if (override === "simulation") slider.value = String(kbps);
    render();
    return `${path}/${kbps}${source}`;
  }

  function close(): void {
    const previous = current;
    current = undefined;
    if (previous?.override) slider.value = String(manualLimit);
    else if (previous) planned = previous.desired;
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

  let animationFrame: number | undefined;
  slider.addEventListener("pointerdown", (event) => {
    const browser = slider.ownerDocument.defaultView;
    const min = Number(slider.min);
    const max = Number(slider.max);
    const bounds = slider.getBoundingClientRect();
    const width = bounds.width;
    if ((event.pointerType && event.pointerType !== "mouse") || event.button !== 0 ||
        slider.disabled || !browser || width <= 0 || max <= min) return;

    const current = Number(slider.value);
    const currentPosition = bounds.left + (current - min) / (max - min) * width;
    if (Math.abs(event.clientX - currentPosition) <= 14) return;

    event.preventDefault();
    slider.focus();
    if (animationFrame !== undefined) browser.cancelAnimationFrame(animationFrame);
    const targetRatio = Math.min(1, Math.max(0, (event.clientX - bounds.left) / width));
    const steps = Math.round((min + targetRatio * (max - min) - min) / step);
    const target = Math.min(max, Math.max(min, min + steps * step));
    if (browser.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      slider.value = String(target);
      slider.dispatchEvent(new browser.Event("input", { bubbles: true }));
      return;
    }
    let startTime: number | undefined;
    const duration = 220;
    const animate = (time: number) => {
      startTime ??= time;
      const progress = Math.min(1, (time - startTime) / duration);
      const eased = 1 - (1 - progress) ** 3;
      const stepped = Math.round((current + (target - current) * eased - min) / step);
      slider.value = String(Math.min(max, Math.max(min, min + stepped * step)));
      if (progress < 1) {
        animationFrame = browser.requestAnimationFrame(animate);
      } else {
        animationFrame = undefined;
        slider.dispatchEvent(new browser.Event("input", { bubbles: true }));
      }
    };
    animationFrame = browser.requestAnimationFrame(animate);
  });

  auto.addEventListener("click", () => choose(0));
  manual.addEventListener("click", () => choose(Number(slider.value)));
  slider.addEventListener("input", () => choose(Number(slider.value)));
  render();
  return { select, open, close, setExperimentLimit };
}
