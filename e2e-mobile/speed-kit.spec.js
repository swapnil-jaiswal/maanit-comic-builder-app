/**
 * Piece C2-ui: "📖 4-page adventure" in the storyboard dialog.
 * Fails today: the storyboard dialog has no such button.
 *
 * A .comic file made in the test has one page, one picture character (Robo)
 * and one kept background (Hill). The child picks the hero and the place, and
 * "✅ Make my 4 pages" adds 4 pages after the current one: 1, 3, 3 and 2
 * panels, the place in every panel, Robo in the first panel of each page, no
 * words, one undo. Laptop project only.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';

const LAPTOP_PROJECT = 'chromium-laptop-1366x768';
const PAGE = { width: 1240, height: 1754 };
/** The one panel of the test comic, when it has a background already drawn in it. */
const PANEL = { x: 60, y: 60, w: 1120, h: 1634 };
const PANEL_COUNTS = [1, 3, 3, 2];

test.beforeEach(async ({ page }, testInfo) => {
  // Choosing a hero and a place is a click with a mouse on a laptop window; the
  // phone projects never run laptop-same.spec.js, so the whole file is the
  // laptop's.
  test.skip(testInfo.project.name !== LAPTOP_PROJECT, `the laptop window only (${testInfo.project.name})`);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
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
 * The test comic: one page, and the pictures this test needs.
 * @param {{ shelfBackground?: boolean, drawnBackground?: boolean, hero?: boolean }} [options]
 *   shelfBackground: a background on the shelf (what My stuff keeps);
 *   drawnBackground: a background already painted over the page's one panel,
 *   with nothing on the shelf (what a paste made before the shelf rule);
 *   hero: false leaves the comic with no character at all.
 * @returns {{ file: Buffer, hillHash: string, pageHash: string }}
 */
function comicFile({ shelfBackground = true, drawnBackground = false, hero = true } = {}) {
  const files = {};
  const assets = {};
  const add = (png, w, h, extra = {}) => {
    const hash = createHash('sha256').update(png).digest('hex');
    assets[hash] = { hash, mime: 'image/png', width: w, height: h, ...extra };
    files[`images/${hash}.png`] = [new Uint8Array(png), { level: 0 }];
    return hash;
  };
  const heroHash = hero ? add(flatPng(300, 600, [200, 30, 30]), 300, 600) : '';
  const hillHash = shelfBackground
    ? add(flatPng(320, 240, [30, 30, 200]), 320, 240, {
      shelf: 'background', label: 'Hill', shelvedAt: '2026-12-10T09:00:00.000Z',
    })
    : '';
  const pageHash = drawnBackground ? add(flatPng(320, 240, [30, 160, 30]), 320, 240) : '';
  const panel = { id: 'panel_speed_1', ...PANEL };
  const objects = pageHash
    ? [{
      id: 'obj_drawn_bg',
      type: 'image',
      assetHash: pageHash,
      ...PANEL,
      rotation: 0,
      flipX: false,
      flipY: false,
      locked: false,
      panelId: panel.id,
    }]
    : [];
  const now = '2026-12-10T10:00:00.000Z';
  const comic = {
    format: 'comic-studio',
    version: 3,
    id: 'comic_speed_kit',
    title: 'Speed kit',
    createdAt: now,
    updatedAt: now,
    page: { ...PAGE },
    credits: [],
    characters: hero ? [{
      id: 'char_robo', name: 'Robo', style: 'picture', parts: {}, colors: {}, poses: [{ name: 'standing', hash: heroHash }],
    }] : [],
    assets,
    pages: [{
      id: 'page_speed_1', kind: 'story', layout: '1', titleBar: null, narration: '', dialogue: [],
      panels: drawnBackground ? [panel] : [],
      objects,
    }],
  };
  files['comic.json'] = strToU8(JSON.stringify(comic));
  return { file: Buffer.from(zipSync(files, { level: 0 })), hillHash, pageHash };
}

async function savedComic(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const zip = unzipSync(new Uint8Array(readFileSync(await download.path())));
  return JSON.parse(strFromU8(zip['comic.json']));
}

/** Open the app on a test comic and show the kit's two pick rows. */
async function openKit(page, file) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: file });
  await expect(page.locator('.page-thumb')).toHaveCount(1, { timeout: 20000 });
  await page.waitForTimeout(500);
  await page.locator('#tools button[data-tool="storyboard"]').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '📖 4-page adventure' }).click();
  return dialog;
}

