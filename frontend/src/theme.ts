type Theme = "light" | "dark";

export function setupTheme(button: HTMLButtonElement): void {
  const document = button.ownerDocument;
  const browser = document.defaultView;
  if (!browser) return;
  const preference = browser.matchMedia("(prefers-color-scheme: dark)");
  let saved: string | null = null;
  try { saved = browser.localStorage.getItem("abr-player:theme"); } catch { /* Storage is optional. */ }
  let chosen = saved === "light" || saved === "dark";
  let theme: Theme = chosen ? saved as Theme : preference.matches ? "dark" : "light";

  function render(): void {
    document.documentElement.dataset.theme = theme;
    button.textContent = theme === "dark" ? "Light mode" : "Dark mode";
    button.setAttribute("aria-label", theme === "dark" ? "Switch to light mode" : "Switch to dark mode");
    button.setAttribute("aria-pressed", String(theme === "dark"));
  }

  button.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    chosen = true;
    try { browser.localStorage.setItem("abr-player:theme", theme); } catch { /* Keep the choice for this visit. */ }
    render();
  });
  preference.addEventListener("change", () => {
    if (!chosen) {
      theme = preference.matches ? "dark" : "light";
      render();
    }
  });
  render();
}
