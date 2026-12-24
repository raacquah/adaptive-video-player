type Theme = "light" | "dark";

export function setupTheme(primaryButton: HTMLButtonElement, ...additionalButtons: HTMLButtonElement[]): void {
  const buttons = [primaryButton, ...additionalButtons];
  const document = primaryButton.ownerDocument;
  const browser = document.defaultView;
  if (!browser) return;
  const preference = browser.matchMedia("(prefers-color-scheme: dark)");
  let saved: string | null = null;
  try { saved = browser.localStorage.getItem("abr-player:theme"); } catch { /* Storage is optional. */ }
  let chosen = saved === "light" || saved === "dark";
  const initialized = document.documentElement.dataset.theme;
  let theme: Theme = initialized === "light" || initialized === "dark"
    ? initialized
    : chosen ? saved as Theme : preference.matches ? "dark" : "light";

  function render(): void {
    document.documentElement.dataset.theme = theme;
    for (const button of buttons) {
      button.setAttribute("aria-label", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
      button.setAttribute("aria-pressed", String(theme === "dark"));
    }
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      theme = theme === "dark" ? "light" : "dark";
      chosen = true;
      try { browser.localStorage.setItem("abr-player:theme", theme); } catch { /* Keep the choice for this visit. */ }
      render();
    });
  }
  preference.addEventListener("change", () => {
    if (!chosen) {
      theme = preference.matches ? "dark" : "light";
      render();
    }
  });
  render();
}
