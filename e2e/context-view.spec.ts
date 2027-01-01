import { test, expect, type Locator, type Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { standInPort } from "./standInPorts";
import { replaceComposerText } from "./composerText";
import {
  ASK_ONE_ITEM,
  CONTINUE_ITEM,
  chooseFromAnswerLine,
  openAnswerLineMenu,
} from "./answerLineMenuHelpers";
import {
  contrastSweep,
  expectPageTheme,
  MIN_CONTRAST,
  openSeededDiscussion,
  seedSignedIn,
  type Seeded,
} from "./themeHelpers";
import { MISSING_KEY_MESSAGE } from "@/lib/userAnthropicKey";
import { ADVICE_INSTRUCTION } from "@/lib/contextAdvice";

// Task U31d (design part 11): prototype P4, the View bar between the
// Composer and the Transcript, its Context list (which earlier answers the
// next Run sends) and Ask the LLM. The whole chain: page, /api/execute and
// /api/context-advice, and the model -- a local stand-in on a port carried
// in the stored key (lib/llm/anthropic.ts), never a real LLM.
//
// The stand-in answers a Run with the code words it was sent, so the test
// sees what the model saw; it answers Ask the LLM with `adviceReply`.
// U31E_SHOTS (P5) and U31F_SHOTS (P6) name folders for the report's
// screenshots.
//
// Task U31f (prototype P6): after a finished Run the newest answer is
// shown at the top of the Transcript and its line marked, with the
// Context view open or closed (U31e-D1); a failed Run moves nothing; Home
// and End go to the first and the newest line (U31e-D5).
//
// Task U31e (prototype P5, 11-D6 to 11-D12): check and uncheck, only the
// Context tab, a line per finished Run with a scroll bar, alternating
// lines, a line's text showing its answer at the top of the Transcript
// (also with the arrow keys), and the whole bar greyed during a Run. A
// prompt containing HOLD keeps the stand-in's answer back until the test
// lets it go, so the Run stays in flight for as long as the test needs.

test.describe.configure({ mode: "serial" });
// Headless Chromium starts with --hide-scrollbars; P5's Context view must
// show its scroll bar (11-D9), so this file measures and photographs it
// with the bar drawn.
test.use({ launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] } });
test.setTimeout(90_000);

let MOCK_KEY = "";
let server: Server;
let adviceReply = "";
let release: (() => void) | null = null;
let held: Promise<void> = Promise.resolve();
let heldArrived: (() => void) | null = null;
function holdNextRun(): Promise<void> {
  held = new Promise<void>((resolve) => (release = resolve));
  return new Promise<void>((resolve) => (heldArrived = resolve));
}
const runs: { role: string; content: unknown }[][] = [];
const advice: { system: string; text: string }[] = [];

const CODES = ["AMBER", "BIRCH", "CEDAR", "DELTA", "EMBER"];
const PROMPTS = [
  "CODE AMBER Describe Gabapentin function",
  "CODE BIRCH Give me weather prognosis for tomorrow",
  "CODE CEDAR When is Mary's birthday",
];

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
  const port = standInPort("context-view", workerInfo);
  MOCK_KEY = `sk-ant-e2e-mock-${port}`;
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw) as {
        system?: string;
        messages: { role: string; content: { text?: string }[] | string }[];
      };
      let reply: string;
      if (body.system === ADVICE_INSTRUCTION) {
        const content = body.messages[0].content;
        advice.push({
          system: body.system,
          text: Array.isArray(content) ? (content[0].text ?? "") : content,
        });
        reply = adviceReply;
      } else {
        runs.push(body.messages);
        const lastUser = JSON.stringify(body.messages.slice(0, -1));
        reply = `I can see: ${CODES.filter((c) => lastUser.includes(`CODE ${c}`)).join(", ")}`;
        const asked = JSON.stringify(body.messages.at(-1));
        // LONG: an answer taller than the Transcript, so it can reach the
        // top. FAIL: the model refuses the request, so the Run fails.
        if (asked.includes("LONG")) {
          reply +=
            "\n\n" +
            Array.from({ length: 14 }, () =>
              "A long paragraph of the newest answer. ".repeat(6),
            ).join("\n\n");
        }
        if (asked.includes("FAIL")) {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              type: "error",
              error: {
                type: "invalid_request_error",
                message: "e2e: this Run fails",
              },
            }),
          );
          return;
        }
        if (asked.includes("HOLD")) {
          heldArrived?.();
          void held.then(() => {
            res.writeHead(200, { "content-type": "text/event-stream" });
            res.end(sse(reply));
          });
          return;
        }
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(sse(reply));
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve),
  );
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function seed(
  page: Page,
  context: import("@playwright/test").BrowserContext,
  {
    key = true,
    many = 0,
    imported = false,
  }: { key?: boolean; many?: number; imported?: boolean } = {},
): Promise<Seeded> {
  const seeded = await seedSignedIn(context, { tag: "context-view" });
  // `many` replaces the three prompts with that many, each with a long
  // answer, so the Transcript and the Context view both need to scroll.
  const prompts =
    many > 0
      ? Array.from({ length: many }, (_, i) => `Question number ${i + 1}`)
      : PROMPTS;
  const rows: Record<string, unknown>[] = prompts.map((prompt, i) => ({
    discussion_id: seeded.discussionId,
    user_id: seeded.userId,
    prompt_text: prompt,
    response:
      `Answer ${i + 1}. ` +
      (many > 0
        ? Array.from({ length: 12 }, () =>
            "A paragraph of the answer. ".repeat(8),
          ).join("\n\n")
        : "Some text. ".repeat(20)),
    model: "m",
    resolved_model: "claude-e2e-mock",
    created_at: new Date(Date.UTC(2026, 11, 25, 9, i)).toISOString(),
  }));
  if (imported) {
    // An imported prompt that was never run: no answer yet.
    rows.push({
      discussion_id: seeded.discussionId,
      user_id: seeded.userId,
      prompt_text: "CODE DELTA Imported, never run",
      response: null,
      model: "m",
      created_at: new Date(Date.UTC(2026, 11, 25, 9, 30)).toISOString(),
    });
  }
  await seeded.admin.from("responses").insert(rows);
  await page.goto("/");
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
  if (key) {
    await page
      .locator("header")
      .getByRole("button", { name: "Account" })
      .click();
    const account = page.getByRole("dialog", { name: "Account" });
    await account.getByRole("tab", { name: "Keys" }).click();
    await account.getByLabel("Anthropic API key:").fill(MOCK_KEY);
    await account.getByRole("button", { name: "Save" }).click();
    await expect(account.getByText("API key saved.")).toBeVisible();
    await account.getByRole("button", { name: "Close" }).click();
  }
  await openSeededDiscussion(page, seeded);
  await expect(page.getByText(/^Answer 3\./)).toBeAttached({
    timeout: 15_000,
  });
  return seeded;
}

