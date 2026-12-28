import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { chooseNotebookInBar } from "./notebookBarHelpers";
import { expectPageTheme, seedSignedIn, type Seeded } from "./themeHelpers";

// Task U31j (pact-web redesign, prototype P10). Part numbers and decision
// codes are those of Claude.ai's design article "pact-web redesign":
//   - 5-D1: the right side's header panel, the same height and colour as
//     the left side's "Explorer" heading, titled with the open
//     discussion's name (in Quick questions, the quick question's name);
//   - 12-D6: pact-web starts with the own notebook selected last and its
//     last open discussion, never with Quick questions;
//   - 12-D7: Quick questions' own Composer hint.
// U31J_SHOTS names a folder for the report's screenshots.

test.setTimeout(90_000);

const header = (page: Page) => page.locator("[data-discussion-header]");
const title = (page: Page) => page.locator("[data-discussion-title]");
const heading = (page: Page) => page.locator(".explorer-heading");
const topBar = (page: Page) => page.locator("header[data-switch-ms]");
const bar = (page: Page) => page.getByRole("navigation", { name: "Notebooks" });
const quickEntry = (page: Page) =>
  bar(page).locator('[data-built-in="quick-questions"]');
const placeholderOf = (page: Page) =>
  page.locator(".tiptap p.is-editor-empty").first();

async function waitForWorkspace(page: Page) {
  await topBar(page).waitFor({ timeout: 15_000 });
  await expect(quickEntry(page)).toHaveCount(1, { timeout: 15_000 });
}

async function quickNotebookId(seeded: Seeded): Promise<string> {
  const { data } = await seeded.admin
    .from("notebooks")
    .select("id")
    .eq("user_id", seeded.userId)
    .eq("is_system", true)
    .single();
  return data!.id as string;
}

// Task U31k (12-D15): with one answered turn, since Quick questions lists
// no empty quick question and removes one when it opens.
async function addQuickQuestion(seeded: Seeded, name: string) {
  const { data } = await seeded.admin
    .from("discussions")
    .insert({
      notebook_id: await quickNotebookId(seeded),
      user_id: seeded.userId,
      name,
    })
    .select("id")
    .single();
  await seeded.admin.from("responses").insert({
    discussion_id: data!.id,
    user_id: seeded.userId,
    prompt_text: name,
    response: `Answer to: ${name}`,
    model: "m",
    resolved_model: "claude-e2e-mock",
    cell_type: "assistant",
  });
  return data!.id as string;
}

async function addNotebook(seeded: Seeded, name: string, discussion?: string) {
  const { data: notebook } = await seeded.admin
    .from("notebooks")
    .insert({ user_id: seeded.userId, name })
    .select("id")
    .single();
  if (discussion) {
    await seeded.admin.from("discussions").insert({
      notebook_id: notebook!.id,
      user_id: seeded.userId,
      name: discussion,
    });
  }
  return notebook!.id as string;
}

async function openRow(page: Page, name: string) {
  await page.getByRole("treeitem", { name, exact: true }).click();
  await expect(title(page)).toHaveText(name, { timeout: 15_000 });
}

async function expectStart(
  page: Page,
  notebookName: string,
  discussion: string | null,
) {
  await expect(
    bar(page).getByRole("button", { name: notebookName, exact: true }),
  ).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
  await expect(title(page)).toHaveText(discussion ?? "No discussion selected", {
    timeout: 15_000,
  });
}

async function expectHeaderMatchesHeading(page: Page) {
  const h = (await header(page).boundingBox())!;
  const e = (await heading(page).boundingBox())!;
  const t = (await topBar(page).boundingBox())!;
  // The same height as the Explorer heading.
  expect(h.height).toBe(e.height);
  // The Top bar shares the Explorer heading's line: same top, same
  // height, so their lower edges meet in one line across the screen.
  expect(t.y).toBe(e.y);
  expect(t.height).toBe(e.height);
  // The header panel sits directly under the Top bar.
  expect(h.y).toBe(t.y + t.height);
  // The same colour, lower border and type as the Explorer heading.
  const look = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          background: s.backgroundColor,
          border: `${s.borderBottomWidth} ${s.borderBottomStyle} ${s.borderBottomColor}`,
        };
      });
  expect(await look("[data-discussion-header]")).toEqual(
    await look(".explorer-heading"),
  );
  const type = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          size: s.fontSize,
          weight: s.fontWeight,
          color: s.color,
        };
      });
  expect(await type("[data-discussion-title]")).toEqual(
    await type(".explorer-heading"),
  );
}

