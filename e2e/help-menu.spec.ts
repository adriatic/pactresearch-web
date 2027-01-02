import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { replaceComposerText } from "./composerText";
import {
  contrastSweep,
  MIN_CONTRAST,
  openSeededDiscussion,
  seedSignedIn,
} from "./themeHelpers";
import {
  ABOUT_ITEM,
  REPORT_PROBLEM_ITEM,
  openReportProblem,
} from "./topBarHelpers";
import { MISSING_KEY_MESSAGE } from "@/lib/userAnthropicKey";

// Task U31i (design article "pact-web redesign", 9-D1). The floating
// Report a problem button no longer sits over the Transcript (8). The Top
// bar's About became Help, a small menu with "Report a problem…" and
// "About pact-web", in About's place at the right end; in a narrow window
// its two items are in More. The report form starts with a short choice
// of what went wrong and fills in the last error pact-web showed, which
// the user can edit or remove. Nothing is sent by itself: the JSON is
// copied or downloaded, as before. Runs in chromium and webkit-ipad.

test.setTimeout(90_000);

const topBar = (page: Page) => page.locator("header[data-top-bar]");
const help = (page: Page) =>
  topBar(page).getByRole("button", { name: "Help", exact: true });

async function captureJson(page: Page) {
  return JSON.parse(
    await page.getByLabel("Diagnostic capture JSON").inputValue(),
  );
}

