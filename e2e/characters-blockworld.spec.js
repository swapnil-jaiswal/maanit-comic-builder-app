import { test, expect } from '@playwright/test';

// Joint acceptance test for the block-world pack: the builder of piece 3 needs
// the art and the renderer of pieces 1, 2 and 4 as well, so it cannot pass on
// the builder branch alone (there `npx playwright test --list` is all that is
// expected to work).
test('a block-world kid can be built with every option group and changes expression', async ({ page }) => {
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
  await builder.getByPlaceholder('Hero name').fill('Kai');

  // The old styles are still offered; the block-world style sits beside them.
  await expect(builder.getByRole('button', { name: '🧱 Blocky' })).toBeVisible();
  await expect(builder.getByRole('button', { name: '🙂 Cartoon' })).toBeVisible();
  await expect(builder.getByRole('button', { name: '🧑 Modern' })).toBeVisible();
  await builder.getByRole('button', { name: '🧊 Block world' }).click();
  await expect(builder.getByRole('button', { name: '🧊 Block world' })).toHaveAttribute('aria-pressed', 'true');

  const choose = async (group, option) => {
    const button = builder.getByRole('group', { name: group }).getByRole('button', { name: option, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  };
  // One choice from every group: hair, buns, face, top, legs, boots, hat,
  // backpack, belt, holding.
  await choose('💇 Hair', 'Sideburns');
  await choose('🎀 Buns', 'Buns');
  await choose('🙂 Face', 'Big nose');
  await choose('🧥 Top', 'Coat');
  await choose('👖 Legs', 'Trader');
  await choose('🥾 Boots', 'Trader');
  await choose('🎩 Hat', 'Trader hat');
  await choose('🎒 Backpack', 'Backpack');
  await choose('🧰 Belt', 'Tool belt');
  await choose('✋ Holding', 'Ticket');

  // One swatch per colour row, out of the six the pack agrees on.
  for (const name of ['Skin', 'Hair', 'Top', 'Bottom', 'Shoes', 'Hat']) {
    const swatches = builder.getByRole('group', { name: `${name} colour` }).locator('button.characters-swatch');
    await expect(swatches.first()).toBeVisible();
    const count = await swatches.count();
    expect(count).toBeGreaterThanOrEqual(6);
    await swatches.nth(3).click();
    await expect(swatches.nth(3)).toHaveAttribute('aria-pressed', 'true');
  }

  // The preview stacks the 14 layers in one 1 : 3 box.
  await expect(builder.locator('.characters-preview img')).toHaveCount(14);
  await page.waitForTimeout(300);
  await builder.screenshot({ path: 'test-results/bw-builder.png' });

  await builder.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(builder).toBeHidden();

  const sad = page.getByRole('button', { name: '😢 Sad' });
  await expect(sad).toBeVisible();
  await sad.click();
  await expect(sad).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '😮 Surprised' }).click();
  await expect(page.getByRole('button', { name: '😮 Surprised' })).toHaveAttribute('aria-pressed', 'true');

  // Changing the look reopens the builder with every choice kept.
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const change = page.getByRole('dialog', { name: '✏️ Change Kai' });
  await expect(change).toBeVisible();
  await expect(change.getByRole('button', { name: '🧊 Block world' })).toHaveAttribute('aria-pressed', 'true');
  await expect(change.getByRole('group', { name: '💇 Hair' }).getByRole('button', { name: 'Sideburns', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(change.getByRole('group', { name: '🎩 Hat' }).getByRole('button', { name: 'Trader hat', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(change.getByRole('group', { name: '✋ Holding' }).getByRole('button', { name: 'Ticket', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await change.getByRole('button', { name: 'Cancel' }).click();
  await expect(change).toBeHidden();

  // Undo takes it all away: two expressions and the character.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toBeDisabled();

  // Pipglint is a preset: Change look offers the name and the note, no rows.
  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '🧍 Pipglint' }).click();
  await expect(page.getByRole('button', { name: '😢 Sad' })).toBeVisible();
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const pet = page.getByRole('dialog', { name: '✏️ Change Pipglint' });
  await expect(pet).toBeVisible();
  await expect(pet.getByText('🐾 Pets and monsters keep their look')).toBeVisible();
  await expect(pet.getByPlaceholder('Hero name')).toBeVisible();
  await expect(pet.getByRole('group')).toHaveCount(0);
  await pet.getByRole('button', { name: 'Cancel' }).click();
  await expect(pet).toBeHidden();
  await page.keyboard.press('Escape');

  // The six block-world props are in the sticker list, and one can be placed.
  await page.locator('#tools button[data-tool="sticker"]').click();
  const stickers = page.getByRole('dialog', { name: 'Add a sticker' });
  await expect(stickers).toBeVisible();
  for (const name of ['ore crystal', 'chest', 'sword', 'torch', 'bench', 'portal stone']) {
    // Two packs may draw a sword, so the name only has to be there once.
    await expect(stickers.getByRole('button', { name, exact: true }).first()).toBeVisible();
  }
  await page.waitForTimeout(300);
  await stickers.screenshot({ path: 'test-results/bw-props.png' });
  await stickers.getByRole('button', { name: 'chest', exact: true }).first().click();
  await expect(stickers).toBeHidden();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');

  // The old styles still draw: a blocky starter and a modern kid.
  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '🧍 JJ' }).click();
  await expect(page.getByRole('button', { name: '😢 Sad' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '✨ Make a new one' }).click();
  const modern = page.getByRole('dialog', { name: '✨ Make a character' });
  await modern.getByPlaceholder('Hero name').fill('Modern kid');
  await modern.getByRole('button', { name: '🧑 Modern' }).click();
  await modern.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(modern).toBeHidden();
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/bw-page.png' });

  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});
