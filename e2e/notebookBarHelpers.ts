import { expect, type Page } from "@playwright/test";

// Task U31a (redesign prototype). The Explorer (area 1) shows only the
// current notebook's row (2) and discussion rows (3); another notebook is
// reached through the Notebook bar (area 10). Specs written before U31a
// that work with several notebooks call this first, where they used to
// find the notebook's row in a tree of all notebooks. Not a .spec.ts
// file, so Playwright does not collect it as a test.
export async function chooseNotebookInBar(page: Page, name: string) {
  const entry = page
    .getByRole("navigation", { name: "Notebooks" })
    .getByRole("button", { name, exact: true });
  await entry.click();
  await expect(entry).toHaveAttribute("aria-current", "true");
  await expect(page.getByRole("treeitem", { name, exact: true })).toHaveCount(
    1,
  );
}

/** Notebook bar entries whose name contains (or, exact, is) `name`. */
export function barEntries(page: Page, name: string, exact = false) {
  return page
    .getByRole("navigation", { name: "Notebooks" })
    .getByRole("button", { name, exact });
}
