/* global window, document, getComputedStyle */
/**
 * The phone lays out into the screen, not into a widened page (join-up note,
 * point 7).
 *
 * A real phone browser is `isMobile`: when anything is a few pixels too wide,
 * Chromium widens the layout viewport (775-804 px on a 390 px screen) and every
 * `max-width: 700px` rule stops matching, so the child suddenly sees the
 * laptop's layout squeezed onto a phone. The fix is that nothing may overflow
 * and the shell must read the layout viewport - this spec is the permanent
 * guard for both.
 *
 * It runs on every phone and tablet project, and skips the 1366x768 laptop,
 * whose own business is e2e-mobile/laptop-same.spec.js.
 */
import { test, expect } from '@playwright/test';

/** The plan's own phone test: up to 700 px wide or up to 500 px tall. */
const isPhoneSize = (size) => Boolean(size) && (size.width <= 700 || size.height <= 500);

test('the layout viewport is the screen, with nothing sticking out sideways', async ({ page, browserName }) => {
  // Playwright's device descriptors carry isMobile for the real phones; the
  // layout viewport must still be the size the window asked for.
  const size = page.viewportSize();
  test.skip(!size || !isPhoneSize(size), 'the laptop has its own spec');

  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();

  const facts = await page.evaluate(() => {
    const root = document.documentElement;
    const wide = [];
    for (const el of document.querySelectorAll('body *')) {
      const rect = el.getBoundingClientRect();
      // Inside a scroller that moves sideways (the tool rows) is fine; the
      // room a scroller gives its contents is its own business.
      const scroller = el.closest('.draw-row, .tools, .pages-list, .sheet-body');
      if (scroller && el !== scroller) continue;
      if (rect.width > root.clientWidth + 1 && getComputedStyle(el).position !== 'fixed') {
        wide.push(`${el.tagName.toLowerCase()}#${el.id || el.className}`);
      }
    }
    return {
      clientWidth: root.clientWidth,
      clientHeight: root.clientHeight,
      scrollWidth: root.scrollWidth,
      innerWidth: window.innerWidth,
      screenWidth: window.screen.width,
      phone: root.dataset.phone || null,
      wide: wide.slice(0, 5),
    };
  });

  // The width the page lays out into is the width the window asked for: no
  // browser has zoomed the page out to make a too-wide layout fit.
  expect(facts.clientWidth).toBe(size.width);
  // Nothing may be wider than the screen.
  expect(facts.scrollWidth).toBeLessThanOrEqual(facts.clientWidth + 1);
  expect(facts.wide).toEqual([]);

  // On the phones a real child holds, that is also the screen's own width -
  // 390 on an iPhone 13, 412 on a Pixel 7. (A landscape project asks for 750
  // or 844 px of width on a 390 px screen, which is Playwright's own shortcut
  // rather than a real phone, so only the upright case is compared.)
  // Firefox's desktop emulation keeps the real monitor's `screen`, so the
  // comparison is Chromium's and WebKit's (the engines a phone actually runs).
  if (browserName !== 'firefox' && facts.clientWidth < facts.clientHeight) {
    expect(facts.clientWidth).toBe(facts.screenWidth);
  }

  // When the window is a phone, the shell has named its shape, and the phone
  // stylesheet - which waits for that name - is really in charge.
  const kind = size.width > size.height ? 'landscape' : 'portrait';
  expect(facts.phone).toBe(kind);
  // A phone's `innerWidth` follows the layout viewport it lays out into, so
  // the phone rules and the shell agree on the same number.
  expect(facts.innerWidth).toBe(facts.clientWidth);
});