test("9-D1: no floating Report a problem over the Transcript; Help at the Top bar's right end holds Report a problem… and About pact-web", async ({
  page,
  context,
}) => {
  test.skip(
    test.info().project.name === "webkit-ipad",
    "the iPad's window is narrow: Help is in More there (the next test)",
  );
  const seeded = await seedSignedIn(context, { tag: "u31i-help" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openSeededDiscussion(page, seeded);

  // No floating button on the main screen, and no About button.
  await expect(
    page.getByRole("button", { name: "Report a problem", exact: true }),
  ).toHaveCount(0);
  await expect(
    topBar(page).getByRole("button", { name: "About", exact: true }),
  ).toHaveCount(0);

  // Help, at the right end: nothing in the bar lies to its right.
  await expect(help(page)).toBeVisible();
  const helpBox = (await help(page).boundingBox())!;
  for (const control of await topBar(page).locator("button, select").all()) {
    const box = await control.boundingBox();
    if (box && Math.abs(box.y - helpBox.y) < 4) {
      expect(box.x).toBeLessThanOrEqual(helpBox.x);
    }
  }

  // Its menu: the two items, with icons, styled like the row menus.
  await help(page).click();
  const menu = page.getByRole("menu", { name: "Help" });
  await expect(menu).toHaveClass(/pact-menu/);
  await expect(menu.getByRole("menuitem")).toHaveText([
    REPORT_PROBLEM_ITEM,
    ABOUT_ITEM,
  ]);
  await expect(menu.locator("svg[data-menu-icon]")).toHaveCount(2);

  // Screenshots for the U31i report (local build only).
  const folder = process.env.U31I_SHOTS;
  if (folder) {
    mkdirSync(folder, { recursive: true });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(200);
      await page.screenshot({
        path: path.join(folder, `p9-help-${scheme}.png`),
      });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
  for (const item of await contrastSweep(menu)) {
    expect(
      item.ratio,
      `Help menu: "${item.text}" ${item.fg} on ${item.bg}`,
    ).toBeGreaterThanOrEqual(MIN_CONTRAST);
  }

  // About pact-web.
  await menu.getByRole("menuitem", { name: ABOUT_ITEM }).click();
  const about = page.getByRole("dialog", { name: "About pact-web" });
  await expect(about.locator("[data-build-label]")).toHaveText(/^Local/);
  await about.getByRole("button", { name: "Close" }).click();

  // Report a problem…, from the keyboard: Enter opens Help, Tab reaches
  // the first item, Enter chooses it.
  await help(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    menu.getByRole("menuitem", { name: REPORT_PROBLEM_ITEM }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  const report = page.getByRole("dialog", { name: "Report a problem" });
  await expect(report).toBeVisible();
  await report.getByRole("button", { name: "Close" }).click();
  await expect(report).toHaveCount(0);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("9-D1: in a narrow window Help's two items are in More, and both work", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31i-help-narrow" });
  if (test.info().project.name !== "webkit-ipad") {
    await page.setViewportSize({ width: 1000, height: 800 });
  }
  await openSeededDiscussion(page, seeded);
  await expect(help(page)).toHaveCount(0);
  const more = topBar(page).getByRole("button", { name: "More", exact: true });
  await more.click();
  const menu = page.getByRole("menu", { name: "More" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Import",
    "Settings",
    REPORT_PROBLEM_ITEM,
    ABOUT_ITEM,
  ]);
  await menu.getByRole("menuitem", { name: ABOUT_ITEM }).click();
  await page
    .getByRole("dialog", { name: "About pact-web" })
    .getByRole("button", { name: "Close" })
    .click();

  const report = await openReportProblem(page);
  await expect(report.getByRole("radio")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await expect(report).toHaveCount(0);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("9-D1: the report form starts with what went wrong and the last error pact-web showed, which can be edited or removed", async ({
  page,
  context,
}) => {
  // No API key saved: a Run shows pact-web's own error, without any LLM.
  const seeded = await seedSignedIn(context, { tag: "u31i-report" });
  await openSeededDiscussion(page, seeded);

  // Before any error: the choice, none chosen, and an empty error box.
  let report = await openReportProblem(page);
  const kinds = report.getByRole("radio");
  await expect(kinds).toHaveCount(4);
  for (const [i, name] of [
    "My API key no longer works",
    "A Run failed",
    "Something looks wrong",
    "Other",
  ].entries()) {
    await expect(kinds.nth(i)).toHaveAccessibleName(name);
    await expect(kinds.nth(i)).not.toBeChecked();
  }
  const errorBox = report.locator("[data-report-last-error]");
  await expect(errorBox).toHaveValue("");
  await expect(errorBox).toHaveAttribute(
    "placeholder",
    "pact-web has shown no error since this page opened.",
  );
  let json = await captureJson(page);
  expect(json.report).toEqual({
    whatWentWrong: null,
    lastErrorShown: null,
    lastErrorShownAt: null,
  });
  await report.getByRole("button", { name: "Close" }).click();

  // An error: Run without a key.
  await replaceComposerText(page.getByLabel("Prompt"), "Any question");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: MISSING_KEY_MESSAGE }),
  ).toBeVisible({ timeout: 20_000 });

  report = await openReportProblem(page);
  await expect(errorBox).toHaveValue(MISSING_KEY_MESSAGE);
  json = await captureJson(page);
  expect(json.report.lastErrorShown).toBe(MISSING_KEY_MESSAGE);
  expect(json.report.lastErrorShownAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  // The diagnostic capture itself is still all there, after the report.
  expect(json.capturedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  expect(Object.keys(json)[0]).toBe("report");

  // The choice goes into the JSON.
  await report
    .getByRole("radio", { name: "My API key no longer works" })
    .check();
  json = await captureJson(page);
  expect(json.report.whatWentWrong).toBe("My API key no longer works");

  // Edited, the JSON carries the edited words.
  await errorBox.fill("Key refused, I think");
  json = await captureJson(page);
  expect(json.report.lastErrorShown).toBe("Key refused, I think");

  // Removed, it carries none.
  await report.getByRole("button", { name: "Remove" }).click();
  await expect(errorBox).toHaveValue("");
  json = await captureJson(page);
  expect(json.report.lastErrorShown).toBeNull();
  expect(json.report.lastErrorShownAt).toBeNull();

  // The error stays remembered after it is dismissed from the screen.
  await report.getByRole("button", { name: "Close" }).click();
  await page.reload();
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
  report = await openReportProblem(page);
  // A new page has shown no error yet.
  await expect(errorBox).toHaveValue("");
  await report.getByRole("button", { name: "Close" }).click();

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("9-D1: Report a problem works the same in Quick questions", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31i-report-qq" });
  await openSeededDiscussion(page, seeded);
  const quick = page
    .getByRole("navigation", { name: "Notebooks" })
    .locator('[data-built-in="quick-questions"]');
  await quick.click();
  await expect(quick).toHaveAttribute("aria-current", "true");
  await page.locator("[data-new-quick-question]").click();
  await replaceComposerText(page.getByLabel("Prompt"), "A quick one");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: MISSING_KEY_MESSAGE }),
  ).toBeVisible({ timeout: 20_000 });
  const report = await openReportProblem(page);
  await expect(report.locator("[data-report-last-error]")).toHaveValue(
    MISSING_KEY_MESSAGE,
  );
  await expect(report.getByRole("radio")).toHaveCount(4);
  await report.getByRole("button", { name: "Close" }).click();

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("9-D1: the sign-in page keeps its own Report a problem button, which opens the same form", async ({
  page,
}) => {
  await page.goto("/login");
  const button = page.getByRole("button", {
    name: "Report a problem",
    exact: true,
  });
  await expect(button).toBeVisible();
  await button.click();
  const report = page.getByRole("dialog", { name: "Report a problem" });
  await expect(report.getByRole("radio")).toHaveCount(4);
  await report.getByRole("button", { name: "Close" }).click();
});
