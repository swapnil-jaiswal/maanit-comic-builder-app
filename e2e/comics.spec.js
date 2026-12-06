import { test, expect } from '@playwright/test';

test('My comics starts a new comic and opens the old one again', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  const before = await page.locator('.page-thumb').count();
  await page.getByRole('button', { name: /My comics/ }).click();
  // The shape chooser is part of starting a comic; Tall is picked to begin with.
  const cards = page.locator('#comics-dialog .choose-card');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0)).toHaveAttribute('data-shape', 'tall');
  await expect(cards.nth(0)).toHaveAttribute('aria-pressed', 'true');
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

test('the shape cards sit with the name field, above Start a new comic and Close', async ({ page }) => {
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.choose-shape')).toBeVisible();

  // Order in the page: heading, shape cards, "New comic name", the start
  // buttons, then the saved comics and Close at the bottom.
  const order = await dialog.evaluate((d) => {
    const chooser = d.querySelector('.choose-shape');
    const name = d.querySelector('#new-comic-name');
    const start = d.querySelector('[data-new]');
    const close = [...d.querySelectorAll('button')].find((b) => b.value === 'close');
    const comesBefore = (a, b) => Boolean(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
    return {
      chooserBeforeName: comesBefore(chooser, name),
      chooserBeforeStart: comesBefore(chooser, start),
      chooserBeforeClose: comesBefore(chooser, close),
    };
  });
  expect(order).toEqual({ chooserBeforeName: true, chooserBeforeStart: true, chooserBeforeClose: true });

  // And on screen: the cards are above the name field, which is above Close.
  const box = async (locator) => {
    const b = await locator.boundingBox();
    expect(b).not.toBeNull();
    return b;
  };
  const cards = await box(dialog.locator('.choose-cards'));
  const name = await box(dialog.locator('#new-comic-name'));
  const close = await box(dialog.getByRole('button', { name: 'Close' }));
  expect(cards.y + cards.height).toBeLessThanOrEqual(name.y);
  expect(name.y + name.height).toBeLessThanOrEqual(close.y);
});

test('a saved comic can be renamed from My comics, and the new name is kept', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // A rename must never use the browser's own window.prompt.
  const nativePrompts = [];
  page.on('dialog', (d) => nativePrompts.push(d.message()));

  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  // Start another comic, so the sample is a saved comic in the list (the comic
  // being worked on is left out of it).
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Space Cats');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  await expect(dialog).toBeVisible();

  // A saved comic that is not the one on screen (that one is marked "open now").
  const row = dialog.locator('[data-list] .comic-row:not(:has(.comic-now))').first();
  const renameButton = row.getByRole('button', { name: /Rename/ });
  await expect(renameButton).toBeVisible();
  const button = await renameButton.boundingBox();
  expect(button.height).toBeGreaterThanOrEqual(44);

  await renameButton.click();
  const ask = page.locator('#rename-dialog');
  await expect(ask).toBeVisible();
  await expect(ask).toContainText(/What should it be called/);
  // It starts from the name the comic has now.
  const field = ask.getByLabel(/What should it be called/);
  await expect(field).not.toHaveValue('');
  await field.fill('The Greatest Story');
  await ask.getByRole('button', { name: /Save the new name/ }).click();
  await expect(ask).toBeHidden();

  // The list shows the new name straight away, and My comics is still open.
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-list]')).toContainText('The Greatest Story');
  expect(nativePrompts).toEqual([]);

  // It was saved: after a reload the comic comes back under its new name.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await expect(page.locator('#recover-dialog')).toBeVisible();
  await expect(page.locator('#recover-dialog [data-title]')).toHaveText('The Greatest Story');
  expect(errors).toEqual([]);
});

test('Cancel and an empty name leave the comic called what it was', async ({ page }) => {
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);
  // A saved comic that is not the one being worked on.
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Space Cats');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  const row = dialog.locator('[data-list] .comic-row:not(:has(.comic-now))').first();
  const original = (await row.locator('.comic-open').textContent()).replace(/^📖\s*/, '');
  const ask = page.locator('#rename-dialog');
  const field = ask.getByLabel(/What should it be called/);

  // Cancel changes nothing.
  await row.getByRole('button', { name: /Rename/ }).click();
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(ask).toBeHidden();
  await expect(row.locator('.comic-open')).toContainText(original);

  // An empty name cannot be saved at all.
  await row.getByRole('button', { name: /Rename/ }).click();
  await expect(ask).toBeVisible();
  await field.fill('   ');
  await expect(ask.getByRole('button', { name: /Save the new name/ })).toBeDisabled();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(row.locator('.comic-open')).toContainText(original);
});

test('the comic being worked on is listed as open now, and can be renamed too', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);

  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Space Cats');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  const openRow = dialog.locator('[data-list] .comic-row', { hasText: 'open now' }).first();
  await expect(openRow.locator('.comic-now')).toContainText('Space Cats · open now');
  // It is not an open button: this comic is already open.
  await expect(openRow.locator('.comic-open')).toHaveCount(0);

  await openRow.getByRole('button', { name: /Rename/ }).click();
  const ask = page.locator('#rename-dialog');
  await ask.getByLabel(/What should it be called/).fill('Moon Cats');
  await ask.getByRole('button', { name: /Save the new name/ }).click();
  await expect(ask).toBeHidden();
  await expect(openRow.locator('.comic-now')).toContainText('Moon Cats · open now');

  // The comic on screen took the new name too, not just the list: the next
  // auto-save writes it, and after a reload it is still "Moon Cats".
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.locator('.page-add').click();
  await page.waitForTimeout(1500); // let the auto-save settle
  await page.reload();
  await expect(page.locator('#recover-dialog [data-title]')).toHaveText('Moon Cats');
  expect(errors).toEqual([]);
});
