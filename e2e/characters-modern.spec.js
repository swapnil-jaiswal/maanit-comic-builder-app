import { test, expect } from '@playwright/test';

// Acceptance test for the modern style. It needs all four pieces merged
// (format + art, renderer, builder, expressions); on the builder branch alone
// only `npx playwright test --list` is expected to work.
test('a modern character can be built with appearance options and changes expression', async ({ page }) => {
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });
  await page.goto('./');

  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await expect(builder).toBeVisible();
  await builder.getByPlaceholder('Hero name').fill('Asha');

  // Old styles are still offered; the new one is added.
  await expect(builder.getByRole('button', { name: '🧱 Blocky' })).toBeVisible();
  await expect(builder.getByRole('button', { name: '🙂 Cartoon' })).toBeVisible();
  await builder.getByRole('button', { name: '🧑 Modern' }).click();
  await expect(builder.getByRole('button', { name: '🧑 Modern' })).toHaveAttribute('aria-pressed', 'true');

  const choose = async (group, option) => {
    const button = builder.getByRole('group', { name: group }).getByRole('button', { name: option, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  };
  await choose('💇 Hair', 'Coily / afro');
  await choose('💇 Hair', 'Braids');
  await choose('🙂 Face', 'Oval');
  await choose('👀 Eyes', 'Almond');
  await choose('👃 Nose', 'Wider');
  await choose('👄 Lips', 'Full');
  await choose('👓 Glasses', 'Glasses');
  await choose('👕 Top', 'Stripes');
  await choose('👖 Bottom', 'Skirt');

  const skin = builder.getByRole('group', { name: 'Skin colour' }).locator('button.characters-swatch');
  expect(await skin.count()).toBeGreaterThanOrEqual(6);
  await skin.nth(5).click();
  await expect(skin.nth(5)).toHaveAttribute('aria-pressed', 'true');
  const hair = builder.getByRole('group', { name: 'Hair colour' }).locator('button.characters-swatch');
  expect(await hair.count()).toBeGreaterThanOrEqual(5);
  await hair.nth(3).click();
  for (const name of ['Top colour', 'Bottom colour', 'Shoes colour']) {
    await expect(builder.getByRole('group', { name })).toBeVisible();
  }

  // The preview stacks the 13 layers in one 1 : 3 box.
  await expect(builder.locator('.characters-preview img')).toHaveCount(13);
  await page.waitForTimeout(300);
  await builder.screenshot({ path: 'test-results/modern-builder.png' });

  await builder.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(builder).toBeHidden();

  const sad = page.getByRole('button', { name: '😢 Sad' });
  await expect(sad).toBeVisible();
  await sad.click();
  await expect(sad).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '😮 Surprised' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/modern-page.png' });

  // Changing the look reopens the builder with every choice kept.
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const change = page.getByRole('dialog', { name: '✏️ Change Asha' });
  await expect(change).toBeVisible();
  await expect(change.getByRole('button', { name: '🧑 Modern' })).toHaveAttribute('aria-pressed', 'true');
  await expect(change.getByRole('group', { name: '💇 Hair' }).getByRole('button', { name: 'Braids', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(change.getByRole('group', { name: '👄 Lips' }).getByRole('button', { name: 'Full', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await change.getByRole('button', { name: 'Cancel' }).click();
  await expect(change).toBeHidden();

  // Undo takes it all away: two expressions and the character.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toBeDisabled();
  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});

test('old blocky and cartoon characters still draw', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '🧍 JJ' }).click();
  await expect(page.getByRole('button', { name: '😢 Sad' })).toBeVisible();
  expect(errors).toEqual([]);
});
