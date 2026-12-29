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

// Task U31l (prototype P12). Part numbers and decision codes are those of
// Claude.ai's design article "pact-web redesign":
//   - 3-D5: the blue highlight band sits on the open discussion's row in
//     the Explorer (1), in Quick questions on the open quick question's
//     row; the Notebook row (2) keeps only its name and status dot;
//   - 3-D6: answers copied in by New notebook from this or Copy to
//     notebook count in the notebook's and the discussion's run labels;
//   - U31k-D10 (b): the notebook New notebook from this makes opens with
//     an empty prompt box (7);
//   - 12-D6: the start after deleting the remembered notebook;
//   - the name line: pact-web never writes the title into an answer.
//
// No real LLM: a local stand-in answers on a port carried in the stored
// key. U31L_SHOTS names a folder for the report's screenshots.

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

let MOCK_KEY = "";
let server: Server;
type Sent = {
  system?: string;
  messages: { role: string; content: { text?: string }[] | string }[];
};
const sent: Sent[] = [];
const titleRequests: string[] = [];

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

const textOf = (content: Sent["messages"][number]["content"]) =>
  Array.isArray(content) ? content.map((b) => b.text ?? "").join("") : content;

// The answers start with their sentence, never with a bare name; the title
// request is answered with a name that appears in no answer as a line of
// its own.
const answerTo = (prompt: string) =>
  prompt.startsWith("Which renowned pianist")
    ? "One notable example is Arthur Rubinstein, who kept playing into his late eighties."
    : `Answer to: ${prompt}`;

test.beforeAll(async ({}, workerInfo) => {
  const port = standInPort("p12-name-line", workerInfo);
  MOCK_KEY = `sk-ant-e2e-mock-${port}`;
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw) as Sent;
      const prompt = textOf(body.messages.at(-1)!.content);
      res.writeHead(200, { "content-type": "text/event-stream" });
      if (body.system === TITLE_INSTRUCTION) {
        titleRequests.push(prompt);
        res.end(sse("Arthur Rubinstein"));
        return;
      }
      sent.push(body);
      res.end(sse(answerTo(prompt)));
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve),
  );
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const bar = (page: Page) => page.getByRole("navigation", { name: "Notebooks" });
const quickEntry = (page: Page) =>
  bar(page).locator('[data-built-in="quick-questions"]');
const title = (page: Page) => page.locator("[data-discussion-title]");
const runButton = (page: Page) =>
  page.getByRole("button", { name: "Run", exact: true });
const composer = (page: Page) => page.getByLabel("Prompt");
const row = (page: Page, name: string) =>
  page.getByRole("treeitem", { name, exact: true });
const notebookRow = (page: Page) => page.locator(".explorer-notebook-row");
const bandRows = (page: Page) => page.locator('[role="treeitem"][data-open]');
const notebookRunLabel = (page: Page) =>
  notebookRow(page).locator('[title^="Measured run time for this notebook"]');
const headerRunLabel = (page: Page) =>
  page.locator(".discussion-header-activity");

async function waitForWorkspace(page: Page) {
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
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

const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 28, 9, minute)).toISOString();

// A quick question with its answered turns, a minute apart, and the run
// time its runs took there.
async function seedQuick(
  seeded: Seeded,
  name: string,
  turns: string[],
  minute: number,
  totalTimeMs = 0,
): Promise<string> {
  const { data } = await seeded.admin
    .from("discussions")
    .insert({
      notebook_id: await quickNotebookId(seeded),
      user_id: seeded.userId,
      name,
      created_at: at(minute),
      total_time_ms: totalTimeMs,
    })
    .select("id")
    .single();
  for (const [i, prompt] of turns.entries()) {
    await seeded.admin.from("responses").insert({
      discussion_id: data!.id,
      user_id: seeded.userId,
      prompt_text: prompt,
      response: `Answer to: ${prompt}`,
      model: "m",
      resolved_model: "claude-e2e-mock",
      cell_type: "assistant",
      created_at: at(minute + i),
    });
  }
  return data!.id as string;
}

async function addDiscussion(seeded: Seeded, notebookId: string, name: string) {
  await seeded.admin
    .from("discussions")
    .insert({ notebook_id: notebookId, user_id: seeded.userId, name });
}

// The background the Notebook bar gives the current notebook's entry,
// which is var(--selected): the colour of the highlight band.
const bandColour = (page: Page) =>
  page
    .locator('.notebook-bar-entry[data-selected="true"]')
    .evaluate((el) => getComputedStyle(el).backgroundColor);
const backgroundOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundColor);
const pageBackground = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--background)";
    document.body.appendChild(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  });

async function expectBandOn(page: Page, name: string) {
  await expect(bandRows(page)).toHaveCount(1, { timeout: 15_000 });
  await expect(bandRows(page)).toHaveAccessibleName(name);
  const band = await bandColour(page);
  await expect
    .poll(() => backgroundOf(page, '[role="treeitem"][data-open]'))
    .toBe(band);
  // The Notebook row (2): no band, only its opaque page background.
  expect(await backgroundOf(page, ".explorer-notebook-row")).toBe(
    await pageBackground(page),
  );
  expect(await backgroundOf(page, ".explorer-notebook-row")).not.toBe(band);
}

const PIANIST =
  "Which renowned pianist learned to play piano at a relatively old age?";
const OLD_AGE = "By old age, I meant 50 or more";
const FORTY = "Is there someone who started at age 40 plus?";

test("3-D5: the highlight band sits on the open discussion's row, not on the Notebook row, and moves with the open discussion", async ({
  page,
  context,
}) => {
  const seeded = await seed(
    page,
    context,
    "p12-band",
    "Gabapentin notebook",
    "Dosage",
  );
  await addDiscussion(seeded, seeded.notebookId, "Side effects");
  await page.reload();
  await waitForWorkspace(page);
  await chooseNotebookInBar(page, "Gabapentin notebook");
  await row(page, "Dosage").click();
  await expect(title(page)).toHaveText("Dosage");
  await expectBandOn(page, "Dosage");

  await row(page, "Side effects").click();
  await expect(title(page)).toHaveText("Side effects");
  await expectBandOn(page, "Side effects");
  // The Notebook row still marks the current notebook by its name and
  // status dot.
  await expect(notebookRow(page).locator("h3")).toHaveText(
    "Gabapentin notebook",
  );
  await expect(notebookRow(page).locator("[data-status-dot]")).toHaveCount(1);
});

test("3-D5: in Quick questions the band sits on the open quick question's row", async ({
  page,
  context,
}) => {
  const seeded = await seed(
    page,
    context,
    "p12-band-quick",
    "Pianists notebook",
    "Early starters",
  );
  await seedQuick(seeded, "Arthur Rubinstein", [PIANIST], 0);
  await seedQuick(seeded, "Clara Haskil", [OLD_AGE], 5);
  await page.reload();
  await waitForWorkspace(page);
  await quickEntry(page).click();
  await row(page, "Arthur Rubinstein").click();
  await expect(title(page)).toHaveText("Arthur Rubinstein");
  await expectBandOn(page, "Arthur Rubinstein");
  await row(page, "Clara Haskil").click();
  await expect(title(page)).toHaveText("Clara Haskil");
  await expectBandOn(page, "Clara Haskil");
});

test("3-D6 and U31k-D10 (b): after New notebook from this, the notebook and its discussion count the copied answers as runs, and the prompt box is empty", async ({
  page,
  context,
}) => {
  const seeded = await seed(
    page,
    context,
    "p12-runs",
    "Pianists notebook",
    "Early starters",
  );
  await seedQuick(
    seeded,
    "Arthur Rubinstein",
    [PIANIST, OLD_AGE, FORTY],
    0,
    12_000,
  );
  await page.reload();
  await waitForWorkspace(page);
  await quickEntry(page).click();
  await chooseRowAction(
    row(page, "Arthur Rubinstein"),
    "Arthur Rubinstein",
    NEW_NOTEBOOK_FROM_THIS,
  );
  await expect(
    bar(page).getByRole("button", { name: "Arthur Rubinstein", exact: true }),
  ).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
  await expect(title(page)).toHaveText("Arthur Rubinstein");
  await expect(page.locator("[data-from-quick-questions]")).toHaveCount(3);

  // U31k-D10 (b): empty, ready for the next prompt; not the last question.
  await expect(composer(page)).toBeFocused();
  await expect(composer(page)).toHaveText("");
  // 3-D6: the copied answers' time, not "No runs yet".
  await expect(notebookRunLabel(page)).toHaveText("12s", { timeout: 15_000 });
  await expect(headerRunLabel(page)).toContainText("12s", { timeout: 15_000 });
  await expect(page.getByText("No runs yet")).toHaveCount(0);

  // The same after a reload.
  await page.reload();
  await waitForWorkspace(page);
  await expect(title(page)).toHaveText("Arthur Rubinstein", {
    timeout: 15_000,
  });
  await expect(page.locator("[data-from-quick-questions]")).toHaveCount(3);
  await expect(composer(page)).toHaveText("");
  await expect(notebookRunLabel(page)).toHaveText("12s", { timeout: 15_000 });
  await expect(headerRunLabel(page)).toContainText("12s");
});

