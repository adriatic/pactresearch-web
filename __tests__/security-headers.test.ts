import { describe, expect, test } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "@/lib/securityHeaders";

// Task U64 (U63-D4).

const env = {
  NEXT_PUBLIC_SUPABASE_URL: "https://abcdefgh.supabase.co",
  NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: "phc_test",
  NEXT_PUBLIC_POSTHOG_HOST: "https://us.i.posthog.com",
};

function directives(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp.split("; ").map((d) => {
      const [name, ...sources] = d.split(" ");
      return [name, sources];
    }),
  );
}

describe("securityHeaders", () => {
  test("the simple headers are enforced and the CSP is report-only", () => {
    const h = Object.fromEntries(
      securityHeaders(env).map((x) => [x.key, x.value]),
    );
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Reporting-Endpoints"]).toBe('csp="/api/csp-report"');
    expect(h["Content-Security-Policy-Report-Only"]).toBeTruthy();
    expect(h["Content-Security-Policy"]).toBeUndefined();
  });

  test("the CSP names what pact-web loads", () => {
    const d = directives(contentSecurityPolicy(env));
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["connect-src"]).toEqual([
      "'self'",
      "https://abcdefgh.supabase.co",
      "wss://abcdefgh.supabase.co",
      "https://us.i.posthog.com",
      "https://us-assets.i.posthog.com",
    ]);
    expect(d["script-src"]).toContain("https://challenges.cloudflare.com");
    expect(d["script-src"]).toContain("https://us-assets.i.posthog.com");
    expect(d["frame-src"]).toEqual(["https://challenges.cloudflare.com"]);
    expect(d["img-src"]).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://abcdefgh.supabase.co",
    ]);
    expect(d["report-uri"]).toEqual(["/api/csp-report"]);
    expect(d["report-to"]).toEqual(["csp"]);
  });

  test("without PostHog, no PostHog host; a local Supabase gives ws://", () => {
    const d = directives(
      contentSecurityPolicy({
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      }),
    );
    expect(d["connect-src"]).toEqual([
      "'self'",
      "http://127.0.0.1:54321",
      "ws://127.0.0.1:54321",
    ]);
    expect(d["script-src"].join(" ")).not.toMatch(/posthog/);
  });
});
