export function setupTour(opener: HTMLButtonElement, dialog: HTMLDialogElement): void {
  const steps = [...dialog.querySelectorAll<HTMLElement>("[data-tour-step]")];
  const back = dialog.querySelector<HTMLButtonElement>("[data-tour-back]")!;
  const next = dialog.querySelector<HTMLButtonElement>("[data-tour-next]")!;
  let current = 0;

  function show(index: number): void {
    current = index;
    steps.forEach((step, position) => { step.hidden = position !== current; });
    back.disabled = current === 0;
    next.textContent = current === steps.length - 1 ? "Done" : "Next";
    const heading = steps[current]!.querySelector("h2")!;
    dialog.setAttribute("aria-labelledby", heading.id);
    heading.focus();
  }

  opener.addEventListener("click", () => {
    dialog.showModal();
    show(0);
  });
  back.addEventListener("click", () => show(current - 1));
  next.addEventListener("click", () => {
    if (current === steps.length - 1) dialog.close();
    else show(current + 1);
  });
  dialog.addEventListener("close", () => opener.focus());
}
