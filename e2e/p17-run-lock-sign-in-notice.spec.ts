import { test, expect, type Page, type Route } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { replaceComposerText } from "./composerText";
import { openSeededDiscussion, seedSignedIn } from "./themeHelpers";

// Task U31q (prototype P17).
//
// Part 1, U31p-D2: while the Run button's dot is red because a Run holds
// the run lock elsewhere (another tab or window), the Run button is
// disabled, still drawn at full strength with its hover note, and
// Command-Return (Ctrl-Enter) in the Composer starts nothing. When the
// lock goes, both work again. The other tab's Run is a lock row written
// here, as the server writes it; the page sees it through its 3-second
// poll, as it does today.
//
// Part 2, design part 14: the sign-in page's sent line and, 1 minute
// later without a sign-in, its notice. The clock is faked (page.clock),
// and Supabase's link request (/auth/v1/otp) is answered here and
// counted, except in the last test, which sends real links through the
// local stack and reads them from Mailpit. U31Q_SHOTS names a folder for
// the report's screenshots.

test.setTimeout(120_000);

const SENT_AT = new Date("2026-12-30T16:27:00-08:00");
const EMAIL = "reader@example.com";
const MAILPIT = "http://127.0.0.1:54324";

const runButton = (page: Page) => page.locator("header button.top-bar-run");
const composer = (page: Page) => page.getByLabel("Prompt");
const notice = (page: Page) => page.locator("[data-sign-in-notice]");
const sentLine = (page: Page) => page.locator("[data-sign-in-sent]");

test.describe("U31p-D2: the Run button while another tab's Run holds the lock", () => {
  test("Run and Command-Return start nothing while the dot is red, and work again when it turns green", async ({
    page,
    context,
  }) => {
    const seeded = await seedSignedIn(context, { tag: "p17-lock" });
    await openSeededDiscussion(page, seeded);
    await replaceComposerText(
      composer(page),
      "Name one recording Clara Haskil made.",
    );
    await expect(runButton(page)).toBeEnabled();

    const runs: string[] = [];
    await page.route("**/api/execute", async (route: Route) => {
      runs.push(route.request().postData() ?? "");
      await route.fulfill({
        json: {
          response: "Answer",
          resolved_model: null,
          response_row_id: null,
          response_created_at: null,
        },
      });
    });

    // Another tab's Run: its lock row.
    const { error } = await seeded.admin
      .from("execution_locks")
      .insert({ user_id: seeded.userId, discussion_id: seeded.discussionId });
    expect(error).toBeNull();

    await expect(runButton(page)).toHaveText("Running…", { timeout: 10_000 });
    await expect(runButton(page)).toBeDisabled();
    await expect(runButton(page)).toHaveAttribute(
      "title",
      "Wait until the Run ends",
    );
    await expect(runButton(page).locator("[data-status-dot]")).toHaveAttribute(
      "data-status-dot",
      "running",
    );
    // Full strength, as the own Run's button (U31m-D2).
    expect(
      await runButton(page).evaluate((b) => getComputedStyle(b).opacity),
    ).toBe("1");

    await composer(page).click();
    await page.keyboard.press("ControlOrMeta+Enter");
    await page.waitForTimeout(1500);
    expect(runs).toHaveLength(0);

    await seeded.admin
      .from("execution_locks")
      .delete()
      .eq("user_id", seeded.userId);
    await expect(runButton(page)).toHaveText("Run", { timeout: 10_000 });
    await expect(runButton(page)).toBeEnabled();
    await expect(runButton(page)).not.toHaveAttribute("title", /./);

    await composer(page).click();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect.poll(() => runs.length).toBe(1);
  });
});

test.describe("U31q: this tab's own lock, still being released after its Run", () => {
  test("a lock report just after this tab's own Run ends does not turn the dot red or disable Run", async ({
    page,
    context,
  }) => {
    const seeded = await seedSignedIn(context, { tag: "p17-own-lock" });
    let runEnded = false;
    // The server's answer arrives; its lock is released just after, so
    // the next poll (answered here) still reports this discussion's lock.
    let staleReports = 0;
    await page.route("**/api/execution-locks", async (route) => {
      if (runEnded && staleReports < 1) {
        staleReports++;
        await route.fulfill({ json: { discussionId: seeded.discussionId } });
        return;
      }
      await route.fulfill({ json: { discussionId: null } });
    });
    await page.route("**/api/execute", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      runEnded = true;
      await route.fulfill({
        json: {
          response: "Answer",
          resolved_model: null,
          response_row_id: null,
          response_created_at: null,
        },
      });
    });
    await openSeededDiscussion(page, seeded);
    await replaceComposerText(
      composer(page),
      "Name one recording Clara Haskil made.",
    );
    await runButton(page).click();
    await expect(runButton(page)).toHaveText("Run", { timeout: 10_000 });

    const seen: string[] = [];
    for (let i = 0; i < 40; i++) {
      seen.push(
        `${await runButton(page).textContent()}|${await runButton(page).isEnabled()}`,
      );
      await page.waitForTimeout(100);
    }
    expect(staleReports).toBe(1);
    expect(seen.filter((s) => s !== "Run|true")).toEqual([]);
  });
});

