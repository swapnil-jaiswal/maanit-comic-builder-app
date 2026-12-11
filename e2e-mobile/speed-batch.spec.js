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

test('dropping 3 pictures opens one tray; Use these adds all 3 in one undo step', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: emptyComicFile() });
  await expect(page.locator('#undo')).toBeDisabled();
  await page.waitForTimeout(500);

  // Drop three PNGs together on the middle of panel 1.
  const canvas = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const at = {
    x: canvas.x + (600 / PAGE.width) * canvas.width,
    y: canvas.y + (280 / PAGE.height) * canvas.height,
  };
  await page.evaluate(async ({ x, y }) => {
    const data = new DataTransfer();
    for (const [name, colour] of [['red.png', '#d02020'], ['blue.png', '#2020d0'], ['green.png', '#20a020']]) {
      const c = document.createElement('canvas');
      c.width = 300;
      c.height = 200;
      const g = c.getContext('2d');
      g.fillStyle = colour;
      g.fillRect(0, 0, 300, 200);
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      data.items.add(new File([blob], name, { type: 'image/png' }));
    }
    const target = document.elementFromPoint(x, y);
    target.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, at);

  // One tray with a row for each picture, not three separate cards.
  await expect(page.getByText('📥 3 pictures')).toBeVisible();
  await expect(page.getByRole('button', { name: '✖️ Leave this one out' })).toHaveCount(3);
  await expect(page.locator('#undo')).toBeDisabled();

  await page.getByRole('button', { name: '✅ Use these' }).click();
  await expect(page.getByText('📥 3 pictures')).toBeHidden();
  const added = await savedComic(page);
  expect(added.pages[0].objects).toHaveLength(3);
  expect(added.pages[0].objects.every((o) => o.type === 'image' || o.type === 'character')).toBe(true);

  // One Ctrl+Z takes all three away together.
  await page.keyboard.press('Control+z');
  const undone = await savedComic(page);
  expect(undone.pages[0].objects).toHaveLength(0);
  expect(errors).toEqual([]);
});

test('leaving one picture out of the tray adds only the other two', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: emptyComicFile() });
  await expect(page.locator('#undo')).toBeDisabled();
  await page.waitForTimeout(500);

  const canvas = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const at = {
    x: canvas.x + (600 / PAGE.width) * canvas.width,
    y: canvas.y + (280 / PAGE.height) * canvas.height,
  };
  await page.evaluate(async ({ x, y }) => {
    const data = new DataTransfer();
    for (const [name, colour] of [['one.png', '#d02020'], ['two.png', '#2020d0'], ['three.png', '#20a020']]) {
      const c = document.createElement('canvas');
      c.width = 300;
      c.height = 200;
      const g = c.getContext('2d');
      g.fillStyle = colour;
      g.fillRect(0, 0, 300, 200);
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      data.items.add(new File([blob], name, { type: 'image/png' }));
    }
    document.elementFromPoint(x, y).dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, at);

  await expect(page.getByText('📥 3 pictures')).toBeVisible();
  await page.getByRole('button', { name: '✖️ Leave this one out' }).first().click();
  await page.getByRole('button', { name: '✅ Use these' }).click();
  const saved = await savedComic(page);
  expect(saved.pages[0].objects).toHaveLength(2);
});

/**
 * A broken picture: a JPEG header and a frame header (so its size can be read
 * and the size checks pass) with no picture data at all, so the browser cannot
 * decode it.
 * @returns {number[]} the bytes
 */
function brokenJpeg() {
  const bytes = new Uint8Array(40);
  bytes.set([0xff, 0xd8]); // start of image
  bytes.set([0xff, 0xe0, 0x00, 0x10], 2); // APP0, 16 bytes with its length
  bytes.set([0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00], 6);
  bytes.set([0xff, 0xc0, 0x00, 0x11, 0x08], 20); // start of frame: 8-bit,
  bytes.set([0x00, 0xc8, 0x01, 0x2c], 25); // 200 high, 300 wide
  bytes.set([0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01], 29);
  return Array.from(bytes); // and then no picture data at all
}

test('one bad picture is named and left out; the two good ones still go in', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: emptyComicFile() });
  await expect(page.locator('#undo')).toBeDisabled();
  await page.waitForTimeout(500);

  const canvas = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const at = {
    x: canvas.x + (600 / PAGE.width) * canvas.width,
    y: canvas.y + (280 / PAGE.height) * canvas.height,
  };
  await page.evaluate(async ({ x, y, broken }) => {
    const data = new DataTransfer();
    const add = (name, blob) => data.items.add(new File([blob], name, { type: 'image/png' }));
    for (const [name, colour] of [['red.png', '#d02020'], ['blue.png', '#2020d0']]) {
      const c = document.createElement('canvas');
      c.width = 300;
      c.height = 200;
      const g = c.getContext('2d');
      g.fillStyle = colour;
      g.fillRect(0, 0, 300, 200);
      add(name, await new Promise((resolve) => c.toBlob(resolve, 'image/png')));
    }
    add('broken.png', new Blob([new Uint8Array(broken)], { type: 'image/png' }));
    const target = document.elementFromPoint(x, y);
    target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, { ...at, broken: brokenJpeg() });

  // Two rows, and one line that names the picture left out and why.
  await expect(page.getByText('📥 2 pictures')).toBeVisible();
  await expect(page.getByText(/^broken\.png: /)).toBeVisible();
  await page.waitForFunction(() => {
    const use = [...document.querySelectorAll('button')].find((b) => b.textContent === '✅ Use these');
    return use && !use.disabled;
  });

  await page.getByRole('button', { name: '✅ Use these' }).click();
  // The two good pictures are on the page, and the reason for the third is
  // still on the screen: a tray never closes away a line the child has not
  // read yet. It goes when the child says so.
  await expect(page.getByRole('button', { name: '✅ Use these' })).toBeDisabled();
  await expect(page.getByText(/^broken\.png: /)).toBeVisible();
  await page.getByRole('button', { name: '✖️ Close' }).click();
  await expect(page.getByText('📥 2 pictures')).toHaveCount(0);
  const added = await savedComic(page);
  expect(added.pages[0].objects).toHaveLength(2);
  expect(errors).toEqual([]);
});

