import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  contrastSweep,
  expectPageTheme,
  MIN_CONTRAST,
  seedSignedIn,
  type Seeded,
} from "./themeHelpers";
import { openAbout } from "./topBarHelpers";

// Task U31b (pact-web redesign, prototype P2). Area numbers and decision
// codes are those of Claude.ai's design article "pact-web redesign":
//   - 1-D1 and 1-D2: the Notebook bar (10) and the Explorer (1) are one
//     unit of fixed width; dragging the Explorer's right edge to the left
//     shrinks both away, leaving a narrow handle; dragging the handle to
//     the right brings them back; the keyboard does the same; the state
//     is remembered in this browser;
//   - 1.1-D1: the Explorer hint panel is gone;
//   - 1.2-D1 and 1.2-D2: the version line is off the main screen, and
//     About in the Top bar (4) shows the same text;
//   - 3-D1: a long list of discussions scrolls inside the Explorer, the
//     Notebook row (2) staying in view.
// U31B_SHOTS names a folder for the report's screenshots.
// Task U31j (prototype P10) replaced the fixed-width unit's drag tests
// with the divider's (1-D4, 1-D5), below.

test.setTimeout(90_000);

const UNIT_WIDTH = 392; // lib/explorerUnit.ts: 112 + 280

const unit = (page: Page) => page.locator("[data-explorer-unit]");
const edge = (page: Page) =>
  page.getByRole("separator", { name: /Edge of the notebooks and Explorer/ });
const handle = (page: Page) =>
  page.getByRole("button", { name: "Show notebooks and Explorer" });
const workArea = (page: Page) => page.locator("[data-work-area]");
const explorerScroller = (page: Page) =>
  page.locator("[data-explorer-column] > div");

async function openWorkspace(page: Page, seeded: Seeded) {
  await page.goto("/");
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
  await expect(
    page.getByRole("treeitem", { name: seeded.notebookName, exact: true }),
  ).toHaveCount(1, { timeout: 15_000 });
}

async function width(page: Page, locator: ReturnType<Page["locator"]>) {
  return (await locator.boundingBox())!.width;
}

async function expectOpen(page: Page) {
  await expect(unit(page)).toHaveAttribute("data-explorer-unit", "open");
  await expect.poll(() => width(page, unit(page))).toBe(UNIT_WIDTH);
  await expect(edge(page)).toBeVisible();
  await expect(handle(page)).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "Notebooks" }),
  ).toBeInViewport();
}

async function expectShrunk(page: Page) {
  await expect(unit(page)).toHaveAttribute("data-explorer-unit", "collapsed");
  await expect.poll(() => width(page, unit(page))).toBe(0);
  await expect(handle(page)).toBeVisible();
  await expect(edge(page)).toHaveCount(0);
  // The rest of the screen takes the whole width, less the handle.
  const viewport = page.viewportSize()!.width;
  const handleWidth = await width(page, handle(page));
  expect(handleWidth).toBeLessThanOrEqual(24);
  await expect
    .poll(() => width(page, workArea(page)))
    .toBe(viewport - handleWidth);
}

async function drag(page: Page, from: { x: number; y: number }, dx: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(from.x + (dx * i) / 8, from.y);
  }
  await page.mouse.up();
}

// Task U31j (prototype P10), 1-D4 and 1-D5: the divider follows the
// pointer both ways; dragged left, the Explorer narrows until it is gone
// and the Notebook bar keeps its full width; dragged right, it stops
// while the right side is still 480 pixels wide. Hiding the left side
// happens only on purpose: a double-click on the divider or its «
// button; the handle (») brings it back. Arrow keys move it; the width
// is remembered.
const NOTEBOOK_BAR = 112;
const RIGHT_SIDE_MIN = 480;
const DIVIDER = 6;
const hideButton = (page: Page) =>
  page.getByRole("button", { name: "Hide notebooks and Explorer" });
const notebookBar = (page: Page) =>
  page.getByRole("navigation", { name: "Notebooks" });

// A point on the divider away from its « button (which sits at its
// middle), where a user grabs it to drag.
async function grip(page: Page) {
  const box = (await edge(page).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + 150 };
}

