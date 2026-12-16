import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { docToPlainText, type RichContent } from "@/lib/richContent";

// The Run action moved out of the composer and into the global header,
// alongside New Notebook / Import / Settings / Account / Model. What
// matters and is pinned here: it acts on the *currently selected*
// discussion using that discussion's own composer text, it is disabled
// when no discussion is selected (matching the other header buttons'
// applicability gating) or when that discussion's composer is empty or
// whitespace-only, it updates live as the user types (no separate
// save/submit step), it reflects a discussion switch's restored draft
// correctly, and the composer itself no longer carries a Run control of
// its own.
//
// /api/execute is mocked at the browser network layer for the same reason
// as execute-result-no-raw-json.spec.ts: no ANTHROPIC_API_KEY is
// configured locally, and the client code path exercised is identical
// either way.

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

test.setTimeout(60_000);

test("Run lives in the header, is the page's only Run control, and runs the selected discussion's composer text", async ({
  page,
  context,
}) => {
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = getLocalSupabaseStatus();
  const admin = createServiceClient(API_URL, SERVICE_ROLE_KEY);

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `e2e-header-run-${suffix}@example.com`;
  const password = "correct horse battery staple 23!";
  const notebookName = `E2E header-run notebook ${suffix}`;
  const discussionName = `E2E header-run discussion ${suffix}`;

  const { data: created, error: createUserError } =
    await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createUserError || !created.user) {
    throw createUserError ?? new Error("failed to create e2e test user");
  }
  const userId = created.user.id;

  const { data: notebook, error: notebookError } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: notebookName, category: "Dev Test" })
    .select()
    .single();
  expect(notebookError).toBeNull();

  const { data: discussion, error: discussionError } = await admin
    .from("discussions")
    .insert({
      notebook_id: notebook!.id,
      user_id: userId,
      name: discussionName,
    })
    .select()
    .single();
  expect(discussionError).toBeNull();

  const capturedCookies: { name: string; value: string }[] = [];
  const jarClient = createServerClient(API_URL, ANON_KEY, {
    cookies: {
      getAll: () => capturedCookies,
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value }) => {
          const existing = capturedCookies.find((c) => c.name === name);
          if (existing) {
            existing.value = value;
          } else {
            capturedCookies.push({ name, value });
          }
        });
      },
    },
  });
  const { error: signInError } = await jarClient.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError) throw signInError;

  await context.addCookies(
    capturedCookies.map(({ name, value }) => ({
      name,
      value,
      domain: "localhost",
      path: "/",
      secure: false,
      httpOnly: false,
      sameSite: "Lax" as const,
    })),
  );

  const responseText = "# Ran from the header\n\nIt **worked**.";
  let executedPromptText: string | null = null;
  await page.route("**/api/execute", async (route) => {
    const body = route.request().postDataJSON() as {
      promptContent?: RichContent;
    };
    executedPromptText = body.promptContent
      ? docToPlainText(body.promptContent)
      : null;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        response: responseText,
        resolved_model: "claude-sonnet-4-6-mock",
      }),
    });
  });

  // The discussion's own load: the composer's content is set from it.
  // Registered before goto, since the app starts this load on its own
  // (it auto-selects the most recent discussion).
  const discussionLoaded = page.waitForResponse(
    (r) =>
      r.request().method() === "GET" &&
      r.url().includes(`/api/discussions?id=${discussion!.id}`),
  );

  await page.goto("/");

  // The Run button is in the header, not the composer. Scoped to the
  // <header> specifically so this can't accidentally pass on a stray
  // Run control living somewhere else on the page.
  const headerRun = page.locator("header").getByRole("button", { name: "Run" });
  await expect(headerRun).toBeVisible();
  // exact: true. Accessible-name matching is a case-insensitive SUBSTRING
  // match, and task 54 labels each tree row's "⋮" trigger "Actions for
  // <row name>" -- this spec's own rows are named "E2E header-run ...",
  // so the loose matcher counted those triggers as Run controls. It did
  // so only when the tree had finished rendering before this line ran,
  // which made it an intermittent failure rather than an obvious one.
  //
  // The assertion is unchanged in strength: a duplicate Run control (the
  // composer-level one this spec exists to keep out) would be named
  // exactly "Run" too, so it would still be caught.
  await expect(
    page.getByRole("button", { name: "Run", exact: true }),
  ).toHaveCount(1);

  // This account has a discussion, and the app auto-selects the most
  // recent one on load (page.tsx's findLatestDiscussion) — so Run is
  // applicable immediately. The no-selection case is its own test below,
  // which needs an account with no discussions at all to reach.
  //
  // Expanding is retried rather than done once: the Explorer's
  // notebook/discussion fetch is async and the auto-expand follows it, so
  // a single "click if not visible" can land on an already-expanded row
  // and collapse it. Each pass toggles at most once, then re-checks.
  const notebookRow = page.getByRole("treeitem", { name: notebookName });
  const discussionRow = page.getByRole("treeitem", { name: discussionName });
  await expect(notebookRow).toBeVisible();
  await expect(async () => {
    if ((await discussionRow.count()) === 0) {
      await notebookRow.locator("h3").click();
    }
    await expect(discussionRow).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });

  await discussionRow.click();

  // This discussion has no saved draft, so its composer loads empty --
  // Run must be disabled even though a discussion is selected.
  const prompt = page.getByLabel("Prompt");
  await expect(prompt).toHaveText("");
  await expect(headerRun).toBeDisabled();

  // Let the discussion's own load settle before driving the composer,
  // so it cannot land in the middle of the typing below. Task U35a: this
  // waits for the load itself instead of a fixed 1 second. Its response
  // arriving is not enough: the app applies it a moment later (after the
  // discussion's responses are fetched too), and the composer header
  // shows "Loading..." until then. The name replaces it in the same
  // update that sets the composer's content.
  await discussionLoaded;
  await expect(page.getByText("Loading...", { exact: true })).toHaveCount(0);
  await expect(prompt).toHaveText("");

  // Task U35a: the composer's text is replaced the way a person does it,
  // select-all from the keyboard and then type, not with fill(). fill()
  // selects the old text in the DOM and types at once; in Chromium the
  // typing can arrive before the browser's selectionchange event, so
  // ProseMirror still has its old cursor: fill("") deletes nothing, and
  // fill("   ") adds the spaces to the old text. Run then rightly stays
  // enabled, and the test failed (in a local probe, 80 to 89 times in
  // 200). Select-all from the keyboard goes through ProseMirror itself,
  // so its selection is right before the typing.
  const replacePrompt = async (text: string) => {
    await prompt.press("ControlOrMeta+a");
    if (text) await page.keyboard.insertText(text);
    else await prompt.press("Delete");
  };

  // Enables live as the user types -- no separate save/submit step.
  const promptText = `header run prompt ${suffix}`;
  await replacePrompt(promptText);
  await expect(prompt).toHaveText(promptText);
  await expect(headerRun).toBeEnabled();

  // Whitespace-only doesn't count as content.
  await replacePrompt("   \n\t  ");
  await expect(prompt).not.toHaveText(/header run prompt/);
  await expect(headerRun).toBeDisabled();

  // Clearing back to empty disables it again.
  await replacePrompt(promptText);
  await expect(prompt).toHaveText(promptText);
  await expect(headerRun).toBeEnabled();
  await replacePrompt("");
  await expect(prompt).toHaveText("");
  await expect(headerRun).toBeDisabled();

  // It runs the selected discussion's own composer text.
  await replacePrompt(promptText);
  await expect(prompt).toHaveText(promptText);
  await expect(headerRun).toBeEnabled();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/execute")),
    headerRun.click(),
  ]);

  // Retargeted (task 49). This asserted Run went back to DISABLED after
  // the run, which was right when a completed run cleared the composer.
  // Task 44 item B2 reversed that -- the prompt is retained so it can be
  // revised and resent -- so Run is correctly enabled again once the run
  // finishes. execute-result-no-raw-json.spec.ts was retargeted for the
  // same reason at the time; this one was missed because the suite was
  // too noisy then to notice, and it only failed intermittently: the old
  // assertion still passed whenever it happened to be evaluated while
  // `loading` was briefly true.
  //
  // The invariant worth keeping is that the run finished cleanly rather
  // than sticking, which is what the label check and the enabled state
  // now say together.
  await expect(headerRun).not.toHaveText("Running...");
  await expect(headerRun).toBeEnabled();
  await expect(prompt).toHaveText(promptText);

  expect(executedPromptText).toBe(promptText);
  await expect(
    page.getByRole("heading", { name: "Ran from the header" }),
  ).toBeVisible();
});