test('closing the tray while Use these is working adds nothing', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: emptyComicFile() });
  await expect(page.locator('#undo')).toBeDisabled();
  await page.waitForTimeout(500);

  const canvas = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const at = {
    x: canvas.x + (600 / PAGE.width) * canvas.width,
    y: canvas.y + (280 / PAGE.height) * canvas.height,
  };
  await page.evaluate(async ({ x, y }) => {
    const data = new DataTransfer();
    for (const [name, colour] of [['red.png', '#d02020'], ['blue.png', '#2020d0'], ['green.png', '#20a020']]) {
      const c = document.createElement('canvas');
      c.width = 800;
      c.height = 600;
      const g = c.getContext('2d');
      g.fillStyle = colour;
      g.fillRect(0, 0, 800, 600);
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      data.items.add(new File([blob], name, { type: 'image/png' }));
    }
    document.elementFromPoint(x, y).dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, at);

  await expect(page.getByText('📥 3 pictures')).toBeVisible();
  await page.waitForFunction(() => {
    const use = [...document.querySelectorAll('button')].find((b) => b.textContent === '✅ Use these');
    return use && !use.disabled;
  });

  // Press Use these and Close in the same go: the tray shuts before the
  // pictures have finished being read, and that must add nothing.
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')];
    const use = buttons.find((b) => b.textContent === '✅ Use these');
    const close = buttons.find((b) => b.textContent === '✖️ Close');
    use.click();
    close.click();
  });
  await expect(page.getByRole('button', { name: '✅ Use these' })).toHaveCount(0);
  await page.waitForTimeout(1500);

  await expect(page.locator('#undo')).toBeDisabled();
  const saved = await savedComic(page);
  expect(saved.pages[0].objects).toHaveLength(0);
});

test('a background from the tray is kept in My stuff too, on the background shelf', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.locator('input[accept*=".comic"]').setInputFiles({ name: 'speed.comic', mimeType: 'application/zip', buffer: emptyComicFile() });
  await expect(page.locator('#undo')).toBeDisabled();
  await page.waitForTimeout(500);

  const canvas = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const at = {
    x: canvas.x + (600 / PAGE.width) * canvas.width,
    y: canvas.y + (280 / PAGE.height) * canvas.height,
  };
  // Busy, landscape pictures: the guess calls those backgrounds. The two are
  // drawn differently, so they are two pictures and not one stored twice.
  await page.evaluate(async ({ x, y }) => {
    const data = new DataTransfer();
    for (const [seed, name] of [[0, 'scene1.png'], [7, 'scene2.png']]) {
      const c = document.createElement('canvas');
      c.width = 300;
      c.height = 200;
      const g = c.getContext('2d');
      for (let i = 0; i < 120; i += 1) {
        g.fillStyle = `hsl(${(i * 37 + seed * 61) % 360} 80% 50%)`;
        g.fillRect((i * 53 + seed * 11) % 290, (i * 71 + seed * 13) % 190, 12, 9);
      }
      const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/png'));
      data.items.add(new File([blob], name, { type: 'image/png' }));
    }
    document.elementFromPoint(x, y).dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: x, clientY: y }));
  }, at);

  await expect(page.getByText('📥 2 pictures')).toBeVisible();
  await page.waitForFunction(() => {
    const use = [...document.querySelectorAll('button')].find((b) => b.textContent === '✅ Use these');
    return use && !use.disabled;
  });
  await page.getByRole('button', { name: '✅ Use these' }).click();
  await expect(page.getByText('📥 2 pictures')).toBeHidden();

  const saved = await savedComic(page);
  expect(saved.pages[0].objects).toHaveLength(2);
  const shelved = Object.values(saved.assets).filter((one) => one.shelf === 'background');
  expect(shelved).toHaveLength(2);
  for (const one of shelved) {
    expect(one.label).toBe('Background');
    expect(typeof one.addedAt).toBe('string');
    expect(typeof one.shelvedAt).toBe('string');
  }
  for (const object of saved.pages[0].objects) expect(shelved.map((one) => one.hash)).toContain(object.assetHash);
});
