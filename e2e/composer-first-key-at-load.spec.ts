import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

// Task U42b (from the Task U42a probe): a person's FIRST keystroke after a
// discussion opens must survive the discussion's load landing.
//
// On page load the latest discussion opens by itself (app/page.tsx), and
// the composer is already editable while the header says "Loading...".
// Text typed before the load is applied marks itself as the discussion's
// own, so the load leaves it alone. But a key that arrived a few
// milliseconds AFTER the hook had committed the loaded prompt (and bumped
// contentVersion), and before app/Composer.tsx's content sync ran, was
// overwritten: the sync was a useEffect, which runs after the browser has
// painted and handled input, and it called editor.commands.setContent()
// with the loaded prompt. Task U42a measured it: 16 keys lost in 600
// timed runs, every one 4-18 ms after the discussion's JSON was parsed.
// The fix makes that sync a useLayoutEffect, so it runs in the same task
// as React's commit and no key can land between the two.
//
// Each cycle here adds a new discussion (the newest opens on load) with a
// seeded prompt, holds its load, releases it, and presses one key at the
// moment React commits the loaded discussion (see installMarks) -- aimed
// at that window. The key must be in the composer and in the saved
// draft; the seeded prompt must not have replaced it.
//
// NOT in the CI e2e set (Task U42b, by the condition given with
// U42a-D1 (a)): e2e is a required check on main, and in 400 repeated runs
// in Docker one iPad WebKit run failed before its key, with
// "page.goto: WebKit encountered an internal error". It runs only when
// PACT_E2E_FIRST_KEY=1 is set:
//
//   PACT_E2E_FIRST_KEY=1 npx playwright test composer-first-key-at-load

interface LocalSupabaseStatus {
  API_URL: string;
  ANON_KEY: string;
  SERVICE_ROLE_KEY: string;
}

function getLocalSupabaseStatus(): LocalSupabaseStatus {
  const output = execFileSync("npx", ["supabase", "status", "-o", "json"], {
    encoding: "utf-8",
  });
  return JSON.parse(output) as LocalSupabaseStatus;
}

const CYCLES = Number(process.env.U42_CYCLES ?? 3);
const SEEDED = "SEEDED PROMPT";

test.setTimeout(30_000 + CYCLES * 10_000);
test.skip(
  process.env.PACT_E2E_FIRST_KEY !== "1",
  "Task U42b: kept out of the CI e2e set; set PACT_E2E_FIRST_KEY=1 to run it",
);

type Marks = {
  jsonParsed?: number;
  committed?: number;
  busyUntil?: number;
  firstInput?: number;
};

// In-page marks, per page load:
// - jsonParsed: this cycle's discussion JSON has been parsed (Task U42a's
//   "answer parsed" mark; the hook's commit follows in the same chain).
// - committed: React has committed the loaded discussion -- the header's
//   data-switch-ms attribute is set in the same state batch as the loaded
//   prompt and its contentVersion bump (app/useDiscussionExecution.ts).
//   The MutationObserver callback runs as a microtask right after that
//   commit, before any later task. With the old useEffect sync, the
//   editor's setContent had NOT run yet at this point; with the
//   useLayoutEffect sync it already has.
// - At "committed" the page tells the test (the u42Committed binding) and
//   then keeps its main thread busy for BUSY_MS, like a slow device. The
//   test presses its key in that time, so the key is queued at exactly
//   the moment Task U42a found keys being lost, instead of 2-6 % of the
//   time by chance.
// The discussion id to watch comes from sessionStorage, which the test
// sets before each cycle's navigation.
const BUSY_MS = 150;

async function installMarks(page: Page) {
  await page.addInitScript((busyMs: number) => {
    const w = window as unknown as {
      __u42: Marks;
      u42Committed?: () => void;
    };
    w.__u42 = {};
    const id = sessionStorage.getItem("u42id");
    if (!id) return;
    const origFetch = window.fetch.bind(window);
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const res = await origFetch(...args);
      const url = String(args[0] instanceof Request ? args[0].url : args[0]);
      const method = args[1]?.method ?? "GET";
      if (method === "GET" && url.includes(`/api/discussions?id=${id}`)) {
        const origJson = res.json.bind(res);
        res.json = async () => {
          const v = await origJson();
          w.__u42.jsonParsed ??= performance.now();
          return v;
        };
      }
      return res;
    };
    document.addEventListener(
      "beforeinput",
      () => {
        w.__u42.firstInput ??= performance.now();
      },
      true,
    );
    const observer = new MutationObserver(() => {
      if (w.__u42.committed != null) return;
      if (w.__u42.jsonParsed == null) return;
      if (!document.querySelector("header[data-switch-ms]")) return;
      w.__u42.committed = performance.now();
      observer.disconnect();
      w.u42Committed?.();
      const until = performance.now() + busyMs;
      while (performance.now() < until) {
        // busy: the test's key is queued meanwhile
      }
      w.__u42.busyUntil = performance.now();
    });
    observer.observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-switch-ms"],
      childList: true,
    });
  }, BUSY_MS);
}

function draftText(draft: unknown): string | null {
  if (!draft) return null;
  const parts = JSON.stringify(draft).match(/"text":"([^"]*)"/g) ?? [];
  return parts.map((m) => m.slice(8, -1)).join("");
}

