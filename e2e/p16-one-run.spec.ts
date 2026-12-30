import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { standInPort } from "./standInPorts";
import { replaceComposerText } from "./composerText";
import { openSeededDiscussion, seedSignedIn } from "./themeHelpers";

// Task U31p (prototype P16), finding P15-F1: one Run click ran a prompt
// twice; the second answer began "I appreciate you asking again".
//
// The whole chain runs: page, /api/execute and a local stand-in for the
// model, which numbers its answers ("Answer 1", "Answer 2"), so a second
// model call shows. Each test starts one Run in a way that could start
// two, and counts the runs saved in the discussion.
//
// The browser's own resend of a request is imitated with page.route: the
// page's request goes to the server, its answer is dropped (as when the
// connection breaks before the answer arrives), and the same request is
// sent again, whose answer the page gets. On P15 that saved two runs and
// showed "Answer 2"; on P16 the server answers the repeat with the saved
// run.

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

let MOCK_KEY = "";
let server: Server;
let calls = 0;

const PROMPT = "Name one recording Clara Haskil made.";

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
  const port = standInPort("p16-one-run", workerInfo);
  MOCK_KEY = `sk-ant-e2e-mock-${port}`;
  server = createServer((req, res) => {
    req.on("data", () => {});
    req.on("end", () => {
      const n = ++calls;
      // Long enough that a second trigger lands while the Run is going.
      setTimeout(() => {
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(sse(`Answer ${n}`));
      }, 1500);
    });
  });
  await new Promise<void>((resolve) =>
    server.listen(port, "127.0.0.1", resolve),
  );
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const runButton = (page: Page) => page.locator("header button.top-bar-run");
const composer = (page: Page) => page.getByLabel("Prompt");

type Seeded = Awaited<ReturnType<typeof seedSignedIn>>;

async function seed(
  page: Page,
  context: BrowserContext,
  tag: string,
): Promise<Seeded> {
  const seeded = await seedSignedIn(context, {
    tag,
    notebookName: `Edit tab test ${Date.now()}`,
  });
  await openSeededDiscussion(page, seeded);
  await page.locator("header").getByRole("button", { name: "Account" }).click();
  const account = page.getByRole("dialog", { name: "Account" });
  await account.getByRole("tab", { name: "Keys" }).click();
  await account.getByLabel("Anthropic API key:").fill(MOCK_KEY);
  await account.getByRole("button", { name: "Save" }).click();
  await expect(account.getByText("API key saved.")).toBeVisible();
  await account.getByRole("button", { name: "Close" }).click();
  await replaceComposerText(composer(page), PROMPT);
  calls = 0;
  return seeded;
}

async function savedRuns(seeded: Seeded) {
  const { data } = await seeded.admin
    .from("responses")
    .select("id, response")
    .eq("discussion_id", seeded.discussionId);
  return data ?? [];
}

// The Run has ended, and stays ended long enough for anything late
// (a second request, the lock poll every 3 seconds) to have shown.
async function runEnded(page: Page) {
  await expect(runButton(page)).toHaveText("Run", { timeout: 30_000 });
  await expect(runButton(page)).toBeEnabled();
  await page.waitForTimeout(4000);
  await expect(runButton(page)).toHaveText("Run");
}

async function expectOneRun(page: Page, seeded: Seeded) {
  await runEnded(page);
  const runs = await savedRuns(seeded);
  expect(runs.map((r) => r.response)).toEqual(["Answer 1"]);
  expect(calls).toBe(1);
  await expect(page.locator("[data-transcript-entry]")).toHaveCount(1);
  await expect(page.getByText("Answer 1").first()).toBeVisible();
  await expect(page.getByText("Answer 2")).toHaveCount(0);
}

test("P15-F1: the Run's request sent again after its answer was lost saves one run", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, "p16-resend");
  let resent = false;
  await page.route("**/api/execute", async (route) => {
    if (resent) return route.continue();
    resent = true;
    // The first answer never reaches the page; the same request goes again.
    await route.fetch();
    await route.fulfill({ response: await route.fetch() });
  });
  await runButton(page).click();
  await expectOneRun(page, seeded);
  expect(resent).toBe(true);
});

test("the same request sent again while the Run is still answering saves one run", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, "p16-overlap");
  let body = "";
  page.on("request", (request) => {
    if (request.url().endsWith("/api/execute")) body = request.postData() ?? "";
  });
  await runButton(page).click();
  await expect(runButton(page)).toHaveText("Running…");
  await expect.poll(() => body).not.toBe("");
  const again = await page.request.post("/api/execute", {
    data: JSON.parse(body),
  });
  expect(again.status()).toBe(200);
  await expectOneRun(page, seeded);
});

test("the same request sent again after the Run ended saves one run", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, "p16-replay");
  let body = "";
  page.on("request", (request) => {
    if (request.url().endsWith("/api/execute")) body = request.postData() ?? "";
  });
  await runButton(page).click();
  await runEnded(page);
  const again = await page.request.post("/api/execute", {
    data: JSON.parse(body),
  });
  expect(again.status()).toBe(200);
  expect((await again.json()).response).toBe("Answer 1");
  await expectOneRun(page, seeded);
});

test("a double click on Run saves one run", async ({ page, context }) => {
  const seeded = await seed(page, context, "p16-dblclick");
  await runButton(page).dblclick();
  await expectOneRun(page, seeded);
});

test("a click on Run and Cmd-Enter in the Composer at once save one run", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, "p16-click-key");
  await composer(page).focus();
  // Both in the same moment, before React draws the disabled button.
  await page.evaluate(() => {
    const run = document.querySelector<HTMLButtonElement>(
      "header button.top-bar-run",
    )!;
    const editor = document.querySelector<HTMLElement>(".ProseMirror")!;
    run.click();
    editor.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        metaKey: true,
        ctrlKey: !navigator.platform.startsWith("Mac"),
        bubbles: true,
        cancelable: true,
      }),
    );
    run.click();
  });
  await expectOneRun(page, seeded);
});

test("asking the same prompt again after its answer arrived runs it again", async ({
  page,
  context,
}) => {
  const seeded = await seed(page, context, "p16-again");
  await runButton(page).click();
  await runEnded(page);
  await expect(composer(page)).toHaveText(PROMPT);
  await runButton(page).click();
  await runEnded(page);
  const runs = await savedRuns(seeded);
  expect(runs.map((r) => r.response).sort()).toEqual(["Answer 1", "Answer 2"]);
  await expect(page.locator("[data-transcript-entry]")).toHaveCount(2);
});
