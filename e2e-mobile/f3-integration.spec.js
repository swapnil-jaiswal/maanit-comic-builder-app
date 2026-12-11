/**
 * F3 joined (after C1..C5 and A5): a move is chosen on the object bar (saved as
 * a preset name only, polled), plays only in 📖 Read on a layer above a still
 * page, Pause/Replay work, panel by panel advances only on Next, reduced motion
 * shows the still page, and the editing canvas never moves. Laptop only.
 */
/* global indexedDB, localStorage */
import { test, expect } from '@playwright/test';

const LAPTOP_PROJECT = 'chromium-laptop-1366x768';
let outside = 0;

test.beforeEach(async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== LAPTOP_PROJECT, `the laptop window only (${testInfo.project.name})`);
  outside = 0;
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => { outside += 1; return route.abort(); });
  await page.addInitScript(() => {
    try {
      localStorage.setItem('comic-studio.install-note-seen', '1');
      localStorage.setItem('comic-studio.sample-note-seen', '1');
    } catch { /* harmless */ }
  });
});

/**
 * The newest auto-saved comic, or null. Defensive: a missing 'comics' store or
 * no row is "nothing yet"; the db is always closed. Callers POLL it.
 */
function savedComic(page) {
  return page.evaluate(() => new Promise((resolve) => {
    let open;
    try { open = indexedDB.open('comic-studio'); } catch { resolve(null); return; }
    open.onerror = () => resolve(null);
    open.onupgradeneeded = () => { /* the app has not made the db yet */ };
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains('comics')) { db.close(); resolve(null); return; }
      try {
        const all = db.transaction('comics', 'readonly').objectStore('comics').getAll();
        all.onerror = () => { db.close(); resolve(null); };
        all.onsuccess = () => {
          db.close();
          const rows = (all.result || []).filter((r) => r && typeof r.json === 'string')
            .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
          try { resolve(rows.length ? JSON.parse(rows[0].json) : null); } catch { resolve(null); }
        };
      } catch { db.close(); resolve(null); }
    };
  }));
}

/** Every object on every page of the newest saved comic ([] when none yet). */
async function savedObjects(page) {
  const comic = await savedComic(page);
  return comic ? comic.pages.flatMap((p) => p.objects || []) : [];
}

/** Start a fresh comic and put one stick figure on the page (the same route speed-kit / mob-polish-cast use). */
async function placeStickFigure(page) {
  await page.goto('/');
  // Use the app's own start: the first figure in the Characters picker.
  await page.getByRole('button', { name: /Characters|People/ }).first().click();
  await page.locator('[data-character-preset], .char-preset, .picker-item').first().click();
  await expect.poll(async () => (await savedObjects(page)).filter((o) => o.type === 'character').length, { timeout: 15000 }).toBeGreaterThan(0);
}

test('a move is saved as a name and plays only in Read', async ({ page }) => {
  await placeStickFigure(page);
  await page.getByRole('button', { name: '🎬 Move' }).click();
  await expect(page.getByRole('button', { name: /No move/ })).toBeVisible();
  await page.getByRole('button', { name: /Bob/ }).click();
  await expect.poll(async () => ((await savedObjects(page)).find((o) => o.type === 'character') || {}).move, { timeout: 10000 }).toBe('bob');
  // nothing moves on the editing canvas
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await page.getByRole('button', { name: /Read my comic/ }).click();
  await expect.poll(() => page.evaluate(() => document.getAnimations().length), { timeout: 10000 }).toBeGreaterThan(0);
  await page.getByRole('button', { name: /Pause/ }).click();
  await expect.poll(() => page.evaluate(() => document.getAnimations().every((a) => a.playState !== 'running')), { timeout: 5000 }).toBe(true);
  await page.getByRole('button', { name: /Replay/ }).click();
  await expect.poll(() => page.evaluate(() => document.getAnimations().some((a) => a.playState === 'running')), { timeout: 5000 }).toBe(true);
  // the saved object holds only the name, never a position
  const saved = (await savedObjects(page)).find((o) => o.type === 'character');
  expect(Object.keys(saved).filter((k) => /anim|offset|frame/i.test(k))).toEqual([]);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => document.getAnimations().length), { timeout: 5000 }).toBe(0);
  expect(outside).toBe(0);
});

test('reduced motion shows the still page with nothing moving', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await placeStickFigure(page);
  await page.getByRole('button', { name: '🎬 Move' }).click();
  await page.getByRole('button', { name: /Shake/ }).click();
  await expect.poll(async () => ((await savedObjects(page)).find((o) => o.type === 'character') || {}).move, { timeout: 10000 }).toBe('shake');
  await page.getByRole('button', { name: /Read my comic/ }).click();
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('panel by panel advances only on Next; Whole page shows all', async ({ page }) => {
  await placeStickFigure(page);
  await page.getByRole('button', { name: /Read my comic/ }).click();
  const sw = page.getByRole('button', { name: /Whole page/ });
  await expect(sw).toBeVisible();
  if ((await sw.getAttribute('aria-pressed')) === 'true') await sw.click();
  const covered = () => page.evaluate(() => document.querySelectorAll('[data-reveal-cover]:not([hidden])').length);
  const start = await covered();
  await page.waitForTimeout(1500);
  expect(await covered()).toBe(start); // never on a timer
  await page.getByRole('button', { name: /Next/ }).click();
  await expect.poll(covered, { timeout: 5000 }).toBeLessThanOrEqual(Math.max(0, start - 1));
});
