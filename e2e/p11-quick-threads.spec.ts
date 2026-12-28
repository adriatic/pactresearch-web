import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { standInPort } from "./standInPorts";
import { replaceComposerText } from "./composerText";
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

// Task U31k (prototype P11): design part 12, 12-D9 to 12-D17. A quick
// question is a thread: follow-ups typed in it are sent with its earlier
// questions and answers, shown as indented rows under it in the Explorer
// (1); it is titled from its first answer; "New notebook from this" makes
// a notebook of it at once; and Quick questions never holds an empty one.
//
// The whole chain runs: page, /api/quick-questions, /api/execute and a
// local stand-in for the model on a port carried in the stored key, never
// a real LLM. The stand-in echoes what it received: "Answer to: <the
// prompt> (sent with N earlier messages)", and records each request. A
// title request (system TITLE_INSTRUCTION) is answered apart: with the
// thing the answer names when it names a Sulphur-crested Cockatoo,
// "Late-starting pianists" for the pianist question, else with the
// question's own words. U31K_SHOTS names a folder for the
// report's screenshots.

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
// The answer for a prompt starting "What is this object" waits this long,
// so the page can be seen before the first answer arrives.
const SLOW_MS = 2_500;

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

test.beforeAll(async ({}, workerInfo) => {
  const port = standInPort("p11-quick-threads", workerInfo);
  MOCK_KEY = `sk-ant-e2e-mock-${port}`;
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw) as Sent;
      const prompt = textOf(body.messages.at(-1)!.content);
      if (body.system === TITLE_INSTRUCTION) {
        titleRequests.push(prompt);
        const question = /^Question:\n([\s\S]*?)\n\nAnswer:/.exec(prompt);
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(
          sse(
            prompt.includes("Sulphur-crested Cockatoo")
              ? "Sulphur-crested Cockatoo."
              : prompt.includes("pianist")
                ? "Late-starting pianists"
                : question
                  ? question[1]
                  : "Untitled",
          ),
        );
        return;
      }
      sent.push(body);
      const slow = prompt.startsWith("What is this object");
      const answer = slow
        ? "This is a Sulphur-crested Cockatoo, a large white parrot with a yellow crest, found in Australia."
        : `Answer to: ${prompt} (sent with ${body.messages.length - 1} earlier messages)`;
      setTimeout(
        () => {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.end(sse(answer));
        },
        slow ? SLOW_MS : 0,
      );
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
const followUpRows = (page: Page) => page.locator("[data-follow-up-row]");
const followUpNames = (page: Page) => page.locator("[data-follow-up-name]");
const transcriptPrompts = (page: Page) =>
  page.locator("[data-transcript-entry]").evaluateAll((entries) =>
    entries.map((e) => {
      const text = (e as HTMLElement).innerText;
      const line = text.split("\n").find((l) => l.startsWith("Prompt:"));
      return (line ?? "").replace(/^Prompt:\s*/, "");
    }),
  );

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
  opts: { key?: boolean } = {},
): Promise<Seeded> {
  const seeded = await seedSignedIn(context, {
    tag: "p11-threads",
    notebookName: `Pianists E2E ${Date.now()}`,
  });
  await openSeededDiscussion(page, seeded);
  if (opts.key !== false) await saveKey(page);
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

// A quick question with its turns, written straight into the local
// database (the local stack's own service key, as every seed here); the
// turns a minute apart, so their order is certain. `turns` empty makes an
// empty quick question, as earlier prototypes left.
async function seedQuick(
  seeded: Seeded,
  name: string,
  turns: string[],
  minute: number,
  // Long answers, so the Transcript can scroll a later turn to its top.
  long = false,
): Promise<string> {
  const qq = await quickNotebookId(seeded);
  const at = (m: number) =>
    new Date(Date.UTC(2026, 11, 27, 9, m)).toISOString();
  const { data } = await seeded.admin
    .from("discussions")
    .insert({
      notebook_id: qq,
      user_id: seeded.userId,
      name,
      created_at: at(minute),
    })
    .select("id")
    .single();
  for (const [i, prompt] of turns.entries()) {
    await seeded.admin.from("responses").insert({
      discussion_id: data!.id,
      user_id: seeded.userId,
      prompt_text: prompt,
      response: long
        ? `Answer to: ${prompt}\n\n${"A paragraph of the answer.\n\n".repeat(30)}`
        : `Answer to: ${prompt}`,
      model: "m",
      resolved_model: "claude-e2e-mock",
      cell_type: "assistant",
      created_at: at(minute + i),
    });
  }
  return data!.id as string;
}

async function reloadInQuickQuestions(page: Page) {
  await page.reload();
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
  await quickEntry(page).click();
  await expect(quickEntry(page)).toHaveAttribute("aria-current", "true");
}

async function send(page: Page, prompt: string) {
  const calls = sent.length;
  await replaceComposerText(composer(page), prompt);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/execute"), {
      timeout: 30_000,
    }),
    runButton(page).click(),
  ]);
  await expect(page.getByText(`Answer to: ${prompt}`)).toBeVisible({
    timeout: 20_000,
  });
  expect(sent.length).toBe(calls + 1);
  return sent.at(-1)!;
}

