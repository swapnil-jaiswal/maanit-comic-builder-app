/**
 * Turning a sticker on a phone (format 6, piece "rotate").
 *
 * A child places a block sticker, flips it upside-down with ↕️, turns it twice
 * and tips it once with 🔄 Turn, lays it flat again and takes that back with
 * Undo. Every step is checked against the comic the app really saves, not
 * against a picture of the screen, and the Turn pop-up must sit inside a phone
 * screen with a 44 px finger target on each button.
 *
 * The laptop's own specs live in e2e/ and stay untouched; this file runs in
 * e2e-mobile's config and sets its own window, so it means the same thing in
 * every project.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';
import { addPage } from './joined.js';

const H = fileURLToPath(new URL('..', import.meta.url));
const PACK = JSON.parse(readFileSync(`${H}public/packs/blockworld-stickers/pack.json`, 'utf8'));

const SIZES = [
  { name: 'phone portrait 390x844', width: 390, height: 844 },
  { name: 'phone portrait 412x915', width: 412, height: 915 },
];

/** Open the editor and put a fresh page under the child's thumb. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await addPage(page);
  await page.waitForTimeout(300);
}

/**
 * The sticker picker's first Blocks sticker, placed on the page.
 * @returns {Promise<string>} its assetRef, so exactly it can be found again
 */
async function placeSticker(page) {
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator('#tools button[data-tool="block-stickers"]').click();
  const dialog = page.getByRole('dialog', { name: '🧊 Block stickers' });
  await expect(dialog).toBeVisible();
  await dialog.locator('button[role="tab"][data-tag="blocks"]').click();
  const first = dialog.locator('.stickers-grid:not([hidden]) button[data-item]').first();
  await expect(first).toBeVisible();
  const ref = `${PACK.id}/${await first.getAttribute('data-item')}`;
  await first.click();
  await expect(dialog).toBeHidden();
  // The picker selects what it placed, so the object bar is up for it.
  await expect(page.locator('.objects-bar')).toBeVisible();
  return ref;
}

/** A bar button by the words on it. */
function barButton(page, label) {
  return page.locator('.objects-bar > .objects-button', { hasText: label });
}

/** One button of the Turn pop-up: 'turnY'/'tipX' and -1/+1. */
function turnButton(page, key, direction) {
  return page.locator(`#objects-turn [data-turn="${key}"][data-direction="${direction}"]`);
}

/**
 * The sticker with this assetRef, in the comic the app really saves.
 * @param {import('@playwright/test').Page} page
 * @param {string} ref
 */
async function savedSticker(page, ref) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => /** @type {HTMLElement} */ (document.getElementById('save-file')).click()),
  ]);
  const entries = unzipSync(new Uint8Array(readFileSync(await download.path())));
  const comic = JSON.parse(strFromU8(entries['comic.json']));
  const stickers = [];
  for (const page of comic.pages) {
    for (const object of page.objects) {
      if (object.type === 'sticker' && object.assetRef === ref) stickers.push(object);
    }
  }
  if (!stickers.length) throw new Error(`The saved comic holds no ${ref}.`);
  // The last one is this test's: the sample comic's stickers are older.
  return { comic, sticker: stickers[stickers.length - 1] };
}

/** The Undo the child can press: the top bar's own. */
function undoButton(page) {
  return page.locator('#undo:visible, #mob-undo:visible').first();
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: true, isMobile: false });

    test('a block sticker flips, turns, tips, goes flat and comes back', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ready(page);
      const ref = await placeSticker(page);

      // ↕️ Flip: one press turns the sticker upside-down.
      await expect(barButton(page, '↕️ Flip')).toBeVisible();
      await barButton(page, '↕️ Flip').click();

      // 🔄 Turn opens a pop-up with five 44 px buttons, inside the screen.
      const turn = barButton(page, '🔄 Turn');
      await expect(turn).toBeVisible();
      await turn.click();
      const pop = page.locator('#objects-turn');
      await expect(pop).toBeVisible();
      const popBox = await pop.boundingBox();
      const windowSize = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
      expect(popBox.x).toBeGreaterThanOrEqual(0);
      expect(popBox.y).toBeGreaterThanOrEqual(0);
      expect(popBox.x + popBox.width).toBeLessThanOrEqual(windowSize.w + 0.5);
      expect(popBox.y + popBox.height).toBeLessThanOrEqual(windowSize.h + 0.5);
      for (const button of await pop.locator('.objects-button').all()) {
        const box = await button.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
      }

      // Turn it twice and tip it once: 30 and -15 degrees, a quarter at a time.
      await turnButton(page, 'turnY', 1).click();
      await turnButton(page, 'turnY', 1).click();
      await turnButton(page, 'tipX', -1).click();

      const turned = await savedSticker(page, ref);
      expect(turned.sticker.flipY).toBe(true);
      expect(turned.sticker.turnY).toBe(30);
      expect(turned.sticker.tipX).toBe(-15);
      expect(turned.comic.version).toBe(6);

      // Flat again takes both fields off, and one Undo puts them back.
      await page.locator('#objects-turn .objects-button', { hasText: 'Flat again' }).click();
      const flat = await savedSticker(page, ref);
      expect('turnY' in flat.sticker).toBe(false);
      expect('tipX' in flat.sticker).toBe(false);
      expect(flat.sticker.flipY).toBe(true);

      await undoButton(page).click();
      const undone = await savedSticker(page, ref);
      expect(undone.sticker.turnY).toBe(30);
      expect(undone.sticker.tipX).toBe(-15);

      expect(errors).toEqual([]);
    });

    test('Escape closes the Turn pop-up and leaves the sticker as it was', async ({ page }) => {
      await ready(page);
      const ref = await placeSticker(page);
      await barButton(page, '🔄 Turn').click();
      await expect(page.locator('#objects-turn')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.locator('#objects-turn')).toBeHidden();
      const saved = await savedSticker(page, ref);
      expect('turnY' in saved.sticker).toBe(false);
      expect('tipX' in saved.sticker).toBe(false);
    });
  });
}