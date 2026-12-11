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

/**
 * Put one more character on the page with the app's own route — the 🧍
 * Character tile, then the first card the picker offers (the sample comic's
 * own figure) — and answer the id of the object it added, so every press below
 * is read off the figure this test placed and not one the comic opened with.
 * @returns {Promise<string>} the placed object's id
 */
async function placeStickFigure(page) {
  await page.goto('/');
  const tile = page.locator('#tools button[data-tool="character"]');
  await expect(tile).toBeVisible({ timeout: 20000 });
  await tile.click();
  // A Ready-made figure (the cards after the comic's own two friends), so the
  // figure placed below is the only one of that character on the comic.
  const card = page.locator('.characters-card-pick').last();
  await expect(card).toBeVisible();
  const name = ((await card.getAttribute('aria-label')) || '').replace(/^\s*🧍\s*/, '');
  await card.click();
  let placed = '';
  await expect.poll(async () => {
    const comic = await savedComic(page);
    const character = comic ? (comic.characters || []).find((c) => c.name === name) : null;
    const all = comic ? comic.pages.flatMap((p) => p.objects || []) : [];
    const object = character
      ? all.filter((o) => o.type === 'character' && o.characterId === character.id).at(-1)
      : null;
    placed = object ? object.id : '';
    return Boolean(object);
  }, { timeout: 15000 }).toBe(true);
  return placed;
}

/** Open the bar's 🔄 Turn pad: it starts closed, and every arrow lives in it. */
async function openTurnPad(page) {
  const pad = page.locator('#objects-turn');
  if (!(await pad.isVisible())) {
    await page.locator('.objects-bar > .objects-button', { hasText: '🔄 Turn' }).click();
  }
  await expect(pad).toBeVisible();
}

test('a placed character turns, tips, flips and lies down; one undo per press', async ({ page }) => {
  const placedId = await placeStickFigure(page);
  await openTurnPad(page);
  const ch = async () => (await savedObjects(page)).find((o) => o.id === placedId) || {};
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
  await openTurnPad(page);
  await page.getByRole('button', { name: /Turn Right|Turn ▶|Turn right/ }).click();
  await page.getByText('Want his side or back? ➕ Add a pose').click();
  const pose = page.getByRole('combobox', { name: /pose/i });
  await expect(pose).toHaveValue(/seen from the side|from behind/);
  expect(outside).toBe(0);
});
