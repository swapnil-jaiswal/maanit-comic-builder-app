/* global document, DataTransfer, DragEvent */
/**
 * Piece C1-ui: drop 3 pictures at once, get one "Use these" tray, one undo.
 * Fails today: a drop of several pictures does nothing at all.
 *
 * The page is an empty three-panel page opened from a .comic file made in the
 * test. The pictures are three solid colours, which the guess calls objects, so
 * the rows are the same every run. Laptop project only (a drag).
 */
import { readFileSync } from 'node:fs';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';

const LAPTOP_PROJECT = 'chromium-laptop-1366x768';
const PAGE = { width: 1240, height: 1754 };
const PANELS = [
  { id: 'panel_1', x: 30, y: 30, w: 1180, h: 500 },
  { id: 'panel_2', x: 30, y: 560, w: 1180, h: 500 },
  { id: 'panel_3', x: 30, y: 1090, w: 1180, h: 500 },
];

test.beforeEach(async ({ page }, testInfo) => {
  // Three files dragged with a mouse are a laptop feature (a phone has no drag
  // and no file picker with several pictures), and laptop-same.spec.js never
  // runs on the phone projects, so the whole file is the laptop's.
  test.skip(testInfo.project.name !== LAPTOP_PROJECT, `the laptop window only (${testInfo.project.name})`);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
});

function emptyComicFile() {
  const now = '2026-12-10T10:00:00.000Z';
  const comic = {
    format: 'comic-studio',
    version: 3,
    id: 'comic_speed_batch',
    title: 'Speed batch',
    createdAt: now,
    updatedAt: now,
    page: { ...PAGE },
    credits: [],
    characters: [],
    assets: {},
    pages: [{
      id: 'page_speed_1',
      kind: 'story',
      layout: '3',
      titleBar: null,
      narration: '',
      dialogue: [],
      panels: PANELS.map((p) => ({ ...p })),
      objects: [],
    }],
  };
  return Buffer.from(zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) }, { level: 0 }));
}

async function savedComic(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const zip = unzipSync(new Uint8Array(readFileSync(await download.path())));
  return JSON.parse(strFromU8(zip['comic.json']));
}


// ------------------------------------------------------------------ Polish P2
// Item 2: a character and an object from one "Use these" never sit on each other.
// Fails on main: both are centred in the same panel, the object over the legs.
// The background row of the same press must keep filling its panel (it is not a
// "thing" beside the hero), which is where PR 57 broke it.
test('polish P2: Use these stands the object beside the character, on his ground line', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: emptyComicFile() });
  await page.waitForTimeout(500);
  const canvas = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const at = { x: canvas.x + (600 / PAGE.width) * canvas.width, y: canvas.y + (280 / PAGE.height) * canvas.height };
  await page.evaluate(async ({ x, y }) => {
    const data = new DataTransfer();
    const hero = document.createElement('canvas');
    hero.width = 300; hero.height = 600;
    let g = hero.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 300, 600);
    g.fillStyle = '#22303c';
    g.beginPath(); g.arc(150, 150, 70, 0, Math.PI * 2); g.fill();
    g.fillRect(110, 220, 80, 250); g.fillRect(60, 470, 60, 90); g.fillRect(180, 470, 60, 90);
    const ball = document.createElement('canvas');
    ball.width = 300; ball.height = 300;
    g = ball.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 300, 300);
    g.fillStyle = '#d02020'; g.beginPath(); g.arc(150, 150, 120, 0, Math.PI * 2); g.fill();
    // A busy wide picture: the background row of the same press.
    const place = document.createElement('canvas');
    place.width = 600; place.height = 400;
    g = place.getContext('2d');
    for (let i = 0; i < 12; i += 1) {
      g.fillStyle = i % 2 ? '#8fd0e8' : '#c8e6a0';
      g.fillRect((i % 4) * 150, Math.floor(i / 4) * 133, 150, 134);
    }
    for (const [name, c] of [['hero.png', hero], ['ball.png', ball], ['place.png', place]]) {
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      data.items.add(new File([blob], name, { type: 'image/png' }));
    }
    const target = document.elementFromPoint(x, y);
    target.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, at);
  await expect(page.getByRole('button', { name: '✖️ Leave this one out' })).toHaveCount(3);
  // The kinds are set by hand, so the check does not lean on the guess.
  await page.locator('[data-kind="character"]').nth(0).click();
  await page.locator('[data-kind="object"]').nth(1).click();
  await page.locator('[data-kind="background"]').nth(2).click();
  await page.getByRole('button', { name: '✅ Use these' }).click();
  await expect(page.getByRole('button', { name: '✅ Use these' })).toBeHidden();

  const added = await savedComic(page);
  const objects = added.pages[0].objects;
  const hero = objects.find((o) => o.type === 'character');
  // The background row keeps filling its panel: its box IS the panel.
  const panel = PANELS[0];
  const backdrop = objects.find((o) => o.type === 'image'
    && o.x === panel.x && o.y === panel.y && o.w === panel.w && o.h === panel.h);
  expect(backdrop, 'a background that fills the panel it was planned for').toBeTruthy();
  expect(backdrop.panelId).toBe('panel_1');
  // The ball is the other picture, beside the hero and inside the same panel.
  const thing = objects.find((o) => o.type === 'image' && o !== backdrop);
  expect(hero && thing).toBeTruthy();
  expect(thing.panelId).toBe(hero.panelId);
  const overlap = hero.x < thing.x + thing.w && thing.x < hero.x + hero.w && hero.y < thing.y + thing.h && thing.y < hero.y + hero.h;
  expect(overlap).toBe(false);
  expect(Math.abs((thing.y + thing.h) - (hero.y + hero.h))).toBeLessThanOrEqual(2);
  expect(thing.h / hero.h).toBeGreaterThan(0.4);
  expect(thing.h / hero.h).toBeLessThan(0.6);
  // Nothing the press committed is outside the panel it went into.
  for (const box of [hero, thing]) {
    expect(box.x).toBeGreaterThanOrEqual(panel.x);
    expect(box.y).toBeGreaterThanOrEqual(panel.y);
    expect(box.x + box.w).toBeLessThanOrEqual(panel.x + panel.w);
    expect(box.y + box.h).toBeLessThanOrEqual(panel.y + panel.h);
  }
  expect(errors).toEqual([]);
});
