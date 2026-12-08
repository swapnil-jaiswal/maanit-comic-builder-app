/**
 * The pages tray on a phone (piece mob-pages).
 *
 * A phone has no room for the row of page thumbnails, so the shell's Pages
 * button opens the strip as a tray over the page (src/ui/mobile-pages.css).
 * These checks run at phone sizes only; they skip on a laptop-sized window,
 * which must keep the strip it always had (e2e/comics.spec.js proves that).
 *
 * The page maths is the same on both: add, copy, move, delete and undo keep
 * the child on the page they meant to be on.
 */
/* global window, document, getComputedStyle, CustomEvent */
import { test, expect } from '@playwright/test';
import { tapToClose } from './joined.js';

/** True when this window is a phone, as the stylesheets mean it. */
const isPhone = (page) => {
  const size = page.viewportSize();
  return Boolean(size && (size.width <= 700 || size.height <= 500));
};

/**
 * Open the tray the way the shell's Pages button does, and wait for it to stop
 * moving.
 *
 * The tray slides in (0.18 s, src/ui/mobile-pages.css), and `data-open` turns
 * "true" at the start of that slide, while the tray is still off its own edge
 * of the screen. A check that measures the tray on the same beat measures the
 * box it is sliding away from: on a slow run the page's clear space looks far
 * wider than it is, and a tap aimed at it lands on the tray once the tray
 * arrives. That is what a child sees as "the tap did nothing", so the tray is
 * only measured once its own animation has finished.
 *
 * "Finished" cannot be "there is no animation running": the slide is a CSS
 * transition, and `getAnimations()` is empty until the browser has recalculated
 * style after `data-open` flips. A check that asked it once, at that moment,
 * was told there was nothing to wait for and measured the tray in its closed
 * place. So the tray counts as settled when an animation was *seen running* and
 * is no longer running, or -- for an engine that never lists a transition --
 * when its own box is fully on the screen and has not moved between two polls.
 */
const openTray = async (page) => {
  await page.evaluate(() => {
    /** @type {any} */ (window).traySettling = { seenRunning: false, last: null };
    window.dispatchEvent(new CustomEvent('comic:open-pages'));
  });
  await expect(page.locator('#pages')).toHaveAttribute('data-open', 'true');
  await expect.poll(() => page.evaluate(() => {
    const el = document.getElementById('pages');
    const state = /** @type {any} */ (window).traySettling
      || (/** @type {any} */ (window).traySettling = { seenRunning: false, last: null });
    const animations = typeof el.getAnimations === 'function' ? el.getAnimations() : [];
    if (animations.some((animation) => animation.playState === 'running')) {
      state.seenRunning = true;
      state.last = null;
      return false;
    }
    if (state.seenRunning) return true;
    const rect = el.getBoundingClientRect();
    const onScreen = rect.left >= -1 && rect.top >= -1
      && rect.right <= window.innerWidth + 1 && rect.bottom <= window.innerHeight + 1;
    const before = state.last;
    state.last = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    const still = Boolean(before)
      && Math.abs(before.left - rect.left) < 0.5 && Math.abs(before.top - rect.top) < 0.5
      && Math.abs(before.right - rect.right) < 0.5 && Math.abs(before.bottom - rect.bottom) < 0.5;
    return still && onScreen;
  }), { timeout: 5000 }).toBe(true);
};

/**
 * Every visible button in the tray is at least 44x44. The head and the action
 * buttons must also be on the screen without scrolling (a phone must never
 * hide Add, Delete or Undo); the pages themselves may sit in the list's own
 * scroll, and the reach check below proves the last of them can be got at.
 */
