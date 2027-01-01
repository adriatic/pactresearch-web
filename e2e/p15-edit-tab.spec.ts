import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  expectPageTheme,
  openSeededDiscussion,
  seedSignedIn,
  type Seeded,
} from "./themeHelpers";
import { openAbout } from "./topBarHelpers";
import { CONFIRM_QUESTION } from "@/lib/runEdits";

// Task U31o (prototype P15): design 11.9, the Edit tab (11-D14 to
// 11-D17, 11-Q1 to 11-Q3), and 1.2-D3, the prototype's name in About and
// in the version line.
//
// No model is called: the runs are written straight into the local
// database (the local stack's own service key, as every seed here), one
// a minute, each with its timing row 20 seconds later. Their times add up
// to the discussion's stored total, 1m 44s. U31O_SHOTS names a folder for
// the report's screenshots.

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

const PROMPTS = [
  "Who taught Arthur Rubinstein the piano?",
  "When did he first play in New York?",
  "Which recordings did he make after age 70?",
];
const RUN_MS = [60_000, 30_000, 14_000];
const at = (minute: number, second = 0) =>
  new Date(Date.UTC(2026, 11, 30, 9, minute, second)).toISOString();

async function addRuns(
  seeded: Seeded,
  discussionId: string,
  prompts: string[],
  opts: { firstMinute?: number; withTimings?: boolean; cellType?: string } = {},
) {
  const ids: string[] = [];
  const first = opts.firstMinute ?? 1;
  for (const [i, prompt] of prompts.entries()) {
    const { data } = await seeded.admin
      .from("responses")
      .insert({
        discussion_id: discussionId,
        user_id: seeded.userId,
        prompt_text: prompt,
        response: `The answer to: ${prompt}`,
        model: "claude",
        resolved_model: "claude-e2e-mock",
        cell_type: opts.cellType ?? "assistant",
        created_at: at(first + i),
      })
      .select("id")
      .single();
    ids.push(data!.id as string);
    if (opts.withTimings !== false) {
      await seeded.admin.from("execution_timings").insert({
        user_id: seeded.userId,
        discussion_id: discussionId,
        total_ms: RUN_MS[i],
        created_at: at(first + i, 20),
      });
    }
  }
  return ids;
}

// A crash in the page (Next's "This page couldn't load") is written to
// the test's output, so a failure names its cause.
const pageErrors: string[] = [];

async function seed(page: Page, context: BrowserContext, tag: string) {
  page.on("pageerror", (error) => {
    pageErrors.push(`${error.name}: ${error.message}\n${error.stack ?? ""}`);
    console.log(
      `[page error] ${error.name}: ${error.message}\n${error.stack ?? ""}`,
    );
  });
  const seeded = await seedSignedIn(context, {
    tag,
    notebookName: `Pianists E2E ${Date.now()}`,
    discussionName: "Arthur Rubinstein",
    totalTimeMs: RUN_MS.reduce((a, b) => a + b, 0),
  });
  const runIds = await addRuns(seeded, seeded.discussionId, PROMPTS);
  await openSeededDiscussion(page, seeded);
  await expect(transcript(page)).toHaveCount(3, { timeout: 15_000 });
  return { seeded, runIds };
}

const editTab = (page: Page) => page.getByRole("tab", { name: "Edit" });
const contextTab = (page: Page) => page.getByRole("tab", { name: "Context" });
const editPanel = (page: Page) => page.locator("[data-edit-panel]");
const editLines = (page: Page) => editPanel(page).locator("[data-edit-run]");
const confirm = (page: Page) =>
  page.getByRole("dialog", { name: "Delete run" });
const transcript = (page: Page) => page.locator("[data-transcript-entry]");
const undoButton = (page: Page) =>
  editPanel(page).getByRole("button", { name: "Undo", exact: true });
const redoButton = (page: Page) =>
  editPanel(page).getByRole("button", { name: "Redo", exact: true });
const headerTotal = (page: Page) =>
  page.locator("[data-discussion-header] .discussion-header-activity");
