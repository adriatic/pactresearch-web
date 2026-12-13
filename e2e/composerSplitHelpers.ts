import { expect, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

// Task U20a. Shared by the composer-split specs: a signed-in user whose
// only discussion has one long response, so the transcript overflows.

export const SHORT_PROMPT = "Explain the PACT flow please"; // 28 characters
export const LONG_RESPONSE_END = "end of the long response";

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

export async function openDiscussionWithLongResponse(
  page: Page,
  context: BrowserContext,
  label: string,
) {
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = getLocalSupabaseStatus();
  const admin = createServiceClient(API_URL, SERVICE_ROLE_KEY);
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const email = `e2e-composer-split-${label}-${suffix}@example.com`;
  const password = "correct horse battery staple 20!";

  const { data: created, error: createUserError } =
    await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (createUserError || !created.user) {
    throw createUserError ?? new Error("failed to create e2e test user");
  }
  const userId = created.user.id;

  const { data: notebook, error: notebookError } = await admin
    .from("notebooks")
    .insert({ user_id: userId, name: `U20a ${suffix}`, category: "Dev Test" })
    .select()
    .single();
  expect(notebookError).toBeNull();
  const { data: discussion, error: discussionError } = await admin
    .from("discussions")
    .insert({
      notebook_id: notebook!.id,
      user_id: userId,
      name: `U20a discussion ${suffix}`,
    })
    .select()
    .single();
  expect(discussionError).toBeNull();
  const { error: responsesError } = await admin.from("responses").insert({
    discussion_id: discussion!.id,
    user_id: userId,
    prompt_text: "An earlier prompt",
    response: `${"Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(80)} (${LONG_RESPONSE_END})`,
    resolved_model: "claude-sonnet-4-6",
  });
  expect(responsesError).toBeNull();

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
  // The only discussion opens by itself, with its history.
  await expect(page.getByText(LONG_RESPONSE_END)).toBeAttached({
    timeout: 20_000,
  });
}

export function splitParts(page: Page) {
  return {
    prompt: page.getByLabel("Prompt"),
    split: page.locator("[data-composer-split]"),
    composerArea: page.locator("[data-composer-area]"),
    handle: page.getByRole("separator", {
      name: "Resize the panels",
    }),
    responseArea: page.locator("[data-response-area]"),
  };
}

export async function heightOf(locator: import("@playwright/test").Locator) {
  return (await locator.boundingBox())!.height;
}

/** Saves a screenshot only when U20A_SHOTS names a folder (task U20a). */
export async function maybeScreenshot(page: Page, name: string) {
  const folder = process.env.U20A_SHOTS;
  if (folder) await page.screenshot({ path: `${folder}/${name}` });
}
