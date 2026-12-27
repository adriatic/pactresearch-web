import { test, expect, type Page, type BrowserContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { replaceComposerText } from "./composerText";
import {
  ASK_ONE_ITEM,
  chooseFromAnswerLine,
  openAnswerLineMenu,
} from "./answerLineMenuHelpers";

// Task 71 Stage 2. Choosing which earlier turns and pictures go with one
// question. Task U31d: chosen in the View bar's Context list now, which
// replaced the line under the prompt box (Choose... and Send all turns). The run itself is answered by a stand-in here (page.route), so
// these tests check what the PAGE asks for; the integration tests
// (execute-route) check that the server sends exactly that to the model.
// Runs in chromium and webkit-ipad.

function status(): {
  API_URL: string;
  ANON_KEY: string;
  SERVICE_ROLE_KEY: string;
} {
  return JSON.parse(
    execFileSync("npx", ["supabase", "status", "-o", "json"], {
      encoding: "utf-8",
    }),
  );
}

// A 1x1 PNG, so the pictures render as real images.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

async function seed(
  page: Page,
  context: BrowserContext,
  pictures: boolean,
): Promise<{ ids: string[]; notebookName: string; discussionName: string }> {
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = status();
  const admin = createServiceClient(API_URL, SERVICE_ROLE_KEY);
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `e2e-history-choice-${suffix}@example.com`;
  const password = "correct horse battery staple 71!";
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !created.user) throw error ?? new Error("no user");
  const userId = created.user.id;

  const notebookName = `E2E choice notebook ${suffix}`;
  const discussionName = `E2E choice discussion ${suffix}`;
  const { data: notebook } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: notebookName })
    .select()
    .single();
  const { data: discussion } = await admin
    .from("discussions")
    .insert({
      notebook_id: notebook!.id,
      user_id: userId,
      name: discussionName,
    })
    .select()
    .single();

  const rows = [];
  for (let i = 0; i < 3; i++) {
    const content: unknown[] = [
      {
        type: "paragraph",
        content: [{ type: "text", text: `Question ${i + 1}` }],
      },
    ];
    if (pictures) {
      const path = `${userId}/${discussion!.id}/choice-${i}.png`;
      await admin.storage
        .from("prompt-images")
        .upload(path, PNG, { contentType: "image/png" });
      content.push({
        type: "image",
        attrs: { src: `/api/prompt-images/${path}` },
      });
    }
    rows.push({
      discussion_id: discussion!.id,
      user_id: userId,
      prompt_text: `Question ${i + 1}`,
      prompt_content: { type: "doc", content },
      response: `Answer ${i + 1}`,
      model: "m",
      resolved_model: "claude-sonnet-4-6",
      created_at: new Date(Date.UTC(2026, 8, 3, 10, i)).toISOString(),
    });
  }
  const { data: inserted } = await admin
    .from("responses")
    .insert(rows)
    .select("id, created_at")
    .order("created_at", { ascending: true });

  const jar: { name: string; value: string }[] = [];
  const client = createServerClient(API_URL, ANON_KEY, {
    cookies: {
      getAll: () => jar,
      setAll: (all) =>
        all.forEach(({ name, value }) => {
          const existing = jar.find((c) => c.name === name);
          if (existing) existing.value = value;
          else jar.push({ name, value });
        }),
    },
  });
  await client.auth.signInWithPassword({ email, password });
  await context.addCookies(
    jar.map(({ name, value }) => ({
      name,
      value,
      domain: "localhost",
      path: "/",
      secure: false,
      httpOnly: false,
      sameSite: "Lax" as const,
    })),
  );

  await page.goto("/");
  await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
  const notebookRow = page.getByRole("treeitem", { name: notebookName });
  const discussionRow = page.getByRole("treeitem", { name: discussionName });
  await expect(async () => {
    if ((await discussionRow.count()) === 0) {
      await notebookRow.locator("h3").click();
    }
    await expect(discussionRow).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await discussionRow.click();
  await expect(page.getByText("Answer 3")).toBeVisible({ timeout: 15_000 });
  return { ids: inserted!.map((r) => r.id), notebookName, discussionName };
}

// Answers the run with a stand-in and records what the page asked for.
async function captureRuns(page: Page) {
  const bodies: { context?: { turnIds?: string[]; picturesOff?: string[] } }[] =
    [];
  await page.route("**/api/execute", async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ response: "done", resolved_model: "mock" }),
    });
  });
  return bodies;
}

async function run(page: Page, text: string) {
  await replaceComposerText(page.getByLabel("Prompt"), text);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/execute")),
    page.getByRole("button", { name: "Run", exact: true }).click(),
  ]);
}

const next = (page: Page) => page.locator("[data-context-next]");
const panelLine = (page: Page) => page.locator("[data-context-line]");

