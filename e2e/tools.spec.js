import { test, expect } from '@playwright/test';

let errors = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
});

test('add, move, edit and undo a bubble', async ({ page }) => {
  // Use a blank page so the drag below cannot pick up a sample character.
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await page.keyboard.press('b');
  await expect(page.locator('#edit-words')).toBeVisible();

  // Drag the new bubble (it is added in the middle of the page).
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 60, cy + 40, { steps: 6 });
  await page.mouse.up();

  await page.locator('#edit-words').click();
  await page.locator('#words-text').fill('Hi Mikey!');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo edit words');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo move');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add bubble');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add page');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toBeDisabled();
});

/** Dark pixels in the top-left corner of the canvas, far from the bubble. */
function darkPixelsInCorner(page) {
  return page.evaluate(() => {
    const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
    const w = Math.floor(c.width * 0.2);
    const h = Math.floor(c.height * 0.12);
    const data = c.getContext('2d').getImageData(0, 0, w, h).data;
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 300) dark += 1;
    return dark;
  });
}

test('a moved bubble stays in place when its words change', async ({ page }) => {
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await page.keyboard.press('b');
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 50, cy + 60, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo move');
  await page.waitForTimeout(200);
  const before = await darkPixelsInCorner(page);
  await page.locator('#edit-words').click();
  await page.locator('#words-text').fill('NOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO!');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo edit words');
  await page.waitForTimeout(200);
  expect(await darkPixelsInCorner(page)).toBe(before);
});

test('several objects can be selected and moved together', async ({ page }) => {
  await page.locator('.page-thumb').nth(1).click();
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  // Draw a selection box over the whole page, starting just off the page.
  await page.mouse.move(box.x + 2, box.y + 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 2, box.y + box.height - 2, { steps: 8 });
  await page.mouse.up();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 30, cy + 20, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo move');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).not.toHaveAttribute('title', 'Undo move');
});

test('the object bar copies, flips, locks and deletes', async ({ page }) => {
  await page.locator('.page-add').click();
  await page.keyboard.press('b');
  const bar = page.locator('.objects-bar');
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: '📄 Copy' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo duplicate');
  await bar.getByRole('button', { name: '↔️ Flip' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo flip');
  await bar.getByRole('button', { name: '🔒 Lock' }).click();
  await expect(bar.getByRole('button', { name: '🔓 Unlock' })).toBeVisible();
  await page.keyboard.press('Control+d');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo duplicate');
  await bar.getByRole('button', { name: '🗑️ Delete' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo delete');
  await page.screenshot({ path: 'test-results/objects.png' });
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
});

test('layout, caption, sound and story text tools work', async ({ page }) => {
  await page.locator('.page-thumb').nth(1).click();
  await page.locator('#tools button[data-tool="layout"]').click();
  await page.getByRole('button', { name: /4/ }).first().click();
  await expect(page.locator('#undo')).toBeEnabled();
  await page.getByRole('button', { name: /Done/ }).click();

  await page.keyboard.press('t');
  await page.keyboard.press('s');
  await page.getByRole('button', { name: 'POW!' }).click();

  await page.locator('#tools button[data-tool="story"]').click();
  await expect(page.getByPlaceholder('Once upon a time...')).toBeVisible();
  await page.screenshot({ path: 'test-results/tools.png' });
});

test('read mode, print preview and PNG export', async ({ page }) => {
  await page.keyboard.press('r');
  const next = page.getByRole('button', { name: /▶|Next/ }).first();
  await expect(next).toBeVisible();
  await next.click();
  await expect(page.getByText('2 / 3')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.locator('#tools button[data-tool="export-png"]').click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /This page/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
});

test.afterEach(async () => {
  expect(errors).toEqual([]);
});