const contextTab = (page: Page) => page.getByRole("tab", { name: "Context" });
const panel = (page: Page) => page.locator("[data-context-panel]");
const next = (page: Page) => page.locator("[data-context-next]");
const row = (page: Page, n: number) =>
  page.locator(`[data-context-turn="${n}"]`);
const checkBox = (page: Page, n: number) =>
  row(page, n).locator("[data-context-check]");
const askButton = (page: Page) =>
  page.getByRole("button", { name: "Ask the LLM" });

async function openContext(page: Page) {
  await contextTab(page).click();
  await expect(panel(page)).toBeVisible();
}

async function run(page: Page, text: string) {
  await replaceComposerText(page.getByLabel("Prompt"), text);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/execute"), {
      timeout: 30_000,
    }),
    page.getByRole("button", { name: "Run", exact: true }).click(),
  ]);
}

async function box(locator: Locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error("no box");
  return b;
}

test("the View bar sits between the Composer and the Transcript, with the Context and Edit tabs and no Run button", async ({
  page,
  context,
}) => {
  await seed(page, context);
  const tabs = page.getByRole("tablist", { name: "Views" }).getByRole("tab");
  // 11-D8: the P4 placeholders are gone. Task U31o (11-D14): Edit is the
  // second tab, next to Context.
  await expect(tabs).toHaveText(["Context", "Edit"]);
  await expect(page.getByText("View 2", { exact: true })).toHaveCount(0);
  // 11-D12: Run stays in the Top bar only.
  await openContext(page);
  await expect(
    page
      .locator("[data-view-bar-region]")
      .getByRole("button", { name: /run/i }),
  ).toHaveCount(0);
  await contextTab(page).click();

  const composer = await box(page.locator("[data-composer-area]"));
  const bar = await box(page.locator("[data-view-bar]"));
  const transcript = await box(
    page.getByText("Prompt:", { exact: true }).first(),
  );
  expect(bar.y).toBeGreaterThanOrEqual(composer.y + composer.height);
  expect(transcript.y).toBeGreaterThanOrEqual(bar.y + bar.height);

  // The line under the Composer is gone; the View bar says it instead.
  await expect(page.locator("[data-context-summary]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Choose…" })).toHaveCount(0);
  await expect(next(page)).toHaveText("Next Run sends all 3 earlier answers");

  await expect(panel(page)).toHaveCount(0);
  await openContext(page);
  await expect(contextTab(page)).toHaveAttribute("aria-selected", "true");
  await contextTab(page).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(contextTab(page)).toHaveAttribute("aria-selected", "false");

  // Task U31i (11-D13): Continue and Ask about this answer only are no
  // longer under the answers; an Answer line's menu has them.
  await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Ask about this answer only" }),
  ).toHaveCount(0);
});

test("Context list: the checks and the n-of-m line decide what the Run sends, then all are checked again", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openContext(page);
  const rows = panel(page).locator("[data-context-turn]");
  await expect(rows).toHaveCount(3);
  // Oldest first, each by its prompt and time, all checked.
  for (let i = 0; i < 3; i++) {
    await expect(rows.nth(i)).toContainText(PROMPTS[i]);
    await expect(rows.nth(i).locator("time")).not.toBeEmpty();
    await expect(checkBox(page, i + 1)).toBeChecked();
  }

  await checkBox(page, 2).uncheck();
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends 2 of 3 earlier answers",
  );
  await expect(page.locator("[data-context-line]")).toContainText(
    "Next Run sends 2 of 3 earlier answers",
  );

  const before = runs.length;
  await run(page, "List every code word you can find.");
  await expect(page.getByText("I can see: AMBER, CEDAR")).toBeVisible({
    timeout: 20_000,
  });
  // What the model was sent: turns 1 and 3, and the question.
  expect(runs.length).toBe(before + 1);
  const sent = JSON.stringify(runs.at(-1));
  expect(runs.at(-1)).toHaveLength(5);
  expect(sent).toContain("CODE AMBER");
  expect(sent).toContain("CODE CEDAR");
  expect(sent).not.toContain("CODE BIRCH");

  // For that Run only: back to all checked, now with the new answer.
  await expect(next(page)).toHaveText("Next Run sends all 4 earlier answers");
  await expect(rows).toHaveCount(4);
  for (let i = 1; i <= 4; i++) await expect(checkBox(page, i)).toBeChecked();
});

