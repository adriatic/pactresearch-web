// Task 66. One place that says which environment variables this app
// cannot run without, and a check that says so out loud before the app
// is serving traffic rather than after.
//
// WHY. On 2026-09-27 API_KEY_ENCRYPTION_SECRET was deleted from Vercel.
// The build succeeded, the deploy went live, and nothing said a word.
// The only symptom was a bare 500, and only on the one request path
// that touched the secret, so it stayed broken until someone happened
// to use that path. A missing secret should not be discoverable by
// waiting for a user to find it.
//
// Pure, and takes the environment as an argument, so the whole thing is
// unit-testable without mutating process.env.

export const ENCRYPTION_KEY_BYTES = 32;

// Present-but-wrong is the same outage as absent. `vercel env pull`
// writes an 11-character placeholder for Secret-type variables, so a
// value that is merely THERE proves nothing -- checking the shape is
// what makes this check worth running.
//
// Returns a reason, or null when the value is usable. Never returns the
// value itself, or any part of it: this string ends up in build logs.
export function encryptionSecretProblem(raw: string): string | null {
  // Buffer.from(..., "base64") does not throw on invalid input, it
  // silently skips what it cannot decode -- so the length check below
  // is what actually catches a malformed value, not a try/catch.
  const decoded = Buffer.from(raw, "base64");
  if (decoded.length !== ENCRYPTION_KEY_BYTES) {
    return `must decode from base64 to ${ENCRYPTION_KEY_BYTES} bytes, got ${decoded.length}`;
  }
  return null;
}

function urlProblem(raw: string): string | null {
  try {
    new URL(raw);
    return null;
  } catch {
    return "is not a valid URL";
  }
}

export interface RequiredEnvVar {
  name: string;
  /** What stops working without it -- printed alongside the failure. */
  why: string;
  /** Shape check for values where present-but-wrong fails as opaquely as absent. */
  problem?: (raw: string) => string | null;
}

export const REQUIRED_ENV_VARS: RequiredEnvVar[] = [
  {
    name: "NEXT_PUBLIC_SUPABASE_URL",
    why: "every Supabase client (browser, server, middleware) is constructed from it; without it nothing authenticates and no data loads",
    problem: urlProblem,
  },
  {
    name: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    why: "the anon key those same clients authenticate with",
  },
  {
    name: "API_KEY_ENCRYPTION_SECRET",
    why: "AES-256-GCM key for stored third-party API keys; without it saving or using a personal Anthropic key fails with a 500 (the 2026-09-27 outage)",
    problem: encryptionSecretProblem,
  },
];

// Not enforced, and listed so the list above can be audited rather than
// guessed at. Anything here is genuinely optional: the app runs without
// it, with a named feature switched off.
export const OPTIONAL_ENV_VARS: { name: string; why: string }[] = [
  {
    name: "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN",
    why: "analytics; instrumentation-client skips PostHog entirely when absent",
  },
  {
    name: "NEXT_PUBLIC_POSTHOG_HOST",
    why: "analytics host; PostHog's default is used when absent",
  },
  {
    name: "VERCEL_GIT_COMMIT_SHA / VERCEL_ENV / VERCEL_GIT_REPO_OWNER / VERCEL_GIT_REPO_SLUG",
    why: "Vercel system variables read by the build badge, and (owner and slug) by the Production database check; absent on a developer's machine by design, where the badge says so",
  },
];

// Task 67. Preview and Production must never share a database: a save
// made while testing a Preview deploy once wrote to a Production row,
// because Preview's NEXT_PUBLIC_SUPABASE_URL held Production's value. The
// code reads Supabase only through that variable, so this check on it is
// what keeps the split from silently undoing itself. Keyed on Vercel's own
// VERCEL_ENV; local development and CI do not set it and are not checked.
//
// The project ref is not a secret -- it is the hostname baked into every
// browser bundle.
export const PRODUCTION_SUPABASE_REF = "lznjqrfjgdrmxgzmkfje";

// Production's publishable key -- public by design, shipped in every
// browser bundle (read from pact-web.pactresearch.net, 2026-10-05). Added
// after Preview was first switched with the new project's URL but
// Production's key: every Supabase request from that Preview was refused
// ("Invalid API key"), and the URL-only check above passed it. If
// Production's key is ever rotated, update this; a stale value only stops
// this check catching anything, it never fails a correct build.
export const PRODUCTION_SUPABASE_PUBLISHABLE_KEY =
  "sb_publishable_HgfofcajF88EcTEmk-9ZMw_VKwkGvjJ";

