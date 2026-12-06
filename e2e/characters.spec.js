import { test, expect } from '@playwright/test';

test('a character and a sticker can be added, changed and undone', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');

  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '🧍 JJ' }).click();
  const sad = page.getByRole('button', { name: '😢 Sad' });
  await expect(sad).toBeVisible();
  await sad.click();
  await expect(sad).toHaveAttribute('aria-pressed', 'true');

  await page.locator('#tools button[data-tool="sticker"]').click();
  await page.getByRole('button', { name: 'star' }).click();
  await expect(page.locator('#undo')).toBeEnabled();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/characters.png' });

  await page.keyboard.press('Control+z'); // sticker
  await page.keyboard.press('Control+z'); // expression
  await page.keyboard.press('Control+z'); // character
  await expect(page.locator('#undo')).toBeDisabled();
  expect(errors).toEqual([]);
});
