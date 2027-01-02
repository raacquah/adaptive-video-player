import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Window } from "happy-dom";
import { createFeedbackHandler, FeedbackStore } from "../backend/feedback.ts";

test("footer links and feedback form disclose and bound collection", async () => {
  const [homeHtml, feedbackHtml] = await Promise.all([
    readFile(new URL("../frontend/index.html", import.meta.url), "utf8"),
    readFile(new URL("../frontend/feedback.html", import.meta.url), "utf8"),
  ]);
  const home = new Window({ settings: { disableCSSFileLoading: true } });
  const feedback = new Window({ settings: { disableCSSFileLoading: true } });
  home.document.write(homeHtml);
  feedback.document.write(feedbackHtml);

  try {
    const homeFooter = home.document.querySelector(".page-footer");
    assert.equal(homeFooter?.querySelector("span")?.textContent?.trim(), "© 2027 Richmond Acquah");
    assert.deepEqual(
      Array.from(homeFooter?.querySelectorAll("a") ?? [], (link) => link.getAttribute("href")),
      [
        "https://github.com/raacquah/streaming-speed-test",
        "https://www.linkedin.com/in/racquah",
        "/feedback",
      ],
    );
    assert.equal(homeFooter?.querySelector('a[href="/feedback"]')?.getAttribute("target"), "_blank");

    const title = feedback.document.querySelector<HTMLInputElement>("#feedback-subject");
    const description = feedback.document.querySelector<HTMLTextAreaElement>("#feedback-description");
    assert.equal(title?.maxLength, 120);
    assert.equal(title?.required, true);
    assert.equal(description?.maxLength, 5000);
    assert.equal(description?.required, true);
    assert.match(feedback.document.querySelector(".feedback-privacy")?.textContent ?? "", /two years/);
    assert.match(feedback.document.querySelector(".feedback-privacy")?.textContent ?? "", /operational logs/);
    assert.match(feedback.document.querySelector(".feedback-privacy")?.textContent ?? "", /temporary storage/);
  } finally {
    await Promise.all([home.happyDOM.abort(), feedback.happyDOM.abort()]);
  }
});

test("feedback endpoint validates bounded input and stores submissions privately", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "streaming-feedback-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "feedback.jsonl");
  const handler = createFeedbackHandler(new FeedbackStore(file));
  const server = createServer((request, response) => {
    void handler(request, response);
  }).listen(0, "127.0.0.1");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  const endpoint = `http://127.0.0.1:${address.port}/feedback`;

  const invalidJson = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{",
  });
  assert.equal(invalidJson.status, 400);

  const tooLongTitle = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "x".repeat(121), description: "Description" }),
  });
  assert.equal(tooLongTitle.status, 400);

  const missingDescription = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "A title", description: " " }),
  });
  assert.equal(missingDescription.status, 400);

  const wrongContentType = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: "feedback",
  });
  assert.equal(wrongContentType.status, 415);

  const oversized = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "x".repeat(24 * 1024 + 1),
  });
  assert.equal(oversized.status, 413);

  const readAttempt = await fetch(endpoint);
  assert.equal(readAttempt.status, 405);
  assert.equal(readAttempt.headers.get("allow"), "POST");

  const accepted = await Promise.all([
    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "  Mobile layout  ", description: "  Easier to read.  " }),
    }),
    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "A second thought", description: "A helpful detail." }),
    }),
  ]);
  assert.deepEqual(accepted.map((response) => response.status), [201, 201]);

  const records = (await readFile(file, "utf8"))
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  assert.equal(records.length, 2);
  assert.equal(records[0]?.title, "Mobile layout");
  assert.equal(records[0]?.description, "Easier to read.");
  assert.deepEqual(Object.keys(records[0] ?? {}).sort(), ["description", "id", "submittedAt", "title"]);
});

test("feedback store prunes entries older than two years before adding new feedback", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "streaming-feedback-retention-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, "feedback.jsonl");
  const recent = {
    id: "recent",
    submittedAt: "2026-01-02T00:00:00.000Z",
    title: "Recent",
    description: "Keep this",
  };
  const expired = {
    id: "expired",
    submittedAt: "2024-01-02T00:00:00.000Z",
    title: "Expired",
    description: "Remove this",
  };
  await writeFile(file, `${JSON.stringify(recent)}\n${JSON.stringify(expired)}\n`);
  const store = new FeedbackStore(file);
  const now = new Date("2027-01-03T00:00:00.000Z");
  await store.pruneExpired(now);
  const added = await store.add("New note", "New feedback", now);

  const records = (await readFile(file, "utf8"))
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as { id: string });
  assert.deepEqual(records.map((record) => record.id), ["recent", added.id]);
});