test("Ask the LLM: off with an empty Composer; its reply becomes suggested checks with reasons, which the user can change before Run", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openContext(page);
  // The Composer opens with the last prompt in it; Continue empties it.
  await chooseFromAnswerLine(page, "last", CONTINUE_ITEM);
  await expect(page.getByLabel("Prompt")).toHaveText("");
  await expect(askButton(page)).toBeDisabled();

  const prompt = "Interaction between Gabapentin and antidepressants?";
  await replaceComposerText(page.getByLabel("Prompt"), prompt);
  await expect(askButton(page)).toBeEnabled();

  adviceReply =
    '{"relevant":[{"n":1,"why":"Same drug, its function"},{"n":7,"why":"not in the list"}]}';
  const asked = advice.length;
  await askButton(page).click();
  const line = panel(page).locator("[data-advice-line]");
  await expect(line).toContainText(
    "The LLM suggests 1 earlier answer, checked below with its reason. Keep or change the checks before Run.",
  );
  await expect(line).toContainText(
    "Its reply also named 1 answer not in the list; ignored.",
  );
  await expect(checkBox(page, 1)).toBeChecked();
  await expect(checkBox(page, 2)).not.toBeChecked();
  await expect(checkBox(page, 3)).not.toBeChecked();
  await expect(row(page, 1).locator("[data-advice-why]")).toHaveText(
    "LLMSame drug, its function",
  );
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends 1 of 3 earlier answers",
  );

  // What was asked: one small request with the prompt and one line per
  // earlier answer.
  expect(advice.length).toBe(asked + 1);
  const request = advice.at(-1)!;
  const lines = request.text.split("\n");
  expect(lines.slice(0, 2)).toEqual(["New question:", prompt]);
  expect(lines[4]).toMatch(
    /^\[1\] Question: CODE AMBER Describe Gabapentin function \| Answer begins: Answer 1\. Some text\./,
  );
  expect(lines[6]).toMatch(/^\[3\] Question: CODE CEDAR/);
  expect(lines).toHaveLength(7);
  const size = request.system.length + request.text.length;
  expect(size).toBeLessThan(2_000);
  test.info().annotations.push({
    type: "advice request size",
    description: `${size} characters`,
  });

  // The user keeps the suggestion and adds answer 3.
  await checkBox(page, 3).check();
  await run(page, prompt);
  await expect(page.getByText("I can see: AMBER, CEDAR")).toBeVisible({
    timeout: 20_000,
  });
  expect(runs.at(-1)).toHaveLength(5);
  // After the Run: all checked, and the suggestion is gone.
  await expect(next(page)).toHaveText("Next Run sends all 4 earlier answers");
  await expect(panel(page).locator("[data-advice-line]")).toHaveCount(0);
  await expect(panel(page).locator("[data-advice-why]")).toHaveCount(0);
});

test("Ask the LLM: a reply that names no answer leaves every answer unchecked and says so", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openContext(page);
  await replaceComposerText(page.getByLabel("Prompt"), "What is 2 + 2?");
  adviceReply = '{"relevant":[]}';
  await askButton(page).click();
  await expect(panel(page).locator("[data-advice-line]")).toContainText(
    "The LLM found no earlier answer that matters for this prompt, so none is checked.",
  );
  for (let i = 1; i <= 3; i++)
    await expect(checkBox(page, i)).not.toBeChecked();
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends none of 3 earlier answers",
  );
});

