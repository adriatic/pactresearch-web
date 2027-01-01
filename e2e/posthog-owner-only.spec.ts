import { test, expect, type Page } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import {
  DESKTOP_CHROME_UA,
  decodeRecording,
  recordedPage,
  signIn,
} from "./posthogRecorderHelpers";

// Task U64 (U63-D9, Nik 2026-12-31): PostHog records a session only for
// the deployment's owner (a signed-in admin in user_roles). For everyone
// else the recorder never starts, and the events PostHog still sends hold
// no text from the page. The real posthog-js and its real recorder run in
// the page; every PostHog request is answered locally
// (e2e/posthogRecorderHelpers.ts).

test.use({ userAgent: DESKTOP_CHROME_UA });
test.setTimeout(90_000);

// Everything sent to PostHog, as text.
function everything(uploads: Buffer[]): string {
  return uploads
    .map((b) => {
      try {
        return gunzipSync(b).toString("utf8");
      } catch {
        return b.toString("utf8");
      }
    })
    .join("\n");
}

async function recordingAnswer(page: Page): Promise<unknown> {
  const response = await page.waitForResponse("**/api/session-recording");
  return response.json();
}

test("an ordinary user: the recorder never starts, and events hold no page text", async ({
  page,
  context,
}) => {
  const uploads: Buffer[] = [];
  const requests: string[] = [];
  await recordedPage(page, uploads, requests);
  const answer = recordingAnswer(page);
  await signIn(page, context);
  expect(await answer).toEqual({ record: false });

  // PostHog has started (its first events are sent) before the click, so
  // autocapture is on when the click happens.
  await expect
    .poll(() => uploads.length, { timeout: 20_000 })
    .toBeGreaterThan(0);
  // A click PostHog autocaptures: the Account button, with its text.
  await page.locator("header").getByRole("button", { name: "Account" }).click();
  await expect(page.getByRole("dialog", { name: "Account" })).toBeVisible();
  await page.keyboard.press("Escape");

  // PostHog did run: wait for the autocaptured click to be sent (PostHog
  // starts autocapture after its config answer and sends in batches).
  await expect
    .poll(() => everything(uploads).includes('"$autocapture"'), {
      timeout: 30_000,
    })
    .toBe(true);
  // It never loaded the recorder and sent no recording.
  expect(requests.some((p) => p.includes("lazy-recorder"))).toBe(false);
  expect(decodeRecording(uploads)).toBe("[]");
  const sent = everything(uploads);
  expect(sent).not.toContain("$snapshot");
  expect(sent).toContain('"$recording_status":"disabled"');
  // The click event holds no text of the button, nor its attributes.
  expect(sent).not.toMatch(/"\$el_text":"[^"]/);
  expect(sent).not.toContain("Account");
  expect(sent).not.toContain("aria-label");
});

test("an admin (the owner): the recorder starts and records", async ({
  page,
  context,
}) => {
  const uploads: Buffer[] = [];
  const requests: string[] = [];
  await recordedPage(page, uploads, requests);
  const answer = recordingAnswer(page);
  await signIn(page, context, { admin: true });
  expect(await answer).toEqual({ record: true });
  await expect
    .poll(() => requests.some((p) => p.includes("lazy-recorder")), {
      timeout: 20_000,
    })
    .toBe(true);
  // Something to record: open Account and type a name.
  await page.locator("header").getByRole("button", { name: "Account" }).click();
  const dialog = page.getByRole("dialog", { name: "Account" });
  await dialog.getByLabel("Your name:").fill("Owner recording check");
  await expect
    .poll(() => decodeRecording(uploads).includes("Owner recording check"), {
      timeout: 30_000,
    })
    .toBe(true);
});

test("not signed in: the answer is no recording", async ({ request }) => {
  const res = await request.get("/api/session-recording");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ record: false });
  expect(res.headers()["cache-control"]).toContain("no-store");
});