const trayProblems = (page) => page.evaluate(() => {
  /** @type {string[]} */
  const problems = [];
  const el = document.getElementById('pages');
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const tray = el.getBoundingClientRect();
  if (tray.left < -1 || tray.top < -1 || tray.right > vw + 1 || tray.bottom > vh + 1) problems.push('the tray is off the screen');
  for (const b of el.querySelectorAll('button')) {
    const style = getComputedStyle(b);
    if (style.visibility === 'hidden' || b.getClientRects().length === 0) continue;
    const r = b.getBoundingClientRect();
    const name = (b.textContent || '').trim() || 'button';
    if (r.width < 43.5 || r.height < 43.5) problems.push(`${name} is ${Math.round(r.width)}x${Math.round(r.height)}`);
    const scrolls = Boolean(b.closest('.pages-list'));
    if (!scrolls && (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1)) problems.push(`${name} is off the screen`);
  }
  return problems;
});

/** The last page can be scrolled to and is then fully on the screen. */
const lastPageReachable = (page) => page.evaluate(() => {
  const list = document.querySelector('.pages-list');
  if (!list) return false;
  // The tray itself scrolls too on a phone on its side; scroll both, the way a
  // thumb would, then look at where the last page ended up.
  list.scrollTop = list.scrollHeight;
  const tray = document.getElementById('pages');
  if (tray) tray.scrollTop = tray.scrollHeight;
  const last = list.querySelector('.page-thumb:last-child');
  if (!last) return false;
  const r = last.getBoundingClientRect();
  return r.top >= -1 && r.bottom <= window.innerHeight + 1 && r.width > 43.5 && r.height > 43.5;
});

test.beforeEach(async ({ page }) => {
  test.skip(!isPhone(page), 'the pages tray is for phones');
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count(), { timeout: 20000 }).toBeGreaterThan(1);
});

test('the tray opens over the page, fits, and every button is big enough', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const thumbs = page.locator('.page-thumb');
  await expect(thumbs.first()).toBeHidden(); // out of the way until asked
  await openTray(page);
  await expect(page.locator('.pages-head')).toBeVisible();
  await expect(page.locator('.pages-count')).toContainText(`Page 1 of ${await thumbs.count()}`);
  for (const name of ['New page', 'Copy page', 'Move left', 'Move right', 'Delete page', 'Undo', 'Done']) {
    const found = page.locator('#pages').getByRole('button', { name: new RegExp(name) });
    await expect(found).toBeVisible();
  }
  // The tray slides up (0.18 s), so this waits for it to settle rather than
  // measuring it half way.
  await expect.poll(() => trayProblems(page), { timeout: 5000 }).toEqual([]);
  await expect.poll(() => lastPageReachable(page), { timeout: 5000 }).toBe(true);
  // Opening the tray must not make the page scroll sideways.
  const whileOpen = await page.evaluate(() => document.documentElement.scrollWidth);
  await page.locator('#pages').getByRole('button', { name: /Done/ }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(whileOpen);
  expect(errors).toEqual([]);
});

test('add, copy, move, delete and undo keep the child on the page they meant', async ({ page }) => {
  const thumbs = page.locator('.page-thumb');
  const start = await thumbs.count();
  const current = page.locator('.page-thumb[aria-current="true"]');

  // Add: a new page appears after this one, and the child is looking at it.
  await openTray(page);
  await page.locator('#pages').getByRole('button', { name: /New page/ }).click();
  await expect(thumbs).toHaveCount(start + 1);
  await expect(current).toHaveCount(1);
  const addedIndex = await thumbs.evaluateAll((all) => all.findIndex((b) => b.getAttribute('aria-current') === 'true'));
  expect(addedIndex).toBe(1); // the sample's first page had a new one after it
  await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false'); // tray gets out of the way

  // Copy: the copy sits right after the page it came from, and is shown.
  await openTray(page);
  await page.locator('#pages').getByRole('button', { name: /Copy page/ }).click();
  await expect(thumbs).toHaveCount(start + 2);
  expect(await thumbs.evaluateAll((all) => all.findIndex((b) => b.getAttribute('aria-current') === 'true'))).toBe(2);

  // Move right: the same page, one place further on, still shown.
  await openTray(page);
  await page.locator('#pages').getByRole('button', { name: /Move right/ }).click();
  expect(await thumbs.evaluateAll((all) => all.findIndex((b) => b.getAttribute('aria-current') === 'true'))).toBe(3);
  await expect(page.locator('.pages-count')).toContainText('Page 4 of');

  // Delete: ask first, then show a neighbour rather than nothing.
  await page.locator('#pages').getByRole('button', { name: /Delete page/ }).click();
  const ask = page.locator('dialog[aria-label="Delete page"]');
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: /Delete page/ }).click();
  await expect(thumbs).toHaveCount(start + 1);
  await expect(current).toHaveCount(1);

  // Undo from the tray brings the page back.
  await openTray(page);
  await page.locator('#pages').getByRole('button', { name: /Undo/ }).click();
  await expect(thumbs).toHaveCount(start + 2);
  await expect(current).toHaveCount(1);
});

