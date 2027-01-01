import { expect, type Page, type BrowserContext } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

// The PostHog recorder specs' shared pieces (moved here from
// posthog-key-fields.spec.ts by task U64, for posthog-owner-only.spec.ts).
//
// This runs the REAL recorder (posthog-js's own lazy-recorder.js, from
// node_modules) in the page, with recording switched on by a local answer
// to PostHog's config request. Every PostHog request is answered here and
// none leaves this machine; the recording uploads are kept and decoded
// (gzip, and gzip again inside, as the recorder sends them).
//
// The page is made to look like a person's Chrome: instrumentation-client
// never starts PostHog under navigator.webdriver, and posthog-js itself
// stays silent for a "HeadlessChrome" browser brand.

export const AS_A_PERSON = `
  Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
  const brands = [{ brand: "Google Chrome", version: "153" }, { brand: "Chromium", version: "153" }];
  Object.defineProperty(Navigator.prototype, "userAgentData", {
    get: () => ({ brands, mobile: false, platform: "macOS",
      getHighEntropyValues: async () => ({ brands, platform: "macOS" }) }),
  });
`;
export const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/153.0.8010.12 Safari/537.36";

// The recording as text: each upload's $snapshot events, with the
// recorder's own compressed fields unpacked.
export function decodeRecording(uploads: Buffer[]): string {
  const unpack = (value: unknown) => {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(gunzipSync(Buffer.from(value, "latin1")).toString());
    } catch {
      return value;
    }
  };
  const events: unknown[] = [];
  for (const raw of uploads) {
    let text: string;
    try {
      text = gunzipSync(raw).toString("utf8");
    } catch {
      text = raw.toString("utf8");
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      continue;
    }
    for (const e of (Array.isArray(parsed) ? parsed : [parsed]) as {
      event?: string;
      properties?: { $snapshot_data?: Record<string, unknown>[] };
    }[]) {
      if (e.event !== "$snapshot") continue;
      for (const snap of e.properties?.$snapshot_data ?? []) {
        const data = snap.data as Record<string, unknown>;
        if (snap.cv && snap.type === 2) snap.data = unpack(data);
        if (snap.cv && snap.type === 3) {
          for (const k of ["adds", "removes", "texts", "attributes"]) {
            if (k in data) data[k] = unpack(data[k]);
          }
        }
        events.push(snap);
      }
    }
  }
  return JSON.stringify(events);
}

export async function recordedPage(
  page: Page,
  uploads: Buffer[],
  all: string[],
) {
  await page.addInitScript({ content: AS_A_PERSON });
  const recorder = readFileSync(
    "node_modules/posthog-js/dist/lazy-recorder.js",
    "utf8",
  );
  await page.route(/posthog\.com/, async (route) => {
    const url = new URL(route.request().url());
    all.push(url.pathname);
    if (url.pathname.endsWith("/config.js")) {
      return route.fulfill({ contentType: "application/javascript", body: "" });
    }
    if (url.pathname.endsWith("/config")) {
      return route.fulfill({
        // autocapture_opt_out: false, as PostHog's own answer gives it:
        // without it this SDK never starts autocapture (task U64).
        json: {
          sessionRecording: { endpoint: "/s/" },
          autocapture_opt_out: false,
        },
      });
    }
    if (url.pathname.startsWith("/flags")) {
      return route.fulfill({
        json: {
          flags: {},
          featureFlags: {},
          sessionRecording: { endpoint: "/s/" },
          autocapture_opt_out: false,
        },
      });
    }
    if (url.pathname.includes("lazy-recorder")) {
      return route.fulfill({
        contentType: "application/javascript",
        body: recorder,
      });
    }
    const body = route.request().postDataBuffer();
    if (body) uploads.push(body);
    return route.fulfill({ json: { status: 1 } });
  });
}

// Signs a new test user in. Task U64 (U63-D9): the recorder starts only
// for an admin, so `admin: true` also makes the user one (user_roles).
export async function signIn(
  page: Page,
  context: BrowserContext,
  { admin: makeAdmin = false }: { admin?: boolean } = {},
) {
  const { API_URL, ANON_KEY, SERVICE_ROLE_KEY } = JSON.parse(
    execFileSync("npx", ["supabase", "status", "-o", "json"], {
      encoding: "utf-8",
    }),
  );
  const admin = createServiceClient(API_URL, SERVICE_ROLE_KEY);
  const email = `e2e-ph-keys-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  const password = "recorder key fields 81!";
  const { data: created } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (makeAdmin && created.user) {
    const { error } = await admin
      .from("user_roles")
      .insert({ user_id: created.user.id, is_admin: true });
    if (error) throw error;
  }
  const jar: { name: string; value: string }[] = [];
  const client = createServerClient(API_URL, ANON_KEY, {
    cookies: {
      getAll: () => jar,
      setAll: (cs) =>
        cs.forEach(({ name, value }) => {
          const e = jar.find((c) => c.name === name);
          if (e) e.value = value;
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
  await expect(page.locator("header[data-switch-ms]")).toBeVisible({
    timeout: 15_000,
  });
}
