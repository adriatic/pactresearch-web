import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { standInPort } from "./standInPorts";
import { replaceComposerText } from "./composerText";
import {
  contrastSweep,
  expectPageTheme,
  MIN_CONTRAST,
  openSeededDiscussion,
  seedSignedIn,
  type Seeded,
} from "./themeHelpers";
import {
  BUILT_IN_NOT_DELETED,
  QUICK_QUESTION_ANSWERED,
} from "@/lib/quickQuestions";
import { openAnswerLineMenu } from "./answerLineMenuHelpers";

// Task U31g (prototype P7): design part 12, the built-in Quick questions
// notebook (12-D1 to 12-D4), and 3-D3, the smaller discussion names. The
// whole chain: page, /api/quick-questions, /api/execute and the model --
// a local stand-in on a port carried in the stored key, never a real LLM.
// The stand-in answers "Answer to: <the prompt>", and records what it was
// sent. U31H_SHOTS names a folder for the report's screenshots.

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

let MOCK_KEY = "";
let server: Server;
const sent: { system?: string; messages: unknown[] }[] = [];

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

test.beforeAll(async ({}, workerInfo) => {
  const port = standInPort("quick-questions", workerInfo);
  MOCK_KEY = `sk-ant-e2e-mock-${port}`;
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw) as {
        system?: string;
        messages: { role: string; content: { text?: string }[] | string }[];
      };
      sent.push(body);
      const last = body.messages.at(-1)!.content;
      const prompt = Array.isArray(last)
        ? last.map((b) => b.text ?? "").join("")
        : last;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(sse(`Answer to: ${prompt}`));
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
const header = (page: Page) =>
  page.getByRole("group", { name: "Active discussion" });
const runButton = (page: Page) =>
  page.getByRole("button", { name: "Run", exact: true });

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
  opts: { discussionName?: string; key?: boolean } = {},
): Promise<Seeded> {
  const seeded = await seedSignedIn(context, {
    tag: "quick-questions",
    notebookName: `Gabapentin E2E ${Date.now()}`,
    discussionName: opts.discussionName,
  });
  await openSeededDiscussion(page, seeded);
  if (opts.key !== false) await saveKey(page);
  await expect(quickEntry(page)).toHaveCount(1, { timeout: 15_000 });
  return seeded;
}

async function openQuickQuestions(page: Page) {
  await quickEntry(page).click();
  await expect(quickEntry(page)).toHaveAttribute("aria-current", "true");
  await expect(
    page.getByRole("treeitem", { name: "Quick questions", exact: true }),
  ).toHaveCount(1);
}

async function askQuick(page: Page, prompt: string) {
  await page.locator("[data-new-quick-question]").click();
  await expect(header(page)).toContainText("New quick question");
  await expect(page.getByLabel("Prompt")).toHaveText("");
  await replaceComposerText(page.getByLabel("Prompt"), prompt);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/execute"), {
      timeout: 30_000,
    }),
    runButton(page).click(),
  ]);
  await expect(page.getByText(`Answer to: ${prompt}`)).toBeVisible({
    timeout: 20_000,
  });
}

function discussionRow(page: Page, name: string) {
  return page.getByRole("treeitem", { name, exact: true });
}

test("3-D3: discussion names are a step smaller than the notebook's, bold when open, and a long one ends in … with the whole name on hover", async ({
  page,
  context,
}) => {
  const long =
    "Gabapentin function and its interaction with antidepressants in older patients";
  const seeded = await seed(page, context, {
    discussionName: long,
    key: false,
  });
  const notebookName = page
    .getByRole("treeitem", { name: seeded.notebookName, exact: true })
    .locator("h3");
  const name = discussionRow(page, long).locator("[data-discussion-name]");
  const size = (l: typeof name) =>
    l.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(await size(name)).toBeLessThan(await size(notebookName));
  // Open: bold, at the smaller size.
  expect(
    await name.evaluate((el) => Number(getComputedStyle(el).fontWeight)),
  ).toBeGreaterThanOrEqual(700);
  // Cut with "…" at the Explorer's width; the whole name on hover.
  const m = await name.evaluate((el) => ({
    overflow: getComputedStyle(el).textOverflow,
    cut: el.scrollWidth > el.clientWidth,
    oneLine: getComputedStyle(el).whiteSpace,
  }));
  expect(m).toEqual({ overflow: "ellipsis", cut: true, oneLine: "nowrap" });
  await expect(name).toHaveAttribute("title", long);
  await expect(name).toHaveText(long);
});

