import { test, expect, type Page } from "@playwright/test";
import {
  expectPageTheme,
  MIN_CONTRAST,
  seedSignedIn,
  type DeviceScheme,
} from "./themeHelpers";

// Task 75 follow-up, rewritten for Task D11 and again for D11g.
//
// The original bug: on Nik's iPad, set to dark mode, every toolbar
// button looked greyed out -- a dark block left over from the Create Next
// App template turned body text near-white while the buttons kept a light
// background. Task 75 locked the page to light. D11 added a full dark set;
// since D11g the page simply follows the device, with no setting in the
// app. So this spec checks a light and a dark device: the page is the
// device's scheme throughout (background and native controls), and every
// toolbar label reaches 4.5:1 against the button it is drawn on.

test.setTimeout(60_000);

async function toolbarContrasts(page: Page) {
  return page.evaluate(() => {
    // A computed colour as [r, g, b, alpha]: "rgb(...)", "rgba(...)" or,
    // for a color-mix() (task U31n: the idle disabled Run button in
    // light mode), "color(srgb r g b / alpha)" with channels 0 to 1.
    type C = [number, number, number, number];
    function parse(s: string): C {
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
      const v = s.match(/\d+(\.\d+)?/g)!.map(Number);
      return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1];
    }
    function over(top: C, under: C): C {
      const a = top[3];
      return [0, 1, 2]
        .map((i) => top[i] * a + under[i] * (1 - a))
        .concat(1) as C;
    }
    function luminance(c: C) {
      const [r, g, b] = c.slice(0, 3).map((v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    // What the buttons sit on: the header's ancestors' backgrounds.
    const header = document.querySelector("header")!;
    const chain: Element[] = [];
    for (let e: Element | null = header; e; e = e.parentElement)
      chain.unshift(e);
    let behind: C = [255, 255, 255, 1];
    for (const e of chain)
      behind = over(parse(getComputedStyle(e).backgroundColor), behind);
    return [...document.querySelectorAll("header button")].map((el) => {
      const style = getComputedStyle(el);
      const bg = over(parse(style.backgroundColor), behind);
      const a = luminance(over(parse(style.color), bg));
      const b = luminance(bg);
      return {
        label: el.textContent,
        disabled: (el as HTMLButtonElement).disabled,
        ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
      };
    });
  });
}

for (const device of ["light", "dark"] as DeviceScheme[]) {
  test.describe(`device ${device}`, () => {
    test.use({ colorScheme: device });

    test(`the page is ${device} and the toolbar labels stay readable`, async ({
      page,
      context,
    }) => {
      await seedSignedIn(context, { tag: "dark-mode" });

      await page.goto("/");
      await page.locator("header[data-switch-ms]").waitFor({ timeout: 15_000 });
      await expectPageTheme(page, device);

      const contrasts = await toolbarContrasts(page);
      expect(contrasts.map((c) => c.label)).toEqual([
        "New Notebook",
        "Run",
        "Import",
        "Settings",
        "Account",
        "Model",
        "Help ▾", // task U31b, 1.2-D2; Help since U31i (9-D1)
      ]);
      // A disabled button (Run, with nothing to send yet) is drawn faded
      // on purpose to say "not ready"; WCAG exempts it, as the theme
      // sweep does (themeHelpers.ts, contrastSweep).
      for (const { label, ratio } of contrasts.filter((c) => !c.disabled)) {
        expect(ratio, `${label} label contrast`).toBeGreaterThanOrEqual(
          MIN_CONTRAST,
        );
      }
    });
  });
}
