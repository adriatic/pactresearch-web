import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

// Task U64 (U63-D2). The real check: the local Supabase stack with
// CAPTCHA ON (provider Turnstile, Cloudflare's TEST secret "always
// passes"). Runs only from scripts/e2e-captcha-stack.sh, which restarts
// the stack with [auth.captcha] enabled and sets PACT_E2E_CAPTCHA_STACK=1;
// in the ordinary run it is skipped, because there CAPTCHA is off.

const OFF = "http://localhost:3000";
const PASSES = "http://localhost:3101";
const MAILPIT = "http://127.0.0.1:54324";
const CAPTCHA_FAILED =
  "We couldn't confirm that you are a person: the check failed or took too long. No email was sent. Try again.";

test.skip(
  !process.env.PACT_E2E_CAPTCHA_STACK,
  "needs the local stack with CAPTCHA on (scripts/e2e-captcha-stack.sh)",
);
test.setTimeout(90_000);

function uniqueEmail(label: string) {
  return `e2e-captcha-stack-${label}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
}

async function mailCount(email: string): Promise<number> {
  const search = await (
    await fetch(
      `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
    )
  ).json();
  return search.messages?.length ?? 0;
}

async function send(page: Page, base: string, email: string) {
  await page.goto(`${base}/login`);
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByRole("button", { name: "Send me a link" }).click();
}

const alert = (page: Page) => page.locator("main").getByRole("alert");

test("with a Turnstile token Supabase sends the link", async ({ page }) => {
  const email = uniqueEmail("pass");
  await send(page, PASSES, email);
  await expect(page.getByText("Check your email")).toBeVisible({
    timeout: 30_000,
  });
  await expect(async () => {
    expect(await mailCount(email)).toBe(1);
  }).toPass({ timeout: 15_000 });
});

test("a deployment with CAPTCHA on in Supabase but no site key: the page says the check failed, and no email is sent", async ({
  page,
}) => {
  const email = uniqueEmail("nokey");
  await send(page, OFF, email);
  await expect(alert(page)).toContainText(CAPTCHA_FAILED);
  await new Promise((r) => setTimeout(r, 2000));
  expect(await mailCount(email)).toBe(0);
});

test("a request with no token is refused by Supabase itself", async () => {
  const status = JSON.parse(
    execFileSync("npx", ["supabase", "status", "-o", "json"], {
      encoding: "utf-8",
    }),
  ) as { API_URL: string; PUBLISHABLE_KEY: string };
  const client = createClient(status.API_URL, status.PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const email = uniqueEmail("direct");
  const none = await client.auth.signInWithOtp({ email });
  expect(none.error?.code).toBe("captcha_failed");
  // A made-up token is not tried: Cloudflare's "always passes" TEST
  // secret accepts any token, so only a real secret can refuse one.
  expect(await mailCount(email)).toBe(0);
});
