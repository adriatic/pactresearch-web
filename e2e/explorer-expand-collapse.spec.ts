import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { chooseNotebookInBar } from "./notebookBarHelpers";

// Verifies the real tree-view control (headless-tree) added to replace
// the hand-rolled "▼"/"▶" text-triangle: clicking a collapsed notebook
// row expands it and reveals its discussions, clicking again collapses
// it and hides them — through the actual rendered ARIA tree, not by
// reaching into component internals.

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

test("clicking a notebook row expands and collapses it, showing and hiding its discussions", async ({
  page,
  context,
}) => {
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = getLocalSupabaseStatus();
  const admin = createServiceClient(API_URL, SERVICE_ROLE_KEY);

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `e2e-expand-collapse-${suffix}@example.com`;
  const password = "correct horse battery staple 11!";
  const collapsedNotebookName = `E2E collapsed notebook ${suffix}`;
  const collapsedDiscussionName = `E2E collapsed discussion ${suffix}`;
  const activeNotebookName = `E2E active notebook ${suffix}`;
  const activeDiscussionName = `E2E active discussion ${suffix}`;

  const { data: created, error: createUserError } =
    await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
  if (createUserError || !created.user) {
    throw createUserError ?? new Error("failed to create e2e test user");
  }
  const userId = created.user.id;

  // Created first, so it's not the most recent discussion — its notebook
  // does not get auto-expanded, giving a genuine collapsed-by-default row
  // to test the click-to-expand/collapse control on.
  const { data: collapsedNotebook, error: collapsedNotebookError } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: collapsedNotebookName })
    .select()
    .single();
  expect(collapsedNotebookError).toBeNull();

  const { error: collapsedDiscussionError } = await admin
    .from("discussions")
    .insert({
      notebook_id: collapsedNotebook!.id,
      user_id: userId,
      name: collapsedDiscussionName,
    });
  expect(collapsedDiscussionError).toBeNull();

  // Created second — the most recent discussion overall, so
  // findLatestDiscussion picks it and auto-expands this notebook instead.
  const { data: activeNotebook, error: activeNotebookError } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: activeNotebookName })
    .select()
    .single();
  expect(activeNotebookError).toBeNull();

  const { error: activeDiscussionError } = await admin
    .from("discussions")
    .insert({
      notebook_id: activeNotebook!.id,
      user_id: userId,
      name: activeDiscussionName,
    });
  expect(activeDiscussionError).toBeNull();

  // Real session, real cookies — same pattern as the other E2E specs.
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

  const collapsedNotebookRow = page.getByRole("treeitem", {
    name: collapsedNotebookName,
  });
  const collapsedDiscussionRow = page.getByRole("treeitem", {
    name: collapsedDiscussionName,
  });

  // The active discussion's notebook is current at the start, and its
  // discussion is shown: the page has loaded and settled.
  await expect(
    page.getByRole("treeitem", { name: activeDiscussionName }),
  ).toBeVisible();

  // Task U31a: the Explorer shows only the current notebook, so the
  // other notebook is reached through the Notebook bar. A notebook that
  // becomes current opens expanded, showing its discussions...
  await chooseNotebookInBar(page, collapsedNotebookName);
  await expect(collapsedNotebookRow).toHaveAttribute("aria-expanded", "true");
  await expect(collapsedDiscussionRow).toBeVisible();

  // ...and its row still collapses and expands on a click.
  await collapsedNotebookRow.click();
  await expect(collapsedNotebookRow).toHaveAttribute("aria-expanded", "false");
  await expect(collapsedDiscussionRow).toHaveCount(0);

  await collapsedNotebookRow.click();
  await expect(collapsedNotebookRow).toHaveAttribute("aria-expanded", "true");
  await expect(collapsedDiscussionRow).toBeVisible();
});

test("expand/collapse state survives a page reload, and auto-expand for the active discussion still overrides a stored collapsed preference", async ({
  page,
  context,
}) => {
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = getLocalSupabaseStatus();
  const admin = createServiceClient(API_URL, SERVICE_ROLE_KEY);

  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `e2e-expand-collapse-reload-${suffix}@example.com`;
  const password = "correct horse battery staple 12!";
  const otherNotebookName = `E2E reload other notebook ${suffix}`;
  const otherDiscussionName = `E2E reload other discussion ${suffix}`;
  const activeNotebookName = `E2E reload active notebook ${suffix}`;
  const activeDiscussionName = `E2E reload active discussion ${suffix}`;

  const { data: created, error: createUserError } =
    await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
  if (createUserError || !created.user) {
    throw createUserError ?? new Error("failed to create e2e test user");
  }
  const userId = created.user.id;

  // Created first, so it's not the most recent discussion — collapsed by
  // default, same as the other test's setup.
  const { data: otherNotebook, error: otherNotebookError } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: otherNotebookName })
    .select()
    .single();
  expect(otherNotebookError).toBeNull();

  const { error: otherDiscussionError } = await admin
    .from("discussions")
    .insert({
      notebook_id: otherNotebook!.id,
      user_id: userId,
      name: otherDiscussionName,
    });
  expect(otherDiscussionError).toBeNull();

  // Created second — the most recent discussion, so it's the one
  // findLatestDiscussion picks and its notebook auto-expands.
  const { data: activeNotebook, error: activeNotebookError } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: activeNotebookName })
    .select()
    .single();
  expect(activeNotebookError).toBeNull();

  const { error: activeDiscussionError } = await admin
    .from("discussions")
    .insert({
      notebook_id: activeNotebook!.id,
      user_id: userId,
      name: activeDiscussionName,
    });
  expect(activeDiscussionError).toBeNull();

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

  const otherNotebookRow = page.getByRole("treeitem", {
    name: otherNotebookName,
  });
  const otherDiscussionRow = page.getByRole("treeitem", {
    name: otherDiscussionName,
  });
  const activeNotebookRow = page.getByRole("treeitem", {
    name: activeNotebookName,
  });
  const activeDiscussionRow = page.getByRole("treeitem", {
    name: activeDiscussionName,
  });

  // Starting state: the active discussion's notebook is current and
  // expanded. Task U31a: the other notebook is not in the Explorer at
  // all until it is chosen in the Notebook bar.
  await expect(activeDiscussionRow).toBeVisible();
  await expect(activeNotebookRow).toHaveAttribute("aria-expanded", "true");
  await expect(otherNotebookRow).toHaveCount(0);

  // Choosing the other notebook opens it expanded; choosing the active
  // one again brings it back expanded.
  await chooseNotebookInBar(page, otherNotebookName);
  await expect(otherNotebookRow).toHaveAttribute("aria-expanded", "true");
  await expect(otherDiscussionRow).toBeVisible();
  await expect(activeNotebookRow).toHaveCount(0);
  await chooseNotebookInBar(page, activeNotebookName);
  await expect(activeNotebookRow).toHaveAttribute("aria-expanded", "true");

  // Manually collapse the active notebook -- explicitly against the
  // auto-expand rule.
  await activeNotebookRow.click();
  await expect(activeNotebookRow).toHaveAttribute("aria-expanded", "false");
  await expect(activeDiscussionRow).toHaveCount(0);

  await page.reload();

  // Auto-expand for the active discussion still overrides the stored
  // "collapsed" preference after a reload: the notebook holding the
  // (still) active discussion is current and expanded again.
  await expect(
    page.getByRole("treeitem", { name: activeNotebookName }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByRole("treeitem", { name: activeDiscussionName }),
  ).toBeVisible();
});
