import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { zipSync, strToU8 } from 'fflate';
import { createComic, createObject } from '../src/format/comic.js';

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
  await expect(studio.locator('.flipbook-count')).toHaveText('Frame 1 of 6');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 20000 }),
    studio.getByRole('button', { name: '💾 Save as GIF' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/-flipbook\.gif$/);
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 6).toString('latin1')).toBe('GIF89a');
  expect(errors).toEqual([]);
});

test('Copy and change, Stay here and Fill in between work from the strip', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const studio = await newFlipbook(page);
  const count = studio.locator('.flipbook-count');
  const thumbs = studio.locator('.flipbook-thumb');

  await scribble(page, 0.25, 0.3);
  // Copy and change is the biggest button and makes the next picture the same.
  const copy = studio.getByRole('button', { name: 'Copy and change' });
  const size = await copy.boundingBox();
  expect(size.height).toBeGreaterThanOrEqual(44);
  await copy.click();
  await expect(count).toHaveText('Frame 2 of 2');

  // Stay here ×2 keeps this picture for two turns, and the thumb says so.
  await studio.getByRole('button', { name: 'Stay here for 2 turns' }).click();
  await expect(studio.locator('.flipbook-thumb').nth(1).locator('.flipbook-thumb-hold')).toHaveText('×2');
  await expect(studio.getByRole('button', { name: 'Stay here for 2 turns' })).toHaveAttribute('aria-pressed', 'true');

  // Fill in between shows the picture it would add, and adds it on the second press.
  await thumbs.nth(0).click();
  await expect(count).toHaveText('Frame 1 of 2');
  await studio.getByRole('button', { name: 'Fill in between' }).click();
  const preview = studio.locator('.flipbook-preview');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('between frame 1 and frame 2');
  await expect(thumbs).toHaveCount(2); // a preview adds nothing yet
  await preview.locator('.flipbook-preview-add').click();
  await expect(count).toHaveText('Frame 2 of 3');
  await expect(thumbs).toHaveCount(3);

  // One Undo takes the whole fill back.
  await studio.getByRole('button', { name: '↩ Undo' }).click();
  await expect(thumbs).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('the last frame cannot be deleted, only cleared', async ({ page }) => {
  const studio = await newFlipbook(page);
  await scribble(page);
  await studio.getByRole('button', { name: '🗑 Delete' }).click();
  await expect(studio.locator('.flipbook-count')).toHaveText('Frame 1 of 1');
  await expect(studio.locator('.flipbook-thumb')).toHaveCount(1);
});

test('Undo stops at the studio door and the flipbook stays on the page', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const studio = await newFlipbook(page);
  await scribble(page, 0.25, 0.3);
  await scribble(page, 0.45, 0.5);
  const undo = studio.getByRole('button', { name: '↩ Undo' });
  // The two strokes are the studio's own work, so two Undos take them back.
  await undo.click();
  await undo.click();
  await expect(undo).toBeDisabled();

  // Five presses in all: the extra three must do nothing at all.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await expect(studio).toBeVisible();
  await expect(studio.locator('.flipbook-count')).toHaveText('Frame 1 of 1');
  // The flipbook itself (added to the page before the studio opened) is still
  // there: undo never reached back past the studio's own starting point.
  await expect(page.locator('dialog.flipbook-studio canvas.flipbook-stage')).toBeVisible();
  await studio.getByRole('button', { name: '✅ Done' }).click();
  await expect(studio).toBeHidden();
  await expect(page.getByRole('button', { name: '▶ Play cartoon' })).toBeVisible();
  await expect(page.getByRole('button', { name: '✏️ Edit frames' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('Done gives focus back to the Edit frames button', async ({ page }) => {
  const studio = await newFlipbook(page);
  await scribble(page);
  await studio.getByRole('button', { name: '✅ Done' }).click();
  await expect(studio).toBeHidden();
  // Resolved again on close: the bar is rebuilt whenever the comic changes.
  const active = await page.evaluate(() => {
    const el = globalThis.document.activeElement;
    return { tag: el ? el.tagName : null, text: el ? (el.textContent || '').trim() : '' };
  });
  expect(active.tag).toBe('BUTTON');
  expect(active.text).toContain('Edit frames');
});

test('the frame buttons explain the 48-frame limit', async ({ page }) => {
  const studio = await newFlipbook(page);
  const next = studio.getByRole('button', { name: '➕ Next frame' });
  // The studio opens on frame 1, so 47 more fill it up.
  for (let i = 0; i < 47; i++) await next.click();
  await expect(studio.locator('.flipbook-count')).toHaveText('Frame 48 of 48');

  const message = 'That is the last frame you can add (48).';
  const explaining = studio.locator(`.flipbook-frameactions button[title="${message}"]`);
  await expect(explaining).toHaveCount(2); // Next frame and Copy
  await expect(explaining.first()).toBeDisabled();
  await expect(explaining.first()).toHaveAttribute('aria-label', message);
  await expect(studio.locator('.flipbook-status')).toHaveText(message);
  await studio.getByRole('button', { name: '✅ Done' }).click();
  await expect(studio).toBeHidden();
});

test('a second flipbook studio replaces the first one cleanly', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await newFlipbook(page);
  await scribble(page);
  // The tool can be pressed again while the studio holds the screen; the open
  // studio must be closed properly, not pulled out of the page.
  await page.evaluate(() => globalThis.document.querySelector('#tools button[data-tool="flipbook"]').click());
  await expect(page.locator('dialog.flipbook-studio')).toHaveCount(1);
  await expect(page.locator('dialog.flipbook-studio .flipbook-count')).toHaveText('Frame 1 of 1');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.flipbook-studio')).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** A .comic backup holding one page with one flipbook, locked or not. */
function oneFlipbookComic({ locked }) {
  const comic = createComic('Lock test');
  comic.pages[0].objects.push(createObject('flipbook', {
    x: 200, y: 300, w: 800, h: 600,
    locked,
    fps: 6,
    loop: true,
    frames: [
      { id: 'f1', hold: 1, strokes: [{ color: '#e53935', width: 40, points: [500, 300] }] },
      { id: 'f2', hold: 1, strokes: [{ color: '#e53935', width: 40, points: [500, 450] }] },
    ],
  }));
  const zip = zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) });
  return { name: 'lock-test.comic', mimeType: 'application/zip', buffer: Buffer.from(zip) };
}

test('a locked flipbook cannot be edited', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(oneFlipbookComic({ locked: true }));
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  // Select the flipbook by clicking the middle of the page.
  const canvas = page.locator('#stage canvas.lower-canvas');
  const box = await canvas.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * (600 / 1754));

  await expect(page.getByRole('button', { name: '▶ Play cartoon' })).toBeVisible();
  await expect(page.getByRole('button', { name: '✏️ Edit frames' })).toHaveCount(0);
  // And the studio never opens for it.
  await expect(page.locator('dialog.flipbook-studio')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an unlocked copy of the same comic offers Edit frames', async ({ page }) => {
  await page.goto('./');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(oneFlipbookComic({ locked: false }));
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  const canvas = page.locator('#stage canvas.lower-canvas');
  const box = await canvas.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * (600 / 1754));
  await expect(page.getByRole('button', { name: '✏️ Edit frames' })).toBeVisible();
});
