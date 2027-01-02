import { defineConfig, devices } from "@playwright/test";

// Runs against a real PRODUCTION BUILD + real local Supabase (Docker) —
// the same local-only instance every integration test already uses, per
// .env.local.
//
// Production build, not `next dev`, and that is the point (task 48).
// Against the dev server, Fast Refresh remounts the React tree part-way
// through a test whenever the dev server finishes compiling something.
// Captured with timestamps from an instrumented run:
//
//   t=91980  the composer's onChange schedules the 2s autosave
//   t=93469  the dev server pushes an HMR "sync" over its websocket
//   t=93499  the tree remounts 30ms later, the switch effect's cleanup
//            runs, and the pending autosave is cancelled
//   ...      the debounce never fires and the draft is never written
//
// That sank three draft-lifecycle specs plus explorer-resize, sometimes
// deterministically and sometimes not, depending purely on whether a
// compile happened to land inside a timing window. None of it exists in
// a production build: no HMR socket, no Fast Refresh, nothing recompiles
// mid-run. All four pass against this config.
//
// The cost is a build per run (~20s). That is worth paying for a suite
// whose result means something — and it is also closer to what the app
// actually ships, which is the environment these specs should be
// asserting against anyway.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  // Task U22a/U22b: at 5 workers the local Supabase auth container runs
  // out of TCP ports to Postgres ("cannot assign requested address") and
  // sign-ins fail mid-run. Two workers stay well inside its port range.
  workers: 2,
  retries: 0,
  reporter: "list",
  use: {
    baseURL: "http://localhost:3000",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: /ipad-.*\.spec\.ts/,
    },
    // Task 75: iPad-only behaviour (the on-screen keyboard), so WebKit with
    // an iPad UA and touch. 1080x758 is the area left visible by iPadOS
    // Chrome's toolbars on an iPad (gen 7) in landscape -- the device in
    // the bug report.
    {
      name: "webkit-ipad",
      use: {
        ...devices["iPad (gen 7) landscape"],
        viewport: { width: 1080, height: 758 },
      },
      // Task 76: the magic-link sign-in spec runs here too, so the flow
      // is checked in WebKit (Nik's failure was Safari) as well as Chromium.
      testMatch:
        /(ipad-.*|magic-link-.*|posthog-sign-in-pages|stale-work-area|gone-notice-clears|share-sheet-export|recovered-prompt-pictures|composer-paste-cursor|composer-first-key-at-load|empty-state-hint|sign-out|history-choice|history-cap-note|provider-dropdown-layout|top-bar-layout|p17-run-lock-sign-in-notice|sign-in-captcha)\.spec\.ts/,
    },
  ],
  // Task U64 (U63-D2): two more servers from the same build, with
  // Cloudflare's published Turnstile TEST site keys (public, for testing
  // only; developers.cloudflare.com/turnstile/troubleshooting/testing/):
  //   3101 "always passes, invisible", 3102 "always fails, visible".
  // The sign-in page reads the key at request time (lib/turnstile.ts), so
  // one build serves CAPTCHA off (3000) and on (3101, 3102). Each waits
  // for 3000, which builds first. PACT_E2E_SKIP_BUILD=1 reuses an
  // existing build (scripts/e2e-captcha-stack.sh, after the main run).
  webServer: [
    {
      command: process.env.PACT_E2E_SKIP_BUILD
        ? "npm run start"
        : "npm run build && npm run start",
      url: "http://localhost:3000",
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        PACT_E2E_ANTHROPIC_URL: "http://127.0.0.1:{port}/v1/messages",
        PACT_E2E_OPENAI_URL: "http://127.0.0.1:{port}/v1/chat/completions",
      },
    },
    ...(
      [
        [3101, "1x00000000000000000000BB"],
        [3102, "2x00000000000000000000AB"],
      ] as const
    ).map(([port, siteKey]) => ({
      command: `until curl -s -o /dev/null http://localhost:3000; do sleep 1; done; npm run start -- -p ${port}`,
      url: `http://localhost:${port}/login`,
      reuseExistingServer: false,
      timeout: 240_000,
      env: { NEXT_PUBLIC_TURNSTILE_SITE_KEY: siteKey },
    })),
  ],
});
