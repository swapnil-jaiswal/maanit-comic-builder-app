/**
 * The phone reader (page shapes piece 11, plan v2 section 7).
 *
 * Publish the Wide fixture in the app, unzip it into a temp folder, and read it
 * from `file://` in a 390x844 phone with a real touch screen. On a phone held
 * upright the reader shows one picture at a time: the crop box must hold the
 * red picture first, then green, then blue (the rightmost of the three), Back
 * must cross a page backwards, the Whole page button must show everything, a
 * sideways swipe must turn the picture, and turning the phone sideways must
 * show the whole page — the same page. Nothing may be fetched from the network.
 *
 * The colours are read from a screenshot of the crop box, decoded here (there
 * is no image library, and none may be added).
 *
 * Since design review 13 the bar is one row: the counter above, Back on the
 * left, the filled yellow Next on the right and Whole page a smaller link
 * below it, as in the reader in the app; and a tap on the right half of the
 * picture goes on while the left half goes back.
 */
import { test, expect } from '@playwright/test';
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { inflateSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readerHtml } from '../src/packages/publish/reader.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, '..', 'test', 'fixtures', 'wide-3page.comic');
const WIDE = { width: 1760, height: 990 };

/**
 * The smallest PNG reader that does the job: 8-bit, no interlacing, which is
 * what a browser screenshot is.
 * @param {Buffer} buffer
 * @returns {{ width: number, height: number, channels: number, data: Buffer }}
 */
function decodePng(buffer) {
  let at = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = 0;
  /** @type {Buffer[]} */
  const chunks = [];
  while (at < buffer.length) {
    const length = buffer.readUInt32BE(at);
    const kind = buffer.toString('latin1', at + 4, at + 8);
    const body = buffer.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      type = body[9];
    } else if (kind === 'IDAT') {
      chunks.push(body);
    } else if (kind === 'IEND') break;
    at += 12 + length;
  }
  const channels = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (depth !== 8 || channels === 0) throw new Error(`unexpected PNG (depth ${depth}, colour type ${type})`);
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const data = Buffer.alloc(height * stride);
  let previous = Buffer.alloc(stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    const line = raw.subarray(pos, pos + stride);
    pos += stride;
    const row = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? row[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      let value = line[i];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += Math.floor((left + up) / 2);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      row[i] = value & 0xff;
    }
    row.copy(data, y * stride);
    previous = row;
  }
  return { width, height, channels, data };
}

/** The pixel at a fraction of the picture. */
function pixelAt(png, fx, fy) {
  const x = Math.min(Math.max(Math.round(fx * (png.width - 1)), 0), png.width - 1);
  const y = Math.min(Math.max(Math.round(fy * (png.height - 1)), 0), png.height - 1);
  const o = (y * png.width + x) * png.channels;
  return [png.data[o], png.data[o + 1], png.data[o + 2]];
}

/** Is this pixel dark (the black outline of the art, or a panel border)? */
function isDark(pixel) {
  return Math.max(pixel[0], pixel[1], pixel[2]) < 120;
}

/** The three pictures' colours, in reading order: the fixture's sticker tints. */
const PANEL_COLOURS = [[229, 57, 53], [67, 160, 71], [30, 136, 229]];

/**
 * How much of the crop is the drawn picture, in one colour. The fixture's three
 * stickers are recolourable blocky stars (blocky-basic/star), so each `tint` is
 * really the colour of the pixels: the crop that shows the red star is red, and
 * the other two colours are all but absent from it.
 * @param {{ width: number, height: number, channels: number, data: Buffer }} png
 * @param {number[]} colour
 * @returns {number}
 */
function colourShare(png, colour) {
  let hits = 0;
  const total = png.width * png.height;
  for (let i = 0; i < total; i++) {
    const o = i * png.channels;
    const pixel = [png.data[o], png.data[o + 1], png.data[o + 2]];
    if (Math.hypot(pixel[0] - colour[0], pixel[1] - colour[1], pixel[2] - colour[2]) <= 60) {
      hits++;
    }
  }
  return hits / total;
}

/** Screenshot the crop box and decode it. */
async function cropPicture(page) {
  return decodePng(Buffer.from(await page.locator('#reader-crop').screenshot()));
}

/** The box's width divided by its height. */
async function cropAspect(page) {
  const box = await page.locator('#reader-crop').boundingBox();
  return box.width / box.height;
}

/**
 * Which part of the page is in the crop box right now, as fractions: worked out
 * from where the picture actually sits behind the box, so it says both what the
 * reader put in the box and that the box is as big as that stop should be.
 */
async function shownRegion(page) {
  const picture = await page.locator('#reader-page').boundingBox();
  const box = await page.locator('#reader-crop').boundingBox();
  return {
    x: (box.x - picture.x) / picture.width,
    y: (box.y - picture.y) / picture.height,
    w: box.width / picture.width,
    h: box.height / picture.height,
  };
}

