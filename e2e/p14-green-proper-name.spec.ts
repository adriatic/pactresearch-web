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
} from "./themeHelpers";

// Task U31n (prototype P14), design 12-D19: a quick question's title is
// the proper name of the person, place or thing its answer is about.
//
// The whole chain runs: page, /api/quick-questions, /api/execute and a
// local stand-in for the model on a port carried in the stored key, never
// a real LLM. The stand-in answers "Who was Clara Haskil?" with a
// description of her. Its title reply depends on the instruction it is
// sent: when the instruction asks for a proper name it replies
// "Clara Haskil", otherwise the description's topic, "Romanian pianist
// and composer" (as Nik saw on P13). So the quick question is titled
// "Clara Haskil" only with 12-D19's instruction. U31N_SHOTS names a
// folder for the report's screenshot (the Run button idle, light mode).

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

let MOCK_KEY = "";
let server: Server;
type Sent = {
  system?: string;
  messages: { role: string; content: { text?: string }[] | string }[];
};
const titleInstructions: string[] = [];

const QUESTION = "Who was Clara Haskil?";
const ANSWER =
  "Clara Haskil (1895 to 1960) was a Romanian pianist, admired above all for her Mozart, Schubert and Beethoven.";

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
  const port = standInPort("p14-proper-name", workerInfo);
  MOCK_KEY = `sk-ant-e2e-mock-${port}`;
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const body = JSON.parse(raw) as Sent;
      res.writeHead(200, { "content-type": "text/event-stream" });
      // The title request, before and after 12-D19, starts with these
      // words (lib/quickQuestions.ts, TITLE_INSTRUCTION).
      if (body.system?.startsWith("You name a saved question-and-answer")) {
        titleInstructions.push(body.system);
        res.end(
          sse(
            /proper name/.test(body.system)
              ? "Clara Haskil"
              : "Romanian pianist and composer",
          ),
        );
        return;
      }
      res.end(sse(ANSWER));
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
  page.locator("header").getByRole("button", { name: "Run", exact: true });
const composer = (page: Page) => page.getByLabel("Prompt");
const row = (page: Page, name: string) =>
  page.getByRole("treeitem", { name, exact: true });

async function saveKey(page: Page) {
  await page.locator("header").getByRole("button", { name: "Account" }).click();
  const account = page.getByRole("dialog", { name: "Account" });
  await account.getByRole("tab", { name: "Keys" }).click();
  await account.getByLabel("Anthropic API key:").fill(MOCK_KEY);
  await account.getByRole("button", { name: "Save" }).click();
  await expect(account.getByText("API key saved.")).toBeVisible();
  await account.getByRole("button", { name: "Close" }).click();
}

async function seed(page: Page, context: BrowserContext, tag: string) {
  const seeded = await seedSignedIn(context, {
    tag,
    notebookName: `Pianists E2E ${Date.now()}`,
  });
  await openSeededDiscussion(page, seeded);
  await saveKey(page);
  await expect(quickEntry(page)).toHaveCount(1, { timeout: 15_000 });
  return seeded;
}

test("12-D19: a quick question is titled with the proper name its answer is about (“Clara Haskil”), not a description", async ({
  page,
  context,
}) => {
  await seed(page, context, "p14-name");
  await quickEntry(page).click();
  await page.locator("[data-new-quick-question]").click();
  await expect(title(page)).toHaveText("New quick question");
  const asked = titleInstructions.length;
  await replaceComposerText(composer(page), QUESTION);
  await runButton(page).click();
  await expect(page.getByText(/was a Romanian pianist, admired/)).toBeVisible({
    timeout: 20_000,
  });
  await expect(title(page)).toHaveText("Clara Haskil", { timeout: 15_000 });
  await expect(row(page, "Clara Haskil")).toHaveCount(1);
  await expect(row(page, "Romanian pianist and composer")).toHaveCount(0);
  // One title request, with 12-D19's instruction.
  expect(titleInstructions.length).toBe(asked + 1);
  expect(titleInstructions.at(-1)).toMatch(/proper name/);
});

test("light: screenshot of the Run button idle with the darker green dot", async ({
  page,
  context,
}) => {
  test.skip(
    test.info().project.name !== "chromium" || !process.env.U31N_SHOTS,
    "screenshot for the report, local build only",
  );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light" });
  await seed(page, context, "p14-shots");
  await expectPageTheme(page, "light");
  await replaceComposerText(composer(page), "Name one late-starting pianist");
  await expect(runButton(page)).toBeEnabled();
  await page.waitForTimeout(600);
  const folder = process.env.U31N_SHOTS!;
  mkdirSync(folder, { recursive: true });
  await page.screenshot({
    path: path.join(folder, "summary-task-U31n-run-idle-light.png"),
  });
  await page.locator("header").screenshot({
    path: path.join(folder, "summary-task-U31n-run-idle-light-top-bar.png"),
  });
});
