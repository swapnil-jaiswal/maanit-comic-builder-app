import { test, expect } from '@playwright/test';

test('the page canvas draws and pages can be added', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto('./');
  const canvas = page.locator('#stage canvas.lower-canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  // A4 portrait: height / width is about 1.41.
  expect(box.height / box.width).toBeGreaterThan(1.35);
  expect(box.height / box.width).toBeLessThan(1.48);

  // The first visit opens the 3-page sample adventure.
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await expect(page.locator('.page-thumb[aria-current="true"] span')).toHaveText('2');
  await expect(page.locator('#undo')).toBeEnabled();

  // Every thumbnail becomes a picture.
  await expect(page.locator('.page-thumb img')).toHaveCount(4, { timeout: 8000 });

  await page.locator('.page-thumb').first().click();
  await expect(page.locator('.page-thumb[aria-current="true"] span')).toHaveText('1');

  await page.keyboard.press('Control+z');
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('pages can be copied, moved and deleted, and all of it undone', async ({ page }) => {
  await page.goto('./');
  const thumbs = page.locator('.page-thumb');
  const current = page.locator('.page-thumb[aria-current="true"] span');
  await expect(thumbs).toHaveCount(3);

  await page.getByRole('button', { name: 'Copy this page' }).click();
  await expect(thumbs).toHaveCount(4);
  await expect(current).toHaveText('2');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add page');

  await page.getByRole('button', { name: 'Move this page right' }).click();
  await expect(current).toHaveText('3');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo move page');

  await page.getByRole('button', { name: 'Delete this page' }).click();
  const confirm = page.getByRole('dialog', { name: 'Delete page' });
  await confirm.getByRole('button', { name: 'Keep it' }).click();
  await expect(thumbs).toHaveCount(4);
  await page.getByRole('button', { name: 'Delete this page' }).click();
  await confirm.getByRole('button', { name: '🗑️ Delete page' }).click();
  await expect(thumbs).toHaveCount(3);

  await page.keyboard.press('Control+z');
  await expect(thumbs).toHaveCount(4);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(thumbs).toHaveCount(3);
  await expect(page.locator('#undo')).toBeDisabled();
});

test('the page can be zoomed in and back to fit', async ({ page }) => {
  await page.goto('./');
  const canvas = page.locator('#stage canvas.lower-canvas');
  await expect(canvas).toBeVisible();
  const fitWidth = (await canvas.boundingBox()).width;
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.locator('#zoom-level')).toHaveText('200%');
  expect((await canvas.boundingBox()).width).toBeCloseTo(fitWidth * 2, -1);
  // The top-left of a zoomed page can still be scrolled into view.
  await page.locator('#stage').evaluate((el) => { el.scrollLeft = 0; el.scrollTop = 0; });
  const box = await canvas.boundingBox();
  const stage = await page.locator('#stage').boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(stage.y - 1);
  await page.getByRole('button', { name: 'Fit the page' }).click();
  await expect(page.locator('#zoom-level')).toHaveText('100%');
  await expect(page.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
});
