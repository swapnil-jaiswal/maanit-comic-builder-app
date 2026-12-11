/* eslint-disable no-unused-vars -- polish spec: helpers copied whole from the speed-* spec it is based on */
/**
 * Piece B1-ui: "➡️ Next panel" on the pose bar, the ] key, and the digit keys.
 * Fails today: the pose bar has no such button, ] does nothing, digits do nothing.
 *
 * The comic is made in the test (a three-panel page with one picture character
 * who has three poses) and opened as a .comic file, so the start is the same
 * every time. Laptop project only: the keys are a laptop's.
 */
/* global document, DataTransfer, ClipboardEvent, File, atob, localStorage */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';

const LAPTOP = 'chromium-laptop-1366x768';
const PAGE = { width: 1240, height: 1754 };
const PANELS = [
  { id: 'panel_1', x: 30, y: 30, w: 1180, h: 500 },
  { id: 'panel_2', x: 30, y: 560, w: 1180, h: 500 },
  { id: 'panel_3', x: 30, y: 1090, w: 1180, h: 500 },
];
const HERO = { x: 400, y: 80, w: 200, h: 400 };

// Playwright wants the first argument destructured; this hook reads none of it.
// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== LAPTOP, 'keys on the laptop window');
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** A PNG made here: white, with a coloured block in the middle. */
function blockPng(w, h, [r, g, b]) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const inside = x > w * 0.25 && x < w * 0.75 && y > h * 0.1 && y < h * 0.9;
      const at = y * stride + 1 + x * 3;
      raw[at] = inside ? r : 255;
      raw[at + 1] = inside ? g : 255;
      raw[at + 2] = inside ? b : 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(w, 0);
  header.writeUInt32BE(h, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** One .comic file: three panels, Robo with the poses standing, waving and jumping. */
function comicFile() {
  const colours = { standing: [200, 30, 30], waving: [30, 30, 200], jumping: [30, 160, 30] };
  const assets = {};
  const files = {};
  const poses = [];
  for (const [name, rgb] of Object.entries(colours)) {
    const png = blockPng(300, 600, rgb);
    const hash = createHash('sha256').update(png).digest('hex');
    assets[hash] = { hash, mime: 'image/png', width: 300, height: 600 };
    files[`images/${hash}.png`] = [new Uint8Array(png), { level: 0 }];
    poses.push({ name, hash });
  }
  const now = '2026-12-10T10:00:00.000Z';
  const comic = {
    format: 'comic-studio',
    version: 3,
    id: 'comic_speed_next',
    title: 'Speed next panel',
    createdAt: now,
    updatedAt: now,
    page: { ...PAGE },
    credits: [],
    characters: [{ id: 'char_robo', name: 'Robo', style: 'picture', parts: {}, colors: {}, poses }],
    assets,
    pages: [{
      id: 'page_speed_1',
      kind: 'story',
      layout: '3',
      titleBar: null,
      narration: '',
      dialogue: [],
      panels: PANELS.map((p) => ({ ...p })),
      objects: [{
        id: 'obj_robo_1',
        type: 'character',
        ...HERO,
        rotation: 0,
        flipX: false,
        flipY: false,
        locked: false,
        panelId: 'panel_1',
        characterId: 'char_robo',
        expression: 'standing',
      }],
    }],
  };
  files['comic.json'] = strToU8(JSON.stringify(comic));
  return Buffer.from(zipSync(files, { level: 0 }));
}

async function openComic(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: comicFile() });
  await expect(page.locator('.page-thumb')).toHaveCount(1, { timeout: 20000 });
  await page.waitForTimeout(500);
}

/** Tap Robo, as a child does: page units to screen through the canvas box. */
async function selectRobo(page) {
  const canvas = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const x = canvas.x + ((HERO.x + HERO.w / 2) / PAGE.width) * canvas.width;
  const y = canvas.y + ((HERO.y + HERO.h / 2) / PAGE.height) * canvas.height;
  await page.mouse.click(x, y);
  await expect(page.getByRole('toolbar', { name: 'Robo poses' })).toBeVisible();
}

/** Save to a file and read the comic back out of it (the dialogs must be closed). */
async function savedComic(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const zip = unzipSync(new Uint8Array(readFileSync(await download.path())));
  return JSON.parse(strFromU8(zip['comic.json']));
}

const heroes = (comic) => comic.pages[0].objects.filter((o) => o.type === 'character');


// ------------------------------------------------------------------ Polish P3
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
function drawnPng(page, which) {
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
async function pasteDrawn(page, which) {
  const bytes = await drawnPng(page, which);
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


// Item 13: the group is "⚡ Faster", its buttons show their keys, and it is there
// as soon as a picture lands (while the paste card is still up).
// Item 3: a visible "🧩 4 poses" door in the same group, opening the pose sheet.
// Fails on main: the heading is "➡️ Next panel", the buttons show no keys, the
// group hides while the paste card is up, and there is no 4-poses door outside My stuff.

test('polish P3: the Faster group shows its keys and a door to 4 poses', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openComic(page);
  await selectRobo(page);

  await expect(page.getByText('⚡ Faster', { exact: true })).toBeVisible();
  await expect(page.getByText('➡️ Next panel', { exact: true })).toHaveCount(0);
  const tools = page.getByRole('toolbar', { name: 'Robo next panel' });
  await expect(tools.getByRole('button', { name: /^➡️ Next panel\s*\]$/ })).toBeVisible();
  await expect(tools.getByRole('button', { name: /^🕘 Use again\s*U$/ })).toBeVisible();
  const door = tools.getByRole('button', { name: '🧩 4 poses' });
  await expect(door).toBeVisible();

  // The pose bar stays one button per pose (the protected e2e/mychars.spec.js counts them).
  const bar = page.getByRole('toolbar', { name: 'Robo poses' });
  await expect(bar.getByRole('button', { name: /4 poses/ })).toHaveCount(0);

  // The door opens the same step as My stuff's "🧩 4 poses at once", for Robo.
  await door.click();
  const sheet = page.locator('dialog.mychars-dialog[open]');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText('🧩 4 poses at once')).toBeVisible();
  await expect(sheet.locator('textarea')).toHaveValue(/Robo/);

  // The renamed buttons still work.
  await sheet.getByRole('button', { name: '✖️ Close' }).click();
  await selectRobo(page);
  await tools.getByRole('button', { name: /^➡️ Next panel/ }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo next panel');
  expect(errors).toEqual([]);
});

test('polish P3: the Faster group is there while the paste card is up', async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('comic-studio.install-note-seen', '1');
      localStorage.setItem('comic-studio.sample-note-seen', '1');
    } catch { /* no storage */ }
  });
  await openComic(page);
  await pasteDrawn(page, 'stick');
  await expect(page.getByRole('button', { name: '🎭 Keep for other comics' })).toBeVisible();
  await expect(page.getByText('⚡ Faster', { exact: true })).toBeVisible();
  const tools = page.getByRole('toolbar', { name: /next panel$/ });
  await expect(tools.getByRole('button', { name: /^➡️ Next panel/ })).toBeVisible();
});