const PIANIST =
  "Which renowned pianist learned to play piano at a relatively old age?";
const OLD_AGE = "By old age, I meant 50 or more";
const FORTY = "Is there someone who started at age 40 plus?";

test("12-D10 and 12-D11: a follow-up typed in a quick question is sent with its earlier questions and answers, in the same quick question", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context);
  await quickEntry(page).click();
  await page.locator("[data-new-quick-question]").click();
  await expect(title(page)).toHaveText("New quick question");

  const first = await send(page, PIANIST);
  expect(first.system).toBeUndefined();
  expect(first.messages).toHaveLength(1);
  await expect(row(page, "Late-starting pianists")).toHaveCount(1);
  // Empty and ready for the follow-up.
  await expect(composer(page)).toHaveText("");

  const second = await send(page, OLD_AGE);
  expect(second.messages.map((m) => [m.role, textOf(m.content)])).toEqual([
    ["user", PIANIST],
    ["assistant", `Answer to: ${PIANIST} (sent with 0 earlier messages)`],
    ["user", OLD_AGE],
  ]);
  const third = await send(page, FORTY);
  expect(third.messages).toHaveLength(5);
  expect(textOf(third.messages[2].content)).toBe(OLD_AGE);
  expect(textOf(third.messages[4].content)).toBe(FORTY);
  await expect(
    page.getByText(`Answer to: ${FORTY} (sent with 4 earlier messages)`),
  ).toBeVisible();

  // One conversation, in order, on the right; one quick question only.
  expect(await transcriptPrompts(page)).toEqual([PIANIST, OLD_AGE, FORTY]);
  const { data: rows } = await seeded.admin
    .from("discussions")
    .select("id")
    .eq("notebook_id", await quickNotebookId(seeded));
  expect(rows).toHaveLength(1);
  // No View bar, Context or Send line (12-D4 stands).
  await expect(page.locator("[data-view-bar-region]")).toHaveCount(0);
});

