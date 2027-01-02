import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { standInPort } from "./standInPorts";
import { replaceComposerText } from "./composerText";
import { chooseNotebookInBar } from "./notebookBarHelpers";
import { chooseRowAction } from "./rowMenuActions";
import {
  expectPageTheme,
  openSeededDiscussion,
  seedSignedIn,
  type Seeded,
} from "./themeHelpers";
import {
  NEW_NOTEBOOK_FROM_THIS,
  TITLE_INSTRUCTION,
} from "@/lib/quickQuestions";
import { WAIT_FOR_RUN } from "@/lib/notebookBar";

// Task U31m (prototype P13). Part numbers and decision codes are those of
// Claude.ai's design article "pact-web redesign":
//   - 12-D18: a taken name is numbered from its plain name ("Arthur
//     Rubinstein (3)", never "Arthur Rubinstein (2) (2)");
//   - 2-D2: the running/idle dot is in the Run button in the Top bar (4),
//     not on the Notebook row (2);
//   - 2-D3: during a Run the other books in the Notebook bar (10) are
//     dimmed and cannot be chosen;
//   - U31l-D6 (a): Quick questions retried at the first load.
//
// No real LLM: a local stand-in answers on a port carried in the stored
// key, and holds each answer until the test releases it. U31M_SHOTS names
// a folder for the report's screenshots.

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

let MOCK_KEY = "";
let server: Server;
let release: () => void = () => {};
let held: Promise<void> = Promise.resolve();
function holdAnswers() {
  held = new Promise<void>((resolve) => (release = resolve));
}

function sse(text: string): string {
  const events = [
    {
      type: "message_start",
      message: {
        id: "msg_e2e",
        type: "message",
        role: "assistant",
        model: "claude-e2e-mock",
        content: [],
        usage: { input_tokens: 1, output_tokens: 0 },
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 5 },
    },
    { type: "message_stop" },
  ];
  return events
    .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    .join("");
}

type Sent = {
  system?: string;
  messages: { role: string; content: { text?: string }[] | string }[];
};
const textOf = (content: Sent["messages"][number]["content"]) =>
  Array.isArray(content) ? content.map((b) => b.text ?? "").join("") : content;

test.beforeAll(async ({}, workerInfo) => {
  const port = standInPort("p13-run-dot", workerInfo);
  MOCK_KEY = `sk-ant-e2e-mock-${port}`;
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      const body = JSON.parse(raw) as Sent;
      const prompt = textOf(body.messages.at(-1)!.content);
      if (body.system === TITLE_INSTRUCTION) {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(sse("A title"));
        return;
      }
      await held;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(sse(`Answer to: ${prompt}`));
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve),
  );
});

test.afterAll(async () => {
  release();
  await new Promise((resolve) => server.close(resolve));
});

const bar = (page: Page) => page.getByRole("navigation", { name: "Notebooks" });
const quickEntry = (page: Page) =>
  bar(page).locator('[data-built-in="quick-questions"]');
const book = (page: Page, name: string) =>
  bar(page).getByRole("button", { name, exact: true });
const title = (page: Page) => page.locator("[data-discussion-title]");
const topBar = (page: Page) => page.locator("header[data-switch-ms]");
const runButton = (page: Page) => topBar(page).locator(".top-bar-run");
const runDot = (page: Page) => runButton(page).locator("[data-status-dot]");
const composer = (page: Page) => page.getByLabel("Prompt");
const row = (page: Page, name: string) =>
  page.getByRole("treeitem", { name, exact: true });

async function waitForWorkspace(page: Page) {
  await topBar(page).waitFor({ timeout: 15_000 });
  await expect(quickEntry(page)).toHaveCount(1, { timeout: 15_000 });
}

