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
