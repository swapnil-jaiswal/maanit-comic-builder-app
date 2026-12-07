import { test, expect } from '@playwright/test';
import { addReadyMade } from './helpers.js';

test('a character and a sticker can be added, changed and undone', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');

  // The ready-made blocky JJ (the sample's own JJ is a block-world figure).
  await addReadyMade(page, 'JJ');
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

test('a new character can be built, used and changed', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');

  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await expect(builder).toBeVisible();
  await builder.getByPlaceholder('Hero name').fill('Zed');
  await builder.getByRole('group', { name: '🙂 Head' }).getByRole('button', { name: 'Helmet' }).click();
  await expect(builder.getByRole('group', { name: '🙂 Head' }).getByRole('button', { name: 'Helmet' })).toHaveAttribute('aria-pressed', 'true');
  await builder.getByRole('button', { name: 'Top #8e24aa' }).click();
  await page.screenshot({ path: 'test-results/builder.png' });
  await builder.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add Zed');

  // The library now lists Zed, with a button to change the look.
  await page.locator('#tools button[data-tool="character"]').click();
  await expect(page.getByRole('button', { name: '🧍 Zed' })).toBeVisible();
  await page.getByRole('dialog', { name: 'Add a character' }).getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const change = page.getByRole('dialog', { name: '✏️ Change Zed' });
  await change.getByRole('group', { name: '👕 Body' }).getByRole('button', { name: 'Armour' }).click();
  await change.getByRole('button', { name: '✅ Save' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo change Zed');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add Zed');

  // Cancel leaves everything as it was.
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  await page.getByRole('dialog', { name: '✏️ Change Zed' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add Zed');
  expect(errors).toEqual([]);
});

test('a star sticker can change colour and go back', async ({ page }) => {
  await page.goto('./');
  await page.locator('#tools button[data-tool="sticker"]').click();
  await page.getByRole('button', { name: 'star' }).click();
  const bar = page.getByLabel('Sticker colour');
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Colour #2f6fdf' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo colour');
  await expect(bar.getByRole('button', { name: 'Colour #2f6fdf' })).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: '↩️ Original' }).click();
  await expect(bar.getByRole('button', { name: '↩️ Original' })).toHaveAttribute('aria-pressed', 'true');
});
