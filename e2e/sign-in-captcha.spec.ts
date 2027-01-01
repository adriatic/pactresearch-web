import { test, expect, type Page, type Request } from "@playwright/test";

// Task U64 (U63-D2). The sign-in page with CAPTCHA off (no site key, port
// 3000, as before U64) and on (Cloudflare's published Turnstile TEST site
// keys: 3101 "always passes, invisible", 3102 "always fails, visible";
// see playwright.config.ts). The local Supabase stack has CAPTCHA off
// here, so a token is sent but not checked; the real check is in
// sign-in-captcha-stack.spec.ts. The widget's script comes from
// Cloudflare itself, so these tests need the internet.

const OFF = "http://localhost:3000";
const PASSES = "http://localhost:3101";
const FAILS = "http://localhost:3102";
const DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
const CAPTCHA_FAILED =
  "We couldn't confirm that you are a person: the check failed or took too long. No email was sent. Try again.";
const CAPTCHA_LOAD_FAILED =
  "The check that you are a person could not load, so no email was sent. Check your connection, then try again.";

test.setTimeout(60_000);

function uniqueEmail(label: string) {
  return `e2e-captcha-${label}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
}

// Every request for a sign-in email, and every request to Cloudflare.
function watch(page: Page) {
  const otp: Request[] = [];
  const cloudflare: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (url.includes("/auth/v1/otp")) otp.push(request);
    if (url.startsWith("https://challenges.cloudflare.com"))
      cloudflare.push(url);
  });
  return { otp, cloudflare };
}

function captchaTokenOf(request: Request): string | undefined {
  const body = request.postDataJSON() as {
    gotrue_meta_security?: { captcha_token?: string };
  };
  return body.gotrue_meta_security?.captcha_token;
}

async function send(page: Page, base: string, email: string) {
  await page.goto(`${base}/login`);
  await page.getByPlaceholder("your@email.com").fill(email);
  await page.getByRole("button", { name: "Send me a link" }).click();
}

// Scoped to <main>: Next's route announcer is also role="alert".
const alert = (page: Page) => page.locator("main").getByRole("alert");

test("CAPTCHA off: no widget, no Cloudflare script, the link is sent as before", async ({
  page,
}) => {
  const seen = watch(page);
  await send(page, OFF, uniqueEmail("off"));
  await expect(page.getByText("Check your email")).toBeVisible();
  expect(seen.otp).toHaveLength(1);
  expect(captchaTokenOf(seen.otp[0])).toBeUndefined();
  expect(seen.cloudflare).toEqual([]);
  expect(
    await page.evaluate(
      () => document.querySelectorAll("script[data-turnstile-script]").length,
    ),
  ).toBe(0);
});

test("CAPTCHA on, a passing check: the link is sent with the Turnstile token", async ({
  page,
}) => {
  const seen = watch(page);
  await send(page, PASSES, uniqueEmail("pass"));
  await expect(page.getByText("Check your email")).toBeVisible({
    timeout: 30_000,
  });
  expect(seen.cloudflare.length).toBeGreaterThan(0);
  expect(seen.otp).toHaveLength(1);
  expect(captchaTokenOf(seen.otp[0])).toBe(DUMMY_TOKEN);
});

test("CAPTCHA on, a failing check: no email is asked for, the page says so and offers to try again", async ({
  page,
}) => {
  const seen = watch(page);
  await send(page, FAILS, uniqueEmail("fail"));
  await expect(alert(page)).toContainText(CAPTCHA_FAILED, { timeout: 30_000 });
  const retry = alert(page).getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(alert(page)).toContainText(CAPTCHA_FAILED, { timeout: 30_000 });
  await expect(
    page.getByRole("button", { name: "Send me a link" }),
  ).toBeEnabled();
  expect(seen.otp).toEqual([]);
});

test("CAPTCHA on, Supabase refuses the token: the page says so, and trying again sends the link", async ({
  page,
}) => {
  const seen = watch(page);
  let refuse = true;
  await page.route("**/auth/v1/otp**", async (route) => {
    if (!refuse) return route.continue();
    await route.fulfill({
      status: 400,
      contentType: "application/json",
      body: JSON.stringify({
        code: "captcha_failed",
        error_code: "captcha_failed",
        msg: "captcha protection: request disallowed (timeout-or-duplicate)",
      }),
    });
  });
  await send(page, PASSES, uniqueEmail("refused"));
  await expect(alert(page)).toContainText(CAPTCHA_FAILED, { timeout: 30_000 });
  refuse = false;
  await alert(page).getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Check your email")).toBeVisible({
    timeout: 30_000,
  });
  // Each try asked Cloudflare for a new token (a token is single-use).
  expect(seen.otp).toHaveLength(2);
  expect(seen.otp.map(captchaTokenOf)).toEqual([DUMMY_TOKEN, DUMMY_TOKEN]);
});

test("CAPTCHA on, the Cloudflare script cannot load: no email is asked for, the page says so", async ({
  page,
}) => {
  const seen = watch(page);
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.abort(),
  );
  await send(page, PASSES, uniqueEmail("noload"));
  await expect(alert(page)).toContainText(CAPTCHA_LOAD_FAILED, {
    timeout: 30_000,
  });
  await expect(
    alert(page).getByRole("button", { name: "Try again" }),
  ).toBeVisible();
  expect(seen.otp).toEqual([]);
});
