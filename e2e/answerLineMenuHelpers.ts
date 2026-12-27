import { expect, type Locator, type Page } from "@playwright/test";

// Task U31i (design article "pact-web redesign", 11-D13). Continue and
// "Ask about this answer only" are no longer buttons under each answer in
// the Transcript (8); they are the two items of an Answer line's (11.7)
// menu in the Context view (11.1), opened with the right mouse button, or
// with the Menu key or Shift-F10 on a focused line.

export const CONTINUE_ITEM = "Continue from this answer";
export const ASK_ONE_ITEM = "Ask about this answer only";

// Opens the Context view if it is closed, and returns its Answer lines.
export async function answerLines(page: Page): Promise<Locator> {
  const panel = page.locator("[data-context-panel]");
  if ((await panel.count()) === 0) {
    await page.locator('[data-view-tab="context"]').click();
  }
  await expect(panel).toBeVisible();
  // Settled: the view's top line has its size, from the plan that loads
  // just after the view opens. Before that the line can grow to two
  // lines and move the Answer lines down, and a line that moves closes
  // its menu.
  await expect(panel.locator("[data-context-line]")).toContainText("size:", {
    timeout: 15_000,
  });
  return panel.locator("li[data-context-turn]");
}

// The line for answer `n` (1 is the oldest), or the newest with "last".
export async function answerLine(
  page: Page,
  n: number | "last",
): Promise<Locator> {
  const lines = await answerLines(page);
  return n === "last" ? lines.last() : lines.nth(n - 1);
}

// Opens answer `n`'s menu and returns it.
export async function openAnswerLineMenu(
  page: Page,
  n: number | "last",
  how: "mouse" | "keyboard" = "mouse",
): Promise<Locator> {
  const line = await answerLine(page, n);
  if (how === "mouse") {
    await line.locator("[data-context-show]").click({ button: "right" });
  } else {
    await line.locator("[data-context-show]").focus();
    await page.keyboard.press("Shift+F10");
  }
  const menu = page.getByRole("menu", { name: /^Answer \d+$/ });
  await expect(menu).toBeVisible();
  return menu;
}

export async function chooseFromAnswerLine(
  page: Page,
  n: number | "last",
  item: typeof CONTINUE_ITEM | typeof ASK_ONE_ITEM,
  how: "mouse" | "keyboard" = "mouse",
): Promise<void> {
  const menu = await openAnswerLineMenu(page, n, how);
  if (how === "mouse") {
    await menu.getByRole("menuitem", { name: item, exact: true }).click();
  } else {
    // The first item has the focus; Tab moves to the second.
    if (item === ASK_ONE_ITEM) await page.keyboard.press("Tab");
    await expect(
      menu.getByRole("menuitem", { name: item, exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
  }
  await expect(menu).toHaveCount(0);
  // Both items clear the Composer and give it the focus, a frame later
  // (TipTap focuses in requestAnimationFrame). Waited for here, so the
  // next step starts from where a person would be.
  await expect(page.getByLabel("Prompt")).toBeFocused();
}
