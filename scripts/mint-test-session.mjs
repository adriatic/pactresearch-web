/**
 * mint-test-session.mjs
 *
 * The deployment owner runs this by hand, on their own computer, when a
 * fresh session for their dedicated Production test account is needed
 * (for the e2e-prod checks). It mints a real session for that account
 * WITHOUT sending or clicking a magic-link email, and writes only the
 * session (access_token, refresh_token, expires_at) to cc-test-session.json
 * (gitignored). That file, never a key, is what the e2e-prod checks read.
 *
 * Task U64 (U63-D7): the keys are read from ONE file that only this
 * script reads, .env.mint.local in the repository folder (gitignored by
 * the ".env*" line in .gitignore). Never from .env.local: Next.js loads
 * .env.local into the dev server, and the secret key must never be there.
 * Environment variables are ignored on purpose, for the same reason.
 *
 * .env.mint.local holds four lines (values from the Production project's
 * Supabase dashboard, Settings, API Keys, and the test account's address):
 *
 *   PROD_SUPABASE_URL=https://<project-ref>.supabase.co
 *   PROD_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
 *   PROD_SUPABASE_SECRET_KEY=sb_secret_...
 *   TEST_USER_EMAIL=<the test account's email address>
 *
 * The secret key bypasses row-level security. Create one for this script
 * alone (named, for example, "mint-test-session"), so it can be revoked on
 * its own. Legacy keys (JWTs starting with "eyJ") are refused: Supabase is
 * retiring them.
 *
 * If the file or a key is missing, or a key is of the wrong kind, the
 * script stops with a message naming the file and the key. It never prints
 * a key's value.
 *
 * USAGE:
 *   node scripts/mint-test-session.mjs
 *
 * (MINT_ENV_FILE=<path> reads another file instead; used by the tests.)
 */

import { createClient } from "@supabase/supabase-js";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const ENV_FILE = process.env.MINT_ENV_FILE
  ? path.resolve(process.env.MINT_ENV_FILE)
  : path.join(repoRoot, ".env.mint.local");
const ENV_FILE_NAME = path.basename(ENV_FILE);

function stop(message) {
  console.error(message);
  process.exit(1);
}

function loadEnvFile(filePath) {
  const content = readFileSync(filePath, "utf-8");
  const vars = {};
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    vars[trimmed.slice(0, eq).trim()] = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2");
  }
  return vars;
}

if (!existsSync(ENV_FILE)) {
  stop(
    `${ENV_FILE_NAME} was not found in the repository folder.\n` +
      "Create it with these four lines (see the top of scripts/mint-test-session.mjs):\n" +
      "  PROD_SUPABASE_URL\n  PROD_SUPABASE_PUBLISHABLE_KEY (sb_publishable_...)\n" +
      "  PROD_SUPABASE_SECRET_KEY (sb_secret_...)\n  TEST_USER_EMAIL",
  );
}

const env = loadEnvFile(ENV_FILE);

const REQUIRED = [
  ["PROD_SUPABASE_URL", "the Production project's URL"],
  ["PROD_SUPABASE_PUBLISHABLE_KEY", "a publishable key, sb_publishable_..."],
  ["PROD_SUPABASE_SECRET_KEY", "a secret key, sb_secret_..."],
  ["TEST_USER_EMAIL", "the test account's email address"],
];
const missing = REQUIRED.filter(([name]) => !env[name]);
if (missing.length > 0) {
  stop(
    `Missing in ${ENV_FILE_NAME}:\n` +
      missing.map(([name, what]) => `  ${name} (${what})`).join("\n"),
  );
}

// The kind of each key, by its start only; the value is never printed.
const problems = [];
function checkKey(name, prefix, legacyName) {
  const value = env[name];
  if (value.startsWith("eyJ")) {
    problems.push(
      `${name} in ${ENV_FILE_NAME} is a legacy ${legacyName} key (a JWT). ` +
        `Create a new key (${prefix}...) under Settings, API Keys, and use that.`,
    );
  } else if (!value.startsWith(prefix)) {
    problems.push(`${name} in ${ENV_FILE_NAME} does not start with ${prefix}.`);
  }
}
checkKey("PROD_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_", "anon");
checkKey("PROD_SUPABASE_SECRET_KEY", "sb_secret_", "service_role");
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(env.PROD_SUPABASE_URL)) {
  problems.push(
    `PROD_SUPABASE_URL in ${ENV_FILE_NAME} is not a Supabase project URL (https://<project-ref>.supabase.co).`,
  );
}
if (problems.length > 0) stop(problems.join("\n"));

const SUPABASE_URL = env.PROD_SUPABASE_URL;
const TEST_USER_EMAIL = env.TEST_USER_EMAIL;

const adminClient = createClient(SUPABASE_URL, env.PROD_SUPABASE_SECRET_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const anonClient = createClient(
  SUPABASE_URL,
  env.PROD_SUPABASE_PUBLISHABLE_KEY,
  {
    auth: { autoRefreshToken: false, persistSession: false },
  },
);

async function main() {
  console.log(`Minting a session for ${TEST_USER_EMAIL} ...`);

  const { data: linkData, error: linkError } =
    await adminClient.auth.admin.generateLink({
      type: "magiclink",
      email: TEST_USER_EMAIL,
    });

  if (linkError) {
    console.error("Failed to generate link:", linkError.message);
    process.exit(1);
  }

  const hashedToken = linkData?.properties?.hashed_token;
  if (!hashedToken) {
    console.error(
      "generateLink succeeded but no hashed_token was returned. Response shape may have changed.",
    );
    process.exit(1);
  }

  const { data: verifyData, error: verifyError } =
    await anonClient.auth.verifyOtp({
      type: "email",
      token_hash: hashedToken,
    });

  if (verifyError) {
    console.error("Failed to verify token:", verifyError.message);
    process.exit(1);
  }

  const session = verifyData?.session;
  if (!session) {
    console.error("Verification succeeded but no session was returned.");
    process.exit(1);
  }

  const outputPath = path.join(repoRoot, "cc-test-session.json");
  writeFileSync(
    outputPath,
    JSON.stringify(
      {
        access_token: session.access_token,
        refresh_token: session.refresh_token,
        expires_at: session.expires_at,
        user_id: session.user.id,
        email: session.user.email,
      },
      null,
      2,
    ),
  );

  console.log(`Session written to ${outputPath}`);
  console.log(
    `Expires at: ${new Date(session.expires_at * 1000).toISOString()}`,
  );
  console.log(
    "This file is gitignored -- confirm with `git status` that it does not appear as trackable.",
  );
}

main();
