/**
 * Piece B3-ui: the "🕘 Use again" popover, opened with the u key.
 * Fails today: u does nothing and the popover does not exist.
 *
 * A .comic file made in the test holds a three-panel page, a picture already on
 * panel 2 (to select), and two kept pictures on the shelves: "Tree" (object,
 * newer) and "Hill" (background). Laptop project only (a key).
 */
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
const PIC = { x: 100, y: 700, w: 150, h: 150 };

// Playwright wants the first argument destructured; this hook reads none of it.
// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== LAPTOP, 'a key on the laptop window');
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

/** A PNG made here: one flat colour, w x h. */
function flatPng(w, h, [r, g, b]) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const at = y * stride + 1 + x * 3;
      raw[at] = r;
      raw[at + 1] = g;
      raw[at + 2] = b;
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

/**
 * @param {{ shelved: boolean }} options  false makes a comic with nothing kept
 * @returns {{ file: Buffer, treeHash: string }}
 */
function comicFile({ shelved }) {
  const files = {};
  const assets = {};
  const add = (png, w, h, extra = {}) => {
    const hash = createHash('sha256').update(png).digest('hex');
    assets[hash] = { hash, mime: 'image/png', width: w, height: h, ...extra };
    files[`images/${hash}.png`] = [new Uint8Array(png), { level: 0 }];
    return hash;
  };
  const plain = add(flatPng(60, 60, [10, 160, 10]), 60, 60);
  let treeHash = '';
  if (shelved) {
    treeHash = add(flatPng(200, 200, [200, 30, 30]), 200, 200, { shelf: 'object', label: 'Tree', shelvedAt: '2026-12-10T12:00:00.000Z' });
    add(flatPng(320, 240, [30, 30, 200]), 320, 240, { shelf: 'background', label: 'Hill', shelvedAt: '2026-12-10T09:00:00.000Z' });
  }
  const now = '2026-12-10T10:00:00.000Z';
  const comic = {
    format: 'comic-studio',
    version: 3,
    id: 'comic_speed_recent',
    title: 'Speed recent',
    createdAt: now,
    updatedAt: now,
    page: { ...PAGE },
    credits: [],
    characters: [],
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
        id: 'obj_plain_1',
        type: 'image',
        ...PIC,
        rotation: 0,
        flipX: false,
        flipY: false,
        locked: false,
        panelId: 'panel_2',
        assetHash: plain,
      }],
    }],
  };
  files['comic.json'] = strToU8(JSON.stringify(comic));
  return { file: Buffer.from(zipSync(files, { level: 0 })), treeHash };
}

async function openComic(page, buffer) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer });
  await expect(page.locator('.page-thumb')).toHaveCount(1, { timeout: 20000 });
  await page.waitForTimeout(500);
}

/** Tap the picture on panel 2, so panel 2 is where new things should go. */
async function selectPicture(page) {
  const canvas = await page.locator('#stage canvas.lower-canvas').boundingBox();
  await page.mouse.click(
    canvas.x + ((PIC.x + PIC.w / 2) / PAGE.width) * canvas.width,
    canvas.y + ((PIC.y + PIC.h / 2) / PAGE.height) * canvas.height,
  );
  await page.waitForTimeout(200);
}

async function savedComic(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const zip = unzipSync(new Uint8Array(readFileSync(await download.path())));
  return JSON.parse(strFromU8(zip['comic.json']));
}

