import { afterAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Task U64 (U63-D7). scripts/mint-test-session.mjs reads its keys only
// from its own file, refuses a missing file, a missing key and a legacy
// key, and never prints a value. Every value here is made up.

const dir = mkdtempSync(path.join(tmpdir(), "mint-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const FAKE_SECRET = "sb_secret_FAKEvalueNEVERprintedU64xyz";
const FAKE_PUBLISHABLE = "sb_publishable_FAKEvalueNEVERprintedU64abc";
const FAKE_LEGACY =
  "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.FAKEsignatureNEVERprinted";

function run(file: string | null, contents?: string) {
  const envFile = path.join(dir, file ?? "absent.env");
  if (file && contents !== undefined) writeFileSync(envFile, contents);
  const result = spawnSync(
    process.execPath,
    ["scripts/mint-test-session.mjs"],
    {
      encoding: "utf-8",
      env: {
        PATH: process.env.PATH,
        MINT_ENV_FILE: envFile,
        // Must be ignored: the script reads only its file.
        PROD_SUPABASE_SECRET_KEY: FAKE_SECRET,
      } as unknown as NodeJS.ProcessEnv,
      timeout: 20_000,
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  return { status: result.status, output };
}

function expectNoValue(output: string) {
  for (const value of [FAKE_SECRET, FAKE_PUBLISHABLE, FAKE_LEGACY]) {
    expect(output).not.toContain(value);
    expect(output).not.toContain(value.slice(-12));
  }
}

const good = {
  PROD_SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  PROD_SUPABASE_PUBLISHABLE_KEY: FAKE_PUBLISHABLE,
  PROD_SUPABASE_SECRET_KEY: FAKE_SECRET,
  TEST_USER_EMAIL: "test-account@example.com",
};
const lines = (vars: Partial<Record<string, string>>) =>
  Object.entries(vars)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

describe("scripts/mint-test-session.mjs", () => {
  test("no file: stops, naming the file and the four keys", () => {
    const { status, output } = run(null);
    expect(status).toBe(1);
    expect(output).toContain("absent.env was not found");
    for (const name of Object.keys(good)) expect(output).toContain(name);
    expectNoValue(output);
  });

  test("a missing key: stops, naming it (an environment variable does not count)", () => {
    const rest: Partial<typeof good> = { ...good };
    delete rest.PROD_SUPABASE_SECRET_KEY;
    const { status, output } = run("missing.env", lines(rest));
    expect(status).toBe(1);
    expect(output).toContain("Missing in missing.env:");
    expect(output).toContain(
      "PROD_SUPABASE_SECRET_KEY (a secret key, sb_secret_...)",
    );
    expectNoValue(output);
  });

  test("a legacy service_role key: stops, saying so, without printing it", () => {
    const { status, output } = run(
      "legacy.env",
      lines({ ...good, PROD_SUPABASE_SECRET_KEY: FAKE_LEGACY }),
    );
    expect(status).toBe(1);
    expect(output).toContain(
      "PROD_SUPABASE_SECRET_KEY in legacy.env is a legacy service_role key (a JWT)",
    );
    expectNoValue(output);
  });

  test("a legacy anon key or a wrong kind of key: stops, naming the key", () => {
    const { status, output } = run(
      "kinds.env",
      lines({
        ...good,
        PROD_SUPABASE_PUBLISHABLE_KEY: FAKE_LEGACY,
        PROD_SUPABASE_SECRET_KEY: FAKE_PUBLISHABLE,
      }),
    );
    expect(status).toBe(1);
    expect(output).toContain(
      "PROD_SUPABASE_PUBLISHABLE_KEY in kinds.env is a legacy anon key",
    );
    expect(output).toContain(
      "PROD_SUPABASE_SECRET_KEY in kinds.env does not start with sb_secret_.",
    );
    expectNoValue(output);
  });

  test("the script never reads .env.local", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("scripts/mint-test-session.mjs", "utf-8");
    const code = source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    expect(code).not.toMatch(
      /\.env\.local|\.env\.test\.local|process\.env\.(PROD_|SUPABASE_|TEST_)/,
    );
  });
});
