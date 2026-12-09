/**
 * Turning a sticker on a phone (format 6, piece "turnpad").
 *
 * A child places a block sticker, flips it upside-down with ↕️, turns it twice
 * and tips it once with 🔄 Turn, lays it flat again and takes that back with
 * Undo; another sticker grows twice with ➕ Bigger, shrinks once with
 * ➖ Smaller and takes that back with Undo. Every step is checked against the
 * comic the app really saves, not against a picture of the screen, and the
 * Turn pad must sit inside the screen with a 44 px finger target on each
 * button.
 *
 * The pad is one labelled row per axis — "Turn" with its two arrows and the
 * angle it shows, "Tip" with its own two arrows and its angle, then "Flat
 * again" — and each row is a whole line at the laptop's dock and the phone's
 * sheet, never split across two lines. One 15° step has to be visible as a
 * change in the picture, so that is measured on the canvas's own pixels.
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
  { name: 'phone landscape 844x390', width: 844, height: 390 },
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

/** One button of the Turn pad: 'turnY'/'tipX' and -1/+1. */
function turnButton(page, key, direction) {
  return page.locator(`#objects-turn [data-turn="${key}"][data-direction="${direction}"]`);
}

/** The angle a row of the pad shows. */
function padAngle(page, key) {
  return page.locator(`#objects-turn .objects-turn-angle[data-angle="${key}"]`);
}

/**
 * The pad's rows as the browser laid them out: the words, whether every child
 * of the row shares one line, and whether the row fits inside the pad.
 */
async function padRows(page) {
  return page.evaluate(() => {
    const pop = document.getElementById('objects-turn');
    const popBox = pop.getBoundingClientRect();
    return [...pop.querySelectorAll('.objects-turn-row')].map((row) => {
      const box = row.getBoundingClientRect();
      const kids = [...row.children].map((child) => {
        const r = child.getBoundingClientRect();
        return {
          text: child.textContent.trim(),
          centre: Math.round(r.top + r.height / 2),
          left: Math.round(r.left - popBox.left),
          right: Math.round(r.right - popBox.left),
        };
      });
      return {
        name: row.dataset.row || 'flat',
        text: row.textContent.trim().replace(/\s+/g, ' '),
        insidePop: box.left >= popBox.left - 0.5 && box.right <= popBox.right + 0.5,
        oneLine: new Set(kids.map((kid) => kid.centre)).size === 1,
        kidsInPop: kids.every((kid) => kid.left >= -0.5 && kid.right <= Math.round(popBox.width) + 0.5),
        kids,
      };
    });
  });
}

/**
 * Remember the page's own pixels (the lower canvas: the art, not the handles).
 */
async function rememberPixels(page) {
  await page.evaluate(() => {
    const canvas = document.querySelector('#stage canvas.lower-canvas');
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d');
    context.drawImage(canvas, 0, 0);
    /** @type {any} */ (window).polFlat = context.getImageData(0, 0, copy.width, copy.height);
  });
}

/**
 * Wait until the page has stopped moving, then remember its pixels.
 *
 * Opening the pad makes the dock taller, and on a phone in portrait the sheet
 * takes that room from the stage: the page is refitted a moment later, and
 * that repaints every pixel of the canvas. The refit can land a beat after the
 * first quiet moment (a loaded machine runs its ResizeObserver late), so the
 * page counts as still only after three checks in a row with the same
 * geometry and not one pixel changed.
 */
async function rememberStillPixels(page) {
  /** Where the stage and the canvas stand: a refit changes one of these. */
  const layout = () => page.evaluate(() => {
    const stage = document.getElementById('stage').getBoundingClientRect();
    const canvas = document.querySelector('#stage canvas.lower-canvas').getBoundingClientRect();
    return [stage.width, stage.height, canvas.width, canvas.height, canvas.left, canvas.top].join();
  });
  let still = 0;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const before = await layout();
    await rememberPixels(page);
    await page.waitForTimeout(150);
    const change = await changedPixels(page);
    still = change.count === 0 && (await layout()) === before ? still + 1 : 0;
    if (still >= 3) return;
  }
  throw new Error('the page never stopped changing, so there is no "before" to compare with');
}

/**
 * How much of the page's pixels changed since rememberPixels(): the count, the
 * strongest channel change, and the box around the change.
 */