test("Ask the LLM without a key: the same words as a Run, and Open Account → Keys", async ({
  page,
  context,
}) => {
  await seed(page, context, { key: false });
  await openContext(page);
  await replaceComposerText(page.getByLabel("Prompt"), "Anything?");
  await askButton(page).click();
  const error = panel(page).locator("[data-advice-error]");
  await expect(error.getByRole("alert")).toHaveText(MISSING_KEY_MESSAGE);
  // A Run says the same.
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: MISSING_KEY_MESSAGE }),
  ).toHaveCount(2);
  await error.getByRole("button", { name: "Open Account → Keys" }).click();
  const account = page.getByRole("dialog", { name: "Account" });
  await expect(account.getByRole("tab", { name: "Keys" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

test("keyboard: the Context tab opens and closes the list, Space checks, Escape goes back to the tab", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await contextTab(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Check all", exact: true }),
  ).toBeFocused();
  await checkBox(page, 2).focus();
  await page.keyboard.press("Space");
  await expect(checkBox(page, 2)).not.toBeChecked();
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends 2 of 3 earlier answers",
  );
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(contextTab(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(panel(page)).toBeVisible();
  // The choice is kept while the list is closed and opened again.
  await expect(checkBox(page, 2)).not.toBeChecked();
});

// --- Task U31e (prototype P5) ---------------------------------------

const showButton = (page: Page, n: number) =>
  row(page, n).locator("[data-context-show]");

// How far the answer's entry sits below the top of the Transcript's
// scrolling area, in pixels (0 = its prompt is at the top).
async function entryOffset(page: Page, n: number): Promise<number> {
  const id = await row(page, n).getAttribute("data-turn-id");
  return page.locator(`[data-transcript-entry="${id}"]`).evaluate((el) => {
    const scroller = el.closest("[data-transcript-scroll]")!;
    return (
      el.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    );
  });
}

test("11-D9: a finished Run adds a line; an imported prompt never run gets none", async ({
  page,
  context,
}) => {
  await seed(page, context, { imported: true });
  await openContext(page);
  const rows = panel(page).locator("[data-context-turn]");
  // Four prompts in the Transcript, three lines: the import has no answer.
  await expect(
    page.getByText("Prompt: CODE DELTA Imported, never run", { exact: true }),
  ).toBeAttached();
  await expect(rows).toHaveCount(3);
  await expect(panel(page)).not.toContainText("CODE DELTA");

  await run(page, "CODE EMBER A new question");
  await expect(page.getByText(/^I can see:/)).toBeAttached({ timeout: 20_000 });
  await expect(rows).toHaveCount(4);
  await expect(row(page, 4)).toContainText("CODE EMBER A new question");
  await expect(checkBox(page, 4)).toBeChecked();
});

test("11-D9: with many answers the lines scroll under the buttons, with a scroll bar", async ({
  page,
  context,
}) => {
  await seed(page, context, { many: 12 });
  await openContext(page);
  const list = panel(page).locator("[data-context-list]");
  await expect(list.locator("[data-context-turn]")).toHaveCount(12);
  const m = await list.evaluate((el) => ({
    overflowY: getComputedStyle(el).overflowY,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    // A scroll bar that takes room (not a hidden overlay one).
    bar: (el as HTMLElement).offsetWidth - el.clientWidth,
  }));
  expect(m.overflowY).toBe("auto");
  expect(m.scrollHeight).toBeGreaterThan(m.clientHeight);
  expect(m.bar).toBeGreaterThan(0);
  // The buttons stay in view while the lines scroll.
  await list.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(row(page, 12)).toBeInViewport();
  await expect(
    page.getByRole("button", { name: "Check all", exact: true }),
  ).toBeInViewport();
  const head = await box(panel(page).locator(".context-panel-head"));
  const listBox = await box(list);
  expect(listBox.y).toBeGreaterThanOrEqual(head.y + head.height);
});

test("11-D11: clicking a line's text shows its answer at the top of the Transcript and leaves the check box alone", async ({
  page,
  context,
}) => {
  await seed(page, context, { many: 8 });
  await openContext(page);
  await checkBox(page, 3).uncheck();
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends 7 of 8 earlier answers",
  );

  await showButton(page, 3).click();
  await expect(row(page, 3)).toHaveAttribute("data-shown", "true");
  await expect(showButton(page, 3)).toHaveAttribute("aria-current", "true");
  expect(Math.abs(await entryOffset(page, 3))).toBeLessThanOrEqual(2);
  await expect(
    page.getByText("Prompt: Question number 3", { exact: true }),
  ).toBeInViewport();
  // The click did not change any check box.
  await expect(checkBox(page, 3)).not.toBeChecked();

  await showButton(page, 2).click();
  expect(Math.abs(await entryOffset(page, 2))).toBeLessThanOrEqual(2);
  await expect(checkBox(page, 2)).toBeChecked();
  await expect(row(page, 3)).not.toHaveAttribute("data-shown", "true");
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends 7 of 8 earlier answers",
  );
});

test("11-D11: the Up and Down arrow keys move between lines and show each answer", async ({
  page,
  context,
}) => {
  await seed(page, context, { many: 8 });
  await openContext(page);
  await showButton(page, 2).click();
  await page.keyboard.press("ArrowDown");
  await expect(showButton(page, 3)).toBeFocused();
  await expect(row(page, 3)).toHaveAttribute("data-shown", "true");
  expect(Math.abs(await entryOffset(page, 3))).toBeLessThanOrEqual(2);
  await page.keyboard.press("ArrowDown");
  await expect(row(page, 4)).toHaveAttribute("data-shown", "true");
  expect(Math.abs(await entryOffset(page, 4))).toBeLessThanOrEqual(2);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(showButton(page, 1)).toBeFocused();
  await expect(row(page, 1)).toHaveAttribute("data-shown", "true");
  expect(Math.abs(await entryOffset(page, 1))).toBeLessThanOrEqual(2);
  // Up on the first line stays there; from a check box the arrows work too.
  await page.keyboard.press("ArrowUp");
  await expect(showButton(page, 1)).toBeFocused();
  await checkBox(page, 5).focus();
  await page.keyboard.press("ArrowDown");
  await expect(showButton(page, 6)).toBeFocused();
  await expect(row(page, 6)).toHaveAttribute("data-shown", "true");
  for (let i = 1; i <= 8; i++) await expect(checkBox(page, i)).toBeChecked();
});

test("11-D6: while a Run is going the whole View bar is greyed and does not react", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openContext(page);
  const region = page.locator("[data-view-bar-region]");
  await expect(region).not.toHaveAttribute("data-run-locked", "true");

  const arrived = holdNextRun();
  await replaceComposerText(page.getByLabel("Prompt"), "HOLD this Run");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await arrived;

  await expect(region).toHaveAttribute("data-run-locked", "true");
  await expect(region).toHaveAttribute("inert", "");
  expect(
    Number(await region.evaluate((el) => getComputedStyle(el).opacity)),
  ).toBeLessThan(1);
  await expect(contextTab(page)).toBeDisabled();
  await expect(checkBox(page, 2)).toBeDisabled();
  await expect(showButton(page, 2)).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Check all", exact: true }),
  ).toBeDisabled();
  await expect(askButton(page)).toBeDisabled();
  // Clicks reach nothing: no check changes, no line is shown.
  await checkBox(page, 2).click({ force: true });
  await showButton(page, 2).click({ force: true });
  await expect(checkBox(page, 2)).toBeChecked();
  await expect(row(page, 2)).not.toHaveAttribute("data-shown", "true");

  release?.();
  await expect(page.getByText(/^I can see:/)).toBeAttached({ timeout: 20_000 });
  await expect(region).not.toHaveAttribute("data-run-locked", "true");
  await expect(contextTab(page)).toBeEnabled();
  await showButton(page, 2).click();
  await expect(row(page, 2)).toHaveAttribute("data-shown", "true");
});

