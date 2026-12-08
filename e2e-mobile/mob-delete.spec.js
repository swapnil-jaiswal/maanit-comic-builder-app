/**
 * Deleting the comic that is open, on a phone (piece del-local, items 1 and 3).
 *
 * "📚 My comics" → the open comic's "🗑️ Put this comic in the bin" asks first
 * in a small box that must fit the phone's screen (390x844 is the smallest
 * upright one the suite runs), then the editor moves to another comic, the
 * line says "Moved to the bin. Undo?", and Undo brings the comic back open.
 *
 * Runs on the phone projects only; the laptop is laptop-same.spec.js's.
 */
/* global innerWidth, innerHeight */
import { test, expect } from '@playwright/test';

const isPhone = (page) => {
  const size = page.viewportSize();
  return Boolean(size && (size.width <= 700 || size.height <= 500));
};

async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
}

/** Open "📚 My comics" from the phone's More sheet. */
async function openMyComics(page) {
  const size = page.viewportSize();
  if (size.width <= size.height) await page.locator('#top-more').click();
  else await page.locator('#mobile-bar #mob-more').click();
  await expect(page.locator('#more-sheet')).toBeVisible();
  await page.locator('#more-sheet #my-comics').click();
  await expect(page.locator('#comics-dialog')).toBeVisible();
}

/** The open dialog's box sits wholly on the screen, buttons and all. */
async function fitsScreen(page, selector) {
  const out = await page.locator(selector).evaluate((dialog) => {
    const r = dialog.getBoundingClientRect();
    const buttons = [...dialog.querySelectorAll('button')]
      .filter((b) => b.getClientRects().length > 0)
      .map((b) => b.getBoundingClientRect())
      .map((b) => ({ left: b.left, top: b.top, right: b.right, bottom: b.bottom }));
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: innerWidth, h: innerHeight, buttons };
  });
  expect(out.left).toBeGreaterThanOrEqual(0);
  expect(out.top).toBeGreaterThanOrEqual(0);
  expect(out.right).toBeLessThanOrEqual(out.w);
  expect(out.bottom).toBeLessThanOrEqual(out.h);
  for (const b of out.buttons) {
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.right).toBeLessThanOrEqual(out.w);
    expect(b.bottom).toBeLessThanOrEqual(out.h);
  }
}

test.describe('🗑️ the open comic, on a phone', () => {
  test('asks in a box that fits, moves to another comic, and Undo brings it back', async ({ page }) => {
    test.skip(!isPhone(page), 'phones only: the laptop is laptop-same.spec.js');
    await ready(page);

    // A second comic, made the way a child makes one; it is the open one now.
    await openMyComics(page);
    await page.locator('#new-comic-name').fill('Rocket Dog');
    await page.locator('#comics-dialog [data-new]').click();
    await expect(page.locator('#comics-dialog')).toBeHidden();
    await page.keyboard.press('Escape');

    await openMyComics(page);
    const openRow = page.locator('#comics-dialog .comic-row', { hasText: 'open now' });
    await expect(openRow).toContainText('Rocket Dog');
    const binIt = openRow.getByRole('button', { name: '🗑️ Put this comic in the bin' });
    await expect(binIt).toBeVisible({ timeout: 5000 });
    await binIt.click();

    const ask = page.locator('#delete-dialog');
    await expect(ask).toBeVisible();
    await expect(ask).toContainText('Delete “Rocket Dog”? You can get it back from the bin for 30 days.');
    await expect(ask.getByRole('button', { name: /Cancel/ })).toBeVisible();
    await fitsScreen(page, '#delete-dialog');
    await ask.getByRole('button', { name: /^(🗑️ )?Delete$/ }).click();
    await expect(ask).toBeHidden();

    // The line offers Undo; the editor is on another comic.
    const status = page.locator('#status');
    await expect(status).toContainText('Moved to the bin. Undo?');
    const undo = status.getByRole('button', { name: /Undo/ });
    await expect(undo).toBeVisible();
    await undo.click();

    await page.keyboard.press('Escape');
    await openMyComics(page);
    await expect(page.locator('#comics-dialog .comic-row', { hasText: 'open now' })).toContainText('Rocket Dog');
  });
});