test("12-D17: each follow-up is an indented row under its quick question, folded and unfolded with ▶; a click on a follow-up shows it", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, { key: false });
  await seedQuick(
    seeded,
    "Sviatoslav Richter",
    [PIANIST, OLD_AGE, FORTY],
    0,
    true,
  );
  await seedQuick(seeded, "Gabapentin", ["What does gabapentin do?"], 10);
  await reloadInQuickQuestions(page);

  const richter = row(page, "Sviatoslav Richter");
  await expect(richter).toHaveAttribute("data-follow-ups", "2");
  // A quick question with no follow-ups has no ▶ and is no folder.
  await expect(row(page, "Gabapentin")).toHaveAttribute("data-follow-ups", "0");
  await expect(row(page, "Gabapentin")).not.toHaveAttribute("aria-expanded");

  // Opening it unfolds its follow-ups, in order, indented under it.
  await richter.click();
  await expect(title(page)).toHaveText("Sviatoslav Richter");
  await expect(richter).toHaveAttribute("aria-expanded", "true");
  await expect(followUpNames(page)).toHaveText([OLD_AGE, FORTY]);
  const nameX = async (l: ReturnType<Page["locator"]>) =>
    (await l.locator(".explorer-discussion-name").boundingBox())!.x;
  const parentX = await nameX(richter);
  for (const followUp of await followUpRows(page).all()) {
    expect(await nameX(followUp)).toBeGreaterThan(parentX + 10);
  }
  // The rows sit right under their quick question, before the next one.
  const names = await page
    .locator('[role="treeitem"] .explorer-discussion-name')
    .allTextContents();
  expect(names).toEqual(["Gabapentin", "Sviatoslav Richter", OLD_AGE, FORTY]);

  // A click on the row opens it and leaves it unfolded.
  await richter.click();
  await expect(richter).toHaveAttribute("aria-expanded", "true");
  // ▶ folds and unfolds.
  await richter.locator("[data-fold-toggle]").click();
  await expect(richter).toHaveAttribute("aria-expanded", "false");
  await expect(followUpRows(page)).toHaveCount(0);
  await expect(richter.locator("[data-fold-toggle]")).toHaveText("▶");
  await richter.locator("[data-fold-toggle]").click();
  await expect(followUpRows(page)).toHaveCount(2);
  await expect(richter.locator("[data-fold-toggle]")).toHaveText("▼");

  // A follow-up's row, from another quick question: opens its quick
  // question and shows that follow-up at the top of the Transcript.
  await row(page, "Gabapentin").click();
  await expect(title(page)).toHaveText("Gabapentin");
  // Opening another one leaves Richter's follow-ups as they were.
  await expect(followUpRows(page)).toHaveCount(2);
  await row(page, FORTY).click();
  await expect(title(page)).toHaveText("Sviatoslav Richter");
  const entry = page.locator("[data-transcript-entry]").nth(2);
  await expect(entry).toContainText(FORTY);
  await expect
    .poll(async () => {
      const box = await entry.boundingBox();
      const scroller = await page
        .locator("[data-transcript-scroll]")
        .filter({ has: entry })
        .boundingBox();
      return box && scroller ? Math.abs(box.y - scroller.y) : 999;
    })
    .toBeLessThan(4);
});

test("12-D16: a follow-up goes only to the open quick question, however old; opening another one makes it current", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context);
  const older = await seedQuick(seeded, "Older question", ["Old one?"], 0);
  const newer = await seedQuick(seeded, "Newer question", ["New one?"], 30);
  await reloadInQuickQuestions(page);

  await row(page, "Older question").click();
  await expect(title(page)).toHaveText("Older question");
  const toOlder = await send(page, "More about the old one?");
  expect(toOlder.messages.map((m) => textOf(m.content))).toEqual([
    "Old one?",
    "Answer to: Old one?",
    "More about the old one?",
  ]);

  await row(page, "Newer question").click();
  await expect(title(page)).toHaveText("Newer question");
  await expect(composer(page)).toHaveText("");
  const toNewer = await send(page, "More about the new one?");
  expect(toNewer.messages.map((m) => textOf(m.content))).toEqual([
    "New one?",
    "Answer to: New one?",
    "More about the new one?",
  ]);

  const turnsOf = async (id: string) =>
    (
      await seeded.admin
        .from("responses")
        .select("prompt_text")
        .eq("discussion_id", id)
        .order("created_at")
    ).data!.map((r) => r.prompt_text);
  expect(await turnsOf(older)).toEqual(["Old one?", "More about the old one?"]);
  expect(await turnsOf(newer)).toEqual(["New one?", "More about the new one?"]);
  // No "add to another quick question" anywhere: a follow-up row has no
  // menu, and a quick question's menu offers no such item.
  await expect(followUpRows(page).getByRole("button")).toHaveCount(0);
  await row(page, "Newer question")
    .getByRole("button", { name: "Actions for Newer question" })
    .click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
    NEW_NOTEBOOK_FROM_THIS,
    "Copy to notebook…",
    "Rename",
    "Export",
    "Delete discussion",
  ]);
  await page.keyboard.press("Escape");
});

