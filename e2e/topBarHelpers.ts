import type { Locator, Page } from "@playwright/test";

// Task U31c (design article "pact-web redesign", 4-D4): when the window
// is too narrow for the whole Top bar, Import, Settings and Help (About
// before U31i) move
// into its More menu (lib/topBar.ts). On the iPad project (1080 pixels,
// the Notebook bar and the Explorer open) all three are there. This
// returns the control wherever it is: the Top bar's own button, or the
// More menu's item, opening the menu first.
export async function topBarControl(
  page: Page,
  name: "Import" | "Settings",
): Promise<Locator> {
  const bar = page.locator("header[data-top-bar]");
  await bar.waitFor();
  const button = bar.getByRole("button", { name, exact: true });
  if ((await button.count()) > 0) return button;
  const menu = page.getByRole("menu", { name: "More" });
  if ((await menu.count()) === 0) {
    await bar.getByRole("button", { name: "More", exact: true }).click();
  }
  return menu.getByRole("menuitem", { name, exact: true });
}

// Task U31i (design article "pact-web redesign", 9-D1): About became Help,
// a small menu with "Report a problem…" and "About pact-web". When the
// window is narrow, Help's two items are in More instead. This returns
// the item wherever it is, opening Help or More first.
export const REPORT_PROBLEM_ITEM = "Report a problem…";
export const ABOUT_ITEM = "About pact-web";

export async function helpItem(
  page: Page,
  name: typeof REPORT_PROBLEM_ITEM | typeof ABOUT_ITEM,
): Promise<Locator> {
  const bar = page.locator("header[data-top-bar]");
  await bar.waitFor();
  const help = bar.getByRole("button", { name: "Help", exact: true });
  const menuName = (await help.count()) > 0 ? "Help" : "More";
  const menu = page.getByRole("menu", { name: menuName });
  if ((await menu.count()) === 0) {
    await bar.getByRole("button", { name: menuName, exact: true }).click();
  }
  return menu.getByRole("menuitem", { name, exact: true });
}

// Opens the Report a problem form and returns it.
export async function openReportProblem(page: Page): Promise<Locator> {
  await (await helpItem(page, REPORT_PROBLEM_ITEM)).click();
  const dialog = page.getByRole("dialog", { name: "Report a problem" });
  await dialog.waitFor();
  return dialog;
}

// Opens About pact-web and returns it.
export async function openAbout(page: Page): Promise<Locator> {
  await (await helpItem(page, ABOUT_ITEM)).click();
  const dialog = page.getByRole("dialog", { name: "About pact-web" });
  await dialog.waitFor();
  return dialog;
}
