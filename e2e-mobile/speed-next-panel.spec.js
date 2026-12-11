/**
 * Piece B1-ui: "➡️ Next panel" on the pose bar, the ] key, and the digit keys.
 * Fails today: the pose bar has no such button, ] does nothing, digits do nothing.
 *
 * The comic is made in the test (a three-panel page with one picture character
 * who has three poses) and opened as a .comic file, so the start is the same
 * every time. Laptop project only: the keys are a laptop's.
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

test('] copies Robo into the next panels, then asks before adding a page', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openComic(page);
  await selectRobo(page);

  await page.keyboard.press(']');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo next panel');
  await page.keyboard.press(']');
  expect(heroes(await savedComic(page))).toHaveLength(3);

  const saved = heroes(await savedComic(page));
  expect(saved.map((o) => o.panelId)).toEqual(['panel_1', 'panel_2', 'panel_3']);
  for (const [i, o] of saved.entries()) {
    expect(o.h).toBe(HERO.h);
    expect(o.w).toBe(HERO.w);
    expect(o.expression).toBe('standing');
    // Same left offset and the same distance from the panel's floor in every panel.
    expect(o.x).toBe(HERO.x);
    expect(o.y).toBe(PANELS[i].y + (HERO.y - PANELS[0].y));
  }

  // The last panel: ] asks, and never adds a page by itself.
  await page.keyboard.press(']');
  await expect(page.getByText('📄 Add a page?')).toBeVisible();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await page.getByRole('button', { name: '✖️ No' }).click();
  await expect(page.getByText('📄 Add a page?')).toBeHidden();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  // Esc answers No too, and leaves the hero selected (the stage's own Escape
  // would drop it, so the ask is answered first).
  await page.keyboard.press(']');
  await expect(page.getByText('📄 Add a page?')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('📄 Add a page?')).toBeHidden();
  await expect(page.getByRole('toolbar', { name: 'Robo poses' })).toBeVisible();
  await expect(page.locator('.page-thumb')).toHaveCount(1);

  // ✔️ Yes adds the page AND the hero in its first panel, in one step, and the
  // copy is the selected one: one Ctrl+Z takes the page and the copy away.
  await page.keyboard.press(']');
  await page.getByRole('button', { name: '✔️ Yes' }).click();
  await expect(page.getByText('📄 Add a page?')).toBeHidden();
  await expect(page.locator('.page-thumb')).toHaveCount(2);
  const afterYes = await savedComic(page);
  expect(afterYes.pages).toHaveLength(2);
  const onNewPage = afterYes.pages[1].objects.filter((o) => o.type === 'character');
  expect(onNewPage).toHaveLength(1);
  expect(onNewPage[0].w).toBe(HERO.w);
  expect(onNewPage[0].h).toBe(HERO.h);
  expect(onNewPage[0].expression).toBe('standing');

  await page.locator('#undo').click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('the Next panel button works, and a digit key picks that pose', async ({ page }) => {
  await openComic(page);
  await selectRobo(page);
  // The two new buttons are in their own docked bar, not in the "Robo poses"
  // toolbar: the protected e2e/mychars.spec.js:245 counts exactly one button
  // per pose there.
  const tools = page.getByRole('toolbar', { name: 'Robo next panel' });
  const bar = page.getByRole('toolbar', { name: 'Robo poses' });

  await tools.getByRole('button', { name: /^➡️ Next panel/ }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo next panel');
  expect(heroes(await savedComic(page)).map((o) => o.panelId)).toEqual(['panel_1', 'panel_2']);

  // The copy in panel 2 is the one selected now: 2 is its second pose, 3 its third.
  await page.keyboard.press('2');
  await expect(bar.getByRole('button', { name: 'waving' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('3');
  await expect(bar.getByRole('button', { name: 'jumping' })).toHaveAttribute('aria-pressed', 'true');
  const after = heroes(await savedComic(page));
  expect(after.map((o) => o.expression)).toEqual(['standing', 'jumping']);
});
