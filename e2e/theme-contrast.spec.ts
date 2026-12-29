import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chooseRowAction } from "./rowMenuActions";
import { replaceComposerText } from "./composerText";
import {
  contrastSweep,
  expectPageTheme,
  MIN_CONTRAST,
  openSeededDiscussion,
  seedSignedIn,
  type ContrastItem,
} from "./themeHelpers";
import { chooseNotebookInBar } from "./notebookBarHelpers";
import { openReportProblem } from "./topBarHelpers";

// Task D11. A contrast sweep on a light and a dark device (Task D11g:
// the page follows the device, emulated here): every piece of text the
// browser draws on the main screen (Top bar, Explorer with a selected
// row, a run-time line, the running badge and an import summary, a
// response cell, the composer with its placeholder and status dot), in
// each dialog and in the row menu, measured against the background it
// actually sits on.
//
// Dark: every item reaches 4.5:1, no exceptions.
//
// Light: the light values were left exactly as they were (the brief for
// D11), and five colors were already below 4.5:1 before D11 (four variables
// and Tailwind's own placeholder color; task U31n made --status-idle
// darker, so it is no longer one of them). They are listed
// here by color so that any NEW light failure still fails this spec;
// changing them is a separate decision (see the D11 report).
const LIGHT_KNOWN_BELOW: { fg: string; bg?: string; why: string }[] = [
  {
    fg: "#888888",
    why: "--text-faint #888: placeholder, Thinking, No discussions yet (3.5:1)",
  },
  {
    fg: "#999999",
    why: "--text-disabled #999: a switched-off line in Choose… (2.8:1)",
  },
  {
    fg: "#ffffff",
    bg: "#d97706",
    why: "--badge-text on --badge-bg: the Running badge (3.2:1)",
  },
  {
    fg: "#8b8b8b",
    why: "Tailwind's own field placeholder, half the text color (not a D10 variable): 3.4:1",
  },
  {
    fg: "#e05252",
    bg: "#ffffff",
    why: "Task U31c: --status-running, the running dot on the Notebook row (3.8:1 since task U31l (3-D5) moved the band off that row, 3.1:1 on it before; a shape, so above WCAG's 3:1 for non-text; question U31c-D4)",
  },
  {
    fg: "#e05252",
    bg: "#f0f0f0",
    why: "Task U31m (2-D2): --status-running, the running dot in the Run button on --button-bg (3.35:1; a shape, so above WCAG's 3:1 for non-text)",
  },
];

test.setTimeout(180_000);

// The discussion the stubbed /api/execution-locks says holds the run
// lock; null once the sweep has seen the running state (task U31m).
const sweepLock: { discussionId: string | null } = { discussionId: null };

function knownLight(item: ContrastItem) {
  return LIGHT_KNOWN_BELOW.some(
    (k) => k.fg === item.fg && (!k.bg || k.bg === item.bg),
  );
}

async function sweepInto(
  areas: Record<string, ContrastItem[]>,
  name: string,
  scope: Locator,
) {
  await expect(scope).toBeVisible();
  const items = await contrastSweep(scope);
  expect(items.length, `${name}: something to measure`).toBeGreaterThan(0);
  areas[name] = items;
}

