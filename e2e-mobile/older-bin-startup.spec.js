/**
 * The bin is checked when the app starts (older round, piece O2).
 *
 * A comic whose 30 days in the bin are up leaves IndexedDB after a page load,
 * WITHOUT My comics being opened: the check runs once the first paint is done
 * and the page is idle. The page is usable at once (the canvas is there), and
 * the check is quiet: no message on the status line. A comic binned yesterday
 * stays.
 *
 * The rows are seeded as the fu-bincount tests do: `binnedAt` plus the row's own
 * `binSeenMs` (the time it has counted in the bin) and `binCountedAt`.
 * Laptop window only (the phones' bin has no different start-up).
 */
/* global indexedDB */
import { test, expect } from '@playwright/test';

const LAPTOP_PROJECT = 'chromium-laptop-1366x768';
const DAY = 24 * 60 * 60 * 1000;

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== LAPTOP_PROJECT, `the laptop window only (${testInfo.project.name})`);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('comic-studio.install-note-seen', '1');
      localStorage.setItem('comic-studio.sample-note-seen', '1');
    } catch { /* harmless */ }
  });
});

/** Put two binned rows straight into the app's database. */
function seedBinned(page) {
  return page.evaluate((day) => new Promise((resolve, reject) => {
    const now = Date.now();
    const row = (id, title, binnedDaysAgo, seenDays) => ({
      id,
      title,
      updatedAt: new Date(now - 40 * day).toISOString(),
      savedAt: new Date(now - 40 * day).toISOString(),
      json: JSON.stringify({ id, title }),
      binnedAt: new Date(now - binnedDaysAgo * day).toISOString(),
      binSeenMs: seenDays * day,
      binCountedAt: new Date(now - 1000).toISOString(),
    });
    const open = indexedDB.open('comic-studio');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const t = db.transaction('comics', 'readwrite');
      const store = t.objectStore('comics');
      store.put(row('older-test-old', 'Old one', 31, 30));
      store.put(row('older-test-new', 'New one', 1, 1));
      t.oncomplete = () => { db.close(); resolve(true); };
      t.onerror = () => reject(t.error);
    };
  }), DAY);
}

/** The ids of every row in the comics store. */
function rowIds(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('comic-studio');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const all = db.transaction('comics', 'readonly').objectStore('comics').getAll();
      all.onerror = () => reject(all.error);
      all.onsuccess = () => { db.close(); resolve(all.result.map((r) => r.id)); };
    };
  }));
}

test('a comic 31 days in the bin is gone after a page load, with My comics never opened', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  // Open the database only once the app has made it (a version-less open of a
  // missing one would make an empty copy the app's own upgrade then waits on).
  await expect.poll(() => page.evaluate(async () => (await indexedDB.databases()).some((d) => d.name === 'comic-studio' && d.version >= 5)), { timeout: 20000 }).toBe(true);
  await seedBinned(page);
  expect(await rowIds(page)).toEqual(expect.arrayContaining(['older-test-old', 'older-test-new']));

  await page.reload();
  // The page is there at once; the purge is not what it waits for.
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await expect.poll(() => rowIds(page), { timeout: 20000 }).not.toContain('older-test-old');

  // The one binned yesterday stays, nothing was said, and My comics never opened.
  expect(await rowIds(page)).toContain('older-test-new');
  await expect(page.locator('#status')).toBeHidden();
  await expect(page.locator('#comics-dialog')).toBeHidden();
});