// Task U31h, 3-D4: in P7 (0.875) the open discussion's bold "Gabapentin"
// ended where the notebook's "Gabapentin" did. At about 0.8 the bold word
// is visibly narrower: measured on the rendered text, not the CSS.
test("3-D4: a word in the open (bold) discussion name is visibly narrower than the same word on the Notebook row", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, {
    discussionName: "Gabapentin function",
    key: false,
  });
  const notebookName = page
    .getByRole("treeitem", { name: seeded.notebookName, exact: true })
    .locator("h3");
  const name = discussionRow(page, "Gabapentin function").locator(
    "[data-discussion-name]",
  );
  expect(
    await name.evaluate((el) => Number(getComputedStyle(el).fontWeight)),
  ).toBeGreaterThanOrEqual(700);
  const wordWidth = (l: typeof name) =>
    l.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      while (node && !node.textContent!.startsWith("Gabapentin"))
        node = walker.nextNode();
      if (!node) throw new Error("no Gabapentin text");
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, "Gabapentin".length);
      return range.getBoundingClientRect().width;
    });
  const inDiscussion = await wordWidth(name);
  const inNotebook = await wordWidth(notebookName);
  console.log(
    `3-D4 "Gabapentin": ${inDiscussion.toFixed(1)} px in the discussion, ${inNotebook.toFixed(1)} px in the notebook`,
  );
  // Visibly narrower: at most 92% of the notebook's word (P7: about 100%).
  expect(inDiscussion / inNotebook).toBeLessThanOrEqual(0.92);
  // Not as small as Nik's scaled screenshot: still at least 70%.
  expect(inDiscussion / inNotebook).toBeGreaterThanOrEqual(0.7);
});

test("12-D1: Quick questions is first in the Notebook bar, with QQ on its book, no Settings, no Rename and no Delete", async ({
  page,
  context,
}) => {
  await seed(page, context, { key: false });
  const entries = bar(page).locator("button[data-notebook-id]");
  await expect(entries.first()).toHaveAttribute(
    "data-built-in",
    "quick-questions",
  );
  await expect(entries.first()).toHaveText(/QQ\s*Quick questions/);
  // Still the user's own notebook that opens first.
  await expect(quickEntry(page)).not.toHaveAttribute("aria-current", "true");

  await openQuickQuestions(page);
  const row = page.getByRole("treeitem", {
    name: "Quick questions",
    exact: true,
  });
  await expect(row.getByText("No quick questions yet.")).toHaveCount(0);
  await expect(page.getByText("No quick questions yet.")).toBeVisible();
  await row
    .getByRole("button", { name: "Actions for Quick questions" })
    .click();
  const menu = page.getByRole("menu");
  // Task U31i (12-D5): no "New quick question" here any more; the
  // Explorer's button is the only way.
  await expect(menu.getByRole("menuitem")).toHaveText(["Export"]);
  await page.keyboard.press("Escape");

  // The server refuses too.
  const id = await quickEntry(page).getAttribute("data-notebook-id");
  const del = await page.request.delete(`/api/notebooks?id=${id}`);
  expect(del.status()).toBe(403);
  expect((await del.json()).error).toBe(BUILT_IN_NOT_DELETED);
  const rename = await page.request.patch(`/api/notebooks?id=${id}`, {
    data: { name: "Mine now" },
  });
  expect(rename.status()).toBe(403);
  // Only one, however often the page loads.
  await page.reload();
  await expect(quickEntry(page)).toHaveCount(1, { timeout: 15_000 });
});