async function openContext(page: Page) {
  await page.getByRole("tab", { name: "Context" }).click();
  await expect(page.locator("[data-context-panel]")).toBeVisible();
}

test.setTimeout(60_000);

test("with pictures, the Context line shows what goes with the question, and nothing is chosen until asked", async ({
  page,
  context,
}) => {
  await seed(page, context, true);
  await expect(next(page)).toHaveText("Next Run sends all 3 earlier answers");
  await openContext(page);
  await expect(panelLine(page)).toHaveText(
    /^Next Run sends all 3 earlier answers · 3 pictures · size: Small \(about [\d,]+\)$/,
  );
  const bodies = await captureRuns(page);
  await run(page, "What do the pictures show?");
  expect(bodies[0].context).toBeUndefined();
});

test("Context list: leaving one turn's pictures out is what the run asks for, and it resets afterwards", async ({
  page,
  context,
}) => {
  const { ids } = await seed(page, context, true);
  await openContext(page);
  // Oldest first.
  const rows = page.locator("[data-context-turn]");
  await expect(rows.first()).toHaveAttribute("data-context-turn", "1");
  await expect(rows.first()).toContainText("Question 1");
  await page
    .locator('[data-context-turn="2"]')
    .getByLabel("send its picture")
    .click();
  await expect(panelLine(page)).toContainText(
    "all 3 earlier answers · 2 of 3 pictures",
  );
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends all 3 earlier answers",
  );

  const bodies = await captureRuns(page);
  await run(page, "Compare them.");
  expect(bodies[0].context).toEqual({ turnIds: ids, picturesOff: [ids[1]] });
  // One question only: back to everything.
  await expect(panelLine(page)).toContainText(
    "all 3 earlier answers · 3 pictures",
  );
  await expect(next(page)).toHaveText("Next Run sends all 3 earlier answers");
});

test("Ask about this answer only sends just that turn", async ({
  page,
  context,
}) => {
  const { ids } = await seed(page, context, true);
  // Task U31i (11-D13): from the first Answer line's menu, no longer a
  // button under the answer.
  await chooseFromAnswerLine(page, 1, ASK_ONE_ITEM);
  await expect(next(page)).toHaveText(
    "Your choice. Next Run sends 1 of 3 earlier answers",
  );
  await expect(panelLine(page)).toContainText(
    "1 of 3 earlier answers · 1 of 3 pictures",
  );
  const bodies = await captureRuns(page);
  await run(page, "Tell me more about this one.");
  expect(bodies[0].context).toEqual({ turnIds: [ids[0]] });
});

test("Uncheck all and Check all", async ({ page, context }) => {
  await seed(page, context, true);
  await openContext(page);
  await page.getByRole("button", { name: "Uncheck all" }).click();
  await expect(panelLine(page)).toContainText(
    "none of 3 earlier answers · 0 of 3 pictures",
  );
  await page
    .locator('[data-context-turn="3"]')
    .locator("[data-context-check]")
    .check();
  await expect(panelLine(page)).toContainText(
    "1 of 3 earlier answers · 1 of 3 pictures",
  );
  await page.getByRole("button", { name: "Check all", exact: true }).click();
  await expect(panelLine(page)).toContainText(
    "all 3 earlier answers · 3 pictures",
  );
  await expect(next(page)).toHaveText("Next Run sends all 3 earlier answers");
});

test("a short discussion without pictures runs exactly as before", async ({
  page,
  context,
}) => {
  await seed(page, context, false);
  await expect(next(page)).toHaveText("Next Run sends all 3 earlier answers");
  const bodies = await captureRuns(page);
  await run(page, "And then?");
  expect(bodies[0].context).toBeUndefined();
  // Task U31i (11-D13): Ask about this answer only is in each Answer
  // line's menu now, not under the answers.
  await expect(
    page.getByRole("button", { name: "Ask about this answer only" }),
  ).toHaveCount(0);
  const menu = await openAnswerLineMenu(page, 1);
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Continue from this answer",
    "Ask about this answer only",
  ]);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("on the iPad the Context list is easy to tap: every row at least 44 points tall", async ({
  page,
  context,
}) => {
  test.skip(
    test.info().project.name !== "webkit-ipad",
    "touch sizes are for the iPad",
  );
  await seed(page, context, true);
  await openContext(page);
  // Each line's text (it shows the answer) and each "send its picture".
  const labels = page.locator(
    "[data-context-panel] [data-context-show], [data-context-panel] label",
  );
  await expect(labels).toHaveCount(6);
  for (let i = 0; i < 6; i++) {
    const box = (await labels.nth(i).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  for (const name of ["Check all", "Uncheck all", "Ask the LLM"]) {
    const box = (await page
      .getByRole("button", { name, exact: true })
      .boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  const tab = (await page.getByRole("tab", { name: "Context" }).boundingBox())!;
  expect(tab.height).toBeGreaterThanOrEqual(44);
});
