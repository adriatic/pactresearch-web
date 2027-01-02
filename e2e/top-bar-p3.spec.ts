import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  contrastSweep,
  expectPageTheme,
  MIN_CONTRAST,
  seedSignedIn,
  type Seeded,
} from "./themeHelpers";

// Task U31c (pact-web redesign, prototype P3). Area numbers and decision
// codes are those of Claude.ai's design article "pact-web redesign":
//   - 4-D1 to 4-D4: the Top bar (4) is one row of controls of the same
//     width, without "PACT", the Provider choice showing only Claude or
//     ChatGPT; when the window is too narrow, Import, Settings and About,
//     in that order, move into a More menu at the right end;
//   - 6-D1: the status dot (6) is on the Notebook row (2), next to the
//     notebook's name, as the notebook's status;
//   - 1-D3: one "Explorer" heading over the Notebook bar (10) and the
//     Explorer (1);
//   - 2-D1 and 3-D2: the Notebook row's small book without letters, and
//     the Discussion rows' two speech bubbles;
//   - 2.1-D1: the menus 2.1 and 3.1 look like the Mac's own.
// U31C_SHOTS names a folder for the report's screenshots.

test.setTimeout(90_000);

const topBar = (page: Page) => page.locator("header[data-top-bar]");
const more = (page: Page) =>
  topBar(page).getByRole("button", { name: "More", exact: true });
const ALWAYS = ["New Notebook", "Run", "Account", "Model"];

async function openWorkspace(page: Page, seeded: Seeded) {
  await page.goto("/");
  await topBar(page).waitFor({ timeout: 15_000 });
  const discussion = page.getByRole("treeitem", {
    name: seeded.discussionName,
    exact: true,
  });
  await expect(discussion).toHaveCount(1, { timeout: 15_000 });
  await discussion.click();
  await expect(
    page.getByRole("group", { name: "Active discussion" }),
  ).toContainText(seeded.discussionName, { timeout: 15_000 });
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error("not visible");
  return b;
}

// The Top bar's controls, left to right, by their visible name.
async function controls(page: Page) {
  return topBar(page)
    .locator(".top-bar-control")
    .evaluateAll((els) =>
      els
        .filter((el) => (el as HTMLElement).offsetParent !== null)
        .map((el) => {
          const r = el.getBoundingClientRect();
          const name = el.querySelector("select")
            ? "Provider"
            : (el.textContent ?? "").replace("▾", "").trim();
          return { name, x: r.x, y: r.y, width: r.width, height: r.height };
        }),
    );
}

async function expectOneRow(page: Page) {
  const list = await controls(page);
  const bar = await box(topBar(page));
  const width = page.viewportSize()!.width;
  for (const c of list) {
    // Same line as the first, wholly inside the bar and the window.
    expect(Math.abs(c.y - list[0].y), c.name).toBeLessThan(1);
    expect(c.y, c.name).toBeGreaterThanOrEqual(bar.y);
    expect(c.y + c.height, c.name).toBeLessThanOrEqual(bar.y + bar.height);
    expect(c.x + c.width, c.name).toBeLessThanOrEqual(width);
    // All the same width.
    expect(Math.abs(c.width - list[0].width), c.name).toBeLessThan(0.5);
  }
  for (let i = 1; i < list.length; i++) {
    expect(
      list[i].x,
      `${list[i].name} after ${list[i - 1].name}`,
    ).toBeGreaterThanOrEqual(list[i - 1].x + list[i - 1].width + 5);
  }
  // One row: the bar is no taller than one control and its padding.
  expect(bar.height).toBeLessThanOrEqual(42);
  return list;
}

