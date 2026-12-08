/**
 * A phone that has been here before (piece "phone_boot").
 *
 * The recovery box ("Keep working on ...?") is drawn while the app is still
 * starting: src/main.js awaits its answer before the page is drawn at all. The
 * phone shell is what puts `html[data-phone]` on the page, and every phone rule
 * waits for that attribute. Once the shell was set up after the save code, so a
 * phone with a comic saved in the browser opened in the LAPTOP layout with the
 * box on top of it: the tool rail down one side, a one-row top bar, and a page
 * some 805 px wide in a 412 px screen, which put the box's own buttons off the
 * edge. A first visit has nothing saved, so no box, and it worked.
 *
 * So this file is about the two moments the shell can be set up in: a returning
 * phone, with the box open (it must already be a phone, and the box must fit),
 * and a clean first visit (which must still be a phone, with its buttons
 * working from the first press).
 *
 * It runs on whichever project is running and skips where the window is not a
 * phone: the iPhone upright and on its side, the Pixel, Firefox on Android. The
 * iPad and the 1366x768 laptop keep the layout they always had, and
 * laptop-same.spec.js is where the laptop is checked, pixel for pixel.
 */
/* global document, innerWidth, innerHeight, getComputedStyle */
import { test, expect } from '@playwright/test';

/** True when this window is a phone, as the stylesheets mean it. */
const isPhone = (page) => {
  const size = page.viewportSize();
  return Boolean(size && (size.width <= 700 || size.height <= 500));
};

/** Which way up this phone is, as src/ui/mobileShell.js means it. */
const kindOf = (page) => {
  const size = page.viewportSize();
  return size && size.width > size.height ? 'landscape' : 'portrait';
};

/** Open the editor and wait for the page to be drawn. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
}

/**
 * Add a page the way a phone does it - the bar's Pages, then "New page" - so
 * there is something saved in this browser to come back to.
 */
async function addPage(page) {
  await page.locator('#mobile-bar #mob-pages').click();
  await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true');
  await page.locator('#pages').getByRole('button', { name: /New page/ }).click();
  await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');
}

/**
 * What the screen looks like: which layout it is in, how wide the page really
 * is, whether the laptop's tool rail is on show, and where the box's buttons
 * landed.
 */
function screen(page) {
  return page.evaluate(() => {
    const html = document.documentElement;
    const bar = document.getElementById('mobile-bar');
    const rail = document.getElementById('tools-wrap');
    const visible = (node) => {
      if (!node || node.getClientRects().length === 0) return false;
      const style = getComputedStyle(node);
      return style.visibility !== 'hidden' && style.display !== 'none';
    };
    const box = (node) => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
    };
    const dialog = document.getElementById('recover-dialog');
    const buttons = dialog
      ? [...dialog.querySelectorAll('.dialog-buttons button')].filter(visible).map((b) => ({
        name: (b.textContent || '').trim(),
        ...box(b),
      }))
      : [];
    return {
      phone: html.dataset.phone || null,
      scrollW: html.scrollWidth,
      clientW: html.clientWidth,
      bodyScrollW: document.body.scrollWidth,
      viewportW: innerWidth,
      viewportH: innerHeight,
      barShown: visible(bar),
      railShown: visible(rail),
      stripShown: visible(document.getElementById('pages')),
      dialog: dialog && visible(dialog) ? box(dialog) : null,
      buttons,
    };
  });
}

/** A button's box, in words, when it is not wholly on the screen. */
function outsideViewport(facts) {
  return facts.buttons
    .filter((b) => b.x < -0.5 || b.y < -0.5 || b.right > facts.viewportW + 0.5 || b.bottom > facts.viewportH + 0.5)
    .map((b) => `${b.name} at ${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.w)}x${Math.round(b.h)}`);
}

/**
 * Pause the app's first read of its saved comics, so a phone's bars are on the
 * screen with no page under them yet: the moment between the shell being set up
 * and the canvas being made (src/main.js).
 *
 * That read is how the app asks "which comic is open?" (src/save/ui.js,
 * offerRecovery), and it is an IndexedDB transaction. The transaction itself
 * completes - nothing is faked - but its `complete` event, which the app waits
 * for, is held back until the test calls `window.__bootGate.release()`. That
 * makes the moment as long as the test needs it, with no stopwatch and no app
 * code that knows about it, so the press below always lands before the canvas.
 */
