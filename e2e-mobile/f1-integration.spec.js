/**
 * F1 joined (after A1..A5): turn, tip, flip upside-down, flat again and lie down
 * on a placed character; each press is one undo step; saved fields polled from
 * IndexedDB; 0 is never saved; the turn shows in 📖 Read. Laptop only.
 * NOTE for the joiner: placeStickFigure uses the nearest existing route; if the
 * selectors differ on main, copy the placing steps from e2e-mobile/speed-kit.spec.js.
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

test('a placed character turns, tips, flips and lies down; one undo per press', async ({ page }) => {
  await placeStickFigure(page);
  const ch = async () => (await savedObjects(page)).find((o) => o.type === 'character') || {};
  await page.getByRole('button', { name: /Turn Right|Turn ▶|Turn right/ }).click();
  await expect.poll(async () => (await ch()).turnY, { timeout: 10000 }).toBe(15);
  for (let i = 0; i < 4; i += 1) {
    const b = page.getByRole('button', { name: /Turn Right|Turn ▶|Turn right/ });
    if (await b.isEnabled()) await b.click();
  }
  await expect.poll(async () => (await ch()).turnY, { timeout: 10000 }).toBe(45);
  await page.getByRole('button', { name: /Tip Forward|Tip forward/ }).click();
  await expect.poll(async () => (await ch()).tipX, { timeout: 10000 }).toBe(15);
  await page.getByRole('button', { name: '↕️ Flip upside-down' }).click();
  await expect.poll(async () => (await ch()).flipY, { timeout: 10000 }).toBe(true);
  await expect(page.getByText('Like tilting a paper cutout.')).toBeVisible();
  await expect(page.getByText(/3D|see the other side/)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await ch()).flipY, { timeout: 10000 }).toBe(false);
  await page.getByRole('button', { name: /Flat again/ }).click();
  await expect.poll(async () => { const c = await ch(); return 'turnY' in c || 'tipX' in c; }, { timeout: 10000 }).toBe(false);
  const box = await ch();
  await page.getByRole('button', { name: /Lie down/ }).click();
  await expect.poll(async () => (await ch()).rotation, { timeout: 10000 }).toBe(90);
  const after = await ch();
  expect([after.x, after.y, after.w, after.h]).toEqual([box.x, box.y, box.w, box.h]);
  expect(outside).toBe(0);
});

test('"Add a pose" opens the character request with the side pose', async ({ page }) => {
  await placeStickFigure(page);
  await page.getByRole('button', { name: /Turn Right|Turn ▶|Turn right/ }).click();
  await page.getByText('Want his side or back? ➕ Add a pose').click();
  const pose = page.getByRole('combobox', { name: /pose/i });
  await expect(pose).toHaveValue(/seen from the side|from behind/);
  expect(outside).toBe(0);
});
