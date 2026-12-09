/**
 * 🌟 My stickers, from a picture to a sticker of the child's own (piece "wire").
 *
 * One trip through ✨ Make with ChatGPT: a small picture is brought in through
 * the sticker flow's file picker, made into a sticker, put on the page, kept in
 * 🎭 My cast ("🌟 Keep as my sticker"), and then found again in the library's
 * 🌟 My stickers tab and placed a second time. Finally it is turned once, and
 * the comic the app really saves is read back: a turned picture sticker is a
 * `sticker` with the picture's hash and turnY 15.
 *
 * The picture is made in the test (a red disc on white) rather than committed,
 * so the repo carries no picture fixture for this.
 */
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';
import { addPage } from './joined.js';

const PANEL = '.stickers-pop';

/** Open the editor and put a fresh page under the child's thumb. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await addPage(page);
  await page.waitForTimeout(300);
}

/** A tool from the rail, or from the Add sheet on a phone. */
async function openTool(page, tool) {
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator(`#tools button[data-tool="${tool}"]`).click();
}

/** A 64 x 64 PNG made in the browser: a red disc on a plain white square. */
async function madePng(page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const paint = canvas.getContext('2d');
    paint.fillStyle = '#ffffff';
    paint.fillRect(0, 0, 64, 64);
    paint.fillStyle = '#e8452c';
    paint.beginPath();
    paint.arc(32, 32, 20, 0, Math.PI * 2);
    paint.fill();
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(base64, 'base64');
}

/** The bar button with these words on it. */
function barButton(page, label) {
  return page.locator('.objects-bar > .objects-button', { hasText: label });
}

/**
 * The picture stickers in the comic the app really saves.
 * @param {import('@playwright/test').Page} page
 */
async function savedPictureStickers(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => /** @type {HTMLElement} */ (document.getElementById('save-file')).click()),
  ]);
  const entries = unzipSync(new Uint8Array(readFileSync(await download.path())));
  const comic = JSON.parse(strFromU8(entries['comic.json']));
  const stickers = [];
  for (const pageOf of comic.pages) {
    for (const object of pageOf.objects) {
      if (object.type === 'sticker' && typeof object.assetHash === 'string' && object.assetHash) stickers.push(object);
    }
  }
  return { comic, stickers };
}

/**
 * Can this engine keep a Blob in IndexedDB at all? The comic's picture store is
 * IndexedDB, so a sticker cannot exist without it. Playwright's WebKit build
 * answers "Error preparing Blob/File data to be stored in object store" for
 * every Blob, which no app code can work around; the check is made rather than
 * assumed, so a WebKit that can store pictures runs this spec.
 * @param {import('@playwright/test').Page} page
 */
async function canKeepPictures(page) {
  return page.evaluate(async () => {
    try {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('sticker-probe', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('s');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const ok = await new Promise((resolve) => {
        const tx = db.transaction('s', 'readwrite');
        tx.objectStore('s').put(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'one');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
      db.close();
      return ok;
    } catch {
      return false;
    }
  });
}

test('a made sticker is kept in 🌟 My stickers and comes back from the library', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await ready(page);
  const keepsPictures = await canKeepPictures(page);
  if (!keepsPictures) {
    // Said out loud, in the run's log, so the skip is never mistaken for a bug:
    // Playwright's WebKit build refuses every Blob in IndexedDB ("Error
    // preparing Blob/File data to be stored in object store"), and the comic's
    // picture store is IndexedDB, so no sticker can be made on that engine.
    // This skip goes once saving a picture works in WebKit (PR 43).
    console.log(`SKIP (${testInfo.project.name}): this engine cannot keep a picture in IndexedDB — WebKit refuses Blob data, so no sticker can be made here. Remove this skip once PR 43 lands.`);
    testInfo.annotations.push({ type: 'skip reason', description: 'WebKit refuses to store Blob data in IndexedDB (PR 43 pending)' });
  }
  test.skip(!keepsPictures,
    'this engine cannot keep a picture in IndexedDB, so no sticker can be made in it');

  // ✨ Make with ChatGPT: a sticker request, then the picture, brought in.
  await openTool(page, 'ai-picture');
  const dialog = page.getByRole('dialog', { name: 'Make with ChatGPT' });
  await expect(dialog).toBeVisible();
  await dialog.locator('.aipic-card', { hasText: 'A sticker' }).click();
  await dialog.getByLabel('What is your sticker?').fill('a red rocket');
  const png = await madePng(page);
  await dialog.locator('input.aipic-sticker-file').setInputFiles({
    name: 'rocket.png', mimeType: 'image/png', buffer: png,
  });

  // The app cuts it down and shows it for a yes.
  const use = dialog.getByRole('button', { name: '✔️ Use this sticker' });
  await expect(use).toBeVisible({ timeout: 20000 });
  await use.click();

  // It is on the page, and the dialog offers to keep it.
  await expect(dialog).toContainText('Your sticker is on the page.');
  const keep = dialog.getByRole('button', { name: '🌟 Keep as my sticker' });
  await expect(keep).toBeVisible();
  await keep.click();
  await expect(dialog).toContainText('Kept in 🌟 My stickers.');
  await dialog.getByRole('button', { name: '✅ Done, back to my comic' }).click();
  await expect(dialog).toBeHidden();

  // The library's fourth tab lists it, by the words the child asked for.
  await openTool(page, 'block-stickers');
  const library = page.locator(PANEL);
  await expect(library).toBeVisible();
  await library.locator('[role="tab"][data-lib="mine"]').click();
  await expect(library.locator('[role="tab"][data-lib="mine"]')).toHaveAttribute('aria-selected', 'true');
  const kept = library.locator('.stickers-grid:not([hidden]) button[data-cast]').first();
  await expect(kept).toBeVisible();
  await expect(kept).toHaveAttribute('aria-label', 'a red rocket');

  // A tap places it again, as a picture sticker, and the library gets out of
  // the way.
  await kept.click();
  await expect(library).toBeHidden();
  await expect(page.locator('.objects-bar')).toBeVisible();

  const before = await savedPictureStickers(page);
  expect(before.stickers).toHaveLength(2);

  // 🔄 Turn it once: one press of 15 degrees, on a sticker that really holds a
  // picture (STICKER_TURN_STEP in src/format/comic.js).
  await barButton(page, '🔄 Turn').click();
  await expect(page.locator('#objects-turn')).toBeVisible();
  await page.locator('#objects-turn [data-turn="turnY"][data-direction="1"]').click();
  await page.keyboard.press('Escape');

  const saved = await savedPictureStickers(page);
  const turned = saved.stickers[saved.stickers.length - 1];
  expect(turned.turnY).toBe(15);
  expect(turned.assetHash).toBe(before.stickers[before.stickers.length - 1].assetHash);
  // The picture itself is in the comic, so the sticker opens anywhere.
  expect(saved.comic.assets[turned.assetHash]).toBeTruthy();
  expect(saved.comic.version).toBe(6);

  expect(errors).toEqual([]);
});
