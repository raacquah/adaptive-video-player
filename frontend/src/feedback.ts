export {};

const form = document.querySelector<HTMLFormElement>("#feedback-form");
const titleField = document.querySelector<HTMLInputElement>("#feedback-subject");
const descriptionField = document.querySelector<HTMLTextAreaElement>("#feedback-description");
const submitButton = document.querySelector<HTMLButtonElement>("#feedback-submit");
const status = document.querySelector<HTMLParagraphElement>("#feedback-status");

if (!form || !titleField || !descriptionField || !submitButton || !status) {
  throw new Error("The feedback form is missing a required element.");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  submitButton.disabled = true;
  status.textContent = "Sending feedback…";

  try {
    const response = await fetch("/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: titleField.value,
        description: descriptionField.value,
      }),
    });
    const result: unknown = await response.json();
    if (!response.ok) {
      const message = typeof result === "object" && result !== null
        && "error" in result && typeof result.error === "string"
        ? result.error
        : "Feedback could not be sent. Please try again.";
      throw new Error(message);
    }

    form.reset();
    status.textContent = "Thanks—your feedback was sent.";
  } catch (error) {
    console.error("Unable to send feedback:", error);
    status.textContent = error instanceof Error
      ? error.message
      : "Feedback could not be sent. Check your connection and try again.";
  } finally {
    submitButton.disabled = false;
  }
});
