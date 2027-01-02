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

// Task U31b (prototype P2) adds: the bar lists the notebooks
// alphabetically, ignoring letter case (U31a-D3); a "+" at its foot makes
// a notebook exactly as New Notebook does (U31a-D9); with many notebooks
// the bar scrolls on its own and the "+" stays in view.
//
// Task U31a (pact-web redesign, first prototype). Area 10, the Notebook bar,
// and area 10.1, each notebook's book. Area numbers are those of Claude.ai's
// design article "pact-web redesign":
//   - choosing a notebook in the bar makes it current, and the Explorer
//     (area 1) shows only its Notebook row (2) and Discussion rows (3);
//   - the choice is remembered in the browser across a reload;
//   - the bar works with the keyboard;
//   - a notebook made with New Notebook (Top bar, area 4) appears in the
//     bar at once, as the current one;
//   - the bar reads well in light and in dark (contrast sweep), with a
//     screenshot of each when NOTEBOOK_BAR_SHOTS names a folder.

test.setTimeout(90_000);

interface Library extends Seeded {
  others: { id: string; name: string; discussions: string[] }[];
}

// One user, four notebooks. The seeded one (Gabapentin) has one
// discussion; the others are added here.
async function seedLibrary(
  context: import("@playwright/test").BrowserContext,
  tag: string,
): Promise<Library> {
  const seeded = await seedSignedIn(context, {
    tag,
    notebookName: "Gabapentin",
    discussionName: "Gabapentin-d-1",
  });
  const plan = [
    { name: "Clinical Trials", discussions: ["Trials-d-1", "Trials-d-2"] },
    { name: "Drug Interactions", discussions: ["Interactions-d-1"] },
    { name: "Research", discussions: [] as string[] },
  ];
  const others: Library["others"] = [];
  for (const entry of plan) {
    const { data: notebook, error } = await seeded.admin
      .from("notebooks")
      .insert({ user_id: seeded.userId, name: entry.name })
      .select()
      .single();
    if (error || !notebook) throw error ?? new Error("no notebook");
    for (const name of entry.discussions) {
      const { error: discussionError } = await seeded.admin
        .from("discussions")
        .insert({ notebook_id: notebook.id, user_id: seeded.userId, name });
      if (discussionError) throw discussionError;
    }
    others.push({
      id: notebook.id as string,
      name: entry.name,
      discussions: entry.discussions,
    });
  }
  return { ...seeded, others };
}

const bar = (page: Page) => page.getByRole("navigation", { name: "Notebooks" });
// The notebooks' entries only, not the "+" at the bar's foot.
// Task U31g: the user's own notebooks; the built-in Quick questions
// notebook (part 12) is always there too, first.
const entries = (page: Page) =>
  bar(page).locator("button[data-notebook-id]:not([data-built-in])");
const addButton = (page: Page) =>
  bar(page).getByRole("button", { name: "Add notebook", exact: true });
const ALPHABETICAL = [
  "Clinical Trials",
  "Drug Interactions",
  "Gabapentin",
  "Research",
];
const barEntry = (page: Page, name: string) =>
  bar(page).getByRole("button", { name, exact: true });
const treeRow = (page: Page, name: string) =>
  page.getByRole("treeitem", { name, exact: true });

async function openWorkspace(page: Page) {
  await page.goto("/");
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
  await expect(entries(page)).not.toHaveCount(0, {
    timeout: 15_000,
  });
}

async function expectExplorerShowsOnly(
  page: Page,
  notebook: string,
  discussions: string[],
  hidden: string[],
) {
  await expect(treeRow(page, notebook)).toHaveCount(1);
  await expect(treeRow(page, notebook)).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  for (const name of discussions) {
    await expect(treeRow(page, name)).toBeVisible();
  }
  for (const name of hidden) {
    await expect(treeRow(page, name)).toHaveCount(0);
  }
}