async function saveKey(page: Page) {
  await page.locator("header").getByRole("button", { name: "Account" }).click();
  const account = page.getByRole("dialog", { name: "Account" });
  await account.getByRole("tab", { name: "Keys" }).click();
  await account.getByLabel("Anthropic API key:").fill(MOCK_KEY);
  await account.getByRole("button", { name: "Save" }).click();
  await expect(account.getByText("API key saved.")).toBeVisible();
  await account.getByRole("button", { name: "Close" }).click();
}

async function seed(
  page: Page,
  context: BrowserContext,
  tag: string,
  notebookName: string,
  discussionName: string,
): Promise<Seeded> {
  const seeded = await seedSignedIn(context, {
    tag,
    notebookName,
    discussionName,
  });
  await openSeededDiscussion(page, seeded);
  await expect(quickEntry(page)).toHaveCount(1, { timeout: 15_000 });
  return seeded;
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

async function seedQuick(seeded: Seeded, name: string, prompt: string) {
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
    prompt_text: prompt,
    response: `Answer to: ${prompt}`,
    model: "m",
    resolved_model: "claude-e2e-mock",
    cell_type: "assistant",
  });
}

async function addNotebook(seeded: Seeded, name: string) {
  const { data } = await seeded.admin
    .from("notebooks")
    .insert({ user_id: seeded.userId, name })
    .select("id")
    .single();
  return data!.id as string;
}

