import { test, expect } from '@playwright/test';

test('draw with the pencil and a box, erase, and undo stroke by stroke', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.keyboard.press('d');
  await expect(page.getByRole('button', { name: '✅ Done' })).toBeVisible();
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const x = box.x + box.width * 0.3;
  const y = box.y + box.height * 0.3;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x + i * 8, y + Math.sin(i) * 10);
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', /Undo/);
  const first = await page.locator('#undo').getAttribute('title');

  await page.getByRole('button', { name: /Box/ }).click();
  await page.mouse.move(x, y + 80);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 140, { steps: 5 });
  await page.mouse.up();
  await page.screenshot({ path: 'test-results/drawing.png' });

  await page.getByRole('button', { name: '✅ Done' }).click();
  await expect(page.getByRole('button', { name: '✅ Done' })).toBeHidden();
  await expect(page.locator('#tools button[data-tool="draw"]')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', first);
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add page');
  expect(errors).toEqual([]);
});

test('the eraser rubs out one line with a quick swipe, then the whole drawing', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.keyboard.press('d');
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const x = box.x + box.width * 0.3;
  const y = box.y + box.height * 0.3;
  // Two straight lines, one above the other.
  await page.getByRole('button', { name: /Line/ }).click();
  for (const dy of [0, 120]) {
    await page.mouse.move(x, y + dy);
    await page.mouse.down();
    await page.mouse.move(x + 150, y + dy, { steps: 4 });
    await page.mouse.up();
  }
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo draw');

  // One quick jump across the top line only: no mouse point lands on it.
  await page.getByRole('button', { name: /Eraser/ }).click();
  await page.mouse.move(x + 75, y - 50);
  await page.mouse.down();
  await page.mouse.move(x + 75, y + 50, { steps: 1 });
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo rub out');

  // Rub out the last line: the empty drawing goes away.
  await page.mouse.move(x + 75, y + 70);
  await page.mouse.down();
  await page.mouse.move(x + 75, y + 170, { steps: 1 });
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo delete');
  expect(errors).toEqual([]);
});

test('adding a bubble while drawing leaves drawing mode', async ({ page }) => {
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.keyboard.press('d');
  await expect(page.getByRole('button', { name: '✅ Done' })).toBeVisible();
  await page.locator('#tools button[data-tool="bubble"]').click();
  await expect(page.getByRole('button', { name: '✅ Done' })).toBeHidden();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add bubble');
});

test('letting go of the mouse off the page still finishes the line', async ({ page }) => {
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.keyboard.press('d');
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const x = box.x + box.width * 0.5;
  const y = box.y + box.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 10, { steps: 4 });
  // Leave the page upwards, over the top bar, and let go there.
  await page.mouse.move(x + 40, 5, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add drawing');
  // The next line starts fresh where the child presses, not from the old one.
  await page.mouse.move(x, y + 100);
  await page.mouse.down();
  await page.mouse.move(x + 50, y + 100, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo draw');
});