test('the ◂ and ▸ steps work without opening the tray', async ({ page }) => {
  // The shell calls these three through the strip it owns (pageStrip.js); the
  // harness reaches the same strip through the pages element.
  const label = page.locator('.pages-count');
  expect(await page.evaluate(() => document.getElementById('pages').pageStrip.pageLabel())).toBe(`1/${await page.locator('.page-thumb').count()}`);
  expect(await page.evaluate(() => document.getElementById('pages').pageStrip.nextPage())).toBe(true);
  expect(await page.evaluate(() => document.getElementById('pages').pageStrip.pageLabel())).toBe(`2/${await page.locator('.page-thumb').count()}`);
  expect(await page.evaluate(() => document.getElementById('pages').pageStrip.prevPage())).toBe(true);
  expect(await page.evaluate(() => document.getElementById('pages').pageStrip.prevPage())).toBe(false); // first page: stays
  expect(await page.evaluate(() => document.getElementById('pages').pageStrip.pageLabel())).toBe(`1/${await page.locator('.page-thumb').count()}`);
  // Stepping never opens the tray.
  await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');
  await page.evaluate(() => document.getElementById('pages').pageStrip.nextPage());
  await openTray(page);
  await expect(label).toContainText('Page 2 of');
});

test('a tap on the page puts the tray away, and so does Done', async ({ page }) => {
  await openTray(page);
  // A real finger tap on the page, at a spot the tray does not cover: a sheet
  // under the page in portrait, a drawer beside it on its side. A forced mouse
  // click does not put the tray away on the joined layout, so the tap is sent
  // the way a thumb sends it, and the spot is found from the two boxes.
  const spot = await page.evaluate(() => {
    const stage = document.getElementById('stage').getBoundingClientRect();
    const tray = document.getElementById('pages').getBoundingClientRect();
    for (let y = stage.top + 10; y < stage.bottom - 10; y += 8) {
      for (let x = stage.left + 10; x < stage.right - 10; x += 8) {
        if (x > tray.left - 2 && x < tray.right + 2 && y > tray.top - 2 && y < tray.bottom + 2) continue;
        const el = document.elementFromPoint(x, y);
        if (el && el.closest('#stage')) return { x: Math.round(x), y: Math.round(y) };
      }
    }
    return null;
  });
  expect(spot, 'a clear spot on the page').not.toBeNull();
  // The spot is only as good as the tray it was measured against, so it is
  // checked again as the finger lands: the page must still be what is there.
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('#stage') != null, spot), 'the spot is still clear of the tray').toBe(true);
  // A real finger tap, and the one place WebKit's lost taps are allowed a
  // second tap (e2e-mobile/joined.js, tapToClose).
  await tapToClose(page, spot);
  await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');
  await openTray(page);
  await page.locator('#pages').getByRole('button', { name: /Done/ }).click();
  await expect(page.locator('#pages')).toHaveAttribute('data-open', 'false');
});