test("at 1280 pixels the Top bar is one row of eight same-width controls, without PACT, and Provider shows only the provider", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31c-row" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);

  const list = await expectOneRow(page);
  expect(list.map((c) => c.name)).toEqual([
    "New Notebook",
    "Run",
    "Import",
    "Settings",
    "Account",
    "Model",
    "Provider",
    // Task U31i (9-D1): About became Help, in the same place.
    "Help",
  ]);
  expect(list[0].width).toBe(100);
  await expect(more(page)).toHaveCount(0);
  // Help at the right end.
  const bar = await box(topBar(page));
  const about = list[list.length - 1];
  expect(bar.x + bar.width - (about.x + about.width)).toBeLessThanOrEqual(12);

  // No "PACT" (4-D3).
  await expect(topBar(page)).not.toContainText("PACT");
  await expect(topBar(page).locator("strong")).toHaveCount(0);

  // Provider shows only the provider (4-D2), and is still a choice
  // between the two; no model name anywhere in the bar.
  const provider = topBar(page).getByRole("combobox", { name: "Provider" });
  await expect(provider.locator("option:checked")).toHaveText("Claude");
  await expect(provider.locator("option")).toHaveText(["Claude", "ChatGPT"]);
  await expect(topBar(page)).not.toContainText("claude-");
  await expect(topBar(page)).not.toContainText("Provider:");
  // The model is seen with Model.
  await expect(
    topBar(page).getByRole("button", { name: "Model" }),
  ).toHaveAttribute("title", "Model: claude-sonnet-5");
  await topBar(page).getByRole("button", { name: "Model" }).click();
  await expect(page.getByRole("dialog", { name: "Model tier" })).toContainText(
    "claude-sonnet-5",
  );

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

// Task U31i (9-D1): when Help moves into More, its two items go there as
// they are, not as a menu inside the menu.
const HELP_ITEMS = ["Report a problem…", "About pact-web"];
for (const { width, moved } of [
  { width: 1180, moved: ["Import", "Settings"] },
  { width: 1100, moved: ["Import", "Settings", "Help"] },
  { width: 800, moved: ["Import", "Settings", "Help"] },
]) {
  const items = moved.flatMap((m) => (m === "Help" ? HELP_ITEMS : [m]));
  test(`at ${width} pixels the Top bar stays one row and More holds ${moved.join(", ")}`, async ({
    page,
    context,
  }) => {
    const seeded = await seedSignedIn(context, { tag: `u31c-more-${width}` });
    await page.setViewportSize({ width, height: 800 });
    await openWorkspace(page, seeded);

    const list = await expectOneRow(page);
    const names = list.map((c) => c.name);
    for (const name of [...ALWAYS, "Provider"]) expect(names).toContain(name);
    for (const name of moved) {
      await expect(
        topBar(page).getByRole("button", { name, exact: true }),
      ).toHaveCount(0);
    }
    // More at the right end.
    expect(names[names.length - 1]).toBe("More");
    const bar = await box(topBar(page));
    const last = list[list.length - 1];
    expect(bar.x + bar.width - (last.x + last.width)).toBeLessThanOrEqual(12);

    // Mouse: More lists the moved buttons, in order, with icons.
    await more(page).click();
    const menu = page.getByRole("menu", { name: "More" });
    await expect(menu.getByRole("menuitem")).toHaveText(items);
    await expect(menu.locator("svg[data-menu-icon]")).toHaveCount(items.length);
    await menu.getByRole("menuitem", { name: "Settings" }).click();
    const settings = page.getByRole("dialog");
    await expect(settings).toBeVisible();
    await settings.getByRole("button", { name: "Cancel" }).click();
    await expect(settings).toHaveCount(0);

    // Keyboard: Enter opens, Tab reaches the items, Escape closes and
    // gives the focus back to More.
    await more(page).focus();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(more(page)).toBeFocused();

    // The last moved item is chosen with the keyboard.
    await page.keyboard.press("Enter");
    for (let i = 0; i < items.length; i++) await page.keyboard.press("Tab");
    await expect(menu.getByRole("menuitem").last()).toBeFocused();
    if (moved.includes("Help")) {
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("dialog", { name: "About pact-web" }),
      ).toBeVisible();
    }

    await seeded.admin.auth.admin.deleteUser(seeded.userId);
  });
}