test("the header Run button reflects each discussion's own draft when switching between them", async ({
  page,
  context,
}) => {
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = getLocalSupabaseStatus();
  const admin = createServiceClient(API_URL, SERVICE_ROLE_KEY);

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `e2e-header-run-switch-${suffix}@example.com`;
  const password = "correct horse battery staple 26!";
  const notebookName = `E2E header-run switch notebook ${suffix}`;
  const emptyDiscussionName = `E2E header-run empty draft ${suffix}`;
  const draftDiscussionName = `E2E header-run saved draft ${suffix}`;

  const { data: created, error: createUserError } =
    await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createUserError || !created.user) {
    throw createUserError ?? new Error("failed to create e2e test user");
  }
  const userId = created.user.id;

  const { data: notebook, error: notebookError } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: notebookName, category: "Dev Test" })
    .select()
    .single();
  expect(notebookError).toBeNull();

  // One discussion with no draft, one with a persisted, non-empty draft
  // -- exactly the two states switching between them must reflect
  // correctly, per this task's own verification checklist.
  const { error: discussionsError } = await admin.from("discussions").insert([
    {
      notebook_id: notebook!.id,
      user_id: userId,
      name: emptyDiscussionName,
      draft_prompt_text: null,
    },
    {
      notebook_id: notebook!.id,
      user_id: userId,
      name: draftDiscussionName,
      draft_prompt_text: "a saved draft with real content",
    },
  ]);
  expect(discussionsError).toBeNull();

  const capturedCookies: { name: string; value: string }[] = [];
  const jarClient = createServerClient(API_URL, ANON_KEY, {
    cookies: {
      getAll: () => capturedCookies,
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value }) => {
          const existing = capturedCookies.find((c) => c.name === name);
          if (existing) {
            existing.value = value;
          } else {
            capturedCookies.push({ name, value });
          }
        });
      },
    },
  });
  const { error: signInError } = await jarClient.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError) throw signInError;

  await context.addCookies(
    capturedCookies.map(({ name, value }) => ({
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

  const headerRun = page.locator("header").getByRole("button", { name: "Run" });
  const notebookRow = page.getByRole("treeitem", { name: notebookName });
  const emptyRow = page.getByRole("treeitem", { name: emptyDiscussionName });
  const draftRow = page.getByRole("treeitem", { name: draftDiscussionName });

  await expect(notebookRow).toBeVisible();
  await expect(async () => {
    if ((await emptyRow.count()) === 0) {
      await notebookRow.locator("h3").click();
    }
    await expect(emptyRow).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });

  // Switching to the empty-draft discussion leaves Run disabled.
  await emptyRow.click();
  await expect(page.getByLabel("Prompt")).toHaveText("");
  await expect(headerRun).toBeDisabled();

  // Switching to the saved-draft discussion enables it, with no typing.
  await draftRow.click();
  await expect(page.getByLabel("Prompt")).toHaveText(
    "a saved draft with real content",
  );
  await expect(headerRun).toBeEnabled();

  // Switching back to the empty one disables it again.
  await emptyRow.click();
  await expect(page.getByLabel("Prompt")).toHaveText("");
  await expect(headerRun).toBeDisabled();
});

test("the header Run button is disabled when no discussion is selected", async ({
  page,
  context,
}) => {
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = getLocalSupabaseStatus();
  const admin = createServiceClient(API_URL, SERVICE_ROLE_KEY);

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `e2e-header-run-none-${suffix}@example.com`;
  const password = "correct horse battery staple 25!";
  const notebookName = `E2E header-run empty notebook ${suffix}`;

  const { data: created, error: createUserError } =
    await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createUserError || !created.user) {
    throw createUserError ?? new Error("failed to create e2e test user");
  }

  // A notebook with no discussions at all: findLatestDiscussion has
  // nothing to auto-select, which is the only way to reach the
  // no-selection state on load.
  const { error: notebookError } = await admin
    .from("notebooks")
    .insert({
      user_id: created.user.id,
      name: notebookName,
      category: "Dev Test",
    })
    .select()
    .single();
  expect(notebookError).toBeNull();

  const capturedCookies: { name: string; value: string }[] = [];
  const jarClient = createServerClient(API_URL, ANON_KEY, {
    cookies: {
      getAll: () => capturedCookies,
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value }) => {
          const existing = capturedCookies.find((c) => c.name === name);
          if (existing) {
            existing.value = value;
          } else {
            capturedCookies.push({ name, value });
          }
        });
      },
    },
  });
  const { error: signInError } = await jarClient.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError) throw signInError;

  await context.addCookies(
    capturedCookies.map(({ name, value }) => ({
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

  // Task 91: the hint says how to get a discussion; one notebook exists.
  await expect(
    page.getByText(
      "Pick a discussion in the tree, add a discussion to a notebook (three-dots menu, then Add discussion), or press New Notebook.",
    ),
  ).toBeVisible();
  await expect(
    page.locator("header").getByRole("button", { name: "Run" }),
  ).toBeDisabled();
});
