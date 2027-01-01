import { test, expect } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import {
  DESKTOP_CHROME_UA,
  decodeRecording,
  recordedPage,
  signIn,
} from "./posthogRecorderHelpers";

// Task 81 Stage 2 (Task 72's rule for every key field): a key typed into
// Account -> Keys, shown or hidden, never appears in what PostHog's
// session recorder sends.
//
// The recorder runs for real (e2e/posthogRecorderHelpers.ts). Since task
// U64 (U63-D9) it records only an admin, so the test user is one.
const OPENAI_TYPED = "sk-proj-E2E-RECORDER-OPENAI-zq81";
const ANTHROPIC_TYPED = "sk-ant-E2E-RECORDER-ANTHROPIC-zq81";
// Typed into an ordinary field afterwards: it must be in the recording,
// which proves the recorder was really recording typed text.
const CONTROL_TYPED = "E2E recorder control zq81";

test.use({ userAgent: DESKTOP_CHROME_UA });
test.setTimeout(90_000);

test("typed keys, shown or hidden, never reach PostHog's recorder; other typing does", async ({
  page,
  context,
}) => {
  const uploads: Buffer[] = [];
  const requests: string[] = [];
  await recordedPage(page, uploads, requests);
  await signIn(page, context, { admin: true });

  // The real recorder was loaded and switched on.
  await expect
    .poll(() => requests.some((p) => p.includes("lazy-recorder")))
    .toBe(true);

  await page.locator("header").getByRole("button", { name: "Account" }).click();
  const dialog = page.getByRole("dialog", { name: "Account" });
  await dialog.getByRole("tab", { name: "Keys" }).click();

  await dialog.getByText("ChatGPT (optional)").click();
  const openAi = dialog.getByRole("group", { name: "OpenAI key" });
  await openAi.getByLabel("OpenAI API key:").pressSequentially(OPENAI_TYPED);
  await openAi.getByRole("button", { name: "Show" }).click();
  await expect(openAi.getByLabel("OpenAI API key:")).toHaveAttribute(
    "type",
    "text",
  );
  await expect(openAi.getByLabel("OpenAI API key:")).toHaveClass(
    /(^|\s)ph-no-capture(\s|$)/,
  );

  const anthropic = dialog.getByLabel("Anthropic API key:");
  await anthropic.pressSequentially(ANTHROPIC_TYPED);
  await dialog.getByRole("button", { name: "Show" }).first().click();
  await expect(anthropic).toHaveAttribute("type", "text");

  // After the keys, ordinary typing that the recorder must keep.
  await dialog.getByRole("tab", { name: "Profile" }).click();
  await dialog.getByLabel("Your name:").fill(CONTROL_TYPED);

  // Wait until the recording holds the control text: everything typed
  // before it has been uploaded by then.
  await expect
    .poll(() => decodeRecording(uploads).includes(CONTROL_TYPED), {
      timeout: 30_000,
    })
    .toBe(true);

  const recording = decodeRecording(uploads);
  const everything = uploads
    .map((b) => {
      try {
        return gunzipSync(b).toString("utf8");
      } catch {
        return b.toString("utf8");
      }
    })
    .join("\n");
  for (const typed of [OPENAI_TYPED, ANTHROPIC_TYPED]) {
    expect(recording).not.toContain(typed);
    expect(everything).not.toContain(typed);
    // Nor any piece of it long enough to matter.
    expect(recording).not.toContain(typed.slice(-12));
  }
  // Both key fields are in the recording only as blocked boxes.
  expect(
    recording.match(/"class":"ph-no-capture"/g)?.length ?? 0,
  ).toBeGreaterThanOrEqual(2);
});