test("12-D3 and 12-D4: a quick question takes one prompt, sent with no system prompt and no history; no View bar, no Continue; it is named after its prompt", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openQuickQuestions(page);
  await page.locator("[data-new-quick-question]").click();
  await expect(header(page)).toContainText("New quick question");
  // 12-D4: no View bar, no Context view, no Send line.
  await expect(page.locator("[data-view-bar-region]")).toHaveCount(0);
  await expect(page.locator("[data-context-next]")).toHaveCount(0);
  await expect(
    page.locator("header").getByRole("button", { name: "Settings" }),
  ).toBeDisabled();

  const prompt = "What does gabapentin do in the nervous system?";
  const before = sent.length;
  await replaceComposerText(page.getByLabel("Prompt"), prompt);
  await runButton(page).click();
  await expect(page.getByText(`Answer to: ${prompt}`)).toBeVisible({
    timeout: 20_000,
  });
  expect(sent.length).toBe(before + 1);
  expect(sent.at(-1)!.system).toBeUndefined();
  expect(sent.at(-1)!.messages).toHaveLength(1);

  // Named after its prompt, in the header and the Explorer.
  await expect(header(page)).toContainText(prompt);
  await expect(discussionRow(page, prompt)).toHaveCount(1);
  // One prompt, one answer: no Run, no Continue, no Ask about.
  await expect(page.locator("[data-quick-answered]")).toBeVisible();
  // U31h (U31g-D4 b): its prompt stays, read-only.
  await expect(page.getByLabel("Prompt")).toHaveAttribute(
    "contenteditable",
    "false",
  );
  await expect(runButton(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Ask about this answer only" }),
  ).toHaveCount(0);
  await expect(page.locator("[data-view-bar-region]")).toHaveCount(0);

  // The server refuses a second prompt too, before any LLM call.
  const all = (await (await page.request.get("/api/discussions")).json()) as {
    id: string;
    name: string;
  }[];
  const discussionId = all.find((d) => d.name === prompt)!.id;
  const calls = sent.length;
  const second = await page.request.post("/api/execute", {
    data: {
      discussionId,
      promptContent: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Again" }] },
        ],
      },
    },
  });
  expect(second.status()).toBe(409);
  expect((await second.json()).error).toBe(QUICK_QUESTION_ANSWERED);
  expect(sent.length).toBe(calls);
});

test("12-D1: a new quick question starts empty and becomes its own discussion", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openQuickQuestions(page);
  await askQuick(page, "Is gabapentin a controlled substance?");
  // A new one, empty, from the Explorer's button (task U31i, 12-D5: the
  // answered notice has none any more).
  await page.locator("[data-new-quick-question]").click();
  await expect(header(page)).toContainText("New quick question");
  await expect(page.getByLabel("Prompt")).toHaveText("");
  await expect(page.getByLabel("Prompt")).toBeFocused();
  await expect(runButton(page)).toBeDisabled();
  const prompt = "How long does gabapentin stay in the body?";
  await replaceComposerText(page.getByLabel("Prompt"), prompt);
  await runButton(page).click();
  await expect(page.getByText(`Answer to: ${prompt}`)).toBeVisible({
    timeout: 20_000,
  });
  await expect(discussionRow(page, prompt)).toHaveCount(1);
  await expect(
    discussionRow(page, "Is gabapentin a controlled substance?"),
  ).toHaveCount(1);
  // Each holds its own one prompt and answer.
  await expect(page.getByText(/^Prompt:/)).toHaveCount(1);
});