// A CSS colour variable as the browser resolves it, for comparing with a
// computed background.
const resolved = (page: Page, variable: string) =>
  page.evaluate((v) => {
    const probe = document.createElement("div");
    probe.style.background = `var(${v})`;
    document.body.appendChild(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  }, variable);
const backgroundOf = (page: Page, locator: ReturnType<Page["locator"]>) =>
  locator.evaluate((el) => getComputedStyle(el).backgroundColor);

async function startHeldRun(page: Page, prompt: string) {
  holdAnswers();
  await replaceComposerText(composer(page), prompt);
  await runButton(page).click();
  await expect(runButton(page)).toHaveText("Running…", { timeout: 10_000 });
}

async function endHeldRun(page: Page, prompt: string) {
  release();
  await expect(page.getByText(`Answer to: ${prompt}`)).toBeVisible({
    timeout: 20_000,
  });
  await expect(runButton(page)).toHaveText("Run", { timeout: 15_000 });
}

const PIANIST =
  "Which renowned pianist learned to play piano at a relatively old age?";

test("12-D18: Copy to notebook numbers a taken name from its plain name", async ({
  page,
  context,
}) => {
  const seeded = await seed(
    page,
    context,
    "p13-copy-number",
    "Pianists notebook",
    "Arthur Rubinstein",
  );
  await seeded.admin.from("discussions").insert({
    notebook_id: seeded.notebookId,
    user_id: seeded.userId,
    name: "Arthur Rubinstein (2)",
  });
  await seedQuick(seeded, "Arthur Rubinstein (2)", PIANIST);
  await page.reload();
  await waitForWorkspace(page);
  await quickEntry(page).click();
  await chooseRowAction(
    row(page, "Arthur Rubinstein (2)"),
    "Arthur Rubinstein (2)",
    "Copy to notebook…",
  );
  const dialog = page.getByRole("dialog", { name: "Copy to notebook" });
  await dialog.getByRole("radio", { name: "Pianists notebook" }).check();
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(dialog.locator("[data-copy-done]")).toContainText(
    "Arthur Rubinstein (3)",
  );
  await dialog.getByRole("button", { name: "Open the copy" }).click();
  await expect(title(page)).toHaveText("Arthur Rubinstein (3)");
  await expect(row(page, "Arthur Rubinstein (2) (2)")).toHaveCount(0);
});

test("12-D18: New notebook from this numbers a taken notebook name from its plain name", async ({
  page,
  context,
}) => {
  const seeded = await seed(
    page,
    context,
    "p13-notebook-number",
    "Arthur Rubinstein",
    "Late starters",
  );
  await addNotebook(seeded, "Arthur Rubinstein (2)");
  await seedQuick(seeded, "Arthur Rubinstein (2)", PIANIST);
  await page.reload();
  await waitForWorkspace(page);
  await quickEntry(page).click();
  await chooseRowAction(
    row(page, "Arthur Rubinstein (2)"),
    "Arthur Rubinstein (2)",
    NEW_NOTEBOOK_FROM_THIS,
  );
  await expect(book(page, "Arthur Rubinstein (3)")).toHaveAttribute(
    "aria-current",
    "true",
    { timeout: 15_000 },
  );
  await expect(book(page, "Arthur Rubinstein (2) (2)")).toHaveCount(0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`2-D2 (${scheme}): the Run button holds the dot, green and “Run” when idle, red and “Running…” during a Run; the Notebook row has none`, async ({
    page,
    context,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const seeded = await seed(
      page,
      context,
      `p13-dot-${scheme}`,
      "Pianists notebook",
      "Late starters",
    );
    await expectPageTheme(page, scheme);
    await saveKey(page);
    await expect(
      page.locator(".explorer-notebook-row [data-status-dot]"),
    ).toHaveCount(0);
    await expect(page.locator("[data-status-dot]")).toHaveCount(1);

    // Idle: a green dot before the word "Run".
    await expect(runButton(page)).toHaveText("Run");
    await expect(runDot(page)).toHaveAttribute("data-status-dot", "idle");
    expect(await backgroundOf(page, runDot(page))).toBe(
      await resolved(page, "--status-idle"),
    );
    const dotBox = (await runDot(page).boundingBox())!;
    const textX = await runButton(page).evaluate((button) => {
      const range = document.createRange();
      range.selectNodeContents(button.lastChild!);
      return range.getBoundingClientRect().x;
    });
    expect(dotBox.x + dotBox.width).toBeLessThanOrEqual(textX);
    await expect(page.getByRole("status")).toHaveAttribute(
      "aria-label",
      "Idle: no Run is going",
    );

    // Running: red, "Running…", not dimmed while it holds the button.
    await startHeldRun(page, "Name one late-starting pianist");
    await expect(runDot(page)).toHaveAttribute("data-status-dot", "running");
    await expect
      .poll(() => backgroundOf(page, runDot(page)))
      .toBe(await resolved(page, "--status-running"));
    await expect(runButton(page)).toBeDisabled();
    expect(
      await runButton(page).evaluate((b) => getComputedStyle(b).opacity),
    ).toBe("1");
    await expect(page.getByRole("status")).toHaveAttribute(
      "aria-label",
      "Running: a Run is going",
    );
    await expect(
      page.locator(".explorer-notebook-row [data-status-dot]"),
    ).toHaveCount(0);

    await endHeldRun(page, "Name one late-starting pianist");
    await expect(runDot(page)).toHaveAttribute("data-status-dot", "idle");
    await expect(page.getByRole("status")).toHaveAttribute(
      "aria-label",
      "Idle: no Run is going",
    );
    void seeded;
  });
}

test("2-D3: during a Run the other books are dimmed and cannot be chosen, with “Wait until the Run ends”; after the Run they can", async ({
  page,
  context,
}) => {
  const seeded = await seed(
    page,
    context,
    "p13-wait",
    "Pianists notebook",
    "Late starters",
  );
  await addNotebook(seeded, "Violinists notebook");
  await page.reload();
  await waitForWorkspace(page);
  await chooseNotebookInBar(page, "Pianists notebook");
  await row(page, "Late starters").click();
  await expect(title(page)).toHaveText("Late starters");
  await saveKey(page);

  await startHeldRun(page, "Name one late-starting pianist");
  for (const other of [book(page, "Violinists notebook"), quickEntry(page)]) {
    await expect(other).toHaveAttribute("aria-disabled", "true");
    await expect(other).toHaveAttribute("title", WAIT_FOR_RUN);
    await expect(other).toHaveAccessibleDescription(WAIT_FOR_RUN);
    expect(
      Number(await other.evaluate((b) => getComputedStyle(b).opacity)),
    ).toBeLessThan(0.6);
  }
  // The current book is not dimmed.
  await expect(book(page, "Pianists notebook")).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  // A click, and Enter from the keyboard, change nothing.
  await book(page, "Violinists notebook").click({ force: true });
  await quickEntry(page).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  await expect(book(page, "Pianists notebook")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(title(page)).toHaveText("Late starters");
  // New Notebook opens its dialog (Refine with AI works, task 98), but
  // Create notebook, which would open the new notebook, waits.
  await topBar(page).getByRole("button", { name: "New Notebook" }).click();
  const dialog = page.getByRole("dialog", { name: "New notebook" });
  await dialog.getByLabel("Name:").fill("Cellists notebook");
  const create = dialog.getByRole("button", { name: "Create notebook" });
  await expect(create).toBeDisabled();
  await expect(create).toHaveAccessibleDescription(
    `${WAIT_FOR_RUN} to create the notebook.`,
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await endHeldRun(page, "Name one late-starting pianist");
  await expect(book(page, "Violinists notebook")).not.toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await book(page, "Violinists notebook").click();
  await expect(book(page, "Violinists notebook")).toHaveAttribute(
    "aria-current",
    "true",
  );
});

test("U31l-D6 (a): when the first request that makes Quick questions fails, pact-web retries and the book appears without a reload", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, {
    tag: "p13-retry",
    notebookName: "Pianists notebook",
    discussionName: "Late starters",
  });
  let ensureCalls = 0;
  await page.route("**/api/quick-questions", async (route) => {
    const body = route.request().postData() ?? "";
    if (route.request().method() === "POST" && body.includes('"ensure"')) {
      ensureCalls++;
      if (ensureCalls === 1) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "failed once by the test" }),
        });
        return;
      }
    }
    await route.continue();
  });
  await page.goto("/");
  await topBar(page).waitFor({ timeout: 15_000 });
  await expect(quickEntry(page)).toHaveCount(1, { timeout: 15_000 });
  expect(ensureCalls).toBeGreaterThanOrEqual(2);
  const { data } = await seeded.admin
    .from("notebooks")
    .select("id")
    .eq("user_id", seeded.userId)
    .eq("is_system", true);
  expect(data).toHaveLength(1);
  await seeded.admin.auth.admin.deleteUser(seeded.userId);
});

