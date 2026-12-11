/* eslint-disable no-unused-vars -- polish spec: helpers copied whole from the speed-* spec it is based on */
/**
 * The bar for a picture that was just pasted, on the laptop (piece A4b).
 *
 * A paste never asks first: the picture goes in at once, in the panel it
 * belongs in, as one 'paste picture' undo step (the protected e2e/paste.spec.js
 * and e2e/ai-picture.spec.js depend on exactly that). This bar is the "change
 * it" card afterwards: the three kinds, ↩️ Not right, 🪄 Fix it, and for a
 * character 🎭 Keep for other comics.
 *
 * The checks are the plan's (a) to (d), plus the two review fixes:
 *   (a) a stick figure on a plain border comes in as a character, in the panel,
 *       standing on the panel's floor, named "Hero", and one undo takes it out;
 *   (b) a busy wide picture comes in as a background: exactly the panel's box,
 *       behind everything else on the page;
 *   (c) a picture dropped on the stage lands in the panel it was let go over,
 *       and the browser never navigates away;
 *   (d) a plain block (the protected spec's solid blue 400x300) stays a plain
 *       picture object, as it always did;
 *   (e) "↩️ Not right" after a nudge leaves the nudge alone and says so;
 *   (f) a file dropped off the stage is taken by the page, never opened in it.
 *
 * The laptop's own first visit shows two notes; they are marked as seen here,
 * so the stage is clear for a measured click.
 */
/* global document, DataTransfer, ClipboardEvent, DragEvent, indexedDB, localStorage */
import { test, expect } from '@playwright/test';
import { isPanelColour } from '../src/packages/panels/isColour.js';
import { reservesStoryText, panelsForLayout } from '../src/packages/panels/layouts.js';
import { PAGE_SIZES } from '../src/format/shapes.js';

/** The panel's floor gap, as a share of the panel height (src/core/placeInPanel.js). */
const FLOOR_GAP = 0.04;
/** How far off the floor a character's feet may land. */
const FLOOR_SHARE = 0.05;
/** The one project these checks belong to (the 1366x768 laptop window). */
const LAPTOP_PROJECT = 'chromium-laptop-1366x768';
/**
 * The sample comic's story page (page 2): two panels, a title bar and the
 * strip of story text under them. Read from the layout, so a drop point can be
 * worked out before the app has saved anything.
 */
const STORY = panelsForLayout('2', PAGE_SIZES.tall, { titleBar: true, storyText: reservesStoryText('2') });

test.beforeEach(async ({ page }, testInfo) => {
  // Pasted and dropped pictures are a laptop feature (a keyboard paste, a file
  // dragged with a mouse). The phone projects read comics and never do either,
  // as laptop-same.spec.js never runs on them, so the whole file is the laptop's.
  test.skip(testInfo.project.name !== LAPTOP_PROJECT, `the laptop window only (${testInfo.project.name})`);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
  // A laptop that has seen the two first-visit notes: the stage is clear.
  await page.addInitScript(() => {
    try {
      localStorage.setItem('comic-studio.install-note-seen', '1');
      localStorage.setItem('comic-studio.sample-note-seen', '1');
    } catch {
      /* a browser without storage: the notes are harmless */
    }
  });
});

/**
 * Paint one of the test pictures in the page and hand back its PNG bytes.
 *
 * - 'stick': a tall dark figure on a plain white border (a character).
 * - 'busy': 800 x 400 of hard-edged colour bands, so no border colour rules
 *   (a landscape picture, i.e. a background).
 * - 'block': the protected spec's solid blue 400 x 300 (a plain object).
 * @param {import('@playwright/test').Page} page
 * @param {'stick' | 'busy' | 'block'} which
 * @returns {Promise<string>} base64 PNG
 */
function png(page, which) {
  return page.evaluate((kind) => {
    const c = document.createElement('canvas');
    if (kind === 'stick') {
      c.width = 300;
      c.height = 600;
      const g = c.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, 300, 600);
      g.fillStyle = '#22303c';
      g.beginPath();
      g.arc(150, 150, 70, 0, Math.PI * 2);
      g.fill();
      g.fillRect(110, 220, 80, 250);
      g.fillRect(60, 470, 60, 90);
      g.fillRect(180, 470, 60, 90);
    } else if (kind === 'busy') {
      c.width = 800;
      c.height = 400;
      const g = c.getContext('2d');
      for (let i = 0; i < 25; i += 1) {
        g.fillStyle = `hsl(${i * 14} 80% 50%)`;
        g.fillRect(0, i * 16, 800, 16);
      }
    } else {
      c.width = 400;
      c.height = 300;
      const g = c.getContext('2d');
      g.fillStyle = '#3366ff';
      g.fillRect(0, 0, 400, 300);
    }
    return c.toDataURL('image/png').split(',')[1];
  }, which);
}