test("12-D1: keys pressed at once after New quick question start no second one", async ({
  page,
  context,
}) => {
  await seed(page, context, { key: false });
  await openQuickQuestions(page);
  await page.locator("[data-new-quick-question]").click();
  // The keyboard is still on the button until the Composer takes it.
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await expect(header(page)).toContainText("New quick question");
  await expect(page.getByLabel("Prompt")).toBeFocused();
  await page.waitForTimeout(1_000);
  const all = (await (await page.request.get("/api/discussions")).json()) as {
    name: string;
  }[];
  expect(
    all.filter((d) => d.name.startsWith("New quick question")),
  ).toHaveLength(1);
  await expect(
    page.getByRole("treeitem", { name: /^New quick question/ }),
  ).toHaveCount(1);
});

// Task U31h. Answered quick questions written straight into the local
// database (the local stack's own service key, as every seed here),
// oldest first: a minute apart, so their order is certain.
async function seedAnsweredQuick(seeded: Seeded, prompts: string[]) {
  const { data: qq } = await seeded.admin
    .from("notebooks")
    .select("id")
    .eq("user_id", seeded.userId)
    .eq("is_system", true)
    .single();
  for (const [i, prompt] of prompts.entries()) {
    const at = new Date(Date.UTC(2026, 11, 26, 9, i)).toISOString();
    const { data } = await seeded.admin
      .from("discussions")
      .insert({
        notebook_id: qq!.id,
        user_id: seeded.userId,
        name: prompt,
        created_at: at,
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
      created_at: at,
    });
  }
}

const discussionNamesInExplorer = (page: Page) =>
  page.locator("[data-discussion-name]").allTextContents();

test("U31g-D3 (b): quick questions are listed newest first, under + New quick question; an ordinary notebook keeps oldest first", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, {
    discussionName: "First discussion",
    key: false,
  });
  await seeded.admin.from("discussions").insert({
    notebook_id: seeded.notebookId,
    user_id: seeded.userId,
    name: "Second discussion",
    created_at: new Date(Date.now() + 60_000).toISOString(),
  });
  await seedAnsweredQuick(seeded, [
    "Oldest quick",
    "Middle quick",
    "Newest quick",
  ]);
  await page.reload();
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });

  await openQuickQuestions(page);
  await expect
    .poll(() => discussionNamesInExplorer(page))
    .toEqual(["Newest quick", "Middle quick", "Oldest quick"]);
  // The button sits above the list.
  const button = await page.locator("[data-new-quick-question]").boundingBox();
  const first = await discussionRow(page, "Newest quick").boundingBox();
  expect(button!.y).toBeLessThan(first!.y);

  // A new quick question goes to the top, too.
  await page.locator("[data-new-quick-question]").click();
  await expect(header(page)).toContainText("New quick question");
  await expect
    .poll(async () => (await discussionNamesInExplorer(page))[0])
    .toBe("New quick question");

  // Every other notebook: oldest first, as before.
  await bar(page)
    .getByRole("button", { name: seeded.notebookName, exact: true })
    .click();
  await expect
    .poll(() => discussionNamesInExplorer(page))
    .toEqual(["First discussion", "Second discussion"]);
});

test("U31g-D4 (b): an answered quick question's Composer is read-only and does not look editable; a new one is editable", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, { key: false });
  await seedAnsweredQuick(seeded, ["Is gabapentin a controlled substance?"]);
  await page.reload();
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
  await openQuickQuestions(page);
  const prompt = "Is gabapentin a controlled substance?";
  await discussionRow(page, prompt).click();
  await expect(page.locator("[data-quick-answered]")).toBeVisible();

  const box = page.getByLabel("Prompt");
  await expect(box).toHaveText(prompt);
  await expect(box).toHaveAttribute("contenteditable", "false");
  await expect(box).toHaveAttribute("aria-readonly", "true");
  // It does not look editable: no frame, the notice's quiet background.
  const frame = page.locator('[data-read-only="true"]');
  await expect(frame).toHaveCount(1);
  const look = await frame.evaluate((el) => {
    const s = getComputedStyle(el);
    return { border: s.borderTopColor, background: s.backgroundColor };
  });
  expect(look.border).toBe("rgba(0, 0, 0, 0)");
  expect(look.background).not.toBe("rgba(0, 0, 0, 0)");
  // Typing changes nothing and saves nothing.
  const saves: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().includes("/api/discussions"))
      saves.push(r.url());
  });
  await box.click();
  await page.keyboard.type(" and more");
  await page.keyboard.press("Backspace");
  await expect(box).toHaveText(prompt);
  await page.waitForTimeout(1_500);
  expect(saves).toEqual([]);
  await expect(runButton(page)).toBeDisabled();

  // A new quick question: an ordinary, editable Composer.
  await page.locator("[data-new-quick-question]").click();
  await expect(header(page)).toContainText("New quick question");
  await expect(box).toHaveAttribute("contenteditable", "true");
  await expect(box).not.toHaveAttribute("aria-readonly", "true");
  await expect(page.locator('[data-read-only="true"]')).toHaveCount(0);
  await page.keyboard.type("Typed");
  await expect(box).toHaveText("Typed");
});

