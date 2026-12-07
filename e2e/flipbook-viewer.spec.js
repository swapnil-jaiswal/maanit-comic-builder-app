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

/** A .comic backup holding one page with one flipbook, turned a quarter circle. */
function turnedFlipbookComic() {
  const comic = createComic('Turned test');
  comic.pages[0].objects.push(createObject('flipbook', {
    x: 620, y: 300, w: 800, h: 600, rotation: 90,
    fps: 6,
    loop: true,
    frames: [
      { id: 'f1', hold: 1, strokes: [{ color: '#e53935', width: 40, points: [500, 100] }] },
      { id: 'f2', hold: 1, strokes: [{ color: '#e53935', width: 40, points: [500, 650] }] },
    ],
  }));
  const zip = zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) });
  return { name: 'turned-test.comic', mimeType: 'application/zip', buffer: Buffer.from(zip) };
}

test('the Read-mode Play button sits on the real middle of a turned flipbook', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(turnedFlipbookComic());
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await page.keyboard.press('r');
  const play = page.locator('.export-reader').getByRole('button', { name: '▶ Play cartoon' });
  await expect(play).toHaveCount(1);
  await expect(play).toBeVisible();
  // Let the page picture settle at its drawn size before measuring.
  await page.waitForTimeout(300);

  const expected = await page.evaluate(() => {
    const reader = globalThis.document.querySelector('.export-reader');
    const img = reader.querySelector('.export-reader-page');
    const stage = reader.querySelector('.export-reader-stage');
    const imgBox = img.getBoundingClientRect();
    const stageBox = stage.getBoundingClientRect();
    // The canvas turns a box about its top-left corner, so the middle of this
    // 800 x 600 box turned 90 degrees is (x - h/2, y + w/2) = (320, 700).
    const pageW = 1240;
    const pageH = 1754;
    return {
      x: imgBox.left - stageBox.left + (320 / pageW) * imgBox.width,
      y: imgBox.top - stageBox.top + (700 / pageH) * imgBox.height,
      // Where the old formula (box middles, ignoring the turn) would put it.
      wrongX: imgBox.left - stageBox.left + ((620 + 400) / pageW) * imgBox.width,
      wrongY: imgBox.top - stageBox.top + ((300 + 300) / pageH) * imgBox.height,
    };
  });

  const box = await play.boundingBox();
  const stageBox = await page.locator('.export-reader-stage').boundingBox();
  const centreX = box.x + box.width / 2 - stageBox.x;
  const centreY = box.y + box.height / 2 - stageBox.y;
  expect(Math.abs(centreX - expected.x)).toBeLessThan(2);
  expect(Math.abs(centreY - expected.y)).toBeLessThan(2);
  // And it is nowhere near the unturned-box position, so the test can fail.
  expect(Math.abs(centreX - expected.wrongX)).toBeGreaterThan(20);

  await play.click();
  await expect(page.locator('dialog.flipbook-viewer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.flipbook-viewer')).toHaveCount(0);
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

/** A .comic backup whose flipbook has one sound-word actor walking left to right. */
function actorFlipbookComic() {
  const comic = createComic('Actor film');
  comic.pages[0].objects.push(createObject('flipbook', {
    x: 200, y: 300, w: 800, h: 600,
    fps: 12,
    loop: false,
    frames: [
      { id: 'f1', hold: 1, strokes: [] },
      { id: 'f2', hold: 1, strokes: [] },
      { id: 'f3', hold: 1, strokes: [] },
      { id: 'f4', hold: 1, strokes: [] },
    ],
    actors: [{
      id: 'word_1',
      ease: 'even',
      obj: createObject('sfx', { text: 'BOOM', sound: 'boom', w: 300, h: 140 }),
      keys: [
        { frame: 'f1', x: 200, y: 380, scale: 1, rot: 0, flipX: false },
        { frame: 'f4', x: 800, y: 380, scale: 1, rot: 0, flipX: false },
      ],
    }],
  }));
  const zip = zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) });
  return { name: 'actor-film.comic', mimeType: 'application/zip', buffer: Buffer.from(zip) };
}

/** Where the dark ink sits on the viewer's picture, in stage units (0 to 1000). */
async function actorCentre(page) {
  return page.evaluate(() => {
    const canvas = globalThis.document.querySelector('dialog.flipbook-viewer canvas');
    const ctx = canvas.getContext('2d');
    const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    let count = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        if (data[i + 3] > 200 && data[i] < 120 && data[i + 1] < 120 && data[i + 2] < 120) {
          sum += x;
          count += 1;
        }
      }
    }
    return count ? { x: (sum / count / width) * 1000, count } : { x: null, count: 0 };
  });
}

test('the viewer plays an actor across the picture, on the same painter as Play', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(actorFlipbookComic());
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  await page.keyboard.press('r');
  const play = page.locator('.export-reader').getByRole('button', { name: '▶ Play cartoon' });
  await play.click();
  const viewer = page.locator('dialog.flipbook-viewer');
  await expect(viewer).toBeVisible();

  // Opening shows the film's first moment: the word starts on the left. The
  // actor's picture is made asynchronously, so give it a moment to appear.
  await expect.poll(async () => (await actorCentre(page)).count, { timeout: 5000 }).toBeGreaterThan(50);
  const start = await actorCentre(page);
  expect(start.x).toBeLessThan(400);

  // Play it through: the word is carried to the right of the picture.
  await viewer.getByRole('button', { name: '▶ Play' }).click();
  await expect(viewer.getByRole('button', { name: '▶ Play' })).toBeVisible({ timeout: 5000 });
  const end = await actorCentre(page);
  expect(end.count).toBeGreaterThan(50);
  expect(end.x).toBeGreaterThan(600);

  await viewer.getByRole('button', { name: '✖ Close' }).click();
  await expect(viewer).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('the viewer keeps its counter moving while it plays', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openComic(page);
  await page.keyboard.press('r');
  await page.locator('.export-reader').getByRole('button', { name: '▶ Play cartoon' }).click();
  const viewer = page.locator('dialog.flipbook-viewer');
  await expect(viewer).toBeVisible();
  const count = viewer.locator('.flipbook-viewer-count');
  await viewer.getByRole('button', { name: '▶ Play' }).click();
  const seen = new Set();
  for (let i = 0; i < 8; i += 1) {
    seen.add(await count.textContent());
    await page.waitForTimeout(90);
  }
  expect(seen.size).toBeGreaterThan(1);
  await viewer.getByRole('button', { name: '⏹ Stop' }).click();
  await expect(viewer.getByRole('button', { name: '▶ Play' })).toBeVisible();
  expect(errors).toEqual([]);
});
