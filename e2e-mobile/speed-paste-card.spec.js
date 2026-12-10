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

test('(a) a stick figure comes in as a character, on the panel floor, and one undo takes it out', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await ready(page);
  await goToPage(page, 2);
  const panel = STORY[1];
  // A picture dropped in the panel is selected, and the next Ctrl+V goes there
  // too: the bar is about the picture just pasted, never about asking first.
  const at = await screenPoint(page, middleOf(panel).x, middleOf(panel).y);
  await dropPicture(page, 'block', at);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo paste picture');
  await pastePicture(page, 'stick');

  // The bar: the guessed kind is pressed, and a character may be kept.
  await expect(page.getByRole('button', { name: '🧑 Character' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '📦 Object' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: '↩️ Not right' })).toBeVisible();
  await expect(page.getByRole('button', { name: '🪄 Fix it' })).toBeVisible();
  await expect(page.getByRole('button', { name: '🎭 Keep for other comics' })).toBeVisible();
  // Enter accepts the picture as it is: the bar goes, the picture stays.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '🪄 Fix it' })).toHaveCount(0);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo paste picture');

  await page.waitForTimeout(1500);
  const after = await savedComic(page);
  const saved = after.pages[1];
  const hero = after.characters.find((c) => c.name === 'Hero');
  expect(hero).toBeTruthy();
  const figure = saved.objects.find((o) => o.type === 'character' && o.characterId === hero.id);
  expect(figure).toBeTruthy();
  expect(figure.panelId).toBe(saved.panels[1].id);
  const floor = saved.panels[1].y + saved.panels[1].h * (1 - FLOOR_GAP);
  expect(Math.abs(figure.y + figure.h - floor)).toBeLessThanOrEqual(saved.panels[1].h * FLOOR_SHARE);
  expect(errors).toEqual([]);

  // One undo takes the character out (the drop before it stays).
  await page.locator('#undo').click();
  await expect.poll(async () => {
    const gone = await savedComic(page);
    return gone.pages[1].objects.some((o) => o.characterId === hero.id);
  }, { timeout: 8000 }).toBe(false);
});

test('(b) a busy wide picture comes in as a background, under everything in its panel', async ({ page }) => {
  await ready(page);
  await goToPage(page, 2);
  const panel = STORY[0];
  const at = await screenPoint(page, middleOf(panel).x, middleOf(panel).y);
  await dropPicture(page, 'block', at); // selects the panel for the next Ctrl+V
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo paste picture');
  await pastePicture(page, 'busy');
  await expect(page.getByRole('button', { name: '🏞️ Background' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '🎭 Keep for other comics' })).toHaveCount(0);

  await page.waitForTimeout(1500);
  const after = await savedComic(page);
  const saved = after.pages[1];
  const box = saved.panels[0];
  const background = saved.objects.find((o) => o.type === 'image'
    && o.x === box.x && o.y === box.y && o.w === box.w && o.h === box.h);
  expect(background).toBeTruthy();
  const at2 = saved.objects.indexOf(background);
  saved.objects.forEach((object, index) => {
    if (index === at2 || isPanelColour(object)) return;
    expect(at2).toBeLessThan(index);
  });
});

test('(c) a dropped picture lands in the panel it was let go over, and the page never navigates', async ({ page }) => {
  await ready(page);
  await goToPage(page, 2);
  const before = page.url();
  const panel = STORY[1];
  // A file dropped on a browser's page normally opens in the tab: this one must not.
  const at = await screenPoint(page, middleOf(panel).x, middleOf(panel).y);
  await dropPicture(page, 'block', at);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo paste picture');
  await page.waitForTimeout(1500);
  const after = await savedComic(page);
  const image = after.pages[1].objects.find((o) => o.type === 'image');
  expect(image).toBeTruthy();
  expect(image.panelId).toBe(after.pages[1].panels[1].id);
  expect(page.url()).toBe(before);
});

test('(d) a plain block stays a picture object, as the protected spec has it', async ({ page }) => {
  await ready(page);
  await pastePicture(page, 'block');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo paste picture');
  await expect(page.getByRole('button', { name: '📦 Object' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '🎭 Keep for other comics' })).toHaveCount(0);
  await page.waitForTimeout(1500);
  const after = await savedComic(page);
  const image = after.pages[0].objects.find((o) => o.type === 'image');
  expect(image).toBeTruthy();
  expect(after.characters.some((c) => c.name === 'Hero')).toBe(false);
});

test('(e) Not right after a nudge leaves the nudge alone and says the picture has changed', async ({ page }) => {
  await ready(page);
  await pastePicture(page, 'block');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo paste picture');
  // A nudge after the paste is a step of its own. "Not right" used to undo
  // whatever was last, which took the nudge away and pasted a second copy.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo nudge');
  await page.getByRole('button', { name: '↩️ Not right' }).click();
  // The bar goes, nothing is undone, and the child is told how to take it away.
  await expect(page.getByRole('button', { name: '↩️ Not right' })).toHaveCount(0);
  await expect(page.locator('#status')).toContainText('That picture has changed. Press Ctrl+Z to take it away.');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo nudge');
  await page.waitForTimeout(1500);
  const after = await savedComic(page);
  const images = after.pages[0].objects.filter((o) => o.type === 'image');
  expect(images.length).toBe(1);
});

test('(f) a file dropped off the stage is taken by the page, never opened in it', async ({ page }) => {
  await ready(page);
  const before = page.url();
  const bytes = await png(page, 'block');
  // A drop on the tool rail is not a paste, but the browser must not open the
  // file in the tab either: both events are answered, and nothing goes on the page.
  const answered = await page.evaluate((b64) => {
    const data = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([data], 'image.png', { type: 'image/png' }));
    const target = document.querySelector('#tools') || document.body;
    const over = target.dispatchEvent(new DragEvent('dragover', {
      dataTransfer: dt, bubbles: true, cancelable: true,
    }));
    const dropped = target.dispatchEvent(new DragEvent('drop', {
      dataTransfer: dt, bubbles: true, cancelable: true,
    }));
    return { over, dropped };
  }, bytes);
  expect(answered.over).toBe(false); // false = the page took the drag
  expect(answered.dropped).toBe(false); // false = the page took the drop
  await page.waitForTimeout(800);
  // Nothing was pasted: no bar for a pasted picture, and nothing new to undo.
  await expect(page.getByRole('button', { name: '📦 Object' })).toHaveCount(0);
  await expect(page.locator('#undo')).not.toHaveAttribute('title', 'Undo paste picture');
  expect(page.url()).toBe(before);
});