// Task U31m (2-D2) moved the dot from the Notebook row into the Run
// button; p13-numbering-dot-wait.spec.ts checks it there with a stand-in
// model. This keeps task U31c's checks that still hold: no dot or status
// in the Discussion header, and the dot follows a held Run.
test("the status dot is in the Run button, idle and running; neither the Discussion header nor the Notebook row has one", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31c-dot" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);

  const header = page.getByRole("group", { name: "Active discussion" });
  await expect(header.locator("[data-status-dot]")).toHaveCount(0);
  await expect(header.getByRole("status")).toHaveCount(0);

  const row = page.getByRole("treeitem", {
    name: seeded.notebookName,
    exact: true,
  });
  await expect(row.locator("[data-status-dot]")).toHaveCount(0);
  const run = topBar(page).locator(".top-bar-run");
  const dot = run.locator("[data-status-dot]");
  await expect(dot).toHaveAttribute("data-status-dot", "idle");
  const r = await box(run);
  const d = await box(dot);
  expect(d.x).toBeGreaterThan(r.x);
  expect(d.x + d.width).toBeLessThan(r.x + r.width);
  expect(Math.abs(d.y + d.height / 2 - (r.y + r.height / 2))).toBeLessThan(3);
  await expect(page.getByRole("status")).toHaveAttribute(
    "aria-label",
    "Idle: no Run is going",
  );

  // A run held open: the dot turns to running, and back when it ends.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/execute", async (route) => {
    await held;
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "held run ended by the test" }),
    });
  });
  await page.getByLabel("Prompt").click();
  await page.keyboard.type("dot", { delay: 10 });
  await topBar(page).getByRole("button", { name: "Run", exact: true }).click();
  await expect(dot).toHaveAttribute("data-status-dot", "running");
  await expect(run).toHaveText("Running…");
  await expect(page.getByRole("status")).toHaveAttribute(
    "aria-label",
    /^Running/,
  );
  release();
  await expect(dot).toHaveAttribute("data-status-dot", "idle", {
    timeout: 15_000,
  });

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("one Explorer heading over the Notebook bar and the Explorer, on the Top bar's line; the new icons", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31c-heading" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);

  const heading = page.getByRole("heading", { name: "Explorer" });
  await expect(heading).toHaveCount(1);
  const h = await box(heading);
  const bar = await box(page.getByRole("navigation", { name: "Notebooks" }));
  const column = await box(page.locator("[data-explorer-column]"));
  // Over both panels: from the bar's left edge to the Explorer's right.
  expect(Math.abs(h.x - bar.x)).toBeLessThan(1);
  expect(Math.abs(h.x + h.width - (column.x + column.width))).toBeLessThan(1);
  expect(bar.y).toBeGreaterThanOrEqual(h.y + h.height - 0.5);
  expect(column.y).toBeGreaterThanOrEqual(h.y + h.height - 0.5);
  // On the same line as the Top bar: same top, same height.
  const top = await box(topBar(page));
  expect(Math.abs(h.y - top.y)).toBeLessThan(1);
  expect(Math.abs(h.height - top.height)).toBeLessThan(1);
  // The Explorer has no heading of its own any more.
  await expect(
    page.locator("[data-explorer-column] h2, [data-explorer-column] h1"),
  ).toHaveCount(0);

  // 2-D1: the Notebook row's book is the bar's selected book, smaller,
  // with no letters.
  const row = page.getByRole("treeitem", {
    name: seeded.notebookName,
    exact: true,
  });
  const book = row.locator('svg[data-book="selected"]');
  await expect(book).toHaveCount(1);
  await expect(book.locator("text")).toHaveCount(0);
  expect((await box(book)).width).toBe(24);
  // 3-D2: two speech bubbles on each Discussion row; no emoji left.
  const discussion = page.getByRole("treeitem", {
    name: seeded.discussionName,
    exact: true,
  });
  await expect(discussion.locator("svg[data-discussion-icon]")).toHaveCount(1);
  await expect(page.locator('[role="tree"]')).not.toContainText("📓");
  await expect(page.locator('[role="tree"]')).not.toContainText("💬");

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

async function expectMacMenu(menu: Locator, labels: string[]) {
  await expect(menu.getByRole("menuitem")).toHaveText(labels);
  await expect(menu.locator("svg[data-menu-icon]")).toHaveCount(labels.length);
  // A thin line above Delete, and Delete in red.
  const separators = menu.getByRole("separator");
  await expect(separators).toHaveCount(1);
  const deleteItem = menu.getByRole("menuitem").last();
  const sepBox = await box(separators);
  expect(sepBox.height).toBeLessThanOrEqual(1);
  expect((await box(deleteItem)).y).toBeGreaterThan(sepBox.y);
  const look = await menu.evaluate(
    (el, item) => {
      const s = getComputedStyle(el);
      const probe = document.createElement("span");
      probe.style.color = "var(--danger)";
      document.body.appendChild(probe);
      const danger = getComputedStyle(probe).color;
      probe.remove();
      return {
        radius: parseFloat(s.borderTopLeftRadius),
        shadow: s.boxShadow,
        deleteColor: getComputedStyle(item as Element).color,
        danger,
      };
    },
    await deleteItem.elementHandle(),
  );
  expect(look.radius).toBeGreaterThanOrEqual(8);
  expect(look.shadow).not.toBe("none");
  expect(look.deleteColor).toBe(look.danger);
}

test("the Notebook row's and a Discussion row's menus look like the Mac's own, and work with the mouse and the keyboard", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31c-menus" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspace(page, seeded);
  const notebookRow = page.getByRole("treeitem", {
    name: seeded.notebookName,
    exact: true,
  });
  const discussionRow = page.getByRole("treeitem", {
    name: seeded.discussionName,
    exact: true,
  });

  // Mouse.
  await notebookRow
    .getByRole("button", { name: `Actions for ${seeded.notebookName}` })
    .click();
  let menu = notebookRow.getByRole("menu");
  await expectMacMenu(menu, [
    "Add discussion",
    "Rename",
    "Export",
    "Delete notebook",
  ]);
  await menu.getByRole("menuitem", { name: "Rename" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await discussionRow
    .getByRole("button", { name: `Actions for ${seeded.discussionName}` })
    .click();
  menu = discussionRow.getByRole("menu");
  await expectMacMenu(menu, ["Rename", "Export", "Delete discussion"]);
  await page.mouse.click(900, 600);
  await expect(menu).toHaveCount(0);

  // Keyboard: Enter opens, Tab goes through the items, Enter chooses,
  // Escape closes and gives the focus back.
  const trigger = discussionRow.getByRole("button", {
    name: `Actions for ${seeded.discussionName}`,
  });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu.getByRole("menuitem", { name: "Rename" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(
    menu.getByRole("menuitem", { name: "Delete discussion" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText(seeded.discussionName);
  await page.keyboard.press("Escape");

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

// The report's screenshots, and a contrast check of the new parts.
for (const scheme of ["light", "dark"] as const) {
  test.describe(() => {
    test.use({ deviceScaleFactor: 2 });
    test(`prototype P3 reads well on a ${scheme} device: Top bar, More, rows and menus`, async ({
      page,
      context,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const seeded = await seedSignedIn(context, {
        tag: `u31c-${scheme}`,
        notebookName: "Gabapentin",
        discussionName: "Gabapentin function",
        totalTimeMs: 11_000,
      });
      for (const name of ["Clinical Trials", "Drug Interactions", "Research"]) {
        await seeded.admin
          .from("notebooks")
          .insert({ user_id: seeded.userId, name });
      }
      await seeded.admin.from("discussions").insert(
        ["Gabapentin dosing", "Gabapentin side effects"].map((name, i) => ({
          notebook_id: seeded.notebookId,
          user_id: seeded.userId,
          name,
          created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
        })),
      );
      await page.setViewportSize({ width: 1280, height: 800 });
      await openWorkspace(page, seeded);
      await expectPageTheme(page, scheme);

      const folder = process.env.U31C_SHOTS;
      const shot = async (name: string, clip?: Locator) => {
        if (!folder) return;
        mkdirSync(folder, { recursive: true });
        const file = path.join(folder, `p3-${name}-${scheme}.png`);
        if (clip) await clip.screenshot({ path: file });
        else await page.screenshot({ path: file });
      };
      const expectReadable = async (name: string, scope: Locator) => {
        for (const item of await contrastSweep(scope)) {
          expect(
            item.ratio,
            `${name}: "${item.text}" ${item.fg} on ${item.bg}`,
          ).toBeGreaterThanOrEqual(MIN_CONTRAST);
        }
      };

      await expectReadable("Top bar", topBar(page));
      await expectReadable(
        "Explorer heading",
        page.getByRole("heading", { name: "Explorer" }),
      );
      await shot("full-1280");

      // The rows, close up.
      const notebookRow = page.getByRole("treeitem", {
        name: "Gabapentin",
        exact: true,
      });
      if (folder) {
        const column = await box(page.locator("[data-explorer-column]"));
        mkdirSync(folder, { recursive: true });
        await page.screenshot({
          path: path.join(folder, `p3-rows-${scheme}.png`),
          clip: { x: column.x, y: column.y, width: column.width, height: 190 },
        });
      }

      // The Notebook row's menu.
      await notebookRow
        .getByRole("button", { name: "Actions for Gabapentin" })
        .click();
      const notebookMenu = notebookRow.getByRole("menu");
      await expect(notebookMenu).toBeVisible();
      await expectReadable("Notebook menu", notebookMenu);
      await notebookMenu.getByRole("menuitem", { name: "Export" }).hover();
      await shot("notebook-menu");
      await page.keyboard.press("Escape");

      // A Discussion row's menu.
      const discussionRow = page.getByRole("treeitem", {
        name: "Gabapentin function",
        exact: true,
      });
      await discussionRow
        .getByRole("button", { name: "Actions for Gabapentin function" })
        .click();
      const discussionMenu = discussionRow.getByRole("menu");
      await expect(discussionMenu).toBeVisible();
      await expectReadable("Discussion menu", discussionMenu);
      await shot("discussion-menu");
      await page.keyboard.press("Escape");

      // The Top bar at a narrow width, More open.
      await page.setViewportSize({ width: 1100, height: 800 });
      await expect(more(page)).toBeVisible();
      await more(page).click();
      const moreMenu = page.getByRole("menu", { name: "More" });
      await expect(moreMenu).toBeVisible();
      await expectReadable("More menu", moreMenu);
      await shot("narrow-more");

      await seeded.admin.auth.admin.deleteUser(seeded.userId);
    });
  });
}
