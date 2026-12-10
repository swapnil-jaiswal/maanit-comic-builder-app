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
function comicFile() {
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
    characters: [{ id: 'char_robo', name: 'Robo', style: 'picture', parts: {}, colors: {}, poses: [{ name: 'Hello', hash }] }],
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

test('a pasted 2x2 sheet becomes 4 poses in one step, and one undo takes them back', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: comicFile() });
  await expect(page.locator('#undo')).toBeDisabled();
  await page.waitForTimeout(500);

  await page.locator('#tools button[data-tool="mychars"]').click();
  const dialog = page.locator('dialog.mychars-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('#mychars-tab-characters').click();
  const card = dialog.locator('.mychars-card', { hasText: 'Robo' });
  await card.getByRole('button', { name: '🧩 4 poses at once' }).click();
  await expect(dialog.getByText('Copy the words, paste them in ChatGPT, then Ctrl+V the picture here.')).toBeVisible();

  // The sheet: 400 x 400, a coloured oval in each quarter on plain white.
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 400;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 400, 400);
    const colours = ['#ff0000', '#00aa00', '#0000ff', '#ff8800'];
    colours.forEach((colour, i) => {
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

  // Four little pictures to look at, then one button to keep them.
  await expect.poll(() => dialog.locator('img, canvas').count(), { timeout: 20000 }).toBeGreaterThanOrEqual(4);
  const save = dialog.getByRole('button', { name: '✅ Save 4 poses' });
  await expect(save).toBeEnabled({ timeout: 20000 });
  await expect(dialog.getByRole('button', { name: '❌ Not this one' })).toBeVisible();
  await save.click();

  const closeButton = dialog.getByRole('button', { name: '✖️ Close' });
  if (await closeButton.isVisible()) await closeButton.click();
  await expect(dialog).toHaveCount(0);

  const after = await savedComic(page);
  expect(after.characters.find((c) => c.name === 'Robo').poses).toHaveLength(5);

  await page.keyboard.press('Control+z');
  const undone = await savedComic(page);
  expect(undone.characters.find((c) => c.name === 'Robo').poses).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('one hero pasted instead of a sheet is refused, and nothing is added', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: comicFile() });
  await page.waitForTimeout(500);

  await page.locator('#tools button[data-tool="mychars"]').click();
  const dialog = page.locator('dialog.mychars-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('#mychars-tab-characters').click();
  await dialog.locator('.mychars-card', { hasText: 'Robo' }).getByRole('button', { name: '🧩 4 poses at once' }).click();
  await expect(dialog.getByText('Copy the words, paste them in ChatGPT, then Ctrl+V the picture here.')).toBeVisible();

  // Not a sheet: one subject standing across the middle of the picture.
  await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 400;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 400, 400);
    g.fillStyle = '#3366cc';
    g.fillRect(120, 40, 160, 320);
    const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
    const data = new DataTransfer();
    data.items.add(new File([blob], 'hero.png', { type: 'image/png' }));
    const open = [...document.querySelectorAll('dialog[open]')].pop();
    open.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });

  await expect(dialog.getByText("That doesn't look like 4 poses in a grid. Ask ChatGPT again with the words above."))
    .toBeVisible({ timeout: 20000 });
  // Nothing to save, and the character is left as it was.
  await expect(dialog.getByRole('button', { name: /✅ Save \d+ pose/ })).toBeDisabled();
  const closeButton = dialog.getByRole('button', { name: '✖️ Close' });
  await closeButton.click();
  await expect(dialog).toHaveCount(0);
  const after = await savedComic(page);
  expect(after.characters.find((c) => c.name === 'Robo').poses).toHaveLength(1);
  expect(errors).toEqual([]);
});