async function sweepApp(page: Page) {
  const areas: Record<string, ContrastItem[]> = {};
  const header = page.locator("header");

  // Main screen. The status dot is a shape, not text: mark it so the
  // sweep measures it against what is behind it.
  await page
    .locator("[data-status-dot]")
    .first()
    .evaluate((el) => el.setAttribute("data-contrast-mark", "status dot"));
  await sweepInto(areas, "Main screen", page.locator("body"));

  // Task U31m (2-D2, 2-D3). During the seeded Run (another discussion
  // holds the lock) the other books are dimmed and cannot be chosen, so
  // the sweep skips them, and the dot is in the Run button, which is
  // skipped while disabled (an empty prompt box). So the Top bar and the
  // Notebook bar are swept again with a prompt typed (Run enabled):
  // first still running (the red dot), then with the Run over (the
  // green dot, the books back). The dialogs below need the Run over:
  // New Notebook waits for it too.
  await replaceComposerText(page.getByLabel("Prompt"), "Which ones matter?");
  const bars = page.locator(
    "header[data-top-bar], nav[aria-label='Notebooks']",
  );
  async function sweepBars(name: string) {
    const items: ContrastItem[] = [];
    for (const scope of await bars.all()) {
      items.push(...(await contrastSweep(scope)));
    }
    areas[name] = items;
  }
  await sweepBars("Top bar and Notebook bar, running");
  sweepLock.discussionId = null;
  await expect(page.locator('[data-pact-status="idle"]')).toHaveCount(1, {
    timeout: 10_000,
  });
  // The dot's colour change takes 0.3 s (globals.css).
  await page.waitForTimeout(600);
  await sweepBars("Top bar and Notebook bar, idle");

  // Row menu.
  const notebookRow = page
    .getByRole("treeitem", { name: /E2E theme-sweep notebook/ })
    .first();
  await notebookRow
    .getByRole("button", { name: /^Actions for / })
    .first()
    .click();
  await sweepInto(areas, "Row menu", page.getByRole("menu").first());
  await page.keyboard.press("Escape");

  // Dialogs from the Top bar.
  async function dialog(
    name: string,
    open: () => Promise<void>,
    scope: Locator,
    close: () => Promise<void>,
  ) {
    await open();
    await sweepInto(areas, name, scope);
    await close();
    await expect(scope).toBeHidden();
  }
  const cancel = (scope: Locator) => () =>
    scope.getByRole("button", { name: "Cancel" }).last().click();

  const newNotebook = page.getByRole("dialog", { name: "New notebook" });
  await dialog(
    "New notebook",
    () => header.getByRole("button", { name: "New Notebook" }).click(),
    newNotebook,
    cancel(newNotebook),
  );

  const settings = page.locator("section", {
    has: page.getByRole("heading", { name: "Notebook settings" }),
  });
  await dialog(
    "Notebook settings",
    () => header.getByRole("button", { name: "Settings" }).click(),
    settings,
    cancel(settings),
  );

  const account = page.getByRole("dialog", { name: "Account" });
  await header.getByRole("button", { name: "Account" }).click();
  await sweepInto(areas, "Account (Profile)", account);
  await account.getByRole("tab", { name: "Keys" }).click();
  await account.getByText("ChatGPT (optional)").click();
  await sweepInto(areas, "Account (Keys)", account);
  await account.getByRole("button", { name: "Close" }).last().click();
  await expect(account).toBeHidden();

  const model = page.getByRole("dialog", { name: "Model tier" });
  await dialog(
    "Model tier",
    () => header.getByRole("button", { name: "Model" }).click(),
    model,
    cancel(model),
  );

  // Task U31d: the View bar's Context list, then with the LLM's
  // suggested checks (Ask the LLM, answered here by a stand-in).
  const contextTab = page.getByRole("tab", { name: "Context" });
  await contextTab.click();
  const contextPanel = page.locator("[data-context-panel]");
  await expect(contextPanel.locator("[data-context-turn]")).toHaveCount(10);
  await sweepInto(areas, "Context list", contextPanel);
  await replaceComposerText(page.getByLabel("Prompt"), "Which ones matter?");
  const turnIds = await contextPanel
    .locator("[data-context-turn]")
    .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-turn-id")!));
  await page.route("**/api/context-advice", (route) =>
    route.fulfill({
      json: {
        suggestions: [
          { turnId: turnIds[0], why: "Same subject as the prompt" },
        ],
        unknown: 1,
        offered: turnIds,
        notOffered: 0,
      },
    }),
  );
  await page.getByRole("button", { name: "Ask the LLM" }).click();
  await expect(contextPanel.locator("[data-advice-line]")).toBeVisible();
  await sweepInto(areas, "Context list (LLM suggestions)", contextPanel);
  await page.unroute("**/api/context-advice");
  await contextTab.click();

  // Dialogs from the row menu.
  const nbName = (await notebookRow.locator("h3").first().innerText()).trim();
  for (const [action, label] of [
    ["Add discussion", "Add discussion"],
    ["Rename", "Rename notebook"],
    ["Delete notebook", "Delete notebook"],
  ] as const) {
    const d = page.getByRole("dialog", { name: label });
    await dialog(
      label,
      () => chooseRowAction(notebookRow, nbName, action),
      d,
      cancel(d),
    );
  }

  // Task U31i (9-D1): opened from the Top bar's Help menu.
  const report = page.getByRole("dialog", { name: "Report a problem" });
  await dialog(
    "Report a problem",
    async () => {
      await openReportProblem(page);
    },
    report,
    () => report.getByRole("button", { name: "Close" }).click(),
  );

  // Task U31a: an empty notebook, chosen in the Notebook bar.
  await chooseNotebookInBar(page, "E2E theme-sweep empty");
  await expect(page.getByText("No discussions yet.")).toBeVisible();
  await sweepInto(
    areas,
    "Empty notebook",
    page.locator("[data-explorer-column] section").first(),
  );

  return areas;
}

