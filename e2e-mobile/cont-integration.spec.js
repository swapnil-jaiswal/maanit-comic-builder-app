/**
 * Scene continuity, joined (runs only after C1..C8 are all in).
 *
 *   (a) the very first scene of a comic: no "Continue" box;
 *   (b) a background pasted after copying a request remembers those words
 *       (assets[hash].scene.words) and the comic keeps a look (artLook);
 *   (c) the next request shows the box ticked, three choices, the thumbnail;
 *       "Copy the last scene" puts a PNG of at most 1024 px on the clipboard;
 *   (d) the background pasted next is marked continued, choice 'moment';
 *   (e) one Ctrl+Z takes the picture and its scene away together;
 *   (f) nothing leaves the laptop (every non-local request is aborted and counted).
 * Laptop only, as e2e-mobile/speed-paste-card.spec.js.
 */
/* global document, DataTransfer, ClipboardEvent, indexedDB, localStorage, navigator, createImageBitmap */
import { test, expect } from '@playwright/test';

const LAPTOP_PROJECT = 'chromium-laptop-1366x768';
let outside = 0;

test.beforeEach(async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== LAPTOP_PROJECT, `the laptop window only (${testInfo.project.name})`);
  outside = 0;
  // Every tab (the ChatGPT tab the child opens by hand too) is cut off; the
  // app's own page is counted and must ask for nothing outside.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => { outside += 1; return route.abort(); });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('comic-studio.install-note-seen', '1');
      localStorage.setItem('comic-studio.sample-note-seen', '1');
    } catch { /* harmless */ }
  });
});

/** A busy wide picture (so the paste guesses a background), different per seed. */
function busyPng(page, seed) {
  return page.evaluate((s) => {
    const c = document.createElement('canvas');
    c.width = 1600; c.height = 1000;
    const g = c.getContext('2d');
    let x = s * 9973;
    for (let i = 0; i < 4000; i += 1) {
      x = (x * 1103515245 + 12345) % 2147483648;
      g.fillStyle = `hsl(${x % 360},70%,${30 + (x % 40)}%)`;
      g.fillRect(x % 1600, (x >> 8) % 1000, 40, 40);
    }
    return c.toDataURL('image/png').split(',')[1];
  }, seed);
}

async function pasteBusy(page, seed) {
  const b64 = await busyPng(page, seed);
  await page.evaluate((data) => {
    const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, b64);
}

/** The newest auto-saved comic, straight out of IndexedDB (as speed-paste-card.spec.js). */
function savedComic(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('comic-studio');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      // Read too early (before the app's first save) the store is not there
      // yet: close at once so the app's own upgrade is never blocked.
      if (!db.objectStoreNames.contains('comics')) { db.close(); resolve({ assets: {} }); return; }
      const all = db.transaction('comics', 'readonly').objectStore('comics').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        db.close();
        const rows = all.result.sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
        resolve(rows.length ? JSON.parse(rows[0].json) : { assets: {} });
      };
    };
  }));
}

async function scenes(page) {
  const comic = await savedComic(page);
  return { comic, list: Object.values(comic.assets || {}).filter((a) => a.scene).sort((a, b) => (a.scene.at < b.scene.at ? -1 : 1)) };
}

async function openPlace(page) {
  await page.getByRole('button', { name: /Make with ChatGPT/ }).first().click();
  await page.getByRole('button', { name: /A scene/ }).click();
  await page.getByRole('button', { name: /A place/ }).click();
}

async function copyWords(page) {
  const popup = page.context().waitForEvent('page', { timeout: 3000 }).catch(() => null);
  await page.getByText('📋 Copy and open ChatGPT').click();
  const tab = await popup;
  if (tab) await tab.close();
  await page.keyboard.press('Escape');
}

test('continuity: first scene, provenance, box, continued paste, one undo, nothing sent', async ({ page }) => {
  await page.goto('./');
  await page.locator('#stage canvas').first().waitFor();

  // (a) nothing to continue from yet
  await openPlace(page);
  await expect(page.locator('section[data-continue]')).toBeHidden();
  await copyWords(page);

  // (b) the next background remembers the words that made it, and the look is saved
  await pasteBusy(page, 1);
  await expect.poll(async () => (await scenes(page)).list.length, { timeout: 10000 }).toBe(1);
  const first = (await scenes(page));
  expect(first.list[0].scene.words).toMatch(/children's comic/);
  expect(first.list[0].scene.continued).not.toBe(true);
  expect(first.comic.artLook && typeof first.comic.artLook).toBe('object');

  // (c) the box, ticked, three choices, the thumbnail, the picture on the clipboard
  await openPlace(page);
  const box = page.locator('section[data-continue]');
  await expect(box).toBeVisible();
  await expect(box.locator('input[name=aipic-continue]')).toBeChecked();
  await expect(box.locator('input[name=aipic-continue-choice]')).toHaveCount(3);
  await expect(box.locator('input[value=moment]')).toBeChecked();
  await expect(box.locator('img.aipic-continue-thumb')).toBeVisible();
  await expect(box).toContainText('same ChatGPT chat');
  await box.getByRole('button', { name: /Copy the last scene/ }).click();
  // The copy runs inside the click but finishes a moment later (the picture is
  // shrunk first), so wait until the clipboard holds a PNG.
  await expect.poll(() => page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    return items.flatMap((i) => i.types).join(',');
  }), { timeout: 10000 }).toContain('image/png');
  const size = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const blob = await items[0].getType('image/png');
    const bmp = await createImageBitmap(blob);
    return Math.max(bmp.width, bmp.height);
  });
  expect(size).toBeLessThanOrEqual(1024);
  await copyWords(page);

  // (d) the next background is a continuation
  await pasteBusy(page, 2);
  await expect.poll(async () => (await scenes(page)).list.length, { timeout: 10000 }).toBe(2);
  const second = (await scenes(page)).list[1].scene;
  expect(second.continued).toBe(true);
  expect(second.choice).toBe('moment');
  expect(second.words).not.toBe(first.list[0].scene.words);

  // (e) one undo takes the picture and its scene away together
  await page.locator('#stage canvas.upper-canvas').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await scenes(page)).list.length, { timeout: 10000 }).toBe(1);

  // (f) the app's page asked for nothing outside the laptop
  expect(outside).toBe(0);
});
