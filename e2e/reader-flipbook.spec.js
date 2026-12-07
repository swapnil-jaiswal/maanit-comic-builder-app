/**
 * A flipbook in the published reader (flipbook plan piece P10).
 *
 * A comic with one flipbook and a plain second page is opened in the app and
 * published. The zip is unpacked and its `index.html` is read from `file://`,
 * so the reader has no server behind it: the flipbook's drawings and the
 * reader's painter are in the page's one script, the canvas sits over the
 * flipbook's place on the picture exactly as the 🔊 buttons do, and pressing
 * ▶ Play draws the cartoon on it. Nothing may come from the network and no
 * content security policy rule may be broken; turning the page stops the
 * cartoon and gives the still page picture back.
 */
import { test, expect } from '@playwright/test';
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createComic, createObject, createPage } from '../src/format/comic.js';

/** One pen stroke, as the drawing package writes it: flat x,y pairs. */
function stroke(color, points) {
  return { color, width: 8, points };
}

/** A .comic file with a three-frame flipbook on page 1 and a plain page 2. */
function flipbookComic() {
  const comic = createComic('Flip test');
  comic.pages[0].objects.push(createObject('flipbook', {
    x: 200,
    y: 300,
    w: 800,
    h: 600,
    fps: 12,
    loop: true,
    frames: [
      { id: 'f1', hold: 1, strokes: [stroke('#e53935', [100, 100, 900, 700])] },
      { id: 'f2', hold: 1, strokes: [stroke('#1e88e5', [900, 100, 100, 700])] },
      { id: 'f3', hold: 1, strokes: [stroke('#43a047', [100, 700, 900, 100])] },
    ],
  }));
  comic.pages.push(createPage('story', '1'));
  return {
    name: 'flip-test.comic',
    mimeType: 'application/zip',
    buffer: Buffer.from(zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) })),
  };
}

/** The one folder the zip holds, so the reader can be opened as a file. */
function findSlug(root) {
  const entries = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  if (entries.length !== 1) throw new Error(`expected one folder in the zip, found ${entries.length}`);
  return entries[0].name;
}

test('a published comic plays its flipbook offline, with no network and no CSP break', async ({ page, browser }) => {
  test.setTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // 1. Open the comic in the app and publish it.
  await page.goto('./');
  await page.locator('input[accept*=".comic"]').setInputFiles(flipbookComic());
  await expect(page.locator('.page-thumb')).toHaveCount(2, { timeout: 30000 });
  await page.locator('#tools button[data-tool="publish"]').click();
  await expect(page.getByText('Anyone can view this')).toBeVisible();
  await page.locator('.publish-dialog').getByLabel(/Comic name/i).fill('Flip test');
  await page.locator('.publish-dialog').getByLabel(/nickname/i).fill('MJ');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Make the zip/ }).click(),
  ]);

  // 2. Unpack it, ready to be opened as a file.
  const root = mkdtempSync(join(tmpdir(), 'reader-flipbook-'));
  for (const [name, bytes] of Object.entries(unzipSync(new Uint8Array(readFileSync(await download.path()))))) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(bytes));
  }
  const slug = findSlug(root);

  // The flipbook travels in publication.json, and the reader carries the
  // painter and the book inside its one hashed script.
  const info = JSON.parse(readFileSync(join(root, slug, 'publication.json'), 'utf8'));
  expect(info.flipbooks).toHaveLength(1);
  expect(info.flipbooks[0].book.frames).toHaveLength(3);
  const html = readFileSync(join(root, slug, 'index.html'), 'utf8');
  expect(html).toContain('csFlip');
  expect(html).toContain('class="reader-flip-play"');
  expect(html).not.toContain('http://');
  expect(html).not.toContain('https://');
  expect(html).toMatch(
    /content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'sha256-[A-Za-z0-9+/=]+'"/,
  );

  // 3. Read it from file://, watching for network requests and CSP breaks.
  const context = await browser.newContext({ viewport: { width: 1024, height: 800 } });
  const reader = await context.newPage();
  reader.on('pageerror', (e) => errors.push(e.message));
  await reader.addInitScript(() => {
    window.__violations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__violations.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  const fetched = [];
  reader.on('request', (request) => fetched.push(request.url()));
  await reader.goto(pathToFileURL(join(root, slug, 'index.html')).href);

  const button = reader.locator('.reader-flip-play');
  await expect(button).toHaveCount(1);
  await expect(button).toBeVisible();
  await expect(button).toHaveText(/Play/);
  const box = await button.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);

  // The canvas layer keeps the page picture's place and size, exactly like the
  // 🔊 buttons, and the canvas sits over the flipbook's own box on it.
  const layer = await reader.locator('#reader-flips').boundingBox();
  const picture = await reader.locator('#reader-page').boundingBox();
  expect(Math.abs(layer.x - picture.x)).toBeLessThan(2);
  expect(Math.abs(layer.y - picture.y)).toBeLessThan(2);
  expect(Math.abs(layer.width - picture.width)).toBeLessThan(2);
  expect(Math.abs(layer.height - picture.height)).toBeLessThan(2);
  const flipCanvas = reader.locator('.reader-flip');
  const flipBox = await flipCanvas.boundingBox();
  // 200..1000 of a 1240-wide page, 300..900 of a 1754-high one.
  expect(Math.abs((flipBox.x - picture.x) / picture.width - 200 / 1240)).toBeLessThan(0.01);
  expect(Math.abs((flipBox.y - picture.y) / picture.height - 300 / 1754)).toBeLessThan(0.01);
  expect(Math.abs(flipBox.width / picture.width - 800 / 1240)).toBeLessThan(0.01);

  // Nothing is drawn before Play: the still picture of frame 1 shows through.
  const shot = () => reader.evaluate(() => document.querySelector('.reader-flip').toDataURL());
  const blank = await shot();

  // 4. Play: the canvas changes, and goes on changing while the cartoon runs.
  //    Five samples, so a three-frame cartoon at 12 fps cannot alias them all
  //    into the same picture.
  await button.click();
  await expect(button).toHaveText(/Stop/);
  const shots = [];
  for (let i = 0; i < 5; i += 1) {
    await reader.waitForTimeout(80);
    shots.push(await shot());
  }
  expect(shots.every((one) => one !== blank)).toBe(true);
  expect(new Set(shots).size).toBeGreaterThan(1);

  // 5. A page turn stops the cartoon and shows the still page 1 picture again
  //    when the reader comes back.
  await reader.getByRole('button', { name: /Next/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 2 of 2');
  await expect(button).toBeHidden();
  await reader.getByRole('button', { name: /Back/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 1 of 2');
  await expect(button).toBeVisible();
  await expect(button).toHaveText(/Play/);
  expect(await shot()).toBe(blank);

  // 6. Nothing at all came from the network, and no rule was broken.
  expect(fetched.filter((url) => !url.startsWith('file:'))).toEqual([]);
  expect(await reader.evaluate(() => window.__violations)).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
});