test("the first key pressed as a discussion's load lands is kept, in the composer and in the draft", async ({
  page,
  context,
}, testInfo) => {
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = getLocalSupabaseStatus();
  const admin = createServiceClient(API_URL, SERVICE_ROLE_KEY);

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `e2e-first-key-${suffix}@example.com`;
  const password = "correct horse battery staple 42!";
  const { data: created, error: createUserError } =
    await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createUserError || !created.user) {
    throw createUserError ?? new Error("failed to create e2e test user");
  }
  const userId = created.user.id;
  const { data: notebook, error: notebookError } = await admin
    .from("notebooks")
    .insert({
      user_id: userId,
      name: `E2E first-key notebook ${suffix}`,
      category: "Dev Test",
    })
    .select()
    .single();
  expect(notebookError).toBeNull();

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
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password,
  });
  expect(signInError).toBeNull();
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

  let onCommitted: () => void = () => {};
  await page.exposeBinding("u42Committed", () => onCommitted());
  await installMarks(page);
  // sessionStorage is per origin: open the origin once so each cycle can
  // hand its discussion id to the init script before navigating.
  await page.goto("/");

  const results: {
    cycle: number;
    kept: boolean;
    composer: string;
    draft: string | null;
    inputMinusJson: number | null;
    committedMinusJson: number | null;
  }[] = [];

  for (let cycle = 0; cycle < CYCLES; cycle++) {
    const name = `First-key ${cycle} ${suffix}`;
    const { data: discussion, error: discussionError } = await admin
      .from("discussions")
      .insert({ notebook_id: notebook!.id, user_id: userId, name })
      .select()
      .single();
    expect(discussionError).toBeNull();
    const discussionId = discussion!.id as string;
    const { error: responseError } = await admin.from("responses").insert({
      discussion_id: discussionId,
      user_id: userId,
      prompt_text: SEEDED,
      prompt_content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: SEEDED }] },
        ],
      },
      response: "Seeded answer.",
      model: "m",
      resolved_model: "claude-sonnet-4-6",
    });
    expect(responseError).toBeNull();

    // Hold this discussion's GET requests (its history and its row, with
    // the draft) until released.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const matcher = (url: URL) =>
      url.pathname.startsWith("/api/") &&
      (url.search.includes(`discussionId=${discussionId}`) ||
        url.search.includes(`id=${discussionId}`));
    await page.route(matcher, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      await gate;
      await route.continue();
    });

    await page.evaluate(
      (id) => sessionStorage.setItem("u42id", id),
      discussionId,
    );
    await page.goto("/");
    await expect(page.getByText("Loading...", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    const prompt = page.getByLabel("Prompt");
    await prompt.click();

    const committed = new Promise<void>((r) => (onCommitted = r));
    release();
    // Press the key the moment the page reports the commit (see
    // installMarks): on the old code the content sync had not run yet.
    await committed;
    await page.keyboard.press("x");

    await expect(page.getByText("Loading...", { exact: true })).toHaveCount(0, {
      timeout: 15_000,
    });
    // Past the 2 s autosave debounce: wait until a draft is saved, or
    // 5 s at most (when the key was wiped there may be nothing to save).
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const { data } = await admin
        .from("discussions")
        .select("draft_content")
        .eq("id", discussionId)
        .single();
      if (draftText(data?.draft_content) !== null) break;
      await page.waitForTimeout(250);
    }
    const composer = (await prompt.innerText()).trim();
    const { data: row } = await admin
      .from("discussions")
      .select("draft_content")
      .eq("id", discussionId)
      .single();
    const draft = draftText(row?.draft_content);
    const marks = await page.evaluate(
      () => (window as unknown as { __u42: Marks }).__u42,
    );
    const inputMinusJson =
      marks.firstInput != null && marks.jsonParsed != null
        ? Math.round((marks.firstInput - marks.jsonParsed) * 10) / 10
        : null;
    const committedMinusJson =
      marks.committed != null && marks.jsonParsed != null
        ? Math.round((marks.committed - marks.jsonParsed) * 10) / 10
        : null;
    // Kept: the key is in the composer and in the saved draft. Typed
    // before the commit it is the whole prompt ("x"); typed after the
    // sync it follows the loaded prompt ("SEEDED PROMPTx"). Lost: the
    // loaded prompt replaced it.
    const kept = composer.includes("x") && (draft ?? "").includes("x");
    results.push({
      cycle,
      kept,
      composer,
      draft,
      inputMinusJson,
      committedMinusJson,
    });
    await page.unroute(matcher);
  }

  await testInfo.attach("first-key-cycles.json", {
    body: JSON.stringify(results, null, 2),
    contentType: "application/json",
  });
  if (process.env.U42_OUT) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(
      process.env.U42_OUT,
      JSON.stringify({
        project: testInfo.project.name,
        repeat: testInfo.repeatEachIndex,
        results,
      }) + "\n",
    );
  }
  const lost = results.filter((r) => !r.kept);
  expect(
    lost,
    `${lost.length} of ${results.length} first keys lost: ${JSON.stringify(lost)}`,
  ).toEqual([]);
});