test('4-page adventure: pick a hero and a place, get 4 pages in one undo step', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { file, hillHash } = comicFile();
  const dialog = await openKit(page, file);

  // The two picks, by the words the plan gives them; the choices are named by what they are.
  await expect(dialog.getByText('🦸 Pick your hero')).toBeVisible();
  await expect(dialog.getByText('🏞️ Pick a place')).toBeVisible();
  await dialog.getByRole('button', { name: /Robo/ }).first().click();
  await dialog.getByRole('button', { name: /Hill/ }).first().click();
  await dialog.getByRole('button', { name: '✅ Make my 4 pages' }).click();

  await expect(page.locator('.page-thumb')).toHaveCount(5);
  const made = await savedComic(page);
  const added = made.pages.slice(1);
  expect(added).toHaveLength(4);
  // The place is in the comic. Each panel's picture is a new picture made FROM
  // it: the kit cuts the place to the panel's shape before it stores it (the
  // format has no crop), so a panel holds one picture of its own rather than
  // Hill's own hash.
  expect(made.assets[hillHash]).toBeTruthy();
  added.forEach((p, i) => {
    const backgrounds = p.objects.filter((o) => o.type === 'image');
    expect(backgrounds).toHaveLength(PANEL_COUNTS[i]);
    for (const background of backgrounds) {
      expect(background.panelId).toBeTruthy();
      expect(made.assets[background.assetHash]).toBeTruthy();
    }
    // One hero per panel since the polish round (Fable item 1: the hero stands
    // in every panel, mirrored in the second).
    expect(p.objects.filter((o) => o.type === 'character' && o.characterId === 'char_robo')).toHaveLength(PANEL_COUNTS[i]);
    expect(p.objects.some((o) => (o.type === 'caption' || o.type === 'bubble') && o.text)).toBe(false);
  });

  await page.keyboard.press('Control+z');
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a double press makes 4 pages, not 8, and one Undo takes them away', async ({ page }) => {
  const { file } = comicFile();
  const dialog = await openKit(page, file);
  await dialog.getByRole('button', { name: /Robo/ }).first().click();
  await dialog.getByRole('button', { name: /Hill/ }).first().click();

  // Two presses in the same moment: the button is already off for the second,
  // so there is one '4-page adventure' step and not two.
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('button')]
      .find((one) => one.textContent === '✅ Make my 4 pages');
    if (!button) throw new Error('the Make button is not on the page');
    button.click();
    button.click();
  });

  await expect(page.locator('.page-thumb')).toHaveCount(5);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.page-thumb')).toHaveCount(1);
});

test('a background already in the comic can be the place', async ({ page }) => {
  const { file, pageHash } = comicFile({ shelfBackground: false, drawnBackground: true });
  const dialog = await openKit(page, file);

  // It was never kept in 🧺 My stuff: it is only on the page, and it is still a place.
  await expect(dialog.getByText('🏞️ Pick a place')).toBeVisible();
  await dialog.getByRole('button', { name: 'In this comic' }).click();
  await dialog.getByRole('button', { name: /Robo/ }).first().click();
  await dialog.getByRole('button', { name: '✅ Make my 4 pages' }).click();

  await expect(page.locator('.page-thumb')).toHaveCount(5);
  const made = await savedComic(page);
  expect(made.assets[pageHash]).toBeTruthy();
  made.pages.slice(1).forEach((p, i) => {
    expect(p.objects.filter((o) => o.type === 'image')).toHaveLength(PANEL_COUNTS[i]);
    // One hero per panel: the same rule as the first test (Fable item 1).
    expect(p.objects.filter((o) => o.type === 'character' && o.characterId === 'char_robo')).toHaveLength(PANEL_COUNTS[i]);
  });
});

test('an empty row says what to do first', async ({ page }) => {
  const { file } = comicFile({ hero: false, shelfBackground: false });
  const dialog = await openKit(page, file);
  await expect(dialog.getByText('Make a character with 🧺 My stuff first.')).toBeVisible();
  await expect(dialog.getByText('Paste or drop a background picture first.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: '✅ Make my 4 pages' })).toBeDisabled();
});
