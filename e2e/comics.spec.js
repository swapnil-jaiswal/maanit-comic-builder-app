import { test, expect } from '@playwright/test';

test('My comics starts a new comic and opens the old one again', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  const before = await page.locator('.page-thumb').count();
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Space Cats');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await expect(page.getByText(/New comic "Space Cats" started/)).toBeVisible();

  // The sample is still saved in this browser and can be opened again.
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByRole('button', { name: /JJ and Mikey/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(before);
  expect(errors).toEqual([]);
});