for (const theme of ["light", "dark"] as const) {
  test(`contrast sweep, ${theme} device: every text and mark reaches 4.5:1${theme === "light" ? " (known light exceptions listed)" : ""}`, async ({
    page,
    context,
  }, testInfo) => {
    const seeded = await seedSignedIn(context, {
      tag: "theme-sweep",
      totalTimeMs: 134_000,
    });
    const { admin, userId, discussionId } = seeded;
    // A run-time line under the notebook, and ten answers for the
    // Context list.
    await admin.from("execution_timings").insert({
      user_id: userId,
      discussion_id: discussionId,
      resolved_model: "claude-sonnet-5",
      max_tokens: 1024,
      total_ms: 134_000,
    });
    await admin.from("responses").insert(
      Array.from({ length: 10 }, (_, i) => ({
        discussion_id: discussionId,
        user_id: userId,
        prompt_text: `Question ${i + 1}`,
        response: `Answer ${i + 1}, with **bold** text and a [link](https://example.com).`,
        model: "claude-sonnet-5",
        resolved_model: "claude-sonnet-5",
        created_at: new Date(Date.UTC(2026, 10, 1, 9, i)).toISOString(),
      })),
    );
    // A second notebook with nothing in it: "No discussions yet."
    await admin
      .from("notebooks")
      .insert({ user_id: userId, name: "E2E theme-sweep empty" });
    // The running badge: the Explorer asks the server which discussion
    // holds the run lock. Here the answer is a second discussion, so the
    // open one (and its composer) stays idle.
    const { data: busy } = await admin
      .from("discussions")
      .insert({
        notebook_id: seeded.notebookId,
        user_id: userId,
        name: "E2E theme-sweep busy",
      })
      .select()
      .single();
    sweepLock.discussionId = busy!.id;
    await page.route("**/api/execution-locks", (route) =>
      route.fulfill({ json: { discussionId: sweepLock.discussionId } }),
    );

    await page.emulateMedia({ colorScheme: theme });
    await openSeededDiscussion(page, seeded);
    await expectPageTheme(page, theme);
    // Task U31a: the empty notebook is in the Notebook bar, not in the
    // Explorer, until it is chosen; its "No discussions yet." is swept
    // last, on its own (sweepApp), since choosing it closes the open
    // discussion.
    await expect(page.getByLabel("Currently running")).toBeVisible();
    // An import summary: a file that is not a .pact export, so the
    // headline is the red one.
    await page.locator('input[type="file"][accept=".pact"]').setInputFiles({
      name: "not-a-pact.pact",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("this is not a pact file"),
    });
    await expect(page.locator("[data-import-status]")).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("Answer 10,")).toBeVisible();
    // Task U31d: the View bar's line of what the next Run sends.
    await expect(page.locator("[data-context-next]")).toHaveText(
      "Next Run sends all 10 earlier answers",
      { timeout: 15_000 },
    );
    // An empty composer, so its placeholder is drawn. (It keeps the last
    // prompt otherwise.)
    await page.getByLabel("Prompt").click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Backspace");
    await expect(page.locator(".tiptap p.is-editor-empty")).toHaveCount(1);

    const areas = await sweepApp(page);
    await testInfo.attach(`contrast-${theme}.json`, {
      body: JSON.stringify(areas, null, 2),
      contentType: "application/json",
    });
    // As modal-field-styling does with MODAL_SHOTS_DIR: somewhere stable
    // to read every measured item while working on the colors.
    const outDir = process.env.THEME_SWEEP_DIR;
    if (outDir) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(
        join(outDir, `contrast-${theme}.json`),
        JSON.stringify(areas, null, 2),
      );
    }

    // Coverage: the sweep really met the things the brief names.
    const main = [
      ...areas["Main screen"],
      ...areas["Top bar and Notebook bar, running"],
      ...areas["Top bar and Notebook bar, idle"],
    ].map((i) => i.text);
    for (const expected of [
      "New Notebook", // Top bar
      seeded.discussionName, // selected row
      "2m 14s", // run-time line
      "● Running", // running badge
      "E2E theme-sweep empty", // Notebook bar (task U31a)
      "Claude · claude-sonnet-5", // response cell label
      "Answer 10, with", // response text
      "status dot",
      "Next Run sends", // the View bar's line (Task U31d)
      "The file could not be imported", // import summary
    ]) {
      expect(
        main.some((t) => t.includes(expected)),
        `main screen sweep includes "${expected}"`,
      ).toBe(true);
    }
    expect(
      areas["Empty notebook"].some((i) =>
        i.text.includes("No discussions yet."),
      ),
      'the empty notebook sweep includes "No discussions yet."',
    ).toBe(true);
    expect(
      areas["Main screen"].some((i) => i.kind === "placeholder"),
      "the composer placeholder was measured",
    ).toBe(true);

    const below = Object.entries(areas).flatMap(([area, items]) =>
      items.filter((i) => i.ratio < MIN_CONTRAST).map((i) => ({ area, ...i })),
    );
    const unexpected =
      theme === "dark" ? below : below.filter((i) => !knownLight(i));
    expect(unexpected, JSON.stringify(unexpected, null, 2)).toEqual([]);
  });
}

