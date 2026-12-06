import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

/** Draw one short line on the studio stage, from (fx, fy) as fractions of its size. */
async function scribble(page, fx = 0.3, fy = 0.4) {
  const box = await page.locator('dialog.flipbook-studio canvas.flipbook-stage').boundingBox();
  const x = box.x + box.width * fx;
  const y = box.y + box.height * fy;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 10, y + Math.sin(i) * 8);
  await page.mouse.up();
}

async function newFlipbook(page) {
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.locator('#tools button[data-tool="flipbook"]').click();
  const studio = page.locator('dialog.flipbook-studio');
  await expect(studio).toBeVisible();
  return studio;
}

test('draw three frames, play, close, and edit again', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const studio = await newFlipbook(page);
  const count = studio.locator('.flipbook-count');
  await expect(count).toHaveText('Frame 1 of 1');

  await scribble(page, 0.2, 0.3);
  await studio.getByRole('button', { name: '➕ Next frame' }).click();
  await expect(count).toHaveText('Frame 2 of 2');
  await scribble(page, 0.3, 0.4);
  await page.keyboard.press('n');
  await expect(count).toHaveText('Frame 3 of 3');
  await scribble(page, 0.4, 0.5);
  await expect(studio.locator('.flipbook-thumb')).toHaveCount(3);

  // Every studio button is big enough for a child.
  for (const name of ['➕ Next frame', '📋 Copy', '🗑 Delete', '▶ Play', '✅ Done']) {
    const b = await studio.getByRole('button', { name }).boundingBox();
    expect(b.height).toBeGreaterThanOrEqual(44);
  }

  await studio.getByRole('button', { name: '▶ Play' }).click();
  await expect(studio.getByRole('button', { name: '⏹ Stop' })).toBeVisible();
  await page.waitForTimeout(700);
  await page.keyboard.press(' ');
  await expect(studio.getByRole('button', { name: '▶ Play' })).toBeVisible();

  // Focus stays inside the studio.
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => Boolean(globalThis.document.activeElement && globalThis.document.activeElement.closest('dialog.flipbook-studio')))).toBe(true);

  await studio.getByRole('button', { name: '✅ Done' }).click();
  await expect(studio).toBeHidden();
  await expect(page.getByRole('button', { name: '▶ Play cartoon' })).toBeVisible();
  await page.getByRole('button', { name: '✏️ Edit frames' }).click();
  await expect(page.locator('dialog.flipbook-studio .flipbook-count')).toHaveText('Frame 1 of 3');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.flipbook-studio')).toBeHidden();
  expect(errors).toEqual([]);
});

test('undo and redo inside the studio, including after a move', async ({ page }) => {
  const studio = await newFlipbook(page);
  const count = studio.locator('.flipbook-count');
  await scribble(page);
  await studio.getByRole('button', { name: '➕ Next frame' }).click();
  await scribble(page, 0.5, 0.5);
  await studio.getByRole('button', { name: '◀ Move' }).click();
  await expect(count).toHaveText('Frame 1 of 2');
  await page.keyboard.press('Control+z'); // undo the move
  await expect(count).toHaveText(/of 2/);
  await studio.getByRole('button', { name: '↩ Undo' }).click(); // undo the second drawing
  await page.keyboard.press('Control+z'); // undo Next frame
  await expect(count).toHaveText('Frame 1 of 1');
  await page.keyboard.press('Control+y');
  await expect(count).toHaveText(/of 2/);
  await studio.getByRole('button', { name: '✅ Done' }).click();
  // Back on the page the whole history is still there for the page's own undo.
  await expect(page.locator('#undo')).toBeEnabled();
});

test('the bouncing ball starter and Save as GIF', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const studio = await newFlipbook(page);
  await studio.getByRole('button', { name: '🏀 Try the bouncing ball' }).click();
  await expect(studio.locator('.flipbook-count')).toHaveText('Frame 1 of 3');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 20000 }),
    studio.getByRole('button', { name: '💾 Save as GIF' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/-flipbook\.gif$/);
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 6).toString('latin1')).toBe('GIF89a');
  expect(errors).toEqual([]);
});

test('the last frame cannot be deleted, only cleared', async ({ page }) => {
  const studio = await newFlipbook(page);
  await scribble(page);
  await studio.getByRole('button', { name: '🗑 Delete' }).click();
  await expect(studio.locator('.flipbook-count')).toHaveText('Frame 1 of 1');
  await expect(studio.locator('.flipbook-thumb')).toHaveCount(1);
});
