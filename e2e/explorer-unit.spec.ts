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

async function centre(locator: ReturnType<Page["locator"]>) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("dragging the Explorer's edge left shrinks the Notebook bar and the Explorer to a handle; dragging the handle right brings them back; remembered", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31b-drag" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);
  await expectOpen(page);
  const openWorkWidth = await width(page, workArea(page));

  // A short drag springs back: the unit keeps its fixed width.
  await drag(page, await centre(edge(page)), -60);
  await expectOpen(page);
  // A drag to the right cannot widen it either (fixed width, 1-D1).
  await drag(page, await centre(edge(page)), 200);
  await expectOpen(page);

  // Far enough to the left: both go, and the handle is left behind.
  await drag(page, await centre(edge(page)), -300);
  await expectShrunk(page);
  expect(await width(page, workArea(page))).toBeGreaterThan(
    openWorkWidth + UNIT_WIDTH - 30,
  );
  // The Top bar and the Composer take the freed width.
  const header = page.locator("header[data-switch-ms]");
  expect((await header.boundingBox())!.x).toBeLessThan(30);

  // Remembered in this browser.
  await openWorkspace(page, seeded);
  await expectShrunk(page);

  // Dragging the handle to the right brings both back.
  await drag(page, await centre(handle(page)), 300);
  await expectOpen(page);
  await openWorkspace(page, seeded);
  await expectOpen(page);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("the keyboard shrinks and brings back the unit: the edge and the handle take Enter, Space and the arrow keys", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31b-keys" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);

  await edge(page).focus();
  await page.keyboard.press("Enter");
  await expectShrunk(page);
  await expect(handle(page)).toBeFocused();
  // Nothing inside the shrunk unit can take the focus (it is inert).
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
  await expectOpen(page);
  await expect(edge(page)).toBeFocused();

  await page.keyboard.press("Space");
  await expectShrunk(page);
  await page.keyboard.press("Space");
  await expectOpen(page);

  await page.keyboard.press("ArrowLeft");
  await expectShrunk(page);
  await page.keyboard.press("ArrowRight");
  await expectOpen(page);

  // The edge is reached with Tab like any other control.
  await expect(edge(page)).toHaveAttribute("tabindex", "0");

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
