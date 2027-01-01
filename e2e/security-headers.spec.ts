import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

// Task U64 (U63-D4). The security headers on a page and on an API route,
// no x-powered-by, the CSP report route's limits, and which loads the
// report-only policy WOULD block on the main pages (it must be none, or
// the policy is wrong before it is ever enforced).

const EXPECTED = {
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};

function checkHeaders(headers: Record<string, string>) {
  for (const [name, value] of Object.entries(EXPECTED)) {
    expect(headers[name], name).toBe(value);
  }
  const csp = headers["content-security-policy-report-only"];
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("report-uri /api/csp-report");
  expect(headers["content-security-policy"]).toBeUndefined();
  expect(headers["x-powered-by"]).toBeUndefined();
}

test("a page carries the security headers, and no x-powered-by", async ({
  request,
}) => {
  const res = await request.get("/login");
  expect(res.status()).toBe(200);
  checkHeaders(res.headers());
});

test("an API route carries them too", async ({ request }) => {
  const res = await request.get("/api/notebooks");
  expect(res.status()).toBe(401);
  checkHeaders(res.headers());
});

test("the CSP report route: 204 for a report, 413 for a large one, 400 for junk", async ({
  request,
}) => {
  const report = {
    "csp-report": {
      "effective-directive": "script-src-elem",
      "blocked-uri": "https://blocked.example/x.js",
      "document-uri": "http://localhost:3000/login",
    },
  };
  const ok = await request.post("/api/csp-report", {
    headers: { "content-type": "application/csp-report" },
    data: JSON.stringify(report),
  });
  expect(ok.status()).toBe(204);
  const big = await request.post("/api/csp-report", {
    headers: { "content-type": "application/csp-report" },
    data: "x".repeat(9 * 1024),
  });
  expect(big.status()).toBe(413);
  const junk = await request.post("/api/csp-report", {
    headers: { "content-type": "application/csp-report" },
    data: "not json",
  });
  expect(junk.status()).toBe(400);
});

// Every report-only violation the page raises.
async function recordViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __cspViolations: string[] };
    w.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      w.__cspViolations.push(`${e.effectiveDirective} ${e.blockedURI}`);
    });
  });
  return () =>
    page.evaluate(
      () =>
        (window as unknown as { __cspViolations: string[] }).__cspViolations,
    );
}

test("the sign-in page, with and without Turnstile, would break nothing under the policy", async ({
  page,
}) => {
  const violations = await recordViolations(page);
  await page.goto("/login");
  await page.getByPlaceholder("your@email.com").fill("csp-check@example.com");
  await expect(
    page.getByRole("button", { name: "Send me a link" }),
  ).toBeVisible();
  expect(await violations()).toEqual([]);

  await page.goto("http://localhost:3101/login");
  await page
    .getByPlaceholder("your@email.com")
    .fill(`csp-${Date.now()}@example.com`);
  await page.getByRole("button", { name: "Send me a link" }).click();
  await expect(page.getByText("Check your email")).toBeVisible({
    timeout: 30_000,
  });
  expect(await violations()).toEqual([]);
});

async function signIn(context: BrowserContext) {
  const status = JSON.parse(
    execFileSync("npx", ["supabase", "status", "-o", "json"], {
      encoding: "utf-8",
    }),
  ) as { API_URL: string; ANON_KEY: string; SERVICE_ROLE_KEY: string };
  const admin = createServiceClient(status.API_URL, status.SERVICE_ROLE_KEY);
  const email = `e2e-csp-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const password = "correct horse battery staple 64!";
  const { error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  const jar: { name: string; value: string }[] = [];
  const client = createServerClient(status.API_URL, status.ANON_KEY, {
    cookies: {
      getAll: () => jar,
      setAll: (cookies) =>
        cookies.forEach(({ name, value }) => {
          const existing = jar.find((c) => c.name === name);
          if (existing) existing.value = value;
          else jar.push({ name, value });
        }),
    },
  });
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  await context.addCookies(
    jar.map(({ name, value }) => ({
      name,
      value,
      domain: "localhost",
      path: "/",
    })),
  );
}

test("the signed-in workspace would break nothing under the policy", async ({
  page,
  context,
}) => {
  await signIn(context);
  const violations = await recordViolations(page);
  await page.goto("/");
  await expect(page.locator("header[data-switch-ms]")).toBeVisible({
    timeout: 15_000,
  });
  // Realtime and the API are in use once the workspace has loaded.
  await page.waitForLoadState("networkidle");
  expect(await violations()).toEqual([]);
});