async function expectLeftWidth(page: Page, expected: number) {
  await expect(unit(page)).toHaveAttribute("data-explorer-unit", "open");
  await expect.poll(() => width(page, unit(page))).toBe(expected);
  await expect(edge(page)).toHaveAttribute("aria-valuenow", String(expected));
}

test("1-D4, 1-D5: the divider follows the pointer both ways without jumps; the Notebook bar stays; the right side keeps 480 pixels; the width is remembered", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31j-drag" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);
  await expectOpen(page);

  // Held down, the divider follows the pointer pixel for pixel, to the
  // left and back to the right, with no spring and no jump.
  const start = await grip(page);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  for (const dx of [-5, -20, -60, -61, -140, -90, -30, 0, 25, 70, 71, 150]) {
    await page.mouse.move(start.x + dx, start.y);
    await expect.poll(() => width(page, unit(page))).toBe(UNIT_WIDTH + dx);
  }
  // Far to the left: the Explorer is gone, the Notebook bar keeps its
  // full width, the left side is not hidden.
  await page.mouse.move(start.x - 600, start.y);
  await expect.poll(() => width(page, unit(page))).toBe(NOTEBOOK_BAR);
  await page.mouse.up();
  await expectLeftWidth(page, NOTEBOOK_BAR);
  await expect(notebookBar(page)).toBeInViewport();
  expect(await width(page, notebookBar(page))).toBe(NOTEBOOK_BAR);
  expect(await width(page, page.locator("[data-explorer-column]"))).toBe(0);
  await expect(handle(page)).toHaveCount(0);

  // Far to the right: it stops while the right side is still 480 wide.
  const viewport = page.viewportSize()!.width;
  const max = viewport - RIGHT_SIDE_MIN - DIVIDER;
  await drag(page, await grip(page), 1200);
  await expectLeftWidth(page, max);
  expect(await width(page, workArea(page))).toBe(RIGHT_SIDE_MIN);
  // The divider is still within reach, and drags back.
  await drag(page, await grip(page), -300);
  await expectLeftWidth(page, max - 300);

  // Remembered in this browser.
  await openWorkspace(page, seeded);
  await expectLeftWidth(page, max - 300);
  // A narrower window still leaves the right side its 480 pixels.
  await page.setViewportSize({ width: 900, height: 800 });
  await expectLeftWidth(page, 900 - RIGHT_SIDE_MIN - DIVIDER);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("1-D4, 1-D5: the left side is hidden only on purpose, by a double-click on the divider or its « button; the » handle brings it back at its width", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31j-hide" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);
  await drag(page, await grip(page), -100);
  await expectLeftWidth(page, UNIT_WIDTH - 100);

  // Dragging, however far, never hides it (above); a double-click does.
  const at = await grip(page);
  await page.mouse.dblclick(at.x, at.y);
  await expectShrunk(page);
  await expect(handle(page)).toHaveText("»");
  // Remembered.
  await openWorkspace(page, seeded);
  await expectShrunk(page);
  // The handle brings it back, at the width it had.
  await handle(page).click();
  await expectLeftWidth(page, UNIT_WIDTH - 100);
  await expect(edge(page)).toBeFocused();

  // The « button on the divider hides it too.
  await expect(hideButton(page)).toHaveText("«");
  await expect(hideButton(page)).toBeInViewport();
  const button = (await hideButton(page).boundingBox())!;
  const divider = (await edge(page).boundingBox())!;
  // On the divider: it straddles it.
  expect(button.x).toBeLessThan(divider.x);
  expect(button.x + button.width).toBeGreaterThan(divider.x + divider.width);
  await hideButton(page).click();
  await expectShrunk(page);
  await expect(handle(page)).toBeFocused();
  await handle(page).click();
  await expectLeftWidth(page, UNIT_WIDTH - 100);
  await openWorkspace(page, seeded);
  await expectLeftWidth(page, UNIT_WIDTH - 100);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("the keyboard: the arrow keys move the divider, Home and End go to either end, Enter hides the left side and the handle brings it back", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31j-keys" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);
  const max = 1280 - RIGHT_SIDE_MIN - DIVIDER;

  // The divider is reached with Tab like any other control.
  await expect(edge(page)).toHaveAttribute("tabindex", "0");
  await expect(edge(page)).toHaveAttribute("aria-valuemin", "112");
  await expect(edge(page)).toHaveAttribute("aria-valuemax", String(max));
  await edge(page).focus();
  await page.keyboard.press("ArrowLeft");
  await expectLeftWidth(page, UNIT_WIDTH - 16);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowRight");
  await expectLeftWidth(page, UNIT_WIDTH + 64);
  await page.keyboard.press("Home");
  await expectLeftWidth(page, NOTEBOOK_BAR);
  await page.keyboard.press("ArrowLeft");
  await expectLeftWidth(page, NOTEBOOK_BAR);
  await page.keyboard.press("End");
  await expectLeftWidth(page, max);
  await page.keyboard.press("ArrowRight");
  await expectLeftWidth(page, max);
  await page.keyboard.press("Shift+ArrowLeft");
  await expectLeftWidth(page, max - 64);

  await page.keyboard.press("Enter");
  await expectShrunk(page);
  await expect(handle(page)).toBeFocused();
  // Nothing inside the hidden left side can take the focus (it is inert).
  await expect(unit(page)).toHaveAttribute("inert", "");
  const entryTookFocus = await page
    .getByRole("navigation", { name: "Notebooks", includeHidden: true })
    .locator("button[data-notebook-id]")
    .first()
    .evaluate((el) => {
      (el as HTMLElement).focus();
      return document.activeElement === el;
    });
  expect(entryTookFocus).toBe(false);
  await handle(page).focus();
  await page.keyboard.press("Enter");
  await expectLeftWidth(page, max - 64);
  await expect(edge(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expectShrunk(page);
  await page.keyboard.press("ArrowRight");
  await expectLeftWidth(page, max - 64);

  await openWorkspace(page, seeded);
  await expectLeftWidth(page, max - 64);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("the Explorer hint panel is gone, and the Explorer fills the unit's height", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31b-hint" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);

  await expect(
    page.getByText(/To add a discussion, use the three-dots menu/),
  ).toHaveCount(0);
  // No splitter left inside the Explorer column.
  await expect(
    page.locator("[data-explorer-column] [data-separator]"),
  ).toHaveCount(0);
  const column = (await page.locator("[data-explorer-column]").boundingBox())!;
  // Task U31c: under the one Explorer heading (42px, 1-D3).
  expect(column.height).toBe(800 - 42);
  expect(column.width).toBe(280);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("the version line is off the main screen, and About in the Top bar shows the same text", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31b-about" });
  await openWorkspace(page, seeded);

  // No version line on the main screen.
  await expect(page.locator("[data-build-label]")).toHaveCount(0);

  // Task U31i (9-D1): About became Help, in the same place; About
  // pact-web is its second item.
  const about = page
    .locator("header[data-switch-ms]")
    .getByRole("button", { name: "Help", exact: true });
  await expect(about).toBeVisible();
  // At the Top bar's right end: nothing in the bar lies to its right.
  const aboutBox = (await about.boundingBox())!;
  for (const button of await page
    .locator("header[data-switch-ms] button")
    .all()) {
    const box = await button.boundingBox();
    if (box && Math.abs(box.y - aboutBox.y) < 4) {
      expect(box.x).toBeLessThanOrEqual(aboutBox.x);
    }
  }

  const dialog = await openAbout(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "pact-web" })).toBeVisible();
  // The same text the version line shows (still shown on the sign-in
  // page, build-badge.spec.ts): locally "Local dev" or "Local · <sha>".
  await expect(dialog.locator("[data-build-label]")).toHaveText(/^Local/);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  // Escape closes it too.
  await openAbout(page);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // The sign-in page keeps its version line, with the same text.
  await page.context().clearCookies();
  await page.goto("/login");
  await expect(page.locator("[data-build-label]")).toHaveText(/^Local/);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

async function seedLongList(seeded: Seeded, count: number) {
  const { error } = await seeded.admin.from("discussions").insert(
    Array.from({ length: count }, (_, i) => ({
      notebook_id: seeded.notebookId,
      user_id: seeded.userId,
      name: `Long list ${String(i + 1).padStart(2, "0")}`,
      // Older than the seeded discussion, so that one still opens first.
      created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    })),
  );
  if (error) throw error;
}

test("a long list of discussions scrolls inside the Explorer, and the Notebook row stays in view", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31b-long" });
  await seedLongList(seeded, 40);
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);
  const row = page.getByRole("treeitem", {
    name: seeded.notebookName,
    exact: true,
  });
  await expect(page.getByRole("treeitem")).toHaveCount(42, {
    timeout: 15_000,
  });

  const scroller = explorerScroller(page);
  const overflow = await scroller.evaluate(
    (el) => el.scrollHeight - el.clientHeight,
  );
  expect(overflow).toBeGreaterThan(0);
  const rowTop = (await row.boundingBox())!.y;

  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const last = page.getByRole("treeitem").last();
  await expect(last).toBeInViewport();
  // The Notebook row has not moved, and is drawn on top of the list.
  await expect(row).toBeInViewport();
  expect((await row.boundingBox())!.y).toBe(rowTop);
  const box = (await row.boundingBox())!;
  const topmost = await page.evaluate(
    ([x, y]) =>
      document
        .elementFromPoint(x, y)
        ?.closest('[role="treeitem"]')
        ?.querySelector("h3")?.textContent,
    [box.x + 40, box.y + box.height / 2],
  );
  expect(topmost).toBe(seeded.notebookName);
  // The page did not scroll, and the Explorer kept its fixed width.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await width(page, page.locator("[data-explorer-column]"))).toBe(280);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

// The report's screenshots, and a contrast check of the new controls.
for (const scheme of ["light", "dark"] as const) {
  test.describe(() => {
    test.use({ deviceScaleFactor: 2 });
    test(`prototype P2 reads well on a ${scheme} device: the +, the handle and About`, async ({
      page,
      context,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const seeded = await seedSignedIn(context, {
        tag: `u31b-${scheme}`,
        notebookName: "Gabapentin",
        discussionName: "Gabapentin-d-1",
      });
      for (const name of ["Clinical Trials", "Drug Interactions", "Research"]) {
        await seeded.admin
          .from("notebooks")
          .insert({ user_id: seeded.userId, name });
      }
      await seedLongList(seeded, 40);
      await page.setViewportSize({ width: 1280, height: 800 });
      await openWorkspace(page, seeded);
      await expectPageTheme(page, scheme);
      await page
        .getByRole("treeitem", { name: "Gabapentin-d-1", exact: true })
        .click();
      await expect(
        page.getByRole("group", { name: "Active discussion" }),
      ).toContainText("Gabapentin-d-1", { timeout: 15_000 });

      const folder = process.env.U31B_SHOTS;
      const shot = async (name: string) => {
        if (!folder) return;
        mkdirSync(folder, { recursive: true });
        await page.screenshot({
          path: path.join(folder, `p2-${name}-${scheme}.png`),
        });
      };

      // The "+" reads well (its "+" is a text mark).
      const plus = await contrastSweep(
        page.getByRole("button", { name: "Add notebook" }),
      );
      for (const item of plus) {
        expect(item.ratio, `+ ${item.fg} on ${item.bg}`).toBeGreaterThanOrEqual(
          MIN_CONTRAST,
        );
      }
      // The full screen with the unit, its list scrolled to the top.
      await explorerScroller(page).evaluate((el) => (el.scrollTop = 0));
      await shot("unit");

      // A long list, scrolled to its end.
      await explorerScroller(page).evaluate(
        (el) => (el.scrollTop = el.scrollHeight),
      );
      await shot("long-list");

      // Shrunk to the handle.
      await edge(page).focus();
      await page.keyboard.press("Enter");
      await expectShrunk(page);
      const handleItems = await contrastSweep(handle(page));
      for (const item of handleItems) {
        expect(
          item.ratio,
          `handle ${item.fg} on ${item.bg}`,
        ).toBeGreaterThanOrEqual(3);
      }
      await shot("shrunk");
      await page.keyboard.press("Enter");
      await expectOpen(page);

      // About (task U31i, 9-D1: in the Help menu).
      const dialog = await openAbout(page);
      await expect(dialog).toBeVisible();
      for (const item of await contrastSweep(dialog)) {
        expect(
          item.ratio,
          `About: "${item.text}" ${item.fg} on ${item.bg}`,
        ).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }
      await shot("about");

      await seeded.admin.auth.admin.deleteUser(seeded.userId);
    });
  });
}
