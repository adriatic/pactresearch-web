// Task U64 (U63-D2). Cloudflare Turnstile on the sign-in page, checked by
// Supabase Auth's own CAPTCHA support.
//
// Switched on by configuration only: a deployment that sets
// NEXT_PUBLIC_TURNSTILE_SITE_KEY gets the widget, and its owner turns
// CAPTCHA on in their own Supabase project (provider Turnstile, with the
// widget's secret key). Without the variable the sign-in page works as
// before: no widget, no script, no request to Cloudflare.
//
// The site key is public by design (it is sent to every browser that
// shows the widget). The secret key never reaches pact-web: it lives
// only in the Supabase project's settings.

export const TURNSTILE_SITE_KEY_VAR = "NEXT_PUBLIC_TURNSTILE_SITE_KEY";

// Explicit rendering, so the widget is drawn (and the token asked for)
// only when pact-web asks, not when the script happens to load.
export const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

// The widget's origin, for the Content-Security-Policy (script and frame).
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

// How long the page waits for the script to load, and for an answer once
// the check has started. Turnstile's own timeout-callback fires first when
// an interactive challenge is left unsolved; these only catch a script or
// network that never answers at all.
export const TURNSTILE_LOAD_TIMEOUT_MS = 20_000;
export const TURNSTILE_ANSWER_TIMEOUT_MS = 120_000;

export const CAPTCHA_FAILED_MESSAGE =
  "We couldn't confirm that you are a person: the check failed or took too " +
  "long. No email was sent. Try again.";

export const CAPTCHA_LOAD_FAILED_MESSAGE =
  "The check that you are a person could not load, so no email was sent. " +
  "Check your connection, then try again.";

// The site key from the environment, read at request time on the server.
// A dynamic lookup on purpose: Next.js inlines `process.env.NEXT_PUBLIC_*`
// at build time when written out in full, and a deployment should switch
// the widget on or off by its setting alone (and the browser tests run
// one build with and without it).
export function turnstileSiteKey(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const value = env[TURNSTILE_SITE_KEY_VAR]?.trim();
  return value ? value : null;
}

// Supabase Auth's answer when CAPTCHA is on and the token is missing,
// spent, expired or refused by Cloudflare.
export function isCaptchaRefusal(error: {
  code?: string;
  message?: string;
}): boolean {
  return (
    error.code === "captcha_failed" || /captcha/i.test(error.message ?? "")
  );
}

// Why a Turnstile check did not give a token.
export type TurnstileProblem = "failed" | "load_failed";

export function turnstileProblemMessage(problem: TurnstileProblem): string {
  return problem === "load_failed"
    ? CAPTCHA_LOAD_FAILED_MESSAGE
    : CAPTCHA_FAILED_MESSAGE;
}
