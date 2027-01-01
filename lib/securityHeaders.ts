// Task U64 (U63-D4). The security headers every pact-web response carries
// (next.config.ts, headers()).
//
// Enforced now: frame protection, nosniff, Referrer-Policy (and, in
// next.config.ts, no x-powered-by).
//
// The Content-Security-Policy is sent as Content-Security-Policy-Report-
// Only: the browser blocks nothing and reports what the policy WOULD have
// blocked to /api/csp-report. A later task makes it enforced once the
// reports show the policy fits what pact-web really loads.
//
// What pact-web loads, and why each source is listed:
//   - its own scripts, styles, fonts, pictures and API ('self'); Next.js's
//     inline boot scripts and React's inline styles ('unsafe-inline', to
//     be replaced by nonces before the policy is enforced);
//   - pasted pictures before upload (blob:, data:);
//   - Supabase: the REST, Auth and Storage API (https) and Realtime
//     (wss), from NEXT_PUBLIC_SUPABASE_URL;
//   - PostHog, when configured: its API host and, for a *.i.posthog.com
//     host, the matching assets host that serves the recorder script;
//   - Cloudflare Turnstile: script and frame. Listed always, because the
//     sign-in page reads its site key at request time (lib/turnstile.ts),
//     while these headers are fixed at build time;
//   - KaTeX: its CSS and fonts are bundled by Next.js, so 'self' covers
//     them.

import { TURNSTILE_ORIGIN } from "./turnstile";

export const CSP_REPORT_PATH = "/api/csp-report";

function origin(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url.trim()).origin;
  } catch {
    return null;
  }
}

// PostHog's cloud serves its API from us.i.posthog.com (or eu.) and its
// scripts from us-assets.i.posthog.com (or eu-assets.).
function posthogOrigins(host: string | undefined): string[] {
  const api = origin(host);
  if (!api) return [];
  const match = /^https:\/\/(us|eu)\.i\.posthog\.com$/.exec(api);
  return match ? [api, `https://${match[1]}-assets.i.posthog.com`] : [api];
}

export function contentSecurityPolicy(
  env: Record<string, string | undefined>,
): string {
  const supabase = origin(env.NEXT_PUBLIC_SUPABASE_URL);
  const supabaseWs = supabase ? supabase.replace(/^http/, "ws") : null;
  const posthog = env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim()
    ? posthogOrigins(env.NEXT_PUBLIC_POSTHOG_HOST)
    : [];
  const turnstile = [TURNSTILE_ORIGIN];

  const directives: [string, (string | null)[]][] = [
    ["default-src", ["'self'"]],
    ["script-src", ["'self'", "'unsafe-inline'", ...posthog, ...turnstile]],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:", supabase]],
    ["font-src", ["'self'", "data:"]],
    ["connect-src", ["'self'", supabase, supabaseWs, ...posthog]],
    ["frame-src", turnstile],
    ["worker-src", ["'self'", "blob:"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'none'"]],
    ["report-uri", [CSP_REPORT_PATH]],
    ["report-to", ["csp"]],
  ];
  return directives
    .map(([name, sources]) =>
      [name, ...sources.filter((s): s is string => Boolean(s))].join(" "),
    )
    .join("; ");
}

export function securityHeaders(
  env: Record<string, string | undefined>,
): { key: string; value: string }[] {
  return [
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Reporting-Endpoints", value: `csp="${CSP_REPORT_PATH}"` },
    {
      key: "Content-Security-Policy-Report-Only",
      value: contentSecurityPolicy(env),
    },
  ];
}