async function changedPixels(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#stage canvas.lower-canvas');
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d');
    context.drawImage(canvas, 0, 0);
    const now = context.getImageData(0, 0, copy.width, copy.height);
    const before = /** @type {any} */ (window).polFlat;
    let count = 0;
    let strongest = 0;
    let x1 = Infinity;
    let y1 = Infinity;
    let x2 = -1;
    let y2 = -1;
    for (let i = 0; i < now.data.length; i += 4) {
      const delta = Math.max(
        Math.abs(now.data[i] - before.data[i]),
        Math.abs(now.data[i + 1] - before.data[i + 1]),
        Math.abs(now.data[i + 2] - before.data[i + 2]),
        Math.abs(now.data[i + 3] - before.data[i + 3]),
      );
      if (delta <= 8) continue; // antialiasing dust, not a change a child sees
      count += 1;
      if (delta > strongest) strongest = delta;
      const pixel = i / 4;
      const x = pixel % now.width;
      const y = (pixel - x) / now.width;
      if (x < x1) x1 = x;
      if (y < y1) y1 = y;
      if (x > x2) x2 = x;
      if (y > y2) y2 = y;
    }
    return {
      count,
      strongest,
      width: now.width,
      height: now.height,
      box: x2 < 0 ? null : { w: x2 - x1 + 1, h: y2 - y1 + 1 },
    };
  });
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

      // 🔄 Turn opens a pad with five 44 px buttons, inside the screen.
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

      // Turn it twice and tip it once: 30 and -15 degrees, a quarter at a time,
      // and the pad says so.
      await expect(padAngle(page, 'turnY')).toHaveText('0°');
      await turnButton(page, 'turnY', 1).click();
      await turnButton(page, 'turnY', 1).click();
      await expect(padAngle(page, 'turnY')).toHaveText('30°');
      await turnButton(page, 'tipX', -1).click();
      await expect(padAngle(page, 'tipX')).toHaveText('-15°');

      const turned = await savedSticker(page, ref);
      expect(turned.sticker.flipY).toBe(true);
      expect(turned.sticker.turnY).toBe(30);
      expect(turned.sticker.tipX).toBe(-15);
      expect(turned.comic.version).toBe(6);

      // Flat again takes both fields off (and the pad back to 0°), and one
      // Undo puts them back.
      await page.locator('#objects-turn .objects-button', { hasText: 'Flat again' }).click();
      await expect(padAngle(page, 'turnY')).toHaveText('0°');
      await expect(padAngle(page, 'tipX')).toHaveText('0°');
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

    test('the pad is three labelled rows, each one whole line', async ({ page }) => {
      await ready(page);
      await placeSticker(page);
      await barButton(page, '🔄 Turn').click();
      await expect(page.locator('#objects-turn')).toBeVisible();

      const rows = await padRows(page);
      expect(rows.map((row) => row.name)).toEqual(['turnY', 'tipX', 'flat']);
      // The words a child reads: the row's own name, its two arrows, and how
      // far it is turned.
      expect(rows[0].kids.map((kid) => kid.text)).toEqual(['Turn', '⬅️', '➡️', '0°']);
      expect(rows[1].kids.map((kid) => kid.text)).toEqual(['Tip', '🔼', '🔽', '0°']);
      expect(rows[2].kids.map((kid) => kid.text)).toEqual(['Flat again']);
      for (const row of rows) {
        // No ragged wrapping: the label, the two buttons and the angle are on
        // one line, and that line fits inside the pad.
        expect(row.oneLine, `${row.name} is split across lines`).toBe(true);
        expect(row.insidePop, `${row.name} sticks out of the pad`).toBe(true);
        expect(row.kidsInPop, `${row.name} has a child outside the pad`).toBe(true);
      }
      // Every button is still a finger target, and Tip is not Forward/Backward.
      for (const button of await page.locator('#objects-turn .objects-button').all()) {
        const box = await button.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
      }
      const tipGlyphs = [await turnButton(page, 'tipX', -1).innerText(), await turnButton(page, 'tipX', 1).innerText()];
      expect(tipGlyphs).not.toContain('⬆️');
      expect(tipGlyphs).not.toContain('⬇️');
      await expect(page.locator('.objects-bar')).toContainText('⬆️ Forward');
      await expect(page.locator('.objects-bar')).toContainText('⬇️ Backward');
    });

    test('one 15° Turn step really changes the picture', async ({ page }) => {
      await ready(page);
      await placeSticker(page);
      await barButton(page, '🔄 Turn').click();
      await expect(page.locator('#objects-turn')).toBeVisible();
      // The pad covers part of the stage; it is HTML, so the canvas's own
      // pixels are the sticker and the page behind it.
      await page.waitForTimeout(500); // let the dock's refit have its moment
      await rememberStillPixels(page);
      await turnButton(page, 'turnY', 1).click();
      await expect(padAngle(page, 'turnY')).toHaveText('15°');

      /** @type {{count: number, strongest: number, box: any, width: number, height: number}} */
      let change = await changedPixels(page);
      // The redraw follows the change event; wait for it rather than guess.
      await expect.poll(async () => {
        change = await changedPixels(page);
        return change.count;
      }, { timeout: 5000 }).toBeGreaterThan(100);

      // A real change, not antialiasing dust: hundreds of pixels differ, some
      // of them strongly, in a box the size of a sticker and not the whole page.
      expect(change.strongest).toBeGreaterThan(40);
      expect(change.box.w).toBeLessThan(change.width * 0.6);
      expect(change.box.h).toBeLessThan(change.height * 0.6);
      console.log(`[15° turn] ${change.count} px changed, strongest ${change.strongest}/255, box ${change.box.w}x${change.box.h} of ${change.width}x${change.height}`);
    });

    test('a block sticker grows twice, shrinks once, and Undo takes that back', async ({ page }) => {
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await ready(page);
      const ref = await placeSticker(page);
      const start = (await savedSticker(page, ref)).sticker;

      // ➕ Bigger and ➖ Smaller sit right after 🔄 Turn, 44 px tall each, and
      // both inside the phone's screen.
      const bigger = barButton(page, '➕ Bigger');
      const smaller = barButton(page, '➖ Smaller');
      await expect(bigger).toBeVisible();
      await expect(smaller).toBeVisible();
      const labels = await page.locator('.objects-bar > .objects-button').evaluateAll((buttons) => buttons.map((b) => b.textContent));
      expect(labels.indexOf('➕ Bigger')).toBe(labels.indexOf('🔄 Turn') + 1);
      expect(labels.indexOf('➖ Smaller')).toBe(labels.indexOf('🔄 Turn') + 2);
      const windowSize = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
      for (const button of [bigger, smaller]) {
        expect(await button.evaluate((b) => b.className)).toBe('objects-button');
        // A sideways phone's tools bar scrolls; the button must be reachable
        // there and then sit wholly on the screen.
        await button.scrollIntoViewIfNeeded();
        const box = await button.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(windowSize.w + 0.5);
        expect(box.y + box.height).toBeLessThanOrEqual(windowSize.h + 0.5);
      }

      // A press is a quarter bigger, about the centre, in the comic it saves.
      await bigger.click();
      const once = (await savedSticker(page, ref)).sticker;
      expect(once.w).toBe(Math.round(start.w * 1.25));
      expect(once.h).toBe(Math.round(start.h * 1.25));
      expect(once.x + once.w / 2).toBeCloseTo(start.x + start.w / 2, 0);
      expect(once.y + once.h / 2).toBeCloseTo(start.y + start.h / 2, 0);

      await bigger.click();
      const twice = (await savedSticker(page, ref)).sticker;
      expect(twice.w).toBe(Math.round(once.w * 1.25));
      expect(twice.h).toBe(Math.round(once.h * 1.25));

      // ➖ Smaller is one step back, and one Undo is the second Bigger undone.
      await smaller.click();
      const shrunk = (await savedSticker(page, ref)).sticker;
      expect(shrunk.w).toBe(Math.round(twice.w / 1.25));
      expect(shrunk.h).toBe(Math.round(twice.h / 1.25));

      await undoButton(page).click();
      const undone = (await savedSticker(page, ref)).sticker;
      expect(undone.w).toBe(twice.w);
      expect(undone.h).toBe(twice.h);
      expect(undone.x).toBe(twice.x);
      expect(undone.y).toBe(twice.y);

      // The shape is the shape it was placed with, all the way through.
      expect(undone.w / undone.h).toBeCloseTo(start.w / start.h, 1);
      expect(errors).toEqual([]);
    });

    test('Escape closes the Turn pad and leaves the sticker as it was', async ({ page }) => {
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

/**
 * The laptop's own window: the pad in the dock's narrow columns, and its
 * buttons' words. Its first screen is not this file's business (laptop-same
 * owns that), but the pad must read the same at 1366x768 as on a phone.
 */
test.describe('laptop 1366x768 dock', () => {
  test.use({ viewport: { width: 1366, height: 768 }, hasTouch: false, isMobile: false });

  test('the pad is three whole rows in the dock, and the flips say which way', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await ready(page);
    await placeSticker(page);

    // The bar's words: the flips say which way they flip, and keep the
    // opening words the protected tools test looks for.
    await expect(barButton(page, '↔️ Flip sideways')).toBeVisible();
    await expect(barButton(page, '↕️ Flip upside-down')).toBeVisible();
    await barButton(page, '🔄 Turn').click();
    await expect(page.locator('#objects-turn')).toBeVisible();

    const rows = await padRows(page);
    expect(rows.map((row) => row.name)).toEqual(['turnY', 'tipX', 'flat']);
    for (const row of rows) {
      expect(row.oneLine, `${row.name} is split across lines`).toBe(true);
      expect(row.insidePop, `${row.name} sticks out of the pad`).toBe(true);
      expect(row.kidsInPop, `${row.name} has a child outside the pad`).toBe(true);
    }
    // The pad takes the dock's full width rather than half of its two columns.
    const widths = await page.evaluate(() => ({
      pad: Math.round(document.getElementById('objects-turn').getBoundingClientRect().width),
      bar: Math.round(document.querySelector('.objects-bar').getBoundingClientRect().width),
    }));
    expect(widths.pad).toBe(widths.bar);

    await turnButton(page, 'turnY', 1).click();
    await expect(padAngle(page, 'turnY')).toHaveText('15°');
    expect(errors).toEqual([]);
  });
});