const notebookRow = (page: Page) => page.locator(".explorer-notebook-row");

async function openEdit(page: Page) {
  await editTab(page).click();
  await expect(editPanel(page)).toBeVisible();
}

async function lineTexts(page: Page) {
  return editLines(page).evaluateAll((rows) =>
    rows.map((r) => {
      const number = r.querySelector(".context-row-number")?.textContent;
      const prompt = r.querySelector(".context-row-prompt")?.textContent;
      return `${number} ${prompt}`;
    }),
  );
}

async function deleteRun(page: Page, number: number) {
  await page.getByRole("button", { name: `Delete run ${number}` }).click();
  await confirm(page)
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(confirm(page)).toHaveCount(0);
}

async function storedPrompts(seeded: Seeded, discussionId: string) {
  const { data } = await seeded.admin
    .from("responses")
    .select("prompt_text")
    .eq("discussion_id", discussionId)
    .order("created_at");
  return (data ?? []).map((r) => r.prompt_text as string);
}

test("11-D14: an Edit tab next to Context lists the same runs, one line each (number, prompt, time), with its own Delete button", async ({
  page,
  context,
}) => {
  await seed(page, context, "p15-list");
  const tabs = page.getByRole("tablist", { name: "Views" }).getByRole("tab");
  await expect(tabs).toHaveText(["Context", "Edit"]);
  // One Tab stop for the tab row; Right and Left move between the tabs.
  await contextTab(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(editTab(page)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(contextTab(page)).toBeFocused();
  await openEdit(page);
  await expect(editTab(page)).toHaveAttribute("aria-selected", "true");
  await expect(contextTab(page)).toHaveAttribute("aria-selected", "false");
  expect(await lineTexts(page)).toEqual(PROMPTS.map((p, i) => `${i + 1} ${p}`));
  await expect(editLines(page).locator("time")).toHaveCount(3);
  await expect(
    editLines(page).getByRole("button", { name: /^Delete run / }),
  ).toHaveCount(3);
  // The same alternating rows as Context (11-D10).
  const backgrounds = await editLines(page).evaluateAll((rows) =>
    rows.map((r) => getComputedStyle(r).backgroundColor),
  );
  expect(backgrounds[0]).not.toBe(backgrounds[1]);
  expect(backgrounds[0]).toBe(backgrounds[2]);
  // Context and Edit are not open together.
  await contextTab(page).click();
  await expect(page.locator("[data-context-panel]")).toBeVisible();
  await expect(editPanel(page)).toHaveCount(0);
});

test("11-D15: the first Delete shows the run and asks; Cancel deletes nothing; only the second Delete deletes", async ({
  page,
  context,
}) => {
  const { seeded } = await seed(page, context, "p15-confirm");
  await openEdit(page);
  await page.getByRole("button", { name: "Delete run 2" }).click();
  const dialog = confirm(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-edit-confirm-number]")).toHaveText("2");
  await expect(dialog.locator("[data-edit-confirm-prompt]")).toHaveText(
    PROMPTS[1],
  );
  const shownTime = await dialog.locator("time").getAttribute("datetime");
  expect(Date.parse(shownTime!)).toBe(Date.parse(at(2)));
  await expect(dialog.getByText(CONFIRM_QUESTION)).toBeVisible();
  expect(CONFIRM_QUESTION).toBe("Are you sure you want to delete it?");
  // Nothing is deleted by the first click.
  expect(await storedPrompts(seeded, seeded.discussionId)).toEqual(PROMPTS);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await storedPrompts(seeded, seeded.discussionId)).toEqual(PROMPTS);
  await expect(editLines(page)).toHaveCount(3);
  await expect(undoButton(page)).toBeDisabled();

  // Escape cancels as well.
  await page.getByRole("button", { name: "Delete run 2" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  expect(await storedPrompts(seeded, seeded.discussionId)).toEqual(PROMPTS);

  await deleteRun(page, 2);
  await expect
    .poll(() => storedPrompts(seeded, seeded.discussionId))
    .toEqual([PROMPTS[0], PROMPTS[2]]);
});

test("11-Q1: a deleted run leaves the discussion, the Transcript and the Context list, the later lines are numbered again, and the totals follow", async ({
  page,
  context,
}) => {
  const { seeded } = await seed(page, context, "p15-delete");
  await expect(headerTotal(page)).toContainText("1m 44s", { timeout: 15_000 });
  await expect(notebookRow(page)).toContainText("1m 44s");
  await expect(page.locator("[data-context-next]")).toHaveText(
    "Next Run sends all 3 earlier answers",
    { timeout: 15_000 },
  );

  await openEdit(page);
  await deleteRun(page, 2);
  expect(await lineTexts(page)).toEqual([`1 ${PROMPTS[0]}`, `2 ${PROMPTS[2]}`]);
  await expect(transcript(page)).toHaveCount(2);
  await expect(page.getByText(`The answer to: ${PROMPTS[1]}`)).toHaveCount(0);
  await expect(page.getByText(`The answer to: ${PROMPTS[2]}`)).toBeVisible();
  // The run's own 30 s leave both totals; the Send line counts two.
  await expect(headerTotal(page)).toContainText("1m 14s", { timeout: 15_000 });
  await expect(notebookRow(page)).toContainText("1m 14s", { timeout: 15_000 });
  await expect(page.locator("[data-context-next]")).toHaveText(
    "Next Run sends all 2 earlier answers",
    { timeout: 15_000 },
  );
  await contextTab(page).click();
  const contextLines = page.locator("[data-context-turn]");
  await expect(contextLines).toHaveCount(2);
  await expect(contextLines.nth(1)).toHaveAttribute("data-context-turn", "2");
  await expect(contextLines.nth(1).locator(".context-row-prompt")).toHaveText(
    PROMPTS[2],
  );
  // A reload shows the same: it is gone from the database too.
  await openSeededDiscussion(page, seeded);
  await expect(transcript(page)).toHaveCount(2, { timeout: 15_000 });
  await expect(headerTotal(page)).toContainText("1m 14s", { timeout: 15_000 });

  // With every run deleted: "No runs yet" (the timing rows stay).
  await openEdit(page);
  await deleteRun(page, 1);
  await deleteRun(page, 1);
  await expect(editPanel(page).getByText("No runs to edit.")).toBeVisible();
  await expect(transcript(page)).toHaveCount(0);
  await expect(headerTotal(page)).toContainText("No runs yet", {
    timeout: 15_000,
  });
  await expect(notebookRow(page)).toContainText("No runs yet", {
    timeout: 15_000,
  });
});

test("11-D16: Undo and Redo go back and forth in order, several steps deep, by the buttons and by Cmd-Z and Shift-Cmd-Z", async ({
  page,
  context,
}) => {
  const { seeded } = await seed(page, context, "p15-undo");
  await openEdit(page);
  await expect(undoButton(page)).toBeDisabled();
  await expect(redoButton(page)).toBeDisabled();
  // Delete run 3, then run 1, then (what is now) run 1.
  await deleteRun(page, 3);
  await deleteRun(page, 1);
  await deleteRun(page, 1);
  await expect(editLines(page)).toHaveCount(0);
  await expect
    .poll(() => storedPrompts(seeded, seeded.discussionId))
    .toEqual([]);

  // Undo by the button: the last deleted comes back first, in its place.
  await undoButton(page).click();
  await expect.poll(() => lineTexts(page)).toEqual([`1 ${PROMPTS[1]}`]);
  // Undo by Cmd-Z while the keyboard is in the Edit view.
  await undoButton(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(() => lineTexts(page))
    .toEqual([`1 ${PROMPTS[0]}`, `2 ${PROMPTS[1]}`]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect
    .poll(() => lineTexts(page))
    .toEqual(PROMPTS.map((p, i) => `${i + 1} ${p}`));
  await expect(undoButton(page)).toBeDisabled();
  await expect(transcript(page)).toHaveCount(3);
  // Back as it was: the same rows, ids, times and totals.
  await expect
    .poll(() => storedPrompts(seeded, seeded.discussionId))
    .toEqual(PROMPTS);
  await expect(headerTotal(page)).toContainText("1m 44s", { timeout: 15_000 });

  // Redo by Shift-Cmd-Z, then by the button: the undone deletes again,
  // the last undone first (the third prompt, then the first).
  await redoButton(page).focus();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect
    .poll(() => lineTexts(page))
    .toEqual([`1 ${PROMPTS[0]}`, `2 ${PROMPTS[1]}`]);
  await redoButton(page).click();
  await expect.poll(() => lineTexts(page)).toEqual([`1 ${PROMPTS[1]}`]);
  await expect
    .poll(() => storedPrompts(seeded, seeded.discussionId))
    .toEqual([PROMPTS[1]]);
  // A new delete clears Redo.
  await deleteRun(page, 1);
  await expect(redoButton(page)).toBeDisabled();
  await expect(undoButton(page)).toBeEnabled();
});

test("11-Q2: a reload, or opening another discussion, ends Undo", async ({
  page,
  context,
}) => {
  const { seeded } = await seed(page, context, "p15-undo-ends");
  const { data: other } = await seeded.admin
    .from("discussions")
    .insert({
      notebook_id: seeded.notebookId,
      user_id: seeded.userId,
      name: "Vladimir Horowitz",
    })
    .select()
    .single();
  await addRuns(seeded, other!.id, ["Where was Horowitz born?"], {
    firstMinute: 10,
  });
  // The tree shows the new discussion after a reload.
  await openSeededDiscussion(page, seeded);
  await openEdit(page);
  await deleteRun(page, 1);
  await expect(undoButton(page)).toBeEnabled();

  // Another discussion, then back: nothing to undo.
  await page
    .getByRole("treeitem", { name: "Vladimir Horowitz", exact: true })
    .click();
  await expect(page.locator("[data-discussion-title]")).toHaveText(
    "Vladimir Horowitz",
  );
  await page
    .getByRole("treeitem", { name: "Arthur Rubinstein", exact: true })
    .click();
  await expect(page.locator("[data-discussion-title]")).toHaveText(
    "Arthur Rubinstein",
  );
  await expect(editPanel(page)).toBeVisible();
  await expect(editLines(page)).toHaveCount(2);
  await expect(undoButton(page)).toBeDisabled();

  // A reload: nothing to undo either.
  await deleteRun(page, 1);
  await expect(undoButton(page)).toBeEnabled();
  await openSeededDiscussion(page, seeded);
  await openEdit(page);
  await expect(editLines(page)).toHaveCount(1);
  await expect(undoButton(page)).toBeDisabled();
});

test("11-D6: while a Run is going the Edit tab is greyed and cannot be opened; an open Edit view does nothing", async ({
  page,
  context,
}) => {
  // The run lock the Explorer asks for every 3 s says another discussion
  // holds it: a Run is going (in another tab, as far as this tab knows).
  const lock: { discussionId: string | null } = { discussionId: null };
  await page.route("**/api/execution-locks", (route) =>
    route.fulfill({ json: { discussionId: lock.discussionId } }),
  );
  const { seeded } = await seed(page, context, "p15-locked");
  await openEdit(page);
  await expect(editPanel(page)).not.toHaveAttribute("data-run-locked", "true");

  lock.discussionId = seeded.discussionId;
  await expect(page.locator('[data-pact-status="running"]')).toHaveCount(1, {
    timeout: 10_000,
  });
  await expect(editPanel(page)).toHaveAttribute("data-run-locked", "true");
  await expect(editTab(page)).toBeDisabled();
  await expect(editTab(page)).toHaveAttribute(
    "title",
    "Wait until the Run ends",
  );
  const opacity = await editPanel(page).evaluate((el) =>
    Number(getComputedStyle(el).opacity),
  );
  expect(opacity).toBeLessThan(0.6);
  await page
    .getByRole("button", { name: "Delete run 1" })
    .click({ force: true, timeout: 2_000 })
    .catch(() => {});
  await expect(confirm(page)).toHaveCount(0);
  await expect(editLines(page)).toHaveCount(3);

  // Closed, it cannot be opened while the Run goes on.
  await contextTab(page).click();
  await editTab(page).click({ force: true });
  await expect(editPanel(page)).toHaveCount(0);

  lock.discussionId = null;
  await expect(page.locator('[data-pact-status="idle"]')).toHaveCount(1, {
    timeout: 10_000,
  });
  await expect(editTab(page)).toBeEnabled();
  await openEdit(page);
  await deleteRun(page, 1);
  await expect(editLines(page)).toHaveCount(2);
});

test("3-D6 with 11-Q1: a run copied into another discussion is a separate run there; deleting it in one leaves the other", async ({
  page,
  context,
}) => {
  const { seeded } = await seed(page, context, "p15-copy");
  const { data: other } = await seeded.admin
    .from("discussions")
    .insert({
      notebook_id: seeded.notebookId,
      user_id: seeded.userId,
      name: "Rubinstein copy",
    })
    .select()
    .single();
  await addRuns(seeded, other!.id, [PROMPTS[0]], {
    firstMinute: 20,
    withTimings: false,
    cellType: "from_quick_questions",
  });
  await openSeededDiscussion(page, seeded);
  await openEdit(page);
  await deleteRun(page, 1);
  await expect
    .poll(() => storedPrompts(seeded, seeded.discussionId))
    .toEqual([PROMPTS[1], PROMPTS[2]]);
  expect(await storedPrompts(seeded, other!.id)).toEqual([PROMPTS[0]]);
  await page
    .getByRole("treeitem", { name: "Rubinstein copy", exact: true })
    .click();
  await expect(page.locator("[data-discussion-title]")).toHaveText(
    "Rubinstein copy",
  );
  await expect(transcript(page)).toHaveCount(1);
  await expect(page.getByText(`The answer to: ${PROMPTS[0]}`)).toBeVisible();
});

test("1.2-D3: About pact-web and the version line name the prototype, P17.1", async ({
  page,
  context,
}) => {
  await seed(page, context, "p15-about");
  const about = await openAbout(page);
  await expect(about.locator("[data-build-label]")).toHaveText(
    /^Local.* · P17\.1$/,
  );
  await about.getByRole("button", { name: "Close" }).click();
  // The sign-in page keeps the version line (U31b-D1), the same way.
  const signedOut = await context.browser()!.newContext();
  const login = await signedOut.newPage();
  await login.goto("/login");
  await expect(login.locator("[data-build-label]")).toHaveText(
    /^Local.* · P17\.1$/,
  );
  await signedOut.close();
});

test("screenshots for the report: the Edit tab, the confirmation and About (light)", async ({
  page,
  context,
}) => {
  test.skip(
    test.info().project.name !== "chromium" || !process.env.U31O_SHOTS,
    "screenshots for the report, local build only",
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, context, "p15-shots");
  await expectPageTheme(page, "light");
  const folder = process.env.U31O_SHOTS!;
  mkdirSync(folder, { recursive: true });
  await openEdit(page);
  await page.waitForTimeout(400);
  await page.screenshot({
    path: path.join(folder, "summary-task-U31o-edit-tab.png"),
  });
  await page.getByRole("button", { name: "Delete run 2" }).click();
  await expect(confirm(page)).toBeVisible();
  await page.screenshot({
    path: path.join(folder, "summary-task-U31o-confirm.png"),
  });
  await confirm(page).getByRole("button", { name: "Cancel" }).click();
  const about = await openAbout(page);
  await expect(about.locator("[data-build-label]")).toBeVisible();
  await page.screenshot({
    path: path.join(folder, "summary-task-U31o-about.png"),
  });
});