test('u opens the tray only on a key press, and the first card lands in the selected panel', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { file, treeHash } = comicFile({ shelved: true });
  await openComic(page, file);
  await selectPicture(page);
  // Nothing of the tray is up yet: no open dialog with its title. (The words
  // are also on the sheet's own buttons, so the words alone prove nothing.)
  await expect(page.locator('dialog[open]', { hasText: '🕘 Use again' })).toHaveCount(0);

  await page.keyboard.press('u');
  const tray = page.locator('dialog', { hasText: '🕘 Use again' });
  await expect(tray).toBeVisible();
  const cards = tray.locator('.mychars-card');
  await expect(cards).toHaveCount(2);
  // Newest first: the Tree was kept after the Hill.
  await expect(cards.first()).toContainText('Tree');
  await cards.first().click();
  await expect(tray).toBeHidden();

  const comic = await savedComic(page);
  const added = comic.pages[0].objects.filter((o) => o.assetHash === treeHash);
  expect(added).toHaveLength(1);
  expect(added[0].panelId).toBe('panel_2');
  expect(comic.pages[0].objects).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('with nothing kept yet the tray says so', async ({ page }) => {
  const { file } = comicFile({ shelved: false });
  await openComic(page, file);
  await page.keyboard.press('u');
  await expect(page.getByText('Nothing yet. Paste a picture first! 📋')).toBeVisible();
});

/**
 * One tall panel with a small picture on it, and one wide background on the
 * shelf: "Use again" must cut the background to the panel's shape instead of
 * squashing 800 x 200 into 570 x 1100 (the format has no crop).
 */
function tallComicFile() {
  const files = {};
  const assets = {};
  const add = (png, w, h, extra = {}) => {
    const hash = createHash('sha256').update(png).digest('hex');
    assets[hash] = { hash, mime: 'image/png', width: w, height: h, ...extra };
    files[`images/${hash}.png`] = [new Uint8Array(png), { level: 0 }];
    return hash;
  };
  const plain = add(flatPng(60, 60, [10, 160, 10]), 60, 60);
  const skyHash = add(flatPng(800, 200, [40, 120, 220]), 800, 200, {
    shelf: 'background', label: 'Sky', shelvedAt: '2026-12-10T09:00:00.000Z',
  });
  const panel = { id: 'panel_tall', x: 30, y: 30, w: 570, h: 1100 };
  const now = '2026-12-10T10:00:00.000Z';
  const comic = {
    format: 'comic-studio',
    version: 3,
    id: 'comic_speed_recent_tall',
    title: 'Speed recent tall',
    createdAt: now,
    updatedAt: now,
    page: { ...PAGE },
    credits: [],
    characters: [],
    assets,
    pages: [{
      id: 'page_speed_tall',
      kind: 'story',
      layout: '1',
      titleBar: null,
      narration: '',
      dialogue: [],
      panels: [{ ...panel }],
      objects: [{
        id: 'obj_plain_tall',
        type: 'image',
        x: 100, y: 700, w: 150, h: 150,
        rotation: 0,
        flipX: false,
        flipY: false,
        locked: false,
        panelId: 'panel_tall',
        assetHash: plain,
      }],
    }],
  };
  files['comic.json'] = strToU8(JSON.stringify(comic));
  return { file: Buffer.from(zipSync(files, { level: 0 })), skyHash, plain, panel };
}

test('a background used again is cut to the panel, never stretched', async ({ page }) => {
  const { file, skyHash, plain, panel } = tallComicFile();
  await openComic(page, file);
  await selectPicture(page);

  await page.keyboard.press('u');
  const tray = page.locator('dialog', { hasText: '🕘 Use again' });
  await expect(tray.locator('.mychars-card', { hasText: 'Sky' })).toHaveCount(1);
  await tray.locator('.mychars-card', { hasText: 'Sky' }).click();
  await expect(tray).toBeHidden();

  const comic = await savedComic(page);
  const sky = comic.pages[0].objects.filter((o) => o.assetHash !== skyHash && o.assetHash !== plain
    && o.type === 'image');
  const placed = sky[sky.length - 1];
  expect(placed).toBeTruthy();
  // Exactly over the panel: the cut copy is drawn 1:1, not stretched into it.
  expect({ x: placed.x, y: placed.y, w: placed.w, h: placed.h })
    .toEqual({ x: panel.x, y: panel.y, w: panel.w, h: panel.h });
  // Its own picture has the panel's shape, not the 4:1 shape it was kept with.
  const cut = comic.assets[placed.assetHash];
  expect(cut).toBeTruthy();
  expect(cut.width / cut.height).toBeCloseTo(panel.w / panel.h, 1);
  // The picture on the shelf is untouched.
  expect(comic.assets[skyHash].width).toBe(800);
  expect(comic.assets[skyHash].height).toBe(200);
});