test.describe("Part 14: the sign-in page's sent line and notice", () => {
  test.use({ timezoneId: "America/Los_Angeles", locale: "en-US" });

  // Answers Supabase's link request and counts it. `reply` decides each
  // answer (default: sent).
  async function stubLinkRequests(
    page: Page,
    reply: (n: number) => { status: number; json: object } = () => ({
      status: 200,
      json: {},
    }),
  ) {
    const sent: string[] = [];
    await page.route("**/auth/v1/otp**", async (route) => {
      sent.push(
        (route.request().postDataJSON() as { email?: string }).email ?? "",
      );
      const { status, json } = reply(sent.length);
      await route.fulfill({ status, json });
    });
    return sent;
  }

  async function sendFirstLink(page: Page) {
    await page.clock.install({ time: SENT_AT });
    await page.goto("/login");
    await page.getByPlaceholder("your@email.com").fill(EMAIL);
    await page.getByRole("button", { name: "Send me a link" }).click();
    await expect(page.getByText("Check your email")).toBeVisible();
  }

  test("the page says when and where the link was sent, and keeps saying it", async ({
    page,
  }) => {
    const sent = await stubLinkRequests(page);
    await sendFirstLink(page);
    await expect(sentLine(page)).toHaveText(
      `Sign-in link sent to ${EMAIL} at 4:27 PM.`,
    );
    await page.clock.runFor(5 * 60_000);
    await expect(sentLine(page)).toHaveText(
      `Sign-in link sent to ${EMAIL} at 4:27 PM.`,
    );
    expect(sent).toEqual([EMAIL]);
  });

  test("the notice appears 1 minute after the link was sent, not before, and nothing is sent by itself", async ({
    page,
  }) => {
    const sent = await stubLinkRequests(page);
    await sendFirstLink(page);
    await page.clock.runFor(59_000);
    await expect(notice(page)).toHaveCount(0);
    await page.clock.runFor(1_000);
    await expect(notice(page)).toBeVisible();
    await expect(notice(page)).toContainText("spam or junk folder");
    await expect(
      notice(page).getByRole("button", { name: "Send a new link" }),
    ).toBeVisible();
    await expect(
      notice(page).getByRole("button", {
        name: "Use a different email address",
      }),
    ).toBeVisible();
    await page.clock.runFor(30 * 60_000);
    expect(sent).toEqual([EMAIL]);
  });

  test("Send a new link sends one new link to the same address and starts the minute again", async ({
    page,
  }) => {
    const sent = await stubLinkRequests(page);
    await sendFirstLink(page);
    await page.clock.runFor(2 * 60_000);
    await notice(page).getByRole("button", { name: "Send a new link" }).click();
    await expect(notice(page)).toHaveCount(0);
    expect(sent).toEqual([EMAIL, EMAIL]);
    await expect(sentLine(page)).toHaveText(
      `Sign-in link sent to ${EMAIL} at 4:29 PM.`,
    );
    await expect(page.locator("[data-sign-in-newest]")).toHaveText(
      "Use the link in the newest email: an earlier link no longer works.",
    );
    await page.clock.runFor(59_000);
    await expect(notice(page)).toHaveCount(0);
    await page.clock.runFor(1_000);
    await expect(notice(page)).toBeVisible();
    expect(sent).toEqual([EMAIL, EMAIL]);
  });

  test("a new link refused by the limit says so, with when to try again", async ({
    page,
  }) => {
    const sent = await stubLinkRequests(page, (n) =>
      n === 1
        ? { status: 200, json: {} }
        : {
            status: 429,
            json: {
              code: 429,
              error_code: "over_email_send_rate_limit",
              msg: "For security purposes, you can only request this after 37 seconds.",
            },
          },
    );
    await sendFirstLink(page);
    await page.clock.runFor(60_000);
    await notice(page).getByRole("button", { name: "Send a new link" }).click();
    await expect(notice(page).getByRole("alert")).toHaveText(
      "A new link can't be sent yet. Try again in 37 seconds, at 4:28 PM.",
    );
    await expect(notice(page)).toBeVisible();
    await expect(sentLine(page)).toHaveText(
      `Sign-in link sent to ${EMAIL} at 4:27 PM.`,
    );
    expect(sent).toHaveLength(2);
  });

  test("Use a different email address goes back to the email box with the address in it", async ({
    page,
  }) => {
    const sent = await stubLinkRequests(page);
    await sendFirstLink(page);
    await page.clock.runFor(60_000);
    await notice(page)
      .getByRole("button", { name: "Use a different email address" })
      .click();
    const box = page.getByPlaceholder("your@email.com");
    await expect(box).toHaveValue(EMAIL);
    await expect(box).toBeFocused();
    await expect(notice(page)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Send me a link" }),
    ).toBeVisible();
    await page.clock.runFor(5 * 60_000);
    expect(sent).toEqual([EMAIL]);
  });

  test("signing in in another tab takes this tab to pact-web, and the notice is gone", async ({
    page,
    context,
  }) => {
    await stubLinkRequests(page);
    await sendFirstLink(page);
    await page.clock.runFor(60_000);
    await expect(notice(page)).toBeVisible();
    // The other tab opened the link: the session is in the shared cookies.
    await seedSignedIn(context, { tag: "p17-other-tab" });
    await page.clock.runFor(3_000);
    await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
    await expect(notice(page)).toHaveCount(0);
  });

  test("through the local stack: Send a new link sends one more email, and its link signs in", async ({
    page,
  }) => {
    const email = `e2e-p17-notice-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    async function emails() {
      const search = await (
        await fetch(
          `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
        )
      ).json();
      return (search.messages ?? []) as { ID: string }[];
    }
    await page.clock.install();
    await page.goto("/login");
    await page.getByPlaceholder("your@email.com").fill(email);
    await page.getByRole("button", { name: "Send me a link" }).click();
    await expect(sentLine(page)).toContainText(`Sign-in link sent to ${email}`);
    await expect.poll(async () => (await emails()).length).toBe(1);
    // The local stack allows one link per address per real second
    // (supabase/config.toml, max_frequency); the faked minute is not real.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await page.clock.runFor(60_000);
    await notice(page).getByRole("button", { name: "Send a new link" }).click();
    await expect(notice(page)).toHaveCount(0);
    await expect.poll(async () => (await emails()).length).toBe(2);
    await page.clock.runFor(10 * 60_000);
    expect(await emails()).toHaveLength(2);

    const newest = await (
      await fetch(`${MAILPIT}/api/v1/message/${(await emails())[0].ID}`)
    ).json();
    const link = (newest.HTML as string)
      .match(/href="([^"]*\/auth\/v1\/verify[^"]*)"/)![1]
      .replace(/&amp;/g, "&");
    await page.goto(link);
    await expect(page).toHaveURL(/\/$/, { timeout: 15_000 });
  });

  test("screenshots for the report", async ({ page, context }) => {
    test.skip(!process.env.U31Q_SHOTS, "only when U31Q_SHOTS names a folder");
    const dir = process.env.U31Q_SHOTS!;
    mkdirSync(dir, { recursive: true });
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width: 900, height: 640 });
    await stubLinkRequests(page);
    await sendFirstLink(page);
    await page.screenshot({
      path: path.join(dir, "summary-task-U31q-sent.png"),
    });
    await page.clock.runFor(60_000);
    await expect(notice(page)).toBeVisible();
    await page.screenshot({
      path: path.join(dir, "summary-task-U31q-notice.png"),
    });

    const seeded = await seedSignedIn(context, { tag: "p17-shot" });
    const work = await context.newPage();
    await work.emulateMedia({ colorScheme: "light" });
    await work.setViewportSize({ width: 1280, height: 720 });
    await openSeededDiscussion(work, seeded);
    await replaceComposerText(
      composer(work),
      "Name one recording Clara Haskil made.",
    );
    await seeded.admin
      .from("execution_locks")
      .insert({ user_id: seeded.userId, discussion_id: seeded.discussionId });
    await expect(runButton(work)).toHaveText("Running…", { timeout: 10_000 });
    await expect(runButton(work)).toBeDisabled();
    await runButton(work).hover();
    await work.screenshot({
      path: path.join(dir, "summary-task-U31q-run-disabled.png"),
      clip: { x: 0, y: 0, width: 1280, height: 160 },
    });
    await seeded.admin
      .from("execution_locks")
      .delete()
      .eq("user_id", seeded.userId);
  });
});