// --- Task U31f (prototype P6) ---------------------------------------

async function transcriptScroll(page: Page) {
  return page
    .locator("[data-transcript-entry]")
    .first()
    .evaluate((el) => {
      const s = el.closest("[data-transcript-scroll]")!;
      return {
        top: s.scrollTop,
        atEnd: Math.abs(s.scrollTop + s.clientHeight - s.scrollHeight) <= 2,
      };
    });
}

test("U31e-D1: with the Context view open, a finished Run shows the newest answer at the top and marks its line", async ({
  page,
  context,
}) => {
  await seed(page, context, { many: 8 });
  await openContext(page);
  await showButton(page, 2).click();
  await run(page, "CODE EMBER LONG the newest question");
  await expect(page.getByText(/^A long paragraph/).first()).toBeAttached({
    timeout: 20_000,
  });
  await expect(row(page, 9)).toHaveAttribute("data-shown", "true");
  await expect(row(page, 2)).not.toHaveAttribute("data-shown", "true");
  await expect
    .poll(async () => Math.abs(await entryOffset(page, 9)))
    .toBeLessThanOrEqual(2);
  await expect(
    page.getByText("Prompt: CODE EMBER LONG the newest question", {
      exact: true,
    }),
  ).toBeInViewport();
});

test("U31e-D1: with the Context view closed, a short newest answer is shown as far as it goes, and its line is marked", async ({
  page,
  context,
}) => {
  await seed(page, context, { many: 8 });
  await expect(panel(page)).toHaveCount(0);
  expect((await transcriptScroll(page)).top).toBe(0);
  await run(page, "CODE EMBER a short one");
  await expect(page.getByText(/^I can see:/)).toBeAttached({ timeout: 20_000 });
  // Too short to reach the top (U31e-D2): the Transcript is at its end.
  await expect
    .poll(async () => (await transcriptScroll(page)).atEnd)
    .toBe(true);
  await expect(
    page.getByText("Prompt: CODE EMBER a short one", { exact: true }),
  ).toBeInViewport();
  await openContext(page);
  await expect(row(page, 9)).toHaveAttribute("data-shown", "true");
  await expect(panel(page).locator('[data-shown="true"]')).toHaveCount(1);
});

test("U31f-D1: after a Run with many answers, the Context view scrolls so the marked newest line is in sight", async ({
  page,
  context,
}) => {
  await seed(page, context, { many: 12 });
  await openContext(page);
  const list = panel(page).locator("[data-context-list]");
  await list.evaluate((el) => (el.scrollTop = 0));
  const inList = (n: number) =>
    row(page, n).evaluate((el) => {
      const l = el.closest("[data-context-list]")!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      return r.top >= l.top - 1 && r.bottom <= l.bottom + 1;
    });
  expect(await inList(1)).toBe(true);
  await run(page, "CODE EMBER LONG the thirteenth question");
  await expect(row(page, 13)).toHaveAttribute("data-shown", "true", {
    timeout: 20_000,
  });
  await expect.poll(() => inList(13)).toBe(true);
  expect(await inList(1)).toBe(false);
  // Only the list scrolled: the page itself did not.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("U31e-D1: a failed Run moves nothing", async ({ page, context }) => {
  await seed(page, context, { many: 8 });
  await openContext(page);
  await showButton(page, 3).click();
  expect(Math.abs(await entryOffset(page, 3))).toBeLessThanOrEqual(2);
  const before = await transcriptScroll(page);

  await replaceComposerText(page.getByLabel("Prompt"), "FAIL this Run");
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/execute"), {
      timeout: 30_000,
    }),
    page.getByRole("button", { name: "Run", exact: true }).click(),
  ]);
  expect(response.ok()).toBe(false);
  await expect(page.locator("[data-view-bar-region]")).not.toHaveAttribute(
    "data-run-locked",
    "true",
  );
  await expect(panel(page).locator("[data-context-turn]")).toHaveCount(8);
  await expect(row(page, 3)).toHaveAttribute("data-shown", "true");
  expect((await transcriptScroll(page)).top).toBe(before.top);
  expect(Math.abs(await entryOffset(page, 3))).toBeLessThanOrEqual(2);
});