// Task U31n (U31m-D5 b). In light mode the green idle dot in the Run
// button is a darker green and reaches at least 3:1 (WCAG's minimum for
// a shape) against the button as drawn, both idle and enabled (a prompt
// typed) and idle and disabled (an empty prompt box). The sweep above
// leaves disabled controls out, so this measures the dot on its own:
// the colours as the browser computes them, the button's opacity and
// translucent background laid over what is behind it.
test("light device: the Run button's green idle dot reaches 3:1, idle enabled and idle disabled", async ({
  page,
  context,
}, testInfo) => {
  const seeded = await seedSignedIn(context, { tag: "theme-run-dot" });
  await page.route("**/api/execution-locks", (route) =>
    route.fulfill({ json: { discussionId: null } }),
  );
  await page.emulateMedia({ colorScheme: "light" });
  await openSeededDiscussion(page, seeded);
  await expectPageTheme(page, "light");
  const run = page.locator("header button.top-bar-run");
  const dot = run.locator(".run-status-dot");
  await expect(dot).toHaveAttribute("data-status-dot", "idle");

  async function dotContrast() {
    // The dot's colour change takes 0.3 s (globals.css).
    await page.waitForTimeout(600);
    return dot.evaluate((dotEl) => {
      type C = [number, number, number, number];
      const parse = (s: string): C => {
        const srgb = s.match(
          /^color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.]+))?\)$/,
        );
        if (srgb)
          return [
            Number(srgb[1]) * 255,
            Number(srgb[2]) * 255,
            Number(srgb[3]) * 255,
            srgb[4] === undefined ? 1 : Number(srgb[4]),
          ];
        const v = s.match(/[\d.]+/g)!.map(Number);
        return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1];
      };
      const over = (top: C, under: C, alpha = top[3]): C => [
        top[0] * alpha + under[0] * (1 - alpha),
        top[1] * alpha + under[1] * (1 - alpha),
        top[2] * alpha + under[2] * (1 - alpha),
        1,
      ];
      const lum = (c: C) => {
        const [r, g, b] = c.slice(0, 3).map((v) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const button = dotEl.closest("button")!;
      // Nothing between the dot and the button, nor above the button, is
      // see-through as a whole; only the button may be.
      for (let e: Element | null = dotEl; e; e = e.parentElement)
        if (e !== button && Number(getComputedStyle(e).opacity) !== 1)
          throw new Error(`unexpected opacity on ${e.tagName}`);
      // What is behind the button: its ancestors' backgrounds, page first.
      const chain: Element[] = [];
      for (let e = button.parentElement; e; e = e.parentElement)
        chain.unshift(e);
      let behind: C = [255, 255, 255, 1];
      for (const e of chain)
        behind = over(parse(getComputedStyle(e).backgroundColor), behind);
      const style = getComputedStyle(button);
      const opacity = Number(style.opacity);
      const fill = parse(style.backgroundColor);
      const bg = over(fill, behind, fill[3] * opacity);
      const dotColour = parse(getComputedStyle(dotEl).backgroundColor);
      const drawn = over(dotColour, behind, dotColour[3] * opacity);
      const [hi, lo] = [lum(drawn), lum(bg)].sort((a, b) => b - a);
      const hex = (c: C) =>
        "#" +
        c
          .slice(0, 3)
          .map((v) => Math.round(v).toString(16).padStart(2, "0"))
          .join("");
      return {
        disabled: button.disabled,
        // How the word is drawn: colour and opacity together.
        word: `${style.color} at ${opacity}`,
        dot: hex(drawn),
        background: hex(bg),
        ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
      };
    });
  }

  // Idle and disabled: an empty prompt box.
  await page.getByLabel("Prompt").click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Backspace");
  await expect(run).toBeDisabled();
  const disabled = await dotContrast();
  // Idle and enabled: a prompt typed.
  await replaceComposerText(page.getByLabel("Prompt"), "Which ones matter?");
  await expect(run).toBeEnabled();
  const enabled = await dotContrast();

  await testInfo.attach("run-dot-contrast-light.json", {
    body: JSON.stringify({ disabled, enabled }, null, 2),
    contentType: "application/json",
  });
  console.log(
    "run dot contrast, light:",
    JSON.stringify({ disabled, enabled }),
  );
  expect(disabled.disabled).toBe(true);
  expect(enabled.disabled).toBe(false);
  expect(disabled.ratio, JSON.stringify(disabled)).toBeGreaterThanOrEqual(3);
  expect(enabled.ratio, JSON.stringify(enabled)).toBeGreaterThanOrEqual(3);
  // Still drawn as not ready: the disabled button's word is drawn
  // differently (fainter) from the enabled one's.
  expect(disabled.word).not.toBe(enabled.word);
});