/** The crop box holds this stop, to within a pixel or two. */
function expectRegion(region, stop) {
  expect(region.x).toBeCloseTo(stop.x, 2);
  expect(region.y).toBeCloseTo(stop.y, 2);
  expect(region.w).toBeCloseTo(stop.w, 2);
  expect(region.h).toBeCloseTo(stop.h, 2);
}

/** A real one-finger swipe on the touch screen, through the browser's own input. */
async function swipe(page, fromX, toX, y) {
  const cdp = await page.context().newCDPSession(page);
  const point = (x) => [{ x, y, id: 1, radiusX: 6, radiusY: 6, force: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(fromX) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point((fromX + toX) / 2) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(toX) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
  await page.waitForTimeout(150);
}

test('the phone reader shows one picture at a time, and a swipe turns it', async ({ page, browser }) => {
  test.setTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // 1. Open the Wide fixture in the app and publish it.
  await page.goto('./');
  await page.locator('input[accept*=".comic"]').setInputFiles(FIXTURE);
  await expect(page.locator('.page-thumb')).toHaveCount(3, { timeout: 30000 });
  await page.locator('#tools button[data-tool="publish"]').click();
  await expect(page.getByText('Anyone can view this')).toBeVisible();
  await page.locator('.publish-dialog').getByLabel(/Comic name/i).fill('Wide test');
  await page.locator('.publish-dialog').getByLabel(/nickname/i).fill('MJ');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Make the zip/ }).click(),
  ]);

  // 2. Unpack the zip into a temp folder, ready to be opened as a file.
  const root = mkdtempSync(join(tmpdir(), 'reader-phone-'));
  for (const [name, bytes] of Object.entries(unzipSync(new Uint8Array(readFileSync(await download.path()))))) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(bytes));
  }
  const slug = findSlug(root);
  const publication = JSON.parse(readFileSync(join(root, slug, 'publication.json'), 'utf8'));
  const readerUrl = pathToFileURL(join(root, slug, 'index.html')).href;
  const stops = publication.stops;
  expect(stops[1]).toHaveLength(3);

  // 3. Read it on a phone, held upright, with a touch screen.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const reader = await phone.newPage();
  const wanted = [];
  reader.on('request', (r) => wanted.push(r.url()));
  reader.on('pageerror', (e) => errors.push(e.message));
  await reader.goto(readerUrl);
  await expect(reader.locator('#reader-count')).toHaveText('Page 1 · the title');

  // Page 1 is a splash page with a title: the title, then the whole page.
  await reader.getByRole('button', { name: /Next/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 1 · picture 1 of 1');
  await reader.getByRole('button', { name: /Next/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 2 · picture 1 of 3');

  // The first picture of the page comes first: the crop box holds exactly that
  // stop, and the picture is really drawn in it — the red one, not the green
  // or blue one two panels along.
  let region = await shownRegion(reader);
  expectRegion(region, stops[1][0]);
  let picture = await cropPicture(reader);
  expect(colourShare(picture, PANEL_COLOURS[0])).toBeGreaterThan(0.03);
  expect(colourShare(picture, PANEL_COLOURS[1])).toBeLessThan(0.02);
  // The crop starts on the picture's own dark border, not in the page margin.
  expect(isDark(pixelAt(picture, 0.004, 0.5))).toBe(true);

  await reader.getByRole('button', { name: /Next/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 2 · picture 2 of 3');
  region = await shownRegion(reader);
  expectRegion(region, stops[1][1]);
  picture = await cropPicture(reader);
  expect(isDark(pixelAt(picture, 0.004, 0.5))).toBe(true);
  expect(colourShare(picture, PANEL_COLOURS[1])).toBeGreaterThan(0.03);
  expect(colourShare(picture, PANEL_COLOURS[0])).toBeLessThan(0.02);

  await reader.getByRole('button', { name: /Next/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 2 · picture 3 of 3');
  region = await shownRegion(reader);
  expectRegion(region, stops[1][2]);
  // The rightmost picture of the page: it starts past the middle of the page.
  expect(region.x).toBeGreaterThan(0.6);
  picture = await cropPicture(reader);
  expect(isDark(pixelAt(picture, 0.004, 0.5))).toBe(true);
  expect(colourShare(picture, PANEL_COLOURS[2])).toBeGreaterThan(0.03);
  expect(colourShare(picture, PANEL_COLOURS[1])).toBeLessThan(0.02);

  // Next from the last picture of page 2 goes across to page 3's first picture.
  await reader.getByRole('button', { name: /Next/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · picture 1 of 4');

  // Back from page 3's first stop lands on page 2's last stop (the rightmost).
  await reader.getByRole('button', { name: /Back/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 2 · picture 3 of 3');
  region = await shownRegion(reader);
  expectRegion(region, stops[1][2]);

  // A real sideways swipe goes on to the next picture — exactly one stop, so
  // the same finger is never counted as a swipe and a tap as well.
  await swipe(reader, 320, 90, 420);
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · picture 1 of 4');

  // One row: Back on the left and Next on the right, the counter above it and
  // Whole page a smaller link below — the same as the reader in the app.
  const countBox = await reader.locator('#reader-count').boundingBox();
  const backBox = await reader.locator('#reader-back').boundingBox();
  const nextBox = await reader.locator('#reader-next').boundingBox();
  expect(countBox.y + countBox.height).toBeLessThanOrEqual(backBox.y + 1);
  expect(backBox.x + backBox.width).toBeLessThanOrEqual(nextBox.x);
  expect(backBox.x).toBeLessThan(390 / 2);
  expect(nextBox.x + nextBox.width).toBeGreaterThan(390 / 2);
  expect(backBox.height).toBeGreaterThanOrEqual(44);
  expect(nextBox.height).toBeGreaterThanOrEqual(44);
  // The way on is the filled yellow button, as in the app's own reader.
  await expect(reader.locator('#reader-next')).toHaveCSS('background-color', 'rgb(255, 224, 102)');
  await expect(reader.locator('#reader-next')).toHaveCSS('color', 'rgb(47, 42, 63)');
  // Whole page is a smaller link, and it keeps the name a screen reader says.
  const whole = reader.getByRole('button', { name: /Whole page/ });
  await expect(whole).toBeVisible();
  const wholeFont = await whole.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const nextFont = await reader.locator('#reader-next').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(wholeFont).toBeLessThan(nextFont);
  expect((await whole.boundingBox()).height).toBeGreaterThanOrEqual(44);

  // A tap on the right half of the picture goes on, and the left half back.
  // The box is measured again before each tap, as a picture may be a new shape.
  let box = await reader.locator('#reader-crop').boundingBox();
  await reader.locator('#reader-crop').tap({ position: { x: box.width * 0.8, y: box.height / 2 } });
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · picture 2 of 4');
  box = await reader.locator('#reader-crop').boundingBox();
  await reader.locator('#reader-crop').tap({ position: { x: box.width * 0.2, y: box.height / 2 } });
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · picture 1 of 4');
  // A tap in the dark beside the picture is nobody's: nothing moves.
  box = await reader.locator('#reader-crop').boundingBox();
  await reader.touchscreen.tap(4, box.y + box.height / 2);
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · picture 1 of 4');

  // Nor is a tap in the dark band above or below the picture, even though it is
  // as far across the screen as the picture is: the band is the stage, not the
  // page, and a stray thumb there must not turn anything (review fix 5).
  const stage = await reader.locator('#reader-stage').boundingBox();
  box = await reader.locator('#reader-crop').boundingBox();
  const abovePicture = box.y - 3;
  const belowPicture = box.y + box.height + 3;
  expect(abovePicture - stage.y).toBeGreaterThan(2);
  expect(stage.y + stage.height - belowPicture).toBeGreaterThan(2);
  await reader.touchscreen.tap(box.x + box.width * 0.8, abovePicture);
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · picture 1 of 4');
  await reader.touchscreen.tap(box.x + box.width * 0.2, belowPicture);
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · picture 1 of 4');

  // The Whole page button shows the whole page, in the page's own shape.
  await reader.getByRole('button', { name: /Whole page/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · whole page');
  expect(await cropAspect(reader)).toBeCloseTo(WIDE.width / WIDE.height, 1);
  await reader.getByRole('button', { name: /Back to pictures/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · picture 1 of 4');

  // Turning the phone sideways shows whole pages, and keeps the place.
  await reader.setViewportSize({ width: 844, height: 390 });
  await reader.waitForTimeout(200);
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 of 3');
  expect(await cropAspect(reader)).toBeCloseTo(WIDE.width / WIDE.height, 1);
  await expect(reader.getByRole('button', { name: /Whole page/ })).toBeHidden();
  // ... and turning it back returns to the picture that was showing.
  await reader.setViewportSize({ width: 390, height: 844 });
  await reader.waitForTimeout(200);
  await expect(reader.locator('#reader-count')).toHaveText('Page 3 · picture 1 of 4');

  // 4. An older publication, without stops, is read as whole pages.
  const oldHtml = readerHtml({
    title: 'Wide test',
    credit: 'MJ',
    pageFiles: ['pages/page-01.jpg', 'pages/page-02.jpg', 'pages/page-03.jpg'],
  });
  writeFileSync(join(root, slug, 'old.html'), oldHtml);
  await reader.goto(pathToFileURL(join(root, slug, 'old.html')).href);
  await expect(reader.locator('#reader-count')).toHaveText('Page 1 of 3');
  expect(await cropAspect(reader)).toBeCloseTo(WIDE.width / WIDE.height, 1);
  await reader.getByRole('button', { name: /Next/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 2 of 3');
  expect(await cropAspect(reader)).toBeCloseTo(WIDE.width / WIDE.height, 1);

  // 5. Nothing at all was fetched from the network.
  expect(wanted.filter((url) => !url.startsWith('file:'))).toEqual([]);
  expect(errors).toEqual([]);
  await phone.close();
});

/**
 * The one folder the zip holds, so the reader can be opened as a file.
 * @param {string} root
 * @returns {string}
 */
function findSlug(root) {
  const entries = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  if (entries.length !== 1) throw new Error(`expected one folder in the zip, found ${entries.length}`);
  return entries[0].name;
}