test("12-D9: a quick question is “New quick question” until its first answer, then titled from the answer", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await quickEntry(page).click();
  await page.locator("[data-new-quick-question]").click();
  await expect(title(page)).toHaveText("New quick question");
  const question = "What is this object: a large white bird in the garden";
  await replaceComposerText(composer(page), question);
  const titles = titleRequests.length;
  await runButton(page).click();
  // While the answer is on its way: still "New quick question", and now
  // listed (its first question is sent).
  await expect(
    page.locator("header").getByRole("button", { name: "Running..." }),
  ).toBeVisible();
  await expect(title(page)).toHaveText("New quick question");
  await expect(row(page, "New quick question")).toHaveCount(1);
  await expect(
    page.getByText(/Sulphur-crested Cockatoo, a large white parrot/),
  ).toBeVisible({
    timeout: 20_000,
  });
  // Titled from the answer: the bird it names, not the question's words.
  await expect(title(page)).toHaveText("Sulphur-crested Cockatoo", {
    timeout: 15_000,
  });
  await expect(row(page, "Sulphur-crested Cockatoo")).toHaveCount(1);
  expect(titleRequests.length).toBe(titles + 1);
  expect(titleRequests.at(-1)).toContain(question);
  expect(titleRequests.at(-1)).toContain("This is a Sulphur-crested Cockatoo");

  // A follow-up does not rename it, and asks for no second title.
  await send(page, "Where does it live?");
  await expect(title(page)).toHaveText("Sulphur-crested Cockatoo");
  await page.waitForTimeout(500);
  expect(titleRequests.length).toBe(titles + 1);
});

test("12-D9: a title that arrives after another quick question was opened names its own quick question, not the open one's header", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context);
  await seedQuick(seeded, "Older question", ["Old one?"], 0);
  await reloadInQuickQuestions(page);
  // The title answer is held back 2 seconds.
  await page.route("**/api/quick-questions", async (route) => {
    const body = route.request().postData() ?? "";
    if (route.request().method() === "POST" && body.includes('"name"'))
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    await route.continue();
  });
  await page.locator("[data-new-quick-question]").click();
  await expect(title(page)).toHaveText("New quick question");
  const question = "Is gabapentin safe for older people?";
  await send(page, question);
  // Another quick question opened before the title is back.
  await row(page, "Older question").click();
  await expect(title(page)).toHaveText("Older question");
  await page.waitForTimeout(3_000);
  await expect(title(page)).toHaveText("Older question");
  await expect(row(page, question)).toHaveCount(1);
});

