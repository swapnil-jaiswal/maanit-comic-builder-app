import { test, expect } from '@playwright/test';
import { zipSync, strToU8 } from 'fflate';
import { createComic, createObject } from '../src/format/comic.js';

/** A .comic backup holding one page with a 3-frame flipbook and a caption. */
function flipbookComic() {
  const comic = createComic('Flip test');
  const ball = (y) => ({ color: '#e53935', width: 40, points: [500, y] });
  comic.pages[0].objects.push(createObject('flipbook', {
    x: 200, y: 300, w: 800, h: 600,
    fps: 12,
    loop: true,
    frames: [
      { id: 'f1', hold: 1, strokes: [ball(100)] },
      { id: 'f2', hold: 1, strokes: [ball(400)] },
      { id: 'f3', hold: 1, strokes: [ball(700)] },
    ],
  }));
  comic.pages[0].objects.push(createObject('caption', { x: 100, y: 1200, w: 600, h: 120, text: 'Boing!' }));
  const zip = zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) });
  return { name: 'flip-test.comic', mimeType: 'application/zip', buffer: Buffer.from(zip) };
}

async function openComic(page) {
  await page.goto('./');
  await page.waitForSelector('.page-add');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(flipbookComic());
  await expect(page.locator('.page-thumb')).toHaveCount(1);
}

test('Read my comic shows a Play button over a flipbook and plays it in the viewer', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openComic(page);

  await page.keyboard.press('r');
  const reader = page.locator('.export-reader');
  await expect(reader).toBeVisible();
  const play = reader.getByRole('button', { name: '▶ Play cartoon' });
  await expect(play).toHaveCount(1);
  const box = await play.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);

  await play.click();
  const viewer = page.locator('dialog.flipbook-viewer');
  await expect(viewer).toBeVisible();
  const count = viewer.locator('.flipbook-viewer-count');
  await expect(count).toHaveText('Frame 1 of 3'); // opening shows frame 1 and makes no sound
  await viewer.getByRole('button', { name: '▶ Play' }).click();
  await expect(count).not.toHaveText('Frame 1 of 3', { timeout: 2000 });
  await viewer.getByRole('button', { name: '⏹ Stop' }).click();
  const stopped = await count.textContent();
  await page.waitForTimeout(400);
  await expect(count).toHaveText(stopped);

  // Escape closes the viewer only; the reader stays open.
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(reader).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reader).toBeHidden();
  expect(errors).toEqual([]);
});

test('the viewer can be opened and closed ten times without errors', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openComic(page);
  await page.keyboard.press('r');
  const reader = page.locator('.export-reader');
  for (let i = 0; i < 10; i++) {
    await reader.getByRole('button', { name: '▶ Play cartoon' }).click();
    const viewer = page.locator('dialog.flipbook-viewer');
    await viewer.getByRole('button', { name: '▶ Play' }).click();
    await viewer.getByRole('button', { name: '✖ Close' }).click();
    await expect(viewer).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});