test("U31e-D5: Home and End go to the first and the newest line, from a line or a check box", async ({
  page,
  context,
}) => {
  await seed(page, context, { many: 8 });
  await openContext(page);
  await showButton(page, 3).click();
  await page.keyboard.press("End");
  await expect(showButton(page, 8)).toBeFocused();
  await expect(row(page, 8)).toHaveAttribute("data-shown", "true");
  expect(Math.abs(await entryOffset(page, 8))).toBeLessThanOrEqual(2);
  await page.keyboard.press("Home");
  await expect(showButton(page, 1)).toBeFocused();
  await expect(row(page, 1)).toHaveAttribute("data-shown", "true");
  expect(Math.abs(await entryOffset(page, 1))).toBeLessThanOrEqual(2);

  await checkBox(page, 4).focus();
  await page.keyboard.press("End");
  await expect(showButton(page, 8)).toBeFocused();
  await expect(row(page, 8)).toHaveAttribute("data-shown", "true");
  await checkBox(page, 5).focus();
  await page.keyboard.press("Home");
  await expect(showButton(page, 1)).toBeFocused();
  await expect(row(page, 1)).toHaveAttribute("data-shown", "true");
  for (let i = 1; i <= 8; i++) await expect(checkBox(page, i)).toBeChecked();
});

for (const scheme of ["light", "dark"] as const) {
  test(`${scheme}: right after a Run, the newest answer at the top and its line marked (screenshot)`, async ({
    page,
    context,
  }) => {
    test.skip(
      test.info().project.name !== "chromium",
      "screenshots and the sweep at 1280 px",
    );
    await page.emulateMedia({ colorScheme: scheme });
    await seed(page, context, { many: 4 });
    await expectPageTheme(page, scheme);
    await openContext(page);
    await run(page, "CODE EMBER LONG What else should I know?");
    await expect(row(page, 5)).toHaveAttribute("data-shown", "true", {
      timeout: 20_000,
    });
    await expect
      .poll(async () => Math.abs(await entryOffset(page, 5)))
      .toBeLessThanOrEqual(2);
    for (const item of await contrastSweep(
      page.locator("[data-view-bar-region]"),
    )) {
      expect(
        item.ratio,
        `"${item.text}" ${item.fg} on ${item.bg}`,
      ).toBeGreaterThanOrEqual(MIN_CONTRAST);
    }
    const folder = process.env.U31F_SHOTS;
    if (folder) {
      mkdirSync(folder, { recursive: true });
      await page.screenshot({
        path: path.join(folder, `p6-after-run-${scheme}.png`),
      });
    }
  });
}

for (const scheme of ["light", "dark"] as const) {
  test(`${scheme}: alternating lines, the shown line and the LLM's suggestions are readable (screenshots)`, async ({
    page,
    context,
  }) => {
    test.skip(
      test.info().project.name !== "chromium",
      "screenshots and the sweep at 1280 px",
    );
    await page.emulateMedia({ colorScheme: scheme });
    await seed(page, context, { many: 8 });
    await expectPageTheme(page, scheme);

    const folder = process.env.U31E_SHOTS;
    const save = async (name: string) => {
      if (!folder) return;
      mkdirSync(folder, { recursive: true });
      await page.screenshot({
        path: path.join(folder, `p5-${name}-${scheme}.png`),
      });
    };
    const expectReadable = async (name: string, scope: Locator) => {
      for (const item of await contrastSweep(scope)) {
        expect(
          item.ratio,
          `${name}: "${item.text}" ${item.fg} on ${item.bg}`,
        ).toBeGreaterThanOrEqual(MIN_CONTRAST);
      }
    };
    const bg = (n: number) =>
      row(page, n).evaluate((el) => getComputedStyle(el).backgroundColor);

    const region = page.locator("[data-view-bar-region]");
    await expectReadable("View bar", region);
    await openContext(page);

    // 11-D10: odd lines on the page background, even lines on grey.
    const odd = await bg(1);
    const even = await bg(2);
    expect(even).not.toBe(odd);
    expect(await bg(3)).toBe(odd);
    expect(await bg(4)).toBe(even);
    await expectReadable("Context view, alternating lines", region);
    await save("context");

    // 11-D11: a line clicked, its answer at the top of the Transcript.
    await showButton(page, 4).click();
    expect(Math.abs(await entryOffset(page, 4))).toBeLessThanOrEqual(2);
    expect(await bg(4)).not.toBe(even);
    await expectReadable("Context view, shown line", region);
    await save("shown");

    // The LLM's mark shows on a grey line and on a plain one.
    await replaceComposerText(page.getByLabel("Prompt"), "Which ones matter?");
    adviceReply =
      '{"relevant":[{"n":1,"why":"The first question"},{"n":2,"why":"The second question"}]}';
    await askButton(page).click();
    await expect(row(page, 2).locator("[data-advice-why]")).toBeVisible();
    for (const n of [1, 2]) {
      const shadow = await row(page, n).evaluate(
        (el) => getComputedStyle(el).boxShadow,
      );
      expect(shadow).toContain("inset");
    }
    await expectReadable("Context view with suggestions", region);
    await save("suggested");

    // 11-D6: greyed during a Run.
    const arrived = holdNextRun();
    await replaceComposerText(
      page.getByLabel("Prompt"),
      "HOLD for the picture",
    );
    await page.getByRole("button", { name: "Run", exact: true }).click();
    await arrived;
    await expect(region).toHaveAttribute("data-run-locked", "true");
    await save("locked");
    release?.();
    await expect(region).not.toHaveAttribute("data-run-locked", "true", {
      timeout: 20_000,
    });
  });
}