test("12-D12 and 12-D13: New notebook from this makes a notebook at once, named after the quick question, Personal Research, no system prompt, with the whole thread, opened and ready to continue", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context);
  const quickId = await seedQuick(
    seeded,
    "Sviatoslav Richter",
    [PIANIST, OLD_AGE, FORTY],
    0,
  );
  await reloadInQuickQuestions(page);
  // The own discussion (no answers) open first, long enough for its View
  // bar plan ("no earlier answers") to arrive.
  await bar(page)
    .getByRole("button", { name: seeded.notebookName, exact: true })
    .click();
  await row(page, seeded.discussionName).click();
  await expect(title(page)).toHaveText(seeded.discussionName);
  await expect(
    page.getByText("Next Run sends no earlier answers"),
  ).toBeVisible();
  await page.waitForTimeout(1_500);
  await quickEntry(page).click();
  await expect(row(page, "Sviatoslav Richter")).toHaveCount(1);
  // The View bar's plan is now held back 4 seconds, so its line must
  // count the copied thread from the loaded history, not show the last
  // discussion's numbers meanwhile.
  await page.route("**/api/history-plan", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    await route.continue().catch(() => {});
  });
  await row(page, "Sviatoslav Richter")
    .getByRole("button", { name: "Actions for Sviatoslav Richter" })
    .click();
  await page.getByRole("menuitem", { name: NEW_NOTEBOOK_FROM_THIS }).click();

  // No dialog: the new notebook is open, its first discussion with it.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const book = bar(page).getByRole("button", {
    name: "Sviatoslav Richter",
    exact: true,
  });
  await expect(book).toHaveAttribute("aria-current", "true", {
    timeout: 15_000,
  });
  await expect(title(page)).toHaveText("Sviatoslav Richter");
  await expect(
    page.getByText("Next Run sends all 3 earlier answers"),
  ).toBeVisible({ timeout: 2_000 });
  await expect(
    page.getByRole("treeitem", { name: "Sviatoslav Richter", exact: true }),
  ).toHaveCount(2); // the notebook's row and its discussion's row
  expect(await transcriptPrompts(page)).toEqual([PIANIST, OLD_AGE, FORTY]);
  await expect(page.locator("[data-from-quick-questions]")).toHaveCount(3);
  // An ordinary notebook: Settings, the View bar.
  await expect(page.locator("[data-view-bar-region]")).toHaveCount(1);
  await expect(
    page.locator("header").getByRole("button", { name: "Settings" }),
  ).toBeEnabled();

  const { data: made } = await seeded.admin
    .from("notebooks")
    .select("id, name, category, system_prompt, is_system")
    .eq("user_id", seeded.userId)
    .eq("name", "Sviatoslav Richter")
    .single();
  expect(made).toMatchObject({
    category: "Personal Research",
    system_prompt: null,
    is_system: false,
  });

  // Ready to continue: the next prompt there is sent with the thread.
  await expect(composer(page)).toBeFocused();
  const next = await send(page, "Who taught him?");
  expect(next.messages.map((m) => m.role)).toEqual([
    "user",
    "assistant",
    "user",
    "assistant",
    "user",
    "assistant",
    "user",
  ]);

  // The quick question stays in Quick questions, unchanged.
  const { data: still } = await seeded.admin
    .from("responses")
    .select("id")
    .eq("discussion_id", quickId);
  expect(still).toHaveLength(3);
  await quickEntry(page).click();
  await expect(row(page, "Sviatoslav Richter")).toHaveCount(1);
});

test("12-D2: Copy to notebook still copies, now the whole thread, and the quick question stays", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, { key: false });
  await seedQuick(seeded, "Sviatoslav Richter", [PIANIST, OLD_AGE], 0);
  await reloadInQuickQuestions(page);
  await row(page, "Sviatoslav Richter")
    .getByRole("button", { name: "Actions for Sviatoslav Richter" })
    .click();
  await page.getByRole("menuitem", { name: "Copy to notebook…" }).click();
  const dialog = page.getByRole("dialog", { name: "Copy to notebook" });
  await expect(
    dialog.getByRole("radio", { name: seeded.notebookName }),
  ).toBeChecked();
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(dialog.locator("[data-copy-done]")).toContainText(
    seeded.notebookName,
  );
  await dialog.getByRole("button", { name: "Open the copy" }).click();
  await expect(title(page)).toHaveText("Sviatoslav Richter");
  expect(await transcriptPrompts(page)).toEqual([PIANIST, OLD_AGE]);
  await expect(page.locator("[data-from-quick-questions]")).toHaveCount(2);
  await quickEntry(page).click();
  await expect(row(page, "Sviatoslav Richter")).toHaveCount(1);
});