for (const scheme of ["light", "dark"] as const) {
  test(`${scheme}: screenshots of the Run button idle and running, and of the books dimmed during a Run`, async ({
    page,
    context,
  }) => {
    test.skip(
      test.info().project.name !== "chromium" || !process.env.U31M_SHOTS,
      "screenshots for the report, local build only",
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: scheme });
    const seeded = await seed(
      page,
      context,
      "p13-shots",
      "Pianists notebook",
      "Late starters",
    );
    await expectPageTheme(page, scheme);
    await addNotebook(seeded, "Violinists notebook");
    await addNotebook(seeded, "Cellists notebook");
    await page.reload();
    await waitForWorkspace(page);
    await chooseNotebookInBar(page, "Pianists notebook");
    await row(page, "Late starters").click();
    await saveKey(page);
    await replaceComposerText(composer(page), "Name one late-starting pianist");
    await page.waitForTimeout(400);
    const folder = process.env.U31M_SHOTS!;
    mkdirSync(folder, { recursive: true });
    await page.screenshot({
      path: path.join(folder, `summary-task-U31m-idle-${scheme}.png`),
    });
    holdAnswers();
    await runButton(page).click();
    await expect(runButton(page)).toHaveText("Running…");
    await page.waitForTimeout(500);
    await page.screenshot({
      path: path.join(folder, `summary-task-U31m-running-${scheme}.png`),
    });
    await endHeldRun(page, "Name one late-starting pianist");
  });
}
