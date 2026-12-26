import { test, expect, type Locator, type Page } from "@playwright/test";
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
// U31D_SHOTS names a folder for the report's screenshots.

test.describe.configure({ mode: "serial" });
test.setTimeout(90_000);

let MOCK_KEY = "";
let server: Server;
let adviceReply = "";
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
  { key = true }: { key?: boolean } = {},
): Promise<Seeded> {
  const seeded = await seedSignedIn(context, { tag: "context-view" });
  await seeded.admin.from("responses").insert(
    PROMPTS.map((prompt, i) => ({
      discussion_id: seeded.discussionId,
      user_id: seeded.userId,
      prompt_text: prompt,
      response: `Answer ${i + 1}. ` + "Some text. ".repeat(20),
      model: "m",
      resolved_model: "claude-e2e-mock",
      created_at: new Date(Date.UTC(2026, 11, 25, 9, i)).toISOString(),
    })),
  );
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
  await expect(page.getByText(/^Answer 3\./)).toBeVisible({ timeout: 15_000 });
  return seeded;
}

const contextTab = (page: Page) => page.getByRole("tab", { name: "Context" });
const panel = (page: Page) => page.locator("[data-context-panel]");
const next = (page: Page) => page.locator("[data-context-next]");
const row = (page: Page, n: number) =>
  page.locator(`[data-context-turn="${n}"]`);
const tick = (page: Page, n: number) => row(page, n).getByRole("checkbox");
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

test("the View bar sits between the Composer and the Transcript, with Context and two greyed placeholders", async ({
  page,
  context,
}) => {
  await seed(page, context);
  const tabs = page.getByRole("tablist", { name: "Views" }).getByRole("tab");
  await expect(tabs).toHaveText(["Context", "View 2", "View 3"]);
  await expect(tabs.nth(1)).toBeDisabled();
  await expect(tabs.nth(2)).toBeDisabled();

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

  // Continue and Ask about this answer only stay under each answer.
  await expect(page.getByRole("button", { name: "Continue" })).toHaveCount(3);
  await expect(
    page.getByRole("button", { name: "Ask about this answer only" }),
  ).toHaveCount(3);
});

test("Context list: the ticks and the n-of-m line decide what the Run sends, then all are ticked again", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openContext(page);
  const rows = panel(page).locator("[data-context-turn]");
  await expect(rows).toHaveCount(3);
  // Oldest first, each by its prompt and time, all ticked.
  for (let i = 0; i < 3; i++) {
    await expect(rows.nth(i)).toContainText(PROMPTS[i]);
    await expect(rows.nth(i).locator("time")).not.toBeEmpty();
    await expect(tick(page, i + 1)).toBeChecked();
  }

  await tick(page, 2).uncheck();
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

  // For that Run only: back to all ticked, now with the new answer.
  await expect(next(page)).toHaveText("Next Run sends all 4 earlier answers");
  await expect(rows).toHaveCount(4);
  for (let i = 1; i <= 4; i++) await expect(tick(page, i)).toBeChecked();
});

test("Ask the LLM: off with an empty Composer; its reply becomes suggested ticks with reasons, which the user can change before Run", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openContext(page);
  // The Composer opens with the last prompt in it; Continue empties it.
  await page.getByRole("button", { name: "Continue" }).last().click();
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
    "The LLM suggests 1 earlier answer, ticked below with its reason. Keep or change the ticks before Run.",
  );
  await expect(line).toContainText(
    "Its reply also named 1 answer not in the list; ignored.",
  );
  await expect(tick(page, 1)).toBeChecked();
  await expect(tick(page, 2)).not.toBeChecked();
  await expect(tick(page, 3)).not.toBeChecked();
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
  await tick(page, 3).check();
  await run(page, prompt);
  await expect(page.getByText("I can see: AMBER, CEDAR")).toBeVisible({
    timeout: 20_000,
  });
  expect(runs.at(-1)).toHaveLength(5);
  // After the Run: all ticked, and the suggestion is gone.
  await expect(next(page)).toHaveText("Next Run sends all 4 earlier answers");
  await expect(panel(page).locator("[data-advice-line]")).toHaveCount(0);
  await expect(panel(page).locator("[data-advice-why]")).toHaveCount(0);
});

test("Ask the LLM: a reply that names no answer leaves every tick off and says so", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await openContext(page);
  await replaceComposerText(page.getByLabel("Prompt"), "What is 2 + 2?");
  adviceReply = '{"relevant":[]}';
  await askButton(page).click();
  await expect(panel(page).locator("[data-advice-line]")).toContainText(
    "The LLM found no earlier answer that matters for this prompt, so none is ticked.",
  );
  for (let i = 1; i <= 3; i++) await expect(tick(page, i)).not.toBeChecked();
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

test("keyboard: the Context tab opens and closes the list, Space ticks, Escape goes back to the tab", async ({
  page,
  context,
}) => {
  await seed(page, context);
  await contextTab(page).focus();
  await page.keyboard.press("Enter");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Tick all", exact: true }),
  ).toBeFocused();
  await tick(page, 2).focus();
  await page.keyboard.press("Space");
  await expect(tick(page, 2)).not.toBeChecked();
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends 2 of 3 earlier answers",
  );
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(contextTab(page)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(panel(page)).toBeVisible();
  // The choice is kept while the list is closed and opened again.
  await expect(tick(page, 2)).not.toBeChecked();
});

for (const scheme of ["light", "dark"] as const) {
  test(`${scheme}: the View bar, the Context list and the LLM's suggestions are readable (screenshots)`, async ({
    page,
    context,
  }) => {
    test.skip(
      test.info().project.name !== "chromium",
      "screenshots and the sweep at 1280 px",
    );
    await page.emulateMedia({ colorScheme: scheme });
    await seed(page, context);
    await expectPageTheme(page, scheme);

    const folder = process.env.U31D_SHOTS;
    const save = async (name: string) => {
      if (!folder) return;
      mkdirSync(folder, { recursive: true });
      await page.screenshot({
        path: path.join(folder, `p4-${name}-${scheme}.png`),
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

    const region = page.locator("[data-view-bar-region]");
    await expectReadable("View bar", region);
    await save("full");

    await openContext(page);
    await expectReadable("Context list", region);
    await save("context");

    await replaceComposerText(
      page.getByLabel("Prompt"),
      "Interaction between Gabapentin and antidepressants?",
    );
    adviceReply =
      '{"relevant":[{"n":1,"why":"Same drug: its function matters for interactions"}]}';
    await askButton(page).click();
    await expect(row(page, 1).locator("[data-advice-why]")).toBeVisible();
    await expectReadable("Context list with suggestions", region);
    await save("suggested");
  });
}
