import type { Locator, Page } from "@playwright/test";

// Task U31c (design article "pact-web redesign", 4-D4): when the window
// is too narrow for the whole Top bar, Import, Settings and About move
// into its More menu (lib/topBar.ts). On the iPad project (1080 pixels,
// the Notebook bar and the Explorer open) all three are there. This
// returns the control wherever it is: the Top bar's own button, or the
// More menu's item, opening the menu first.
export async function topBarControl(
  page: Page,
  name: "Import" | "Settings" | "About",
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