async function pauseFirstComicRead(page) {
  await page.addInitScript(() => {
    window.__bootGate = { release: null };
    const openTransaction = IDBDatabase.prototype.transaction;
    let done = false;
    IDBDatabase.prototype.transaction = function transaction(names, mode) {
      const real = openTransaction.call(this, names, mode);
      const stores = Array.isArray(names) ? names : [names];
      if (done || mode !== 'readonly' || !stores.includes('comics')) return real;
      done = true;
      // The app sets its own oncomplete on this transaction; hold that answer.
      return new Proxy(real, {
        get(target, key) {
          const value = target[key];
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, key, value) {
          if (key === 'oncomplete') {
            target.oncomplete = (event) => { window.__bootGate.release = () => value.call(target, event); };
            return true;
          }
          target[key] = value;
          return true;
        },
      });
    };
  });
}

test.describe('a phone that has been here before', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!isPhone(page), 'the recovery box on a phone is for phones');
  });

  test('is a phone while the box asks what to open, and the box fits', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // Come back to this browser with a comic in it.
    await ready(page);
    await addPage(page);
    await expect(page.locator('#saved')).toHaveText('Saved ✓', { timeout: 15000 });

    await page.reload();
    const dialog = page.locator('#recover-dialog');
    await expect(dialog).toBeVisible({ timeout: 20000 });

    // The Pages count belongs to the comic the child opens, not to the sample
    // the page starts with: the box is asking which comic, so there is no
    // number to show yet (piece phone_boot2, item 2).
    await expect(page.locator('#mobile-bar #mob-pages')).toHaveText('Pages');

    // While the box is up, the page must already be the phone's own layout.
    const facts = await screen(page);
    expect(facts.phone, 'the phone shell is on the page while the box is open').toBe(kindOf(page));
    expect(facts.scrollW, 'the page is no wider than the screen').toBe(facts.clientW);
    expect(facts.bodyScrollW).toBeLessThanOrEqual(facts.clientW + 1);
    expect(facts.barShown, 'the phone bar is on the screen').toBe(true);
    expect(facts.railShown, 'the laptop tool rail is not on the screen').toBe(false);
    expect(facts.stripShown, 'the laptop page strip is not on the screen').toBe(false);
    expect(outsideViewport(facts), 'both buttons are inside the screen').toEqual([]);
    expect(facts.buttons).toHaveLength(2);

    // The answer is a press on one of them, and then the app carries on.
    await dialog.getByRole('button', { name: 'Yes, open it' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });

    // Add still adds: the grid of every tool opens and closes again.
    await page.locator('#mobile-bar #mob-add').click();
    await expect(page.locator('#add-sheet')).toBeVisible();
    expect(await page.locator('#add-sheet #tools button[data-tool]').count()).toBeGreaterThan(15);
    await page.locator('#add-sheet-close').click();
    await expect(page.locator('#add-sheet')).toBeHidden();

    // Pages still pages: the tray opens on the comic the box opened.
    await page.locator('#mobile-bar #mob-pages').click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true');
    await expect(page.locator('.pages-head')).toBeVisible();
    await expect(page.locator('.pages-count')).toContainText(/Page \d+ of \d+/);
    await page.locator('#pages').getByRole('button', { name: /Done/ }).click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');

    expect(errors).toEqual([]);
  });
});

test.describe('a clean first visit', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!isPhone(page), 'the phone layout is for phones');
  });

  test('is a phone at once, with every button on it working from the first press', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await ready(page);

    const facts = await screen(page);
    expect(facts.phone).toBe(kindOf(page));
    expect(facts.scrollW).toBe(facts.clientW);
    expect(facts.barShown).toBe(true);
    expect(facts.railShown).toBe(false);
    // Nothing saved yet, so nothing asks: the page is the child's own.
    await expect(page.locator('#recover-dialog')).toBeHidden();

    await page.locator('#mobile-bar #mob-add').click();
    await expect(page.locator('#add-sheet')).toBeVisible();
    await expect(page.locator('#add-sheet #tools button[data-tool]').first()).toBeVisible();
    await page.locator('#add-sheet-close').click();
    await expect(page.locator('#add-sheet')).toBeHidden();

    await page.locator('#mobile-bar #mob-pages').click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true');
    await expect(page.locator('.pages-head')).toBeVisible();
    await page.locator('#pages').getByRole('button', { name: /Done/ }).click();
    await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');

    expect(errors).toEqual([]);
  });
});

/**
 * A first visit on a slow phone (piece phone_boot2, item 1).
 *
 * The phone shell is set up before the save code runs, so the Add grid - the
 * laptop's own tool rail - is on the screen for a moment when there is no
 * canvas under it yet. Draw's tool needs that canvas: picked then, it marked
 * its own tile pressed and refused to start, and a second press did nothing at
 * all, because the app saw its own tool already on. The press must be kept
 * instead, and answered the moment the page is there.
 *
 * The startup is held open on purpose (pauseFirstComicRead), so the press is
 * always made in that moment rather than in a race with the canvas.
 */