test("choosing a notebook in the Notebook bar shows only that notebook in the Explorer, and is remembered", async ({
  page,
  context,
}) => {
  const lib = await seedLibrary(context, "u31a-choose");
  await openWorkspace(page);

  // All four notebooks are in the bar, one entry each, alphabetically
  // (task U31b, U31a-D3), not in the order they were made (Gabapentin
  // first, Research last).
  // Task U31g: after the built-in Quick questions notebook, always first.
  await expect(entries(page)).toHaveCount(4);
  expect(
    await bar(page).locator(".notebook-bar-name").allTextContents(),
  ).toEqual(["Quick questions", ...ALPHABETICAL]);

  await barEntry(page, "Clinical Trials").click();
  await expect(barEntry(page, "Clinical Trials")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(bar(page).locator('button[aria-current="true"]')).toHaveCount(1);
  await expectExplorerShowsOnly(
    page,
    "Clinical Trials",
    ["Trials-d-1", "Trials-d-2"],
    [
      "Gabapentin",
      "Gabapentin-d-1",
      "Drug Interactions",
      "Interactions-d-1",
      "Research",
    ],
  );

  // A discussion of the current notebook opens as before.
  await treeRow(page, "Trials-d-2").click();
  await expect(
    page.getByRole("group", { name: "Active discussion" }),
  ).toContainText("Trials-d-2", { timeout: 15_000 });

  // Another notebook: the Explorer follows, and the discussion of the
  // notebook left behind is closed.
  await barEntry(page, "Gabapentin").click();
  await expectExplorerShowsOnly(
    page,
    "Gabapentin",
    ["Gabapentin-d-1"],
    ["Clinical Trials", "Trials-d-1", "Trials-d-2"],
  );
  await expect(
    page.getByRole("group", { name: "Active discussion" }),
  ).not.toContainText("Trials-d-2");

  // A notebook without discussions shows its empty row.
  await barEntry(page, "Research").click();
  await expect(treeRow(page, "Research")).toHaveCount(1);
  await expect(treeRow(page, "Gabapentin")).toHaveCount(0);

  // Remembered in this browser: still Research after a reload.
  await openWorkspace(page);
  await expect(barEntry(page, "Research")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(treeRow(page, "Research")).toHaveCount(1);
  await expect(treeRow(page, "Gabapentin")).toHaveCount(0);

  await lib.admin.auth.admin.deleteUser(lib.userId);
});

test("the Notebook bar works with the keyboard", async ({ page, context }) => {
  const lib = await seedLibrary(context, "u31a-keys");
  await openWorkspace(page);

  // Task U31b (U31a-D3): alphabetical order, after the built-in Quick
  // questions notebook (task U31g, part 12).
  const names = await bar(page).locator(".notebook-bar-name").allTextContents();
  expect(names).toEqual(["Quick questions", ...ALPHABETICAL]);
  const [first, second, , third, last] = names;

  await barEntry(page, first).focus();
  await page.keyboard.press("ArrowDown");
  await expect(barEntry(page, second)).toBeFocused();
  await page.keyboard.press("End");
  await expect(barEntry(page, last)).toBeFocused();
  await page.keyboard.press("ArrowDown"); // wraps to the first
  await expect(barEntry(page, first)).toBeFocused();
  await page.keyboard.press("ArrowUp"); // and back to the last
  await expect(barEntry(page, last)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(barEntry(page, third)).toBeFocused();

  // Enter chooses the focused notebook; Space does too.
  await page.keyboard.press("Enter");
  await expect(barEntry(page, third)).toHaveAttribute("aria-current", "true");
  await expect(treeRow(page, third)).toHaveCount(1);
  for (const other of [first, second, last]) {
    await expect(treeRow(page, other)).toHaveCount(0);
  }
  await page.keyboard.press("Home");
  await page.keyboard.press("Space");
  await expect(barEntry(page, first)).toHaveAttribute("aria-current", "true");
  await expect(treeRow(page, first)).toHaveCount(1);
  await expect(treeRow(page, third)).toHaveCount(0);

  await lib.admin.auth.admin.deleteUser(lib.userId);
});

test("a notebook made with New Notebook appears in the Notebook bar at once, as the current one", async ({
  page,
  context,
}) => {
  const lib = await seedLibrary(context, "u31a-new");
  await openWorkspace(page);
  await expect(entries(page)).toHaveCount(4);

  await page
    .locator("header")
    .getByRole("button", { name: "New Notebook" })
    .click();
  const dialog = page.getByRole("dialog", { name: "New notebook" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Name:").fill("Patient Case Studies");
  await dialog.getByRole("button", { name: "Create notebook" }).click();
  await expect(dialog).toBeHidden();

  await expect(entries(page)).toHaveCount(5);
  await expect(barEntry(page, "Patient Case Studies")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(treeRow(page, "Patient Case Studies")).toHaveCount(1);
  await expect(treeRow(page, "Gabapentin")).toHaveCount(0);

  await lib.admin.auth.admin.deleteUser(lib.userId);
});

test("the + at the foot of the Notebook bar makes a notebook as New Notebook does, and the order ignores letter case", async ({
  page,
  context,
}) => {
  const lib = await seedLibrary(context, "u31b-plus");
  await openWorkspace(page);

  // Big enough to see and hit easily (U31a-D9): at least 44 by 44 pixels.
  const plus = addButton(page);
  await expect(plus).toBeVisible();
  const box = (await plus.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);

  // The Top bar's New Notebook is still there, and still the only button
  // of that name.
  await expect(
    page.getByRole("button", { name: "New Notebook", exact: true }),
  ).toHaveCount(1);

  await plus.click();
  const dialog = page.getByRole("dialog", { name: "New notebook" });
  await expect(dialog).toBeVisible();
  // Lower case on purpose: a case-sensitive order would put it last.
  await dialog.getByLabel("Name:").fill("beta blockers");
  await dialog.getByRole("button", { name: "Create notebook" }).click();
  await expect(dialog).toBeHidden();

  await expect(entries(page)).toHaveCount(5);
  expect(
    await bar(page).locator(".notebook-bar-name").allTextContents(),
  ).toEqual(["Quick questions", "beta blockers", ...ALPHABETICAL]);
  await expect(barEntry(page, "beta blockers")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(treeRow(page, "beta blockers")).toHaveCount(1);
  await expect(treeRow(page, "Gabapentin")).toHaveCount(0);

  await lib.admin.auth.admin.deleteUser(lib.userId);
});

test("with many notebooks the Notebook bar scrolls on its own, and the + stays in view", async ({
  page,
  context,
}) => {
  const lib = await seedLibrary(context, "u31b-many");
  await lib.admin.from("notebooks").insert(
    Array.from({ length: 16 }, (_, i) => ({
      user_id: lib.userId,
      name: `Zeta ${String(i + 1).padStart(2, "0")}`,
    })),
  );
  await page.setViewportSize({ width: 1280, height: 700 });
  await openWorkspace(page);
  await expect(entries(page)).toHaveCount(20);

  const scroller = bar(page).locator(".notebook-bar-scroll");
  const overflow = await scroller.evaluate(
    (el) => el.scrollHeight - el.clientHeight,
  );
  expect(overflow).toBeGreaterThan(0);
  await expect(addButton(page)).toBeInViewport();
  await expect(barEntry(page, "Zeta 16")).not.toBeInViewport();

  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(barEntry(page, "Zeta 16")).toBeInViewport();
  await expect(addButton(page)).toBeInViewport();
  // The page itself did not scroll: only the bar did.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await lib.admin.auth.admin.deleteUser(lib.userId);
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(() => {
    // Twice the pixels, so the screenshots show the drawing clearly.
    test.use({ deviceScaleFactor: 2 });
    test(`the Notebook bar reads well on a ${scheme} device`, async ({
      page,
      context,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const lib = await seedLibrary(context, `u31a-${scheme}`);
      await page.setViewportSize({ width: 1280, height: 800 });
      await openWorkspace(page);
      await expectPageTheme(page, scheme);

      await barEntry(page, "Gabapentin").click();
      await treeRow(page, "Gabapentin-d-1").click();
      await expect(
        page.getByRole("group", { name: "Active discussion" }),
      ).toContainText("Gabapentin-d-1", { timeout: 15_000 });

      // Text: every name in the bar.
      const items = await contrastSweep(bar(page));
      const names = items.filter((item) => item.kind === "text");
      expect(names.length).toBeGreaterThanOrEqual(4);
      for (const item of names) {
        expect(
          item.ratio,
          `${scheme}: "${item.text}" ${item.fg} on ${item.bg}`,
        ).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }

      // The selected book is blue and the others are not: the cover's
      // drawn color differs between the two kinds.
      const coverColor = (selector: string) =>
        bar(page)
          .locator(`svg[data-book="${selector}"] rect`)
          .first()
          .evaluate((rect) => getComputedStyle(rect).fill);
      expect(await coverColor("selected")).not.toBe(await coverColor("other"));
      await expect(bar(page).locator('svg[data-book="selected"]')).toHaveCount(
        1,
      );
      // Three of the user's notebooks and the built-in Quick questions.
      await expect(bar(page).locator('svg[data-book="other"]')).toHaveCount(4);

      const folder = process.env.NOTEBOOK_BAR_SHOTS;
      if (folder) {
        mkdirSync(folder, { recursive: true });
        await page.screenshot({
          path: path.join(folder, `notebook-bar-${scheme}.png`),
        });
        await bar(page).screenshot({
          path: path.join(folder, `notebook-bar-${scheme}-detail.png`),
        });
      }

      await lib.admin.auth.admin.deleteUser(lib.userId);
    });
  });
}
