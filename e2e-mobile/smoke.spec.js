/**
 * The smoke gate: the built app opens cleanly in every engine and every screen
 * size the children use.
 *
 * "Cleanly" means: no exception escaped, the browser reported no error, the
 * page's own name is there, the page (canvas) is drawn and big enough to see,
 * and the sample comic's three pages are listed. It does not say how anything
 * is laid out: that belongs to the piece that lays it out, and its own spec.
 */
import { test, expect } from '@playwright/test';

test('the app opens cleanly on this device', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // WebKit does not know Android's `interactive-widget` viewport key (a
    // mobile-shell decision the plan fixed) and logs one notice about it.
    if (m.type() === 'error' && !/interactive-widget/.test(m.text())) errors.push(m.text());
  });

  await page.goto('./');

  await expect(page.locator('h1')).toHaveText('Comic Studio');
  await expect(page.locator('#undo')).toBeDisabled();

  // The page is drawn: a canvas with a real size, not a zero-height sliver.
  // How much room the page gets on a small screen is the phone shell's
  // business, with its own spec; this only says the page is there at all.
  const canvas = page.locator('#stage canvas.lower-canvas');
  await expect(canvas).toBeVisible();
  await expect.poll(async () => {
    const box = await canvas.boundingBox();
    return box ? Math.round(box.width) * Math.round(box.height) : 0;
  }).toBeGreaterThan(40 * 40);

  // The first visit opens the sample comic, which has three pages.
  await expect(page.locator('.page-thumb')).toHaveCount(3);

  // The service worker (the offline layer) starts without a complaint.
  await page.evaluate(() => navigator.serviceWorker.ready);

  expect(errors).toEqual([]);
});