for (const scheme of ["light", "dark"] as const) {
  test(`5-D1: the right side's header panel is titled with the discussion's name (the quick question's in Quick questions), as tall and coloured as the Explorer heading (${scheme})`, async ({
    page,
    context,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const seeded = await seedSignedIn(context, {
      tag: `u31j-header-${scheme}`,
      discussionName: "Gabapentin function",
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForWorkspace(page);
    await expectPageTheme(page, scheme);
    await expect(title(page)).toHaveText("Gabapentin function", {
      timeout: 15_000,
    });
    await expect(header(page)).toContainText("Last activity");
    // The title is the name itself, with no word before it.
    await expect(header(page).getByRole("heading", { level: 2 })).toHaveText(
      "Gabapentin function",
    );
    await expectHeaderMatchesHeading(page);

    // In Quick questions, the quick question's name.
    await addQuickQuestion(seeded, "What is the usual starting dose?");
    await page.reload();
    await waitForWorkspace(page);
    await quickEntry(page).click();
    await openRow(page, "What is the usual starting dose?");
    await expectHeaderMatchesHeading(page);

    await seeded.admin.auth.admin.deleteUser(seeded.userId);
  });
}

test("12-D6: after a reload pact-web opens the own notebook selected last and its discussion, even when Quick questions was selected after it", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, {
    tag: "u31j-start",
    notebookName: "Alpha notebook",
    discussionName: "Alpha discussion",
  });
  await addNotebook(seeded, "Beta notebook", "Beta discussion");
  // The page makes Quick questions on its first load.
  await page.goto("/");
  await waitForWorkspace(page);
  await addQuickQuestion(seeded, "A quick question");
  await page.reload();
  await waitForWorkspace(page);
  // Nothing chosen yet: the newest own discussion's notebook (U31g-D8 as
  // built), not the quick question, which is newer still.
  await expectStart(page, "Beta notebook", "Beta discussion");

  await chooseNotebookInBar(page, "Alpha notebook");
  await openRow(page, "Alpha discussion");
  // Quick questions selected last, a quick question open.
  await quickEntry(page).click();
  await expect(quickEntry(page)).toHaveAttribute("aria-current", "true");
  await openRow(page, "A quick question");

  await page.reload();
  await waitForWorkspace(page);
  await expectStart(page, "Alpha notebook", "Alpha discussion");
  await expect(quickEntry(page)).not.toHaveAttribute("aria-current", "true");

  // A new tab of the same browser starts the same way.
  const other = await context.newPage();
  await other.goto("/");
  await waitForWorkspace(other);
  await expectStart(other, "Alpha notebook", "Alpha discussion");
  await other.close();

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("12-D6: with no own notebook chosen and no discussion in one, the newest own notebook opens, not Quick questions", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, {
    tag: "u31j-newest",
    notebookName: "Older notebook",
  });
  await seeded.admin.from("discussions").delete().eq("id", seeded.discussionId);
  await addNotebook(seeded, "Newest notebook");
  await page.goto("/");
  await waitForWorkspace(page);
  await addQuickQuestion(seeded, "A quick question");
  await page.reload();
  await waitForWorkspace(page);
  await expectStart(page, "Newest notebook", null);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("12-D6: with no own notebook at all, Quick questions opens", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31j-none" });
  await seeded.admin.from("notebooks").delete().eq("id", seeded.notebookId);
  await page.goto("/");
  await waitForWorkspace(page);
  await expect(quickEntry(page)).toHaveAttribute("aria-current", "true", {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("treeitem", { name: "Quick questions", exact: true }),
  ).toHaveCount(1);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

test("12-D7: in Quick questions the Composer's hint reads “Ask a quick question”; every other notebook keeps “Enter prompt”", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, { tag: "u31j-hint" });
  await page.goto("/");
  await waitForWorkspace(page);
  await expect(title(page)).toHaveText(seeded.discussionName, {
    timeout: 15_000,
  });
  await expect(placeholderOf(page)).toHaveAttribute(
    "data-placeholder",
    /^Enter prompt — (Cmd|Ctrl)\+V to paste image, (Cmd|Ctrl)\+Enter to send$/,
  );
  const usual = (await placeholderOf(page).getAttribute("data-placeholder"))!;
  const mod = usual.includes("Cmd+") ? "Cmd" : "Ctrl";

  await quickEntry(page).click();
  await page.locator("[data-new-quick-question]").click();
  await expect(title(page)).toHaveText("New quick question", {
    timeout: 15_000,
  });
  await expect(placeholderOf(page)).toHaveAttribute(
    "data-placeholder",
    `Ask a quick question — ${mod}+V to paste image, ${mod}+Enter to send`,
  );

  // Back in the own notebook: its usual hint again.
  await chooseNotebookInBar(page, seeded.notebookName);
  await openRow(page, seeded.discussionName);
  await expect(placeholderOf(page)).toHaveAttribute("data-placeholder", usual);

  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

// The report's screenshots: the full screen with the right-side header,
// the Explorer narrowed to the Notebook bar, and the left side hidden.
for (const scheme of ["light", "dark"] as const) {
  test.describe(() => {
    test.use({ deviceScaleFactor: 2 });
    test(`prototype P10 on a ${scheme} device: the header panel, the Explorer narrowed to the Notebook bar, the left side hidden`, async ({
      page,
      context,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const seeded = await seedSignedIn(context, {
        tag: `u31j-shots-${scheme}`,
        notebookName: "Gabapentin",
        discussionName: "Gabapentin function",
      });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto("/");
      await waitForWorkspace(page);
      await expectPageTheme(page, scheme);
      await expect(title(page)).toHaveText("Gabapentin function", {
        timeout: 15_000,
      });
      await expect(header(page)).toContainText("Last activity");

      const folder = process.env.U31J_SHOTS;
      const shot = async (name: string) => {
        if (!folder) return;
        mkdirSync(folder, { recursive: true });
        await page.screenshot({
          path: path.join(folder, `p10-${name}-${scheme}.png`),
        });
      };
      await shot("header");

      const edge = page.getByRole("separator", {
        name: /Edge of the notebooks and Explorer/,
      });
      await edge.focus();
      await page.keyboard.press("Home");
      await expect
        .poll(
          async () =>
            (await page.locator("[data-explorer-unit]").boundingBox())!.width,
        )
        .toBe(112);
      await edge.blur();
      await shot("narrowed");

      await page
        .getByRole("button", { name: "Hide notebooks and Explorer" })
        .click();
      await expect(page.locator("[data-explorer-unit]")).toHaveAttribute(
        "data-explorer-unit",
        "collapsed",
      );
      await expect
        .poll(
          async () =>
            (await page.locator("[data-explorer-unit]").boundingBox())!.width,
        )
        .toBe(0);
      await shot("hidden");

      await seeded.admin.auth.admin.deleteUser(seeded.userId);
    });
  });
}
