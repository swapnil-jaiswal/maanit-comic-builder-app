/**
 * One ChatGPT chat per comic, joined (runs only after K1..K4 are all in).
 *
 *   (a) a comic with no chat: "Copy and open ChatGPT" opens https://chatgpt.com/
 *       and the words are on the clipboard (polled); the dialog then steps
 *       aside by itself as it always did, with no card;
 *   (b) reopening ✨ offers the keep card (the chat has its link by then, after
 *       the first message); a wrong paste gets the one clear sentence;
 *   (c) a right paste (query stripped) is saved in the comic (IndexedDB, polled)
 *       and the next tab opens THAT chat; history "Copy again" too;
 *   (d) one Ctrl+Z forgets it again; Ctrl+Y brings it back; 🆕 New chat forgets;
 *   (e) nothing leaves the laptop (every non-local request is aborted and counted).
 * Laptop only (chromium-laptop-1366x768).
 */
/* global indexedDB, localStorage, navigator */
import { test, expect } from '@playwright/test';

const LAPTOP_PROJECT = 'chromium-laptop-1366x768';
const CHAT = 'https://chatgpt.com/c/6759a1b2-0c3d-8000-9e1f-123456789abc';
let outside = 0;

test.beforeEach(async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== LAPTOP_PROJECT, `the laptop window only (${testInfo.project.name})`);
  outside = 0;
  await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  // The ChatGPT tab gets a local stub (registered last, so it wins), so its URL can be read; still no network.
  await context.route(/^https:\/\/chatgpt\.com\//, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>stub</p>' }));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => { outside += 1; return route.abort(); });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => {
    try {
      localStorage.setItem('comic-studio.install-note-seen', '1');
      localStorage.setItem('comic-studio.sample-note-seen', '1');
    } catch { /* harmless */ }
  });
});

/**
 * The newest auto-saved comic, or null. Defensive: the app's first save may
 * not have happened yet, so a missing 'comics' store (or no row) is "nothing
 * yet", never an error; the db is always closed.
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

const savedChatUrl = async (page) => {
  const comic = await savedComic(page);
  return comic && comic.chatgpt ? comic.chatgpt.url : null;
};

const clipboardText = (page) => page.evaluate(async () => {
  try { return await navigator.clipboard.readText(); } catch { return ''; }
});

async function pickPlace(page) {
  const place = page.getByRole('button', { name: /A place/ });
  if (!(await place.isVisible())) await page.getByRole('button', { name: /A scene/ }).click();
  await place.click();
}

async function openPlace(page) {
  await page.getByRole('button', { name: /Make with ChatGPT/ }).first().click();
  await pickPlace(page);
}

/** Open ✨ again from the toolbar (the dialog has stepped aside). */
async function reopenDialog(page) {
  await expect(page.locator('dialog.aipic-dialog')).toBeHidden({ timeout: 6000 });
  await page.getByRole('button', { name: /Make with ChatGPT/ }).first().click();
}

/** Press the copy link; return the URL of the tab it opened (closed at once), or null. */
async function copyAndOpen(page, name = '📋 Copy and open ChatGPT') {
  const popup = page.context().waitForEvent('page', { timeout: 5000 }).catch(() => null);
  await page.getByText(name).first().click();
  const tab = await popup;
  if (!tab) return null;
  await tab.waitForLoadState('domcontentloaded').catch(() => {});
  const url = tab.url();
  await tab.close();
  return url;
}

test('one chat per comic: ask, refuse, keep, follow, undo, forget, nothing sent', async ({ page }) => {
  await page.goto('./');
  await page.locator('#stage canvas').first().waitFor();

  // (a) no chat yet: home, and the words reach the clipboard
  await openPlace(page);
  const chat = page.locator('section[data-chat]');
  await expect(chat).toHaveCount(0);
  const first = await copyAndOpen(page);
  expect(first).toBe('https://chatgpt.com/');
  await expect.poll(() => clipboardText(page), { timeout: 5000 }).toMatch(/children's comic/);

  // (b) the dialog steps aside by itself (no card at the copy: main's
  //     behaviour); it asks the NEXT time it opens, when the chat has a link
  //     the child can paste because the first message has been sent.
  await reopenDialog(page);
  await expect(chat).toHaveAttribute('data-chat', 'asking');
  await expect(chat).toContainText('Keep using this ChatGPT chat for this comic?');
  await chat.locator('input[name=aipic-chat-link]').fill('https://example.com/c/nope');
  await chat.getByRole('button', { name: '📌 Keep this chat' }).click();
  await expect(chat.locator('.aipic-message')).toContainText('That is not a ChatGPT chat link');

  // (c) a right paste is kept (query stripped) and saved in the comic
  await chat.locator('input[name=aipic-chat-link]').fill(`${CHAT}?model=gpt-4o`);
  await chat.locator('input[name=aipic-chat-link]').press('Enter');
  await expect(chat).toHaveAttribute('data-chat', 'saved');
  await expect(chat).toContainText('💬 This comic has its own ChatGPT chat ✓');
  await expect.poll(() => savedChatUrl(page), { timeout: 10000 }).toBe(CHAT);
  // The request step's copy button goes to the comic's own chat now.
  await pickPlace(page);
  expect(await copyAndOpen(page)).toBe(CHAT);
  await reopenDialog(page);
  await page.getByRole('button', { name: /My past requests/ }).click();
  expect(await copyAndOpen(page, '📋 Copy again')).toBe(CHAT);
  await page.keyboard.press('Escape');

  // (d) one Ctrl+Z forgets it, Ctrl+Y brings it back, New chat forgets
  await page.locator('#stage canvas.upper-canvas').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.keyboard.press('Control+z');
  await expect.poll(() => savedChatUrl(page), { timeout: 10000 }).toBe(null);
  await page.keyboard.press('Control+y');
  await expect.poll(() => savedChatUrl(page), { timeout: 10000 }).toBe(CHAT);
  await openPlace(page);
  await page.locator('section[data-chat]').getByRole('button', { name: '🆕 New chat' }).click();
  await expect.poll(() => savedChatUrl(page), { timeout: 10000 }).toBe(null);
  expect(await copyAndOpen(page)).toBe('https://chatgpt.com/');

  // (e) the app's page asked for nothing outside the laptop
  expect(outside).toBe(0);
});
