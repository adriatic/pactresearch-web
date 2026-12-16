import { expect, test, type Locator } from "@playwright/test";

// Task U41a (U35a-D2 (a)): replace the text of the composer, a ProseMirror
// field, without fill().
//
// fill() selects the old text through the DOM and types at once. In
// Chromium the typing can arrive before the browser's selectionchange
// event, so ProseMirror still has its old cursor: fill("") deletes
// nothing and fill(text) adds to the old text (U35a, 80 to 89 times in
// 200 in a probe).
//
// Here the old text is selected first, and the typing waits until the
// editor's own selection covers all of it. In Chromium the selecting is
// done with the keyboard, as a person does (U35a). In the iPad WebKit
// project no key selects all on Linux (Tiptap's iOS keymap takes Ctrl-a,
// U23b), so there it is done through the DOM; the wait makes that safe.
// Plain <textarea> and <input> fields keep using fill().

type WithEditor = HTMLElement & {
  editor?: {
    state: {
      selection: { from: number; to: number };
      doc: { content: { size: number } };
    };
  };
};

export async function replaceComposerText(field: Locator, text: string) {
  const viaDom = test.info().project.name === "webkit-ipad";
  await expect(async () => {
    if (viaDom) {
      await field.evaluate((el) => {
        el.focus();
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = window.getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
      });
    } else {
      await field.press("ControlOrMeta+a");
    }
    await expect
      .poll(
        () =>
          field.evaluate((el) => {
            const editor = (el as WithEditor).editor;
            if (!editor) return "no editor on this element";
            const { from, to } = editor.state.selection;
            return from <= 1 && to >= editor.state.doc.content.size - 1;
          }),
        { timeout: 2_000 },
      )
      .toBe(true);
  }).toPass({ timeout: 15_000 });
  if (text) await field.page().keyboard.insertText(text);
  else await field.press("Delete");
  await expect(field).toHaveText(text);
}