// --- Task U31i (prototype P9, 11-D13) ---------------------------------
// Continue and "Ask about this answer only" left the Transcript; they are
// an Answer line's menu now: the right mouse button, the Menu key or
// Shift-F10 on a focused line, or a long press on a touch screen.

const lineMenu = (page: Page) =>
  page.getByRole("menu", { name: /^Answer \d+$/ });
const placeholderOf = (page: Page) =>
  page.locator(".tiptap p.is-editor-empty").first();

test("11-D13: right-clicking an Answer line opens its menu, styled like the row menus; Escape closes it and gives the focus back", async ({
  page,
  context,
}) => {
  await seed(page, context);
  const menu = await openAnswerLineMenu(page, 2);
  await expect(menu).toHaveAccessibleName("Answer 2");
  await expect(menu).toHaveClass(/pact-menu/);
  await expect(menu.getByRole("menuitem")).toHaveText([
    CONTINUE_ITEM,
    ASK_ONE_ITEM,
  ]);
  await expect(menu.locator("[data-menu-icon]")).toHaveCount(2);
  await expect(row(page, 2)).toHaveAttribute("data-menu-open", "true");
  // The browser's own menu does not open over it, and the line is not
  // shown by the right-click.
  await expect(row(page, 2)).not.toHaveAttribute("data-shown", "true");
  // The menu is where the mouse was: next to the line.
  const line = (await showButton(page, 2).boundingBox())!;
  const box = (await menu.boundingBox())!;
  expect(Math.abs(box.y - (line.y + line.height / 2))).toBeLessThan(40);

  // Screenshots for the U31i report (local build only).
  const folder = process.env.U31I_SHOTS;
  if (folder) {
    mkdirSync(folder, { recursive: true });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(200);
      await page.screenshot({
        path: path.join(folder, `p9-answer-line-menu-${scheme}.png`),
      });
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
  for (const item of await contrastSweep(menu)) {
    expect(
      item.ratio,
      `Answer line menu: "${item.text}" ${item.fg} on ${item.bg}`,
    ).toBeGreaterThanOrEqual(MIN_CONTRAST);
  }

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(row(page, 2)).not.toHaveAttribute("data-menu-open", "true");
  // The Context view stays open.
  await expect(panel(page)).toBeVisible();

  // From the keyboard: Shift-F10 on the focused line; the first item has
  // the focus; Escape gives the focus back to the line.
  await openAnswerLineMenu(page, 2, "keyboard");
  await expect(
    lineMenu(page).getByRole("menuitem", { name: CONTINUE_ITEM }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(lineMenu(page)).toHaveCount(0);
  await expect(showButton(page, 2)).toBeFocused();
  // And the Menu key.
  await page.keyboard.press("ContextMenu");
  await expect(lineMenu(page)).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(lineMenu(page)).toHaveCount(0);
});

test("11-D13: Continue from this answer clears the Composer and the next Run sends every checked answer", async ({
  page,
  context,
}) => {
  await seed(page, context);
  const prompt = page.getByLabel("Prompt");
  await expect(prompt).toHaveText(PROMPTS[2], { timeout: 15_000 });
  await chooseFromAnswerLine(page, 1, CONTINUE_ITEM);
  await expect(prompt).toHaveText("");
  await expect(prompt).toBeFocused();
  // The answer ends in no question, so the usual hint is shown.
  await expect(placeholderOf(page)).toHaveAttribute(
    "data-placeholder",
    /Enter prompt/,
  );
  await expect(next(page)).toHaveText("Next Run sends all 3 earlier answers");
  const before = runs.length;
  await page.keyboard.type("CODE words, please.");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText(/^I can see:/)).toBeVisible({ timeout: 20_000 });
  expect(runs.length).toBe(before + 1);
  const sent = JSON.stringify(runs.at(-1));
  for (const code of ["AMBER", "BIRCH", "CEDAR"]) expect(sent).toContain(code);
});

test("11-D13: Ask about this answer only, from the keyboard, checks only that line, and the Run sends only it", async ({
  page,
  context,
}) => {
  await seed(page, context);
  const prompt = page.getByLabel("Prompt");
  await expect(prompt).toHaveText(PROMPTS[2], { timeout: 15_000 });
  await chooseFromAnswerLine(page, 2, ASK_ONE_ITEM, "keyboard");
  await expect(prompt).toHaveText("");
  await expect(prompt).toBeFocused();
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends 1 of 3 earlier answers",
  );
  await expect(checkBox(page, 1)).not.toBeChecked();
  await expect(checkBox(page, 2)).toBeChecked();
  await expect(checkBox(page, 3)).not.toBeChecked();
  const before = runs.length;
  await page.keyboard.type("Only this one.");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.getByText(/^I can see:/)).toBeVisible({ timeout: 20_000 });
  expect(runs.length).toBe(before + 1);
  const sent = JSON.stringify(runs.at(-1));
  expect(sent).toContain("CODE BIRCH");
  expect(sent).not.toContain("CODE AMBER");
  expect(sent).not.toContain("CODE CEDAR");
});

