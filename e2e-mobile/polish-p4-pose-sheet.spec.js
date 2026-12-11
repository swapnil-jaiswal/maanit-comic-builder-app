/* eslint-disable no-unused-vars -- polish spec: helpers copied whole from the speed-* spec it is based on */
/* global document, DataTransfer, ClipboardEvent */
/**
 * Piece B2-ui: "🧩 4 poses at once". Paste a 2x2 sheet, see 4 previews, save them.
 * Fails today: the character card has no such button and there is no sheet step.
 *
 * Robo starts with one pose named "Hello", a name no sheet pose uses, so all
 * four sheet poses are new and the character ends with 5. The 2x2 sheet is
 * drawn in the page (white, four coloured ovals) and pasted with Ctrl+V into
 * the open dialog, as ChatGPT's picture would be.
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';

const LAPTOP = 'chromium-laptop-1366x768';
const PAGE = { width: 1240, height: 1754 };

// Playwright wants the first argument destructured; this hook reads none of it.
// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== LAPTOP, 'laptop window');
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

/** A 300 x 600 PNG: white with a dark block in the middle. */
function blockPng() {
  const w = 300;
  const h = 600;
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h, 255);
  for (let y = 0; y < h; y += 1) {
    raw[y * stride] = 0;
    for (let x = 75; x < 225; x += 1) {
      if (y < 60 || y > 540) continue;
      const at = y * stride + 1 + x * 3;
      raw[at] = 40;
      raw[at + 1] = 40;
      raw[at + 2] = 160;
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

/** A .comic file with one page and Robo, who has the single pose "Hello". */
function comicFile(poseNames = ['standing']) {
  const png = blockPng();
  const hash = createHash('sha256').update(png).digest('hex');
  const now = '2026-12-10T10:00:00.000Z';
  const comic = {
    format: 'comic-studio',
    version: 3,
    id: 'comic_speed_sheet',
    title: 'Speed pose sheet',
    createdAt: now,
    updatedAt: now,
    page: { ...PAGE },
    credits: [],
    characters: [{ id: 'char_robo', name: 'Robo', style: 'picture', parts: {}, colors: {}, poses: poseNames.map((name) => ({ name, hash })) }],
    assets: { [hash]: { hash, mime: 'image/png', width: 300, height: 600 } },
    pages: [{
      id: 'page_speed_1', kind: 'story', layout: '1', titleBar: null, narration: '', dialogue: [], panels: [], objects: [],
    }],
  };
  return Buffer.from(zipSync({
    'comic.json': strToU8(JSON.stringify(comic)),
    [`images/${hash}.png`]: [new Uint8Array(png), { level: 0 }],
  }, { level: 0 }));
}

async function savedComic(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const zip = unzipSync(new Uint8Array(readFileSync(await download.path())));
  return JSON.parse(strFromU8(zip['comic.json']));
}


// ------------------------------------------------------------------ Polish P4
// Robo's one pose here is "standing" (changed from the B2 spec's "Hello").
// Item 11: the words ask for new poses only, and no red "already a pose" line.
// Item 6: all four tiles, their names and "✅ Save 4 poses" fit the 1366x768
// window with no scrolling.
// Fails on main: the words ask for standing, the red line shows, tile 4 is cut.

async function openSheet(page, poseNames) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: comicFile(poseNames) });
  await page.waitForTimeout(500);
  await page.locator('#tools button[data-tool="mychars"]').click();
  const dialog = page.locator('dialog.mychars-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('#mychars-tab-characters').click();
  await dialog.locator('.mychars-card', { hasText: 'Robo' }).getByRole('button', { name: '🧩 4 poses at once' }).click();
  return page.locator('dialog.mychars-dialog[open]').last();
}

async function pasteSheet(page) {
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 400;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 400, 400);
    ['#ff0000', '#00aa00', '#0000ff', '#ff8800'].forEach((colour, i) => {
      g.fillStyle = colour;
      g.beginPath();
      g.ellipse((i % 2) * 200 + 100, Math.floor(i / 2) * 200 + 100, 50, 70, 0, 0, Math.PI * 2);
      g.fill();
    });
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
    const data = new DataTransfer();
    data.items.add(new File([blob], 'sheet.png', { type: 'image/png' }));
    const open = [...document.querySelectorAll('dialog[open]')].pop();
    open.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
}

test('polish P4: the words ask only for new poses, and nothing red argues with them', async ({ page }) => {
  const dialog = await openSheet(page);
  const words = await dialog.locator('textarea').inputValue();
  expect(words).not.toMatch(/standing/i);
  expect(words).toMatch(/waving/);
  await pasteSheet(page);
  await expect(dialog.getByRole('button', { name: '✅ Save 4 poses' })).toBeVisible({ timeout: 20000 });
  await expect(dialog.getByText(/already a pose/)).toHaveCount(0);
  await expect(dialog.locator('.mychars-name', { hasText: /^Standing$/i })).toHaveCount(0);
});

test('polish P4: all four tiles and the save button fit the laptop window', async ({ page }) => {
  const dialog = await openSheet(page);
  await pasteSheet(page);
  const save = dialog.getByRole('button', { name: /✅ Save \d+ poses?/ });
  await expect(save).toBeVisible({ timeout: 20000 });
  const view = page.viewportSize();
  const cards = dialog.locator('.mychars-card');
  await expect(cards).toHaveCount(4);
  const boxes = [];
  for (let i = 0; i < 4; i += 1) {
    const box = await cards.nth(i).boundingBox();
    boxes.push({ tile: i + 1, top: Math.round(box.y), bottom: Math.round(box.y + box.height) });
    expect(box.y + box.height, `tile ${i + 1} ends inside the window`).toBeLessThanOrEqual(view.height);
    expect(box.y + box.height).toBeLessThanOrEqual(768);
    const name = await cards.nth(i).locator('.mychars-name').boundingBox();
    expect(name.y + name.height).toBeLessThanOrEqual(view.height);
  }
  // The four tiles' real boxes, for the record (bottom <= 768 on 1366x768).
  console.log('tile boxes', JSON.stringify(boxes));
  const s = await save.boundingBox();
  expect(s.y + s.height).toBeLessThanOrEqual(view.height);
  // Nothing in the dialog needs a scroll.
  const scrolls = await dialog.evaluate((el) => [el, ...el.querySelectorAll('*')]
    .some((n) => n.scrollHeight > n.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(n).overflowY)));
  expect(scrolls).toBe(false);
});

test('polish P4: a character with eight poses is asked for exactly its two new ones', async ({ page }) => {
  // Eight of the ten sheet poses (F1 added "seen from the side" and "from behind"),
  // so exactly two are still new.
  const six = ['standing', 'waving', 'running', 'jumping', 'sitting', 'pointing', 'surprised', 'laughing'];
  const dialog = await openSheet(page, six);
  const words = await dialog.locator('textarea').inputValue();
  expect(words).toMatch(/first 2 cells/);
  expect(words).toMatch(/Leave the other 2 cells plain white and empty/);
  for (const name of six) expect(words).not.toContain(name);
  await pasteSheet(page);
  await expect(dialog.getByRole('button', { name: '✅ Save 2 poses' })).toBeVisible({ timeout: 20000 });
  const cards = dialog.locator('.mychars-card');
  await expect(cards).toHaveCount(2);
  await expect(dialog.getByText(/pose 3|pose 4/)).toHaveCount(0);
});