/**
 * Ctrl+V a picture, as the browser does for a real paste.
 * @param {import('@playwright/test').Page} page
 * @param {'stick' | 'busy' | 'block'} which
 */
async function pastePicture(page, which) {
  const bytes = await png(page, which);
  await page.evaluate((b64) => {
    const data = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([data], 'image.png', { type: 'image/png' }));
    document.body.dispatchEvent(new ClipboardEvent('paste', {
      clipboardData: dt,
      bubbles: true,
      cancelable: true,
    }));
  }, bytes);
}

/**
 * Let go of a picture over the stage at a screen point, as a drop does.
 * @param {import('@playwright/test').Page} page
 * @param {'stick' | 'busy' | 'block'} which
 * @param {{ x: number, y: number }} at screen pixels
 */
async function dropPicture(page, which, at) {
  const bytes = await png(page, which);
  await page.evaluate(({ b64, point }) => {
    const data = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([data], 'image.png', { type: 'image/png' }));
    const target = document.querySelector('#stage canvas.upper-canvas') || document.querySelector('#stage');
    target.dispatchEvent(new DragEvent('drop', {
      dataTransfer: dt,
      clientX: point.x,
      clientY: point.y,
      bubbles: true,
      cancelable: true,
    }));
  }, { b64: bytes, point: at });
}

/** The newest comic the app auto-saved, read straight out of IndexedDB. */
function savedComic(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The saved comic could not be read in 10 s.')), 10000);
    const open = indexedDB.open('comic-studio');
    open.onerror = () => { clearTimeout(timer); reject(open.error); };
    open.onblocked = () => { clearTimeout(timer); reject(new Error('Another tab is holding the comic store.')); };
    open.onsuccess = () => {
      try {
        const db = open.result;
        const all = db.transaction('comics', 'readonly').objectStore('comics').getAll();
        all.onerror = () => { clearTimeout(timer); reject(all.error); };
        all.onsuccess = () => {
          clearTimeout(timer);
          db.close();
          const rows = all.result.sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
          resolve(JSON.parse(rows[0].json));
        };
      } catch (e) {
        clearTimeout(timer);
        reject(e);
      }
    };
  }));
}

/** Open the editor on the sample comic and wait for the page to be drawn. */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.upper-canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(600);
}

/** Turn a point of the page into a point of the screen (the canvas is the page). */
async function screenPoint(page, pageX, pageY) {
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const zoom = box.width / PAGE_SIZES.tall.width;
  return { x: box.x + pageX * zoom, y: box.y + pageY * zoom };
}

/** Show page `n` (1-based), the way a child clicks its thumbnail. */
async function goToPage(page, n) {
  await page.locator('.page-thumb').nth(n - 1).click();
  await expect(page.locator('.page-thumb').nth(n - 1)).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(400);
}

/** The middle of a saved panel, in page units. */
const middleOf = (panel) => ({ x: panel.x + panel.w / 2, y: panel.y + panel.h / 2 });


// ------------------------------------------------------------------ Polish P6
// Item 12: the note is clear of the comic page and fades by itself after about
// 4 seconds. Its place is main's (the window's bottom-right corner, in the page
// strip row): the parent's decision was that the laptop's look stays and only
// the fade changes, because raising the note above the strip broke the
// protected e2e/shell-polish.spec.js:540, which wants a sticky message down in
// the strip row, its top at or below the page's bottom edge.
// Fails on main: "✅ Hero is in the panel." stays until ✖.

test('polish P6: the note is clear of the page and fades on its own after about 4 seconds', async ({ page }) => {
  await ready(page);
  await goToPage(page, 2);
  await pastePicture(page, 'stick');
  const note = page.locator('.status');
  await expect(page.locator('.status-text')).toHaveText(/is in the panel/);
  // The timer starts when the words reach the screen, not when the run did:
  // a slow paste under load must not eat the window this test measures.
  const shownAt = Date.now();
  const box = await note.boundingBox();
  const canvas = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const covers = box.x < canvas.x + canvas.width && canvas.x < box.x + box.width
    && box.y < canvas.y + canvas.height && canvas.y < box.y + box.height;
  expect(covers, 'the note covers the comic page').toBe(false);
  // In the strip row at the bottom: below the page, still on screen.
  expect(box.y, 'the note starts at or below the page').toBeGreaterThanOrEqual(canvas.y + canvas.height - 1);
  expect(box.y + box.height, 'the note is on screen').toBeLessThanOrEqual(768);
  // Four seconds from the moment the words appear: still there at three,
  // gone by five. Rounded off the app's own clock, so a busy machine that
  // shows the line late still passes.
  const until = (ms) => page.waitForTimeout(Math.max(0, shownAt + ms - Date.now()));
  await until(3000);
  await expect(note).toBeVisible();
  await expect(note).toBeHidden({ timeout: 2500 });
});