test.describe('a slow first visit', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!isPhone(page), 'the phone layout is for phones');
  });

  test('answers Draw picked from the Add grid before the page, once it is there', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await pauseFirstComicRead(page);
    await page.goto('./');

    // The bars are up and the page is not: this is the moment the bug is in.
    await expect(page.locator('#mobile-bar')).toBeVisible({ timeout: 20000 });
    expect(await page.locator('#stage canvas').count()).toBe(0);

    // Add -> Draw, the way a phone does it, with nothing to draw on yet.
    await page.locator('#mobile-bar #mob-add').click();
    await expect(page.locator('#add-sheet')).toBeVisible();
    const draw = page.locator('#add-sheet #tools button[data-tool="draw"]');
    await draw.click();
    expect(await page.locator('#stage canvas').count(), 'still no canvas when Draw is pressed').toBe(0);
    // The press is kept, and the tile does not claim a mode that never started.
    await expect(draw).toHaveAttribute('aria-pressed', 'false');

    // The page arrives and the kept press is answered: drawing mode is on, with
    // its own bar on the screen, without the child pressing anything again.
    await page.waitForFunction(() => window.__bootGate && window.__bootGate.release, null, { timeout: 20000 });
    await page.evaluate(() => window.__bootGate.release());
    await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
    await expect(page.locator('.draw-bar')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#mob-draw')).toHaveAttribute('aria-pressed', 'true');

    expect(errors).toEqual([]);
  });

  test('answers the bar\'s ✏️ Draw press made before the page, once it is there', async ({ page }) => {
    // The same press, made on the bar itself rather than in the Add grid, and
    // on the comic the page started with (a first visit: nothing saved, so
    // nothing is opened over it). It is kept for the page and started once.
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await pauseFirstComicRead(page);
    await page.goto('./');

    await expect(page.locator('#mobile-bar')).toBeVisible({ timeout: 20000 });
    expect(await page.locator('#stage canvas').count()).toBe(0);
    await page.locator('#mobile-bar #mob-draw').click();
    expect(await page.locator('#stage canvas').count(), 'still no canvas when Draw is pressed').toBe(0);
    await expect(page.locator('#mob-draw')).toHaveAttribute('aria-pressed', 'false');

    await page.waitForFunction(() => window.__bootGate && window.__bootGate.release, null, { timeout: 20000 });
    await page.evaluate(() => window.__bootGate.release());
    await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
    // One press, one start: the press was made on this comic, so it is answered.
    await expect(page.locator('.draw-bar')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#mob-draw')).toHaveAttribute('aria-pressed', 'true');

    expect(errors).toEqual([]);
  });
});

/**
 * The press that was made for another comic (piece phone_boot4, item 1).
 *
 * On a phone that has a comic saved, the recovery box asks which comic to open
 * while there is no page yet: the bar's ✏️ is on the screen and can be
 * pressed then. Its answer opens a comic that is not the sample the page
 * started with, so the press was made for a comic the child is no longer
 * looking at: it is dropped, not started on the new one when the page arrives.
 */
test.describe('a slow return, with a comic saved', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!isPhone(page), 'the phone layout is for phones');
  });

  test('drops the bar\'s ✏️ press when another comic is opened', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // Come back to this browser with a comic in it, as the test above does.
    await ready(page);
    await addPage(page);
    await expect(page.locator('#saved')).toHaveText('Saved ✓', { timeout: 15000 });

    await pauseFirstComicRead(page);
    await page.reload();
    await expect(page.locator('#mobile-bar')).toBeVisible({ timeout: 20000 });
    expect(await page.locator('#stage canvas').count()).toBe(0);

    // The bar's ✏️, with no page under it: kept, made for the comic on screen.
    await page.locator('#mobile-bar #mob-draw').click();
    await expect(page.locator('#mob-draw')).toHaveAttribute('aria-pressed', 'false');

    // The answer opens the comic that was saved - a different one.
    await page.waitForFunction(() => window.__bootGate && window.__bootGate.release, null, { timeout: 20000 });
    await page.evaluate(() => window.__bootGate.release());
    const dialog = page.locator('#recover-dialog');
    await expect(dialog).toBeVisible({ timeout: 20000 });
    await dialog.getByRole('button', { name: 'Yes, open it' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });

    // The press was made for the comic the child was looking at then, so it is
    // not started on this one (the bar is made once and stays hidden until
    // drawing starts).
    await expect(page.locator('#mob-draw')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.draw-bar')).toBeHidden();
    await expect(page.locator('#tools button[data-tool="draw"]')).toHaveAttribute('aria-pressed', 'false');
    // And everything else still works: the child presses Draw again, and it starts.
    await page.locator('#mobile-bar #mob-draw').click();
    await expect(page.locator('.draw-bar')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#mob-draw')).toHaveAttribute('aria-pressed', 'true');

    expect(errors).toEqual([]);
  });
});