// Task U31h, finding P7-F1. Every switch used to await a save of the
// draft it left (a PATCH, even with nothing changed) before it loaded
// the next discussion: two requests one after the other. Each request is
// delayed here by LATENCY, as a hosted database's round trips would be,
// so the check measures what Nik feels on the Preview: a switch must
// take one request's time, not two. It fails if a second request is put
// back in the switch's path.
test("P7-F1: switching between two quick questions takes one request's time, with no draft save", async ({
  page,
  context,
}) => {
  test.skip(
    test.info().project.name !== "chromium",
    "timing measured in one browser",
  );
  const LATENCY = 500;
  const seeded = await seed(page, context, { key: false });
  await seedAnsweredQuick(seeded, ["Quick one", "Quick two"]);
  await page.reload();
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
  await openQuickQuestions(page);
  await discussionRow(page, "Quick one").click();
  await expect(page.getByText("Answer to: Quick one")).toBeVisible();

  await page.route("**/api/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, LATENCY));
    await route.continue();
  });
  const saves: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PATCH" && r.url().includes("/api/discussions"))
      saves.push(r.url());
  });
  const times: number[] = [];
  for (const name of ["Quick two", "Quick one", "Quick two", "Quick one"]) {
    // From the click on the row to its answer on screen, in the page.
    const ms = await page.evaluate(
      ({ name, answer }) =>
        new Promise<number>((resolve) => {
          const row = [
            ...document.querySelectorAll("[data-discussion-name]"),
          ].find((el) => el.textContent === name) as HTMLElement;
          const t0 = performance.now();
          row.click();
          const tick = () => {
            if (document.body.innerText.includes(answer))
              resolve(performance.now() - t0);
            else requestAnimationFrame(tick);
          };
          tick();
        }),
      { name, answer: `Answer to: ${name}` },
    );
    times.push(Math.round(ms));
    await page.waitForTimeout(300);
  }
  console.log(`P7-F1 switch times at ${LATENCY} ms a request: ${times}`);
  expect(saves).toEqual([]);
  // Two requests one after the other, each held LATENCY, cannot finish
  // in under 2 x LATENCY, so this fails for sure if a second request is
  // back in the way. One request and drawing it: about 600 ms locally,
  // about 790 ms on CI's runner.
  const sorted = [...times].sort((a, b) => a - b);
  const median = (sorted[1] + sorted[2]) / 2;
  expect(median).toBeLessThan(LATENCY * 2);
});