test("3-D6: answers copied by Copy to notebook count as runs, even when no run time was measured for them", async ({
  page,
  context,
}) => {
  const seeded = await seed(
    page,
    context,
    "p12-runs-copy",
    "Pianists notebook",
    "Early starters",
  );
  await seedQuick(seeded, "Clara Haskil", [OLD_AGE, FORTY], 0, 0);
  await page.reload();
  await waitForWorkspace(page);
  await chooseNotebookInBar(page, "Pianists notebook");
  await expect(notebookRunLabel(page)).toHaveText("No runs yet", {
    timeout: 15_000,
  });
  await quickEntry(page).click();
  await chooseRowAction(
    row(page, "Clara Haskil"),
    "Clara Haskil",
    "Copy to notebook…",
  );
  const dialog = page.getByRole("dialog", { name: "Copy to notebook" });
  await dialog.getByRole("radio", { name: "Pianists notebook" }).check();
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await dialog.getByRole("button", { name: "Open the copy" }).click();
  await expect(title(page)).toHaveText("Clara Haskil");
  await expect(composer(page)).toHaveText("");
  // Runs without a measured time: "Not measured", not "No runs yet".
  await expect(notebookRunLabel(page)).toHaveText("Not measured", {
    timeout: 15_000,
  });
  await expect(headerRunLabel(page)).toContainText("Not measured");
});

test("12-D6: after deleting the remembered notebook, pact-web starts with the notebook of the newest discussion outside Quick questions, not Quick questions nor the newest notebook", async ({
  page,
  context,
}) => {
  const seeded = await seedSignedIn(context, {
    tag: "p12-start",
    notebookName: "Remembered notebook",
    discussionName: "Remembered discussion",
  });
  const { admin, userId } = seeded;
  // "Kept notebook": older notebook, newest own discussion.
  // "Newest notebook": newest notebook, an older discussion.
  const { data: kept } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: "Kept notebook", created_at: at(1) })
    .select("id")
    .single();
  const { data: newest } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: "Newest notebook", created_at: at(50) })
    .select("id")
    .single();
  await admin.from("discussions").insert([
    {
      notebook_id: newest!.id,
      user_id: userId,
      name: "Older discussion",
      created_at: at(2),
    },
    {
      notebook_id: kept!.id,
      user_id: userId,
      name: "Newest discussion",
      created_at: at(40),
    },
  ]);
  await admin
    .from("discussions")
    .update({ created_at: at(0) })
    .eq("id", seeded.discussionId);
  await admin
    .from("notebooks")
    .update({ created_at: at(0) })
    .eq("id", seeded.notebookId);
  await page.goto("/");
  await waitForWorkspace(page);
  // A quick question newer than every own discussion.
  await seedQuick(seeded, "A quick question", [PIANIST], 55);

  // Remembered: the notebook chosen last and its open discussion.
  await chooseNotebookInBar(page, "Remembered notebook");
  await row(page, "Remembered discussion").click();
  await expect(title(page)).toHaveText("Remembered discussion");
  await page.reload();
  await waitForWorkspace(page);
  await expect(
    bar(page).getByRole("button", { name: "Remembered notebook", exact: true }),
  ).toHaveAttribute("aria-current", "true", { timeout: 15_000 });

  // Deleted from its own row's menu.
  await chooseRowAction(
    row(page, "Remembered notebook"),
    "Remembered notebook",
    "Delete notebook",
  );
  const dialog = page.getByRole("dialog", { name: "Delete notebook" });
  await dialog.getByRole("button", { name: "Delete notebook" }).click();
  await expect(
    bar(page).getByRole("button", { name: "Remembered notebook", exact: true }),
  ).toHaveCount(0, { timeout: 15_000 });
  // Right after the delete: the notebook of the newest own discussion is
  // current, with no discussion open (task 95's fresh start).
  await expect(
    bar(page).getByRole("button", { name: "Kept notebook", exact: true }),
  ).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
  await expect(title(page)).toHaveText("No discussion selected");
  await expect(quickEntry(page)).not.toHaveAttribute("aria-current", "true");

  for (const open of ["reload", "new tab"] as const) {
    const p = open === "reload" ? page : await context.newPage();
    if (open === "reload") await page.reload();
    else await p.goto("/");
    await waitForWorkspace(p);
    await expect(
      bar(p).getByRole("button", { name: "Kept notebook", exact: true }),
    ).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
    await expect(title(p)).toHaveText("Newest discussion", {
      timeout: 15_000,
    });
    await expect(quickEntry(p)).not.toHaveAttribute("aria-current", "true");
    if (open === "new tab") await p.close();
  }

  await admin.auth.admin.deleteUser(userId);
});

