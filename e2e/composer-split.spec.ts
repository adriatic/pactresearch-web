import { test, expect, type Page, type Locator } from "@playwright/test";
import {
  SHORT_PROMPT,
  heightOf,
  maybeScreenshot,
  openDiscussionWithLongResponse,
  splitParts,
} from "./composerSplitHelpers";
import { AUTO_CAP_FRACTION } from "../lib/composerSplit";

// Task U20a, at a Mac window size (Chromium). The same check as
// ipad-composer-split.spec.ts, plus a mouse drag, a real touch drag
// (Chromium's DevTools protocol sends genuine touch events, which the
// browser turns into pointer events and checks against touch-action, as
// iPadOS does), and the cap for a long prompt.
//
// Replaces composer-divider.spec.ts, which pinned the old
// react-resizable-panels divider and its fixed 140 px default.

test.use({ viewport: { width: 1440, height: 900 }, hasTouch: true });
test.setTimeout(90_000);

async function cdpTouchDrag(page: Page, handle: Locator, dy: number) {
  const box = (await handle.boundingBox())!;
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + box.height / 2);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  for (let i = 1; i <= 10; i++) {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x, y: Math.round(y + (dy * i) / 10) }],
    });
  }
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();
}

test("at a Mac window size the prompt box fits its content, and the handle resizes by mouse and by touch", async ({
  page,
  context,
}) => {
  await openDiscussionWithLongResponse(page, context, "mac");
  const { prompt, split, composerArea, handle, responseArea } =
    splitParts(page);

  // The old native corner grip stays off.
  expect(await prompt.evaluate((el) => getComputedStyle(el).resize)).toBe(
    "none",
  );

  await prompt.click();
  // The composer keeps the last prompt; start from an empty box so the
  // prompt is exactly the 28 characters of Nik's case.
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("Delete");
  await page.keyboard.type(SHORT_PROMPT);
  await expect.poll(() => heightOf(prompt)).toBeLessThan(60);
  const splitHeight = await heightOf(split);
  expect((await heightOf(responseArea)) / splitHeight).toBeGreaterThan(0.8);
  await maybeScreenshot(page, "task-U20a-after-1440x900.png");

  // Mouse drag down 120 px.
  const start = await heightOf(composerArea);
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 60);
  await page.mouse.move(x, y + 120);
  await page.mouse.up();
  await expect.poll(() => heightOf(composerArea)).toBeCloseTo(start + 120, 0);

  // A real touch drag up 80 px.
  await cdpTouchDrag(page, handle, -80);
  await expect.poll(() => heightOf(composerArea)).toBeCloseTo(start + 40, 0);

  // Far past the bottom: the response panel keeps its minimum.
  const box2 = (await handle.boundingBox())!;
  await page.mouse.move(box2.x + box2.width / 2, box2.y + 12);
  await page.mouse.down();
  await page.mouse.move(box2.x + box2.width / 2, box2.y + 4000);
  await page.mouse.up();
  await expect.poll(() => heightOf(responseArea)).toBeGreaterThanOrEqual(95);

  // Double-click: back to fitting the prompt.
  await handle.dblclick();
  await expect.poll(() => heightOf(composerArea)).toBeCloseTo(start, 0);
});

test("a long prompt stops at the cap and scrolls inside the box", async ({
  page,
  context,
}) => {
  await openDiscussionWithLongResponse(page, context, "mac-long");
  const { prompt, split, composerArea, responseArea } = splitParts(page);
  await prompt.click();
  for (let i = 1; i <= 40; i++) {
    await page.keyboard.type(`Line ${i}`);
    await page.keyboard.press("Shift+Enter");
  }
  const splitHeight = await heightOf(split);
  await expect
    .poll(() => heightOf(composerArea))
    .toBeCloseTo(Math.round(splitHeight * AUTO_CAP_FRACTION), 0);
  // The response panel still has the larger part.
  expect((await heightOf(responseArea)) / splitHeight).toBeGreaterThan(0.55);
  // The prompt scrolls inside its box.
  const scroll = await prompt.evaluate((el) => {
    const scroller = el.parentElement!.parentElement as HTMLElement;
    return { scroll: scroller.scrollHeight, client: scroller.clientHeight };
  });
  expect(scroll.scroll).toBeGreaterThan(scroll.client);
});