// Task U46d (U46c-D1 (a)). The two constants above are this repository's
// own Production project, so the Production check below only makes sense
// for deployments of this repository. Someone else's copy, deployed from
// their own repository, has its own Production project and must not be
// stopped for not using this one.
//
// Vercel sets VERCEL_GIT_REPO_OWNER and VERCEL_GIT_REPO_SLUG itself; no
// one has to add a setting. And the 2026-09-27 lesson holds: a variable
// that goes missing must not switch a protection off quietly. So the
// check is skipped only when BOTH names are present and name another
// repository. If either is absent, the deployment is treated as this
// repository's and checked as before.
export const THIS_REPOSITORY = { owner: "adriatic", slug: "pactresearch-web" };

export function isOtherRepository(
  env: Record<string, string | undefined>,
): boolean {
  const owner = env.VERCEL_GIT_REPO_OWNER?.trim().toLowerCase();
  const slug = env.VERCEL_GIT_REPO_SLUG?.trim().toLowerCase();
  if (!owner || !slug) return false;
  return owner !== THIS_REPOSITORY.owner || slug !== THIS_REPOSITORY.slug;
}

const DATABASE_SPLIT_WHY =
  "Preview and Production must use separate Supabase projects, so nothing done while testing a Preview can touch Production data (task 67)";

export function databaseSplitProblems(
  env: Record<string, string | undefined>,
): EnvProblem[] {
  const problems: EnvProblem[] = [];
  if (
    env.VERCEL_ENV === "preview" &&
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ===
      PRODUCTION_SUPABASE_PUBLISHABLE_KEY
  ) {
    problems.push({
      name: "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      detail: "is Production's publishable key in a Preview deployment",
      why: DATABASE_SPLIT_WHY,
    });
  }
  const raw = env.NEXT_PUBLIC_SUPABASE_URL;
  let host: string;
  try {
    host = new URL(raw ?? "").hostname;
  } catch {
    return problems; // missing or malformed URL is already reported on its own
  }
  const isProductionProject = host === `${PRODUCTION_SUPABASE_REF}.supabase.co`;

  if (env.VERCEL_ENV === "preview" && isProductionProject) {
    problems.push({
      name: "NEXT_PUBLIC_SUPABASE_URL",
      detail:
        "points this Preview deployment at the Production Supabase project",
      why: DATABASE_SPLIT_WHY,
    });
  }
  if (
    env.VERCEL_ENV === "production" &&
    !isProductionProject &&
    !isOtherRepository(env)
  ) {
    problems.push({
      name: "NEXT_PUBLIC_SUPABASE_URL",
      detail:
        "points this Production deployment at a Supabase project other than Production's",
      why: DATABASE_SPLIT_WHY,
    });
  }
  return problems;
}

export interface EnvProblem {
  name: string;
  /** "missing" for absent or blank; otherwise what is wrong with the value. */
  detail: string;
  why: string;
}

export function findEnvProblems(
  env: Record<string, string | undefined>,
  required: RequiredEnvVar[] = REQUIRED_ENV_VARS,
): EnvProblem[] {
  const problems: EnvProblem[] = [];
  for (const variable of required) {
    const raw = env[variable.name];
    // Whitespace counts as missing. A variable set to " " in a
    // dashboard is a variable someone meant to set and did not.
    if (raw === undefined || raw.trim() === "") {
      problems.push({
        name: variable.name,
        detail: "missing",
        why: variable.why,
      });
      continue;
    }
    const detail = variable.problem?.(raw);
    if (detail) {
      problems.push({ name: variable.name, detail, why: variable.why });
    }
  }
  problems.push(...databaseSplitProblems(env));
  return problems;
}

// The message the brief asked for: names the exact variable, not a
// stack trace from wherever it first happened to be read.
export function formatEnvProblems(problems: EnvProblem[]): string {
  const lines = problems.map((p) =>
    p.detail === "missing"
      ? `  Missing required environment variable: ${p.name}\n      needed for: ${p.why}`
      : `  Invalid required environment variable: ${p.name} ${p.detail}\n      needed for: ${p.why}`,
  );
  return [
    `Environment check failed: ${problems.length} problem${problems.length === 1 ? "" : "s"}.`,
    "",
    ...lines,
    "",
    "Set these in the deployment environment (Vercel project settings, or",
    ".env.local for local development -- see .env.local.example) and retry.",
  ].join("\n");
}
