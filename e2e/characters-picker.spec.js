import { test, expect } from '@playwright/test';

// Review fixes 10 and 4 (builder half), browser side:
// 10. the character picker shows a card per character: a 64 px thumbnail of
//     its own art, the name beneath, the ✏️ in the card corner, and the six
//     presets under one "Ready-made" heading. Each card's button keeps the
//     accessible name "🧍 <name>", which the older specs click.
// 4.  the character maker's Save and Cancel sit in a pinned footer that is
//     always in view at 1366x768, only the option body scrolls, the preview
//     stays visible, and Enter still saves.

test('the picker shows a card with a thumbnail, the name and the corner pencil', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('./');

  await page.locator('#tools button[data-tool="character"]').click();
  const dialog = page.getByRole('dialog', { name: 'Add a character' });
  await expect(dialog).toBeVisible();

  // One heading over the ready-made characters.
  await expect(dialog.getByRole('heading', { name: 'Ready-made' })).toBeVisible();

  // A card per character, with the name beneath and the entry's accessible
  // name unchanged (what every other spec clicks).
  const tavi = dialog.getByRole('button', { name: '🧍 Tavi', exact: true });
  await expect(tavi).toBeVisible();
  await expect(dialog.locator('.characters-card').filter({ hasText: 'Tavi' }).locator('.characters-card-name'))
    .toHaveText('Tavi');

  // The thumbnail is the character's own art: a 64 px picture, drawn lazily
  // after the panel opened, and a different picture from another character's.
  const img = tavi.locator('img');
  await expect(img).toBeVisible();
  await expect(img).toHaveAttribute('src', /^data:image\/svg\+xml/);
  const box = await img.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });
  expect(box.w).toBeGreaterThanOrEqual(60);
  expect(box.w).toBeLessThanOrEqual(68);
  expect(box.h).toBeGreaterThanOrEqual(60);
  const dragon = await dialog.getByRole('button', { name: '🧍 Prismback', exact: true }).locator('img').getAttribute('src');
  expect(dragon).not.toBe(await img.getAttribute('src'));

  // The ✏️ belongs to its own card (JJ is one of this comic's characters) and
  // sits in the card's corner; it is a 44 px tap target.
  const card = dialog.locator('.characters-card:has(.characters-card-edit)').filter({ hasText: 'JJ' });
  const pencil = card.getByRole('button', { name: 'Change JJ' });
  await expect(pencil).toBeVisible();
  const cardBox = await card.boundingBox();
  const pencilBox = await pencil.boundingBox();
  expect(pencilBox.width).toBeGreaterThanOrEqual(44);
  expect(pencilBox.height).toBeGreaterThanOrEqual(44);
  expect(pencilBox.x + pencilBox.width).toBeGreaterThan(cardBox.x + cardBox.width - 14);

  expect(errors).toEqual([]);
});

test('the character maker pins Save and Cancel, scrolls only the options, and Enter saves', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('./');

  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await expect(builder).toBeVisible();

  // The dialog never scrolls itself; the option list is the one scroller.
  expect(await builder.evaluate((el) => getComputedStyle(el).overflowY)).toBe('hidden');
  const choices = builder.locator('.characters-choices');
  expect(await choices.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');

  // Modern has the longest option list, so the body really has to scroll.
  await builder.getByRole('button', { name: '🧑 Modern' }).click();
  await expect(builder.locator('.characters-choices .characters-row').first()).toBeVisible();
  const scroll = await choices.evaluate((el) => ({ full: el.scrollHeight, seen: el.clientHeight }));
  expect(scroll.full).toBeGreaterThan(scroll.seen);

  // Save and Cancel are in the footer, inside the window, without scrolling.
  const viewport = page.viewportSize();
  for (const name of ['Cancel', '✅ Add to page']) {
    const button = builder.getByRole('button', { name });
    await expect(button).toBeInViewport();
    const at = await button.boundingBox();
    expect(at.y + at.height).toBeLessThanOrEqual(viewport.height);
  }

  // Scrolling the options moves neither the buttons nor the preview.
  const preview = builder.locator('.characters-preview');
  await expect(preview).toBeInViewport();
  const before = await preview.boundingBox();
  const saveBefore = await builder.getByRole('button', { name: '✅ Add to page' }).boundingBox();
  await choices.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  expect((await preview.boundingBox()).y).toBeCloseTo(before.y, 0);
  const saveAfter = await builder.getByRole('button', { name: '✅ Add to page' }).boundingBox();
  expect(saveAfter.y).toBeCloseTo(saveBefore.y, 0);

  // Enter in the name box still saves.
  await builder.getByPlaceholder('Hero name').fill('Key Kid');
  await page.keyboard.press('Enter');
  await expect(builder).toBeHidden();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add Key Kid');

  expect(errors).toEqual([]);
});
