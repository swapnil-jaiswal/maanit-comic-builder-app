/*
 * Piece 23 (plan 2.3): the sound a sound word makes, in the editor.
 *
 * Selecting one sound word shows a small bar near it: a list of the ten sounds
 * (plus "No sound") and a "Try" button. Nothing makes a sound by itself: the
 * AudioContext is only made when the child taps Try. The test spies on
 * AudioContext before the app loads, reads the auto-saved comic out of
 * IndexedDB to check the saved `sound` field, and proves the bar belongs to
 * sound words only.
 */
/* global indexedDB */
import { test, expect } from '@playwright/test';

/**
 * Replace AudioContext with a subclass that counts how many are made and
 * records every node start, so "no sound yet" and "that tap played" are facts.
 * @param {import('@playwright/test').Page} page
 */
async function spyOnAudio(page) {
  await page.addInitScript(() => {
    globalThis.__audioCtxs = 0;
    globalThis.__audioStarted = [];
    const Real = globalThis.AudioContext;
    if (!Real) return;
    const wrap = (node) => {
      const start = node.start.bind(node);
      node.start = function (when, ...rest) {
        globalThis.__audioStarted.push(node.type || 'buffer');
        return start(when, ...rest);
      };
      return node;
    };
    class SpyContext extends Real {
      constructor(...args) {
        super(...args);
        globalThis.__audioCtxs += 1;
      }

      createOscillator() {
        return wrap(super.createOscillator());
      }

      createBufferSource() {
        return wrap(super.createBufferSource());
      }
    }
    globalThis.AudioContext = SpyContext;
  });
}

/** The newest comic the app auto-saved, read straight out of IndexedDB. */
function savedComic(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('comic-studio');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const all = db.transaction('comics', 'readonly').objectStore('comics').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => {
        const rows = all.result.sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
        const newest = rows.length ? rows[0].json : null;
        db.close();
        resolve(newest === null ? null : JSON.parse(newest));
      };
    };
  }));
}

/**
 * Every saved `sound` value in the comic, in page order. A sound word with no
 * sound has no `sound` key at all (defaults are never written), so "No sound"
 * shows up here as an empty list.
 * @param {import('@playwright/test').Page} page
 */
async function savedSounds(page) {
  const comic = await savedComic(page);
  if (!comic) return null;
  const sounds = [];
  for (const p of comic.pages) {
    for (const object of p.objects) {
      if (Object.prototype.hasOwnProperty.call(object, 'sound')) sounds.push(object.sound);
    }
  }
  return sounds;
}

/** Add a blank page, drop a sound word on it and wait for its bar. */
async function addSoundWord(page) {
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await page.keyboard.press('s');
  const bar = page.locator('.sounds-bar');
  await expect(bar).toBeVisible();
  return bar;
}

let errors = [];
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
});

test.afterEach(async () => {
  expect(errors).toEqual([]);
});

test('nothing makes a sound on load or when a sound word is picked', async ({ page }) => {
  await spyOnAudio(page);
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  expect(await page.evaluate(() => globalThis.__audioCtxs)).toBe(0);

  const bar = await addSoundWord(page);
  await expect(bar.locator('.sounds-pick')).toHaveValue('');
  expect(await page.evaluate(() => globalThis.__audioCtxs)).toBe(0);
  expect(await page.evaluate(() => globalThis.__audioStarted.length)).toBe(0);
});

test('a sound is saved, tried, removed and brought back', async ({ page }) => {
  await spyOnAudio(page);
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  const bar = await addSoundWord(page);
  const pick = bar.locator('.sounds-pick');

  // Zap is saved as one undo step and shows in the bar.
  await pick.selectOption('zap');
  await expect(pick).toHaveValue('zap');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo change sound');
  await expect.poll(() => savedSounds(page), { timeout: 15000, intervals: [1000, 1000, 1000] }).toEqual(['zap']);

  // Try is the tap that makes the AudioContext, and it starts the recipe.
  await bar.getByRole('button', { name: /Try/ }).click();
  await expect.poll(() => page.evaluate(() => globalThis.__audioStarted.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => globalThis.__audioCtxs)).toBe(1);

  // No sound removes the key instead of writing a default.
  await pick.selectOption('');
  await expect.poll(() => savedSounds(page), { timeout: 15000, intervals: [1000, 1000, 1000] }).toEqual([]);

  // Undo brings the sound back, and the bar follows.
  await page.locator('#undo').click();
  await expect(pick).toHaveValue('zap');
  await expect.poll(() => savedSounds(page), { timeout: 15000, intervals: [1000, 1000, 1000] }).toEqual(['zap']);
});

test('the sound bar is hidden when a caption is selected', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  const bar = await addSoundWord(page);

  // A caption is a text object too, but it makes no sound.
  await page.keyboard.press('t');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add caption');
  await expect(bar).toBeHidden();

  // Emptying the selection hides it as well.
  await page.keyboard.press('s');
  await expect(bar).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
});