test("the name line: pact-web writes neither the title nor the title request's reply into an answer, and a follow-up asks for no title", async ({
  page,
  context,
}) => {
  const seeded = await seed(
    page,
    context,
    "p12-name-line",
    "Pianists notebook",
    "Early starters",
  );
  await saveKey(page);
  await quickEntry(page).click();
  await page.locator("[data-new-quick-question]").click();
  await expect(title(page)).toHaveText("New quick question");
  const titlesBefore = titleRequests.length;

  await replaceComposerText(composer(page), PIANIST);
  await runButton(page).click();
  await expect(page.getByText(answerTo(PIANIST))).toBeVisible({
    timeout: 20_000,
  });
  await expect(title(page)).toHaveText("Arthur Rubinstein", {
    timeout: 15_000,
  });
  expect(titleRequests.length).toBe(titlesBefore + 1);

  await replaceComposerText(composer(page), OLD_AGE);
  await runButton(page).click();
  await expect(page.getByText(answerTo(OLD_AGE))).toBeVisible({
    timeout: 20_000,
  });
  // A follow-up asks for no title.
  await page.waitForTimeout(1_000);
  expect(titleRequests.length).toBe(titlesBefore + 1);
  // The follow-up's history holds the first answer exactly as streamed.
  expect(textOf(sent.at(-1)!.messages[1].content)).toBe(answerTo(PIANIST));

  // Stored exactly as the model streamed them.
  const { data: question } = await seeded.admin
    .from("discussions")
    .select("id")
    .eq("user_id", seeded.userId)
    .eq("name", "Arthur Rubinstein")
    .single();
  const { data: stored } = await seeded.admin
    .from("responses")
    .select("response")
    .eq("discussion_id", question!.id)
    .order("created_at");
  expect(stored!.map((r) => r.response)).toEqual([
    answerTo(PIANIST),
    answerTo(OLD_AGE),
  ]);

  // On screen each answer begins with its own first sentence: no line
  // holding the title above it.
  const firstLines = await page
    .locator("[data-transcript-entry]")
    .evaluateAll((entries) =>
      entries.map((e) => {
        const lines = (e as HTMLElement).innerText
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean);
        const after = lines.findIndex((l) => l.startsWith("Response"));
        return lines[after + 1];
      }),
    );
  expect(firstLines).toEqual([answerTo(PIANIST), answerTo(OLD_AGE)]);
});

for (const scheme of ["light", "dark"] as const) {
  test(`${scheme}: screenshots of a notebook and of Quick questions with the band on the open row`, async ({
    page,
    context,
  }) => {
    test.skip(
      test.info().project.name !== "chromium" || !process.env.U31L_SHOTS,
      "screenshots for the report, local build only",
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: scheme });
    const seeded = await seed(
      page,
      context,
      "p12-shots",
      "Pianists notebook",
      "Early starters",
    );
    await expectPageTheme(page, scheme);
    await addDiscussion(seeded, seeded.notebookId, "Late starters");
    await addDiscussion(seeded, seeded.notebookId, "Teachers");
    await seedQuick(seeded, "Arthur Rubinstein", [PIANIST, OLD_AGE], 0, 9_000);
    await seedQuick(seeded, "Clara Haskil", [FORTY], 10, 4_000);
    await page.reload();
    await waitForWorkspace(page);
    await chooseNotebookInBar(page, "Pianists notebook");
    await row(page, "Late starters").click();
    await expect(title(page)).toHaveText("Late starters");
    await expectBandOn(page, "Late starters");
    await page.waitForTimeout(500);
    const folder = process.env.U31L_SHOTS!;
    mkdirSync(folder, { recursive: true });
    await page.screenshot({
      path: path.join(folder, `summary-task-U31l-notebook-${scheme}.png`),
    });

    await quickEntry(page).click();
    await row(page, "Arthur Rubinstein").click();
    await expect(title(page)).toHaveText("Arthur Rubinstein");
    await expectBandOn(page, "Arthur Rubinstein");
    await page.waitForTimeout(500);
    await page.screenshot({
      path: path.join(folder, `summary-task-U31l-quick-${scheme}.png`),
    });
  });
}
