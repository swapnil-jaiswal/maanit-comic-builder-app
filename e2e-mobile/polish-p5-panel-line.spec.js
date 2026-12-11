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


// ------------------------------------------------------------------ Polish P5
// Item 9: with a background in a panel, the panel's own black line shows on all
// four sides, exactly as thick as without the background.
// Fails on main: the background covers the inner part of the top and left lines.

/** Dark pixels crossed by a line through the frame edge, on the drawn canvas. */
async function edgeThickness(page, panel) {
  return page.evaluate(({ p, pageWidth }) => {
    const c = document.querySelector('#stage canvas.lower-canvas');
    const g = c.getContext('2d');
    const k = c.width / pageWidth;
    const dark = (x, y) => {
      const [r, gg, b] = g.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data;
      return r < 70 && gg < 70 && b < 70;
    };
    const count = (fx, fy, dx, dy) => {
      let n = 0;
      for (let s = -14; s <= 14; s += 1 / k) if (dark(fx + dx * s, fy + dy * s)) n += 1;
      return n;
    };
    const mx = p.x + p.w / 2;
    const my = p.y + p.h / 2;
    return {
      top: count(mx, p.y, 0, 1),
      bottom: count(mx, p.y + p.h, 0, 1),
      left: count(p.x, my, 1, 0),
      right: count(p.x + p.w, my, 1, 0),
    };
  }, { p: panel, pageWidth: PAGE_SIZES.tall.width });
}

test('polish P5: a background never hides the top or left of its panel line', async ({ page }) => {
  await ready(page);
  await goToPage(page, 2);
  const panel = STORY[0];
  const at = await screenPoint(page, middleOf(panel).x, middleOf(panel).y);
  await dropPicture(page, 'block', at);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo paste picture');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const before = await edgeThickness(page, panel);
  expect(before.top).toBeGreaterThan(0);

  await page.mouse.click(at.x, at.y);
  await pastePicture(page, 'busy');
  await expect(page.getByRole('button', { name: '🏞️ Background' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(800);
  const after = await edgeThickness(page, panel);

  for (const side of ['top', 'bottom', 'left', 'right']) {
    expect(Math.abs(after[side] - before[side]), `${side}: same line, same thickness`).toBeLessThanOrEqual(1);
  }
});
