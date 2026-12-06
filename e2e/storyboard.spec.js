import { test, expect } from '@playwright/test';

test('a storyboard makes pages with captions, bubbles and characters', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await page.locator('#tools button[data-tool="storyboard"]').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^2/ }).first().click();
  const what = dialog.getByPlaceholder(/./).filter({ hasNot: page.locator('[placeholder*=":"]') });
  const whats = dialog.locator('textarea').nth(0);
  await whats.fill('JJ finds a map.');
  await dialog.locator('textarea').nth(1).fill('JJ: Look, a map!\nMikey: Treasure!');
  await dialog.locator('textarea').nth(2).fill('They dig a hole.');
  await dialog.locator('textarea').nth(4).fill('They find the chest.');
  await page.screenshot({ path: 'test-results/storyboard.png' });
  await dialog.getByRole('button', { name: /Make pages/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(5);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo storyboard');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/storyboard-page.png' });
  await page.keyboard.press('Control+z');
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  expect(what).toBeTruthy();
  expect(errors).toEqual([]);
});