test("12-D2: Copy to notebook into an existing notebook and into a new one; the copy has the turn and its note, the quick question stays", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context);
  await openQuickQuestions(page);
  const prompt = "Which antidepressants interact with gabapentin?";
  await askQuick(page, prompt);

  async function openCopy() {
    await discussionRow(page, prompt)
      .getByRole("button", { name: `Actions for ${prompt}` })
      .click();
    await page.getByRole("menuitem", { name: "Copy to notebook…" }).click();
    return page.getByRole("dialog", { name: "Copy to notebook" });
  }

  // Into the existing notebook (offered first, chosen by default).
  let dialog = await openCopy();
  const choices = dialog.locator("[data-copy-choices]");
  await expect(choices.getByRole("radio")).toHaveCount(2);
  await expect(
    choices.getByRole("radio", { name: seeded.notebookName }),
  ).toBeChecked();
  await expect(
    choices.getByRole("radio", { name: "Quick questions" }),
  ).toHaveCount(0);
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(dialog.locator("[data-copy-done]")).toContainText(
    seeded.notebookName,
  );
  await dialog.getByRole("button", { name: "Open the copy" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(header(page)).toContainText(prompt);
  await expect(
    page.getByRole("treeitem", { name: seeded.notebookName, exact: true }),
  ).toHaveCount(1);
  await expect(page.locator("[data-from-quick-questions]")).toContainText(
    "From Quick questions",
  );
  await expect(page.getByText(`Answer to: ${prompt}`)).toBeVisible();
  await expect(
    page.getByText(`Prompt: ${prompt}`, { exact: true }),
  ).toBeVisible();
  // The copy is an ordinary discussion: it has the View bar, and its
  // Answer line has the menu with Continue (task U31i, 11-D13).
  await expect(page.locator("[data-view-bar-region]")).toHaveCount(1);
  const lineMenu = await openAnswerLineMenu(page, 1);
  await expect(
    lineMenu.getByRole("menuitem", { name: "Continue from this answer" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // The quick question stays.
  await openQuickQuestions(page);
  await expect(discussionRow(page, prompt)).toHaveCount(1);

  // Into a new notebook.
  dialog = await openCopy();
  await dialog.getByRole("radio", { name: "New notebook…" }).check();
  await expect(
    dialog.getByRole("button", { name: "Copy", exact: true }),
  ).toBeDisabled();
  const newName = `Gabapentin research ${Date.now()}`;
  await dialog.getByLabel("Name of the new notebook:").fill(newName);
  await dialog.getByRole("button", { name: "Copy", exact: true }).click();
  await expect(dialog.locator("[data-copy-done]")).toContainText(newName);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(
    bar(page).getByRole("button", { name: newName, exact: true }),
  ).toHaveCount(1);
  // Still in Quick questions, the quick question still there.
  await expect(quickEntry(page)).toHaveAttribute("aria-current", "true");
  await expect(discussionRow(page, prompt)).toHaveCount(1);
  // The new notebook holds the copy.
  await bar(page).getByRole("button", { name: newName, exact: true }).click();
  await discussionRow(page, prompt).click();
  await expect(page.locator("[data-from-quick-questions]")).toHaveCount(1);
  await expect(page.getByText(`Answer to: ${prompt}`)).toBeVisible();
});

for (const scheme of ["light", "dark"] as const) {
  test(`${scheme}: the smaller names, Quick questions with two questions, and Copy to notebook are readable (screenshots)`, async ({
    page,
    context,
  }) => {
    test.skip(
      test.info().project.name !== "chromium",
      "screenshots and the sweep at 1280 px",
    );
    await page.emulateMedia({ colorScheme: scheme });
    const seeded = await seed(page, context, {
      discussionName: "Gabapentin function",
    });
    await expectPageTheme(page, scheme);
    // Two more discussions, one with a long name, for the Explorer.
    for (const name of [
      "Side effects when combined with antidepressants and other drugs",
      "Dosage",
    ]) {
      await seeded.admin.from("discussions").insert({
        notebook_id: seeded.notebookId,
        user_id: seeded.userId,
        name,
      });
    }
    await page.reload();
    await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
    await bar(page)
      .getByRole("button", { name: seeded.notebookName, exact: true })
      .click();
    await discussionRow(page, "Gabapentin function").click();
    await expect(header(page)).toContainText("Gabapentin function");

    const folder = process.env.U31H_SHOTS;
    const save = async (name: string) => {
      if (!folder) return;
      mkdirSync(folder, { recursive: true });
      await page.screenshot({
        path: path.join(folder, `p8-${name}-${scheme}.png`),
      });
    };
    const expectReadable = async (
      name: string,
      scope: ReturnType<Page["locator"]>,
    ) => {
      for (const item of await contrastSweep(scope)) {
        expect(
          item.ratio,
          `${name}: "${item.text}" ${item.fg} on ${item.bg}`,
        ).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }
    };
    const explorer = page.locator('[role="tree"]');
    await expectReadable("Explorer", explorer);
    await save("explorer");

    await openQuickQuestions(page);
    await askQuick(page, "Is gabapentin a controlled substance?");
    await page.locator("[data-new-quick-question]").click();
    await expect(header(page)).toContainText("New quick question");
    await expect(page.getByLabel("Prompt")).toHaveText("");
    await expect(page.getByLabel("Prompt")).toBeFocused();
    const second = "How long does gabapentin stay in the body?";
    await replaceComposerText(page.getByLabel("Prompt"), second);
    await runButton(page).click();
    await expect(page.getByText(`Answer to: ${second}`)).toBeVisible({
      timeout: 20_000,
    });
    await expect(discussionRow(page, second)).toHaveCount(1);
    await expectReadable("Quick questions", explorer);
    await expectReadable(
      "Answered notice",
      page.locator("[data-quick-answered]"),
    );
    await save("quick-questions");

    await discussionRow(page, second)
      .getByRole("button", { name: `Actions for ${second}` })
      .click();
    await page.getByRole("menuitem", { name: "Copy to notebook…" }).click();
    const dialog = page.getByRole("dialog", { name: "Copy to notebook" });
    await expect(dialog).toBeVisible();
    await expectReadable("Copy to notebook", dialog);
    await save("copy");
  });
}

// --- Task U31i (prototype P9, 12-D5) ----------------------------------
// One "+ New quick question" button: the Explorer's (1), while Quick
// questions is chosen. The answered quick question's line under the
// Discussion header (5) keeps its words and loses its button, and Quick
// questions' menu (2.1) has no "New quick question".

test("12-D5: one + New quick question button, at the top of the Explorer; the answered line keeps its words without a button", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, { key: false });
  await seedAnsweredQuick(seeded, ["Is gabapentin a controlled substance?"]);
  await page.reload();
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
  await openQuickQuestions(page);
  await discussionRow(page, "Is gabapentin a controlled substance?").click();
  const answered = page.locator("[data-quick-answered]");
  await expect(answered).toHaveText(
    "This quick question has its answer. A quick question takes one prompt.",
  );
  await expect(answered.getByRole("button")).toHaveCount(0);
  // The only one on the whole page is the Explorer's.
  const buttons = page.getByRole("button", { name: /New quick question/ });
  await expect(buttons).toHaveCount(1);
  await expect(buttons).toHaveAttribute("data-new-quick-question", "true");
  // Quick questions' menu: only Export.
  await page
    .getByRole("treeitem", { name: "Quick questions", exact: true })
    .getByRole("button", { name: "Actions for Quick questions" })
    .click();
  await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
    "Export",
  ]);
  await page.keyboard.press("Escape");
  // The Explorer's button still starts a new, empty one.
  await buttons.click();
  await expect(header(page)).toContainText("New quick question");
  await expect(page.getByLabel("Prompt")).toHaveText("");
  await expect(page.getByLabel("Prompt")).toBeFocused();

  // Screenshots for the U31i report (local build only).
  const folder = process.env.U31I_SHOTS;
  if (folder) {
    await discussionRow(page, "Is gabapentin a controlled substance?").click();
    await expect(answered).toBeVisible();
    mkdirSync(folder, { recursive: true });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(200);
      await page.screenshot({
        path: path.join(folder, `p9-quick-answered-${scheme}.png`),
      });
    }
  }
});