test("11-D13 and 11-D6: the Answer line's menu closes when a Run starts and does not open during it", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await replaceComposerText(page.getByLabel("Prompt"), "HOLD this Run");
  await openAnswerLineMenu(page, 1);

  // Run while the menu is open. Pressed without a pointer event, because
  // a click outside the menu closes it by itself: this proves the Run
  // closes it.
  const arrived = holdNextRun();
  await page
    .getByRole("button", { name: "Run", exact: true })
    .evaluate((button) => (button as HTMLButtonElement).click());
  await arrived;
  await expect(lineMenu(page)).toHaveCount(0);

  // Neither the mouse nor the keyboard opens it during the Run.
  await showButton(page, 2).click({ button: "right", force: true });
  await expect(lineMenu(page)).toHaveCount(0);
  await row(page, 2).dispatchEvent("keydown", {
    key: "F10",
    shiftKey: true,
    bubbles: true,
  });
  await page.waitForTimeout(300);
  await expect(lineMenu(page)).toHaveCount(0);

  release?.();
  await expect(page.getByText(/^I can see:/)).toBeAttached({ timeout: 20_000 });
  await expect(page.locator("[data-view-bar-region]")).not.toHaveAttribute(
    "data-run-locked",
    "true",
  );
  await openAnswerLineMenu(page, 2);
});

test("11-D13: on a touch screen a long press on an Answer line opens its menu, and the tap does not also show the answer", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openContext(page);
  const target = showButton(page, 2);
  const box = (await target.boundingBox())!;
  const at = {
    clientX: box.x + 20,
    clientY: box.y + box.height / 2,
    pointerType: "touch",
    isPrimary: true,
    bubbles: true,
  };
  // A short tap opens no menu.
  await target.dispatchEvent("pointerdown", at);
  await target.dispatchEvent("pointerup", at);
  await page.waitForTimeout(700);
  await expect(lineMenu(page)).toHaveCount(0);

  await target.dispatchEvent("pointerdown", at);
  await page.waitForTimeout(700);
  await expect(lineMenu(page)).toBeVisible();
  await target.dispatchEvent("pointerup", at);
  await target.dispatchEvent("click");
  await expect(row(page, 2)).not.toHaveAttribute("data-shown", "true");
  await lineMenu(page).getByRole("menuitem", { name: CONTINUE_ITEM }).click();
  await expect(page.getByLabel("Prompt")).toHaveText("");
  // The next ordinary tap shows the answer again.
  await target.click();
  await expect(row(page, 2)).toHaveAttribute("data-shown", "true");
});

// --- Task U69 (U68-D3) ----------------------------------------------
// The Answer line's menu closed itself when its line moved though nobody
// scrolled: just after an answer arrives, the Context view's top line can
// grow and the list scrolls itself (keeping the marked line in sight), so
// a menu opened at that moment vanished (on the iPad in CI, four times).
// Now it moves with its line; a scroll the person makes still closes it.

test("U69: the Answer line's menu stays open and moves with its line when the list moves without the person scrolling", async ({
  page,
  context,
}) => {
  await seed(page, context, { many: 12 });
  await openContext(page);
  const list = panel(page).locator("[data-context-list]");
  await list.evaluate((el) => (el.scrollTop = 120));
  const menu = await openAnswerLineMenu(page, 8);
  const line = row(page, 8);
  const lineBefore = (await box(line)).y;
  const menuBefore = (await box(menu)).y;
  // As pact-web itself scrolls the list (ViewBar.tsx keeps the marked line
  // in sight): not a wheel, a touch or a key.
  await list.evaluate((el) => (el.scrollTop -= 40));
  await expect.poll(async () => (await box(line)).y).not.toBe(lineBefore);
  const moved = (await box(line)).y - lineBefore;
  await expect(menu).toBeVisible();
  await expect
    .poll(async () => Math.abs((await box(menu)).y - menuBefore - moved))
    .toBeLessThanOrEqual(2);
  await menu
    .getByRole("menuitem", { name: CONTINUE_ITEM, exact: true })
    .click();
  await expect(menu).toHaveCount(0);
});

test("U69: a scroll the person makes over the list still closes the Answer line's menu", async ({
  page,
  context,
}) => {
  await seed(page, context, { many: 12 });
  await openContext(page);
  const list = panel(page).locator("[data-context-list]");
  await list.evaluate((el) => (el.scrollTop = 120));
  const menu = await openAnswerLineMenu(page, 8);
  const listBox = await box(list);
  await page.mouse.move(listBox.x + 20, listBox.y + listBox.height - 10);
  await page.mouse.wheel(0, 120);
  await expect(menu).toHaveCount(0);
});
