/**
 * Page Up and Page Down turn the page (piece A3b, quick fixes outside My stuff).
 *
 * A child on the laptop's keyboard steps through the pages with the keys a book
 * uses, without going back to the row of thumbnails: Page Down forwards, Page Up
 * back, and the ends stop instead of wrapping round. A field being typed in keeps
 * its own Page Up / Page Down, which walk the text.
 *
 * The window at 1366x768 is the laptop's: a phone has no such keys, so these skip
 * there (e2e-mobile/mob-pages.spec.js covers the ◂ and ▸ buttons for a thumb).
 */
import { test, expect } from '@playwright/test';

/** True when this window is a phone, as the stylesheets mean it. */
const isPhone = (page) => {
  const size = page.viewportSize();
  return Boolean(size && (size.width <= 700 || size.height <= 500));
};

/**
 * The number of the page on screen, read from the page button the strip marks
 * as the current one (src/canvas/pageStrip.js:326).
 * @returns {Promise<number>} 0 when no page is marked
 */
const shownPage = (page) => page.evaluate(() => {
  const thumb = document.querySelector('.page-thumb[aria-current="true"]');
  const label = thumb && thumb.getAttribute('aria-label');
  return label ? Number(label.replace(/\D+/g, '')) : 0;
});

test.beforeEach(async ({ page }) => {
  test.skip(isPhone(page), 'Page Up and Page Down are a keyboard\'s keys');
  await page.goto('./');
  // The sample comic opens on its first page; wait for the strip to know the pages.
  await expect.poll(() => page.locator('.page-thumb').count(), { timeout: 20000 }).toBeGreaterThan(1);
  await expect.poll(() => shownPage(page), { timeout: 5000 }).toBe(1);
});

test('Page Down turns to the next page and Page Up comes back', async ({ page }) => {
  const thumbs = page.locator('.page-thumb');
  await page.keyboard.press('PageDown');
  await expect.poll(() => shownPage(page)).toBe(2);
  await expect(thumbs.nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(thumbs.nth(0)).toHaveAttribute('aria-current', 'false');
  await page.keyboard.press('PageUp');
  await expect.poll(() => shownPage(page)).toBe(1);
  await expect(thumbs.nth(0)).toHaveAttribute('aria-current', 'true');
});

test('the ends stop instead of wrapping round', async ({ page }) => {
  const count = await page.locator('.page-thumb').count();
  // Page 1 has nothing before it.
  await page.keyboard.press('PageUp');
  await expect.poll(() => shownPage(page)).toBe(1);
  // Walk forwards to the last page, then ask for one more.
  for (let i = 1; i < count; i += 1) await page.keyboard.press('PageDown');
  await expect.poll(() => shownPage(page)).toBe(count);
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(150);
  expect(await shownPage(page)).toBe(count);
});

test('a field being typed in keeps Page Down for its own text', async ({ page }) => {
  // A field on the page itself, not inside a dialog: the typing rule on its own.
  await page.evaluate(() => {
    const field = document.createElement('input');
    field.id = 'page-keys-typing';
    field.value = 'First line';
    document.body.append(field);
    field.focus();
  });
  await expect(page.locator('#page-keys-typing')).toBeFocused();
  await page.keyboard.press('PageDown');
  await page.waitForTimeout(150);
  expect(await shownPage(page)).toBe(1);
  await page.evaluate(() => {
    const field = /** @type {HTMLElement | null} */ (document.getElementById('page-keys-typing'));
    if (field) field.remove();
  });
});
