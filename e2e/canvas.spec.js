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

  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(2);
  await expect(page.locator('.page-thumb[aria-current="true"] span')).toHaveText('2');
  await expect(page.locator('#undo')).toBeEnabled();

  // Both thumbnails become pictures.
  await expect(page.locator('.page-thumb img')).toHaveCount(2, { timeout: 5000 });

  await page.locator('.page-thumb').first().click();
  await expect(page.locator('.page-thumb[aria-current="true"] span')).toHaveText('1');

  await page.keyboard.press('Control+z');
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  expect(errors).toEqual([]);
});