test("12-D15: Quick questions holds no empty quick question: + New quick question alone adds none, one left unsent is removed, and empty ones already there are removed when Quick questions opens", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, { key: false });
  const qq = await quickNotebookId(seeded);
  // Two empty ones, as P10 left on Nik's Preview account, and one answered.
  await seedQuick(seeded, "New quick question", [], 0);
  await seedQuick(seeded, "New quick question (2)", [], 5);
  await seedQuick(seeded, "Answered one", ["Kept?"], 10);
  const namesInDb = async () =>
    (
      await seeded.admin
        .from("discussions")
        .select("name")
        .eq("notebook_id", qq)
        .order("created_at")
    ).data!.map((d) => d.name);
  expect(await namesInDb()).toEqual([
    "New quick question",
    "New quick question (2)",
    "Answered one",
  ]);

  await reloadInQuickQuestions(page);
  await expect.poll(namesInDb).toEqual(["Answered one"]);
  await expect(
    page.locator('[role="treeitem"] .explorer-discussion-name'),
  ).toHaveText(["Answered one"]);

  // + New quick question: an empty Composer, no new row.
  await page.locator("[data-new-quick-question]").click();
  await expect(title(page)).toHaveText("New quick question");
  await expect(composer(page)).toBeFocused();
  await page.keyboard.type("Typed but never sent");
  await page.waitForTimeout(500);
  await expect(
    page.locator('[role="treeitem"] .explorer-discussion-name'),
  ).toHaveText(["Answered one"]);
  // Leaving it unsent leaves nothing.
  await row(page, "Answered one").click();
  await expect(title(page)).toHaveText("Answered one");
  await expect.poll(namesInDb).toEqual(["Answered one"]);
  await expect(
    page.locator('[role="treeitem"] .explorer-discussion-name'),
  ).toHaveText(["Answered one"]);
});

for (const scheme of ["light", "dark"] as const) {
  test(`${scheme}: screenshots of a quick question with two follow-ups and of the notebook New notebook from this made`, async ({
    page,
    context,
  }) => {
    test.skip(
      test.info().project.name !== "chromium" || !process.env.U31K_SHOTS,
      "screenshots for the report, local build only",
    );
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: scheme });
    const seeded = await seed(page, context);
    await expectPageTheme(page, scheme);
    await quickEntry(page).click();
    await page.locator("[data-new-quick-question]").click();
    await send(page, PIANIST);
    await send(page, OLD_AGE);
    await send(page, FORTY);
    await expect(followUpRows(page)).toHaveCount(2);
    // The run fully over: Run back in the Top bar, no "Thinking…".
    await expect(runButton(page)).toBeVisible();
    await expect(page.getByText("Thinking…")).toHaveCount(0);
    await page.waitForTimeout(300);
    const folder = process.env.U31K_SHOTS!;
    mkdirSync(folder, { recursive: true });
    await page.screenshot({
      path: path.join(folder, `summary-task-U31k-thread-${scheme}.png`),
    });

    await row(page, "Late-starting pianists")
      .getByRole("button", { name: "Actions for Late-starting pianists" })
      .click();
    await page.getByRole("menuitem", { name: NEW_NOTEBOOK_FROM_THIS }).click();
    await expect(
      bar(page).getByRole("button", {
        name: "Late-starting pianists",
        exact: true,
      }),
    ).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
    await expect(page.locator("[data-from-quick-questions]")).toHaveCount(3);
    await page
      .locator("[data-transcript-scroll]")
      .filter({ has: page.locator("[data-transcript-entry]") })
      .evaluate((el) => {
        el.scrollTop = 0;
      });
    await page.waitForTimeout(300);
    await page.screenshot({
      path: path.join(folder, `summary-task-U31k-new-notebook-${scheme}.png`),
    });
    void seeded;
  });
}
