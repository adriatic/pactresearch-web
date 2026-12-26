import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  SHORT_PROMPT,
  heightOf,
  maybeScreenshot,
  openDiscussionWithLongResponse,
  splitParts,
} from "./composerSplitHelpers";

// Task U20a. Nik's defect (2026-12-13, Chrome on an iPad, landscape
// 1180x682): the composer/response split sat at 76/24, the prompt box
// filled its whole panel (397 px for 28 characters) and 990 px of
// response was squeezed into 131 px, with no way to resize.
//
// Runs in the webkit-ipad project (WebKit, iPad UA, touch on) at Nik's
// own size. Playwright cannot move a real finger in WebKit (only tap),
// so the drag sends the pointer events a finger sends -- pointerType
// "touch" -- to the handle, which is all the handle listens to.
// Chromium's real touch drag is in composer-split.spec.ts.

test.use({ viewport: { width: 1180, height: 682 } });
test.setTimeout(90_000);

declare global {
  interface Window {
    __simulatedVisualViewportHeight: number | null;
  }
}

function installKeyboardSimulation() {
  window.__simulatedVisualViewportHeight = null;
  const vv = window.visualViewport;
  if (!vv) return;
  const real = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(vv),
    "height",
  )!.get!;
  Object.defineProperty(vv, "height", {
    configurable: true,
    get: () => window.__simulatedVisualViewportHeight ?? real.call(vv),
  });
}

async function setKeyboard(page: Page, visibleHeight: number | null) {
  await page.evaluate((height) => {
    window.__simulatedVisualViewportHeight = height;
    window.visualViewport!.dispatchEvent(new Event("resize"));
  }, visibleHeight);
}

async function touchDrag(handle: Locator, dy: number) {
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await handle.evaluate(
    (element, { x, y, dy }) => {
      const send = (type: string, clientY: number) =>
        element.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            pointerId: 11,
            pointerType: "touch",
            isPrimary: true,
            clientX: x,
            clientY,
          }),
        );
      send("pointerdown", y);
      for (let i = 1; i <= 10; i++) send("pointermove", y + (dy * i) / 10);
      send("pointerup", y + dy);
    },
    { x, y, dy },
  );
}

test("at 1180x682 a short prompt gets a short box, and a finger drag on the handle resizes the panels", async ({
  page,
  context,
}) => {
  await page.addInitScript(installKeyboardSimulation);
  // Task U23b: the page reports the platform a real iPad reports
  // ("MacIntel": iPadOS asks for the desktop site by default), on every
  // machine. Playwright's iPad sets only the user agent, so on GitHub's
  // Linux runner navigator.platform said "Linux ...". Tiptap then uses its
  // Mac keymap (iPad user agent plus touch), where Ctrl+A means "start of
  // the line", while ProseMirror took Mod to be Ctrl -- so no key selected
  // all, and the old text stayed. On the Mac the platform is already
  // "MacIntel", so this changes nothing there.
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "platform", {
      get: () => "MacIntel",
    });
  });
  await openDiscussionWithLongResponse(page, context, "ipad");
  const { prompt, split, composerArea, handle, responseArea } =
    splitParts(page);

  await prompt.tap();
  // The composer keeps the last prompt; start from an empty box so the
  // prompt is exactly the 28 characters of Nik's case. Cmd+A, the iPad
  // keyboard's select-all (the platform above makes it so on every host).
  await page.keyboard.press("Meta+A");
  await page.keyboard.press("Delete");
  await page.keyboard.type(SHORT_PROMPT);
  await expect(prompt).toHaveText(SHORT_PROMPT);

  // The prompt box is as tall as its one line, not its whole panel...
  await expect.poll(() => heightOf(prompt)).toBeLessThan(60);
  const splitHeight = await heightOf(split);
  const responseHeight = await heightOf(responseArea);
  // ...and the response panel gets most of the height (it had 24%).
  expect(responseHeight / splitHeight).toBeGreaterThan(0.75);
  // The response really is longer than its panel: it scrolls there.
  const transcriptScroll = await responseArea.evaluate((el) => {
    // Task U31d: the View bar comes first in the response area now.
    const scroller = el.querySelector(
      "[data-transcript-scroll]",
    ) as HTMLElement;
    return { scroll: scroller.scrollHeight, client: scroller.clientHeight };
  });
  expect(transcriptScroll.scroll).toBeGreaterThan(transcriptScroll.client);

  // The handle's touch target is at least 24 px tall.
  expect(await heightOf(handle)).toBeGreaterThanOrEqual(24);

  await maybeScreenshot(page, "task-U20a-after-1180x682.png");

  // A finger drag down by 150 px makes the composer 150 px taller.
  const before = await heightOf(composerArea);
  await touchDrag(handle, 150);
  await expect.poll(() => heightOf(composerArea)).toBeCloseTo(before + 150, 0);
  expect(await heightOf(responseArea)).toBeCloseTo(responseHeight - 150, 0);
  await maybeScreenshot(page, "task-U20a-after-drag-1180x682.png");

  // The keyboard opening and closing gives the same split back: the old
  // panels drifted here (140 px became 163 px with no drag at all).
  const dragged = await heightOf(composerArea);
  await setKeyboard(page, 350);
  await expect.poll(() => heightOf(split)).toBeLessThan(splitHeight);
  await setKeyboard(page, null);
  await expect.poll(() => heightOf(split)).toBeCloseTo(splitHeight, 0);
  expect(await heightOf(composerArea)).toBeCloseTo(dragged, 0);

  // The prompt is still editable after the drag.
  await prompt.tap();
  await page.keyboard.type(" now");
  await expect(prompt).toContainText(`${SHORT_PROMPT} now`);
});
