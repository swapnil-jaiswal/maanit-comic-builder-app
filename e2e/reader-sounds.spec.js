/**
 * Sounds in the published reader (next wave, piece 24; plan section 2.3).
 *
 * A comic with one BOOM sound word on page 1 and a plain page 2 is opened in
 * the app and published. The zip is unpacked and its `index.html` is read from
 * `file://` with a stand-in WebAudio in place, so every context made and every
 * sound asked for is written down. Nothing may be made or played on load or on
 * a page turn; a tap on the 🔊 button plays the word's own recipe once; the
 * 🔇 Sounds off toggle stops it; nothing may come from the network; and the
 * buttons must follow the picture exactly, also when a phone shows one reading
 * stop at a time. On a phone, a tap on a 🔊 button is the sound's own and never
 * turns the page (design review 13).
 */
import { test, expect } from '@playwright/test';
import { readFileSync, readdirSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createComic, createObject, createPage } from '../src/format/comic.js';

/** A .comic file with a BOOM sound word on page 1 and a plain page 2. */
function boomComic() {
  const comic = createComic('Boom test');
  comic.pages[0].objects.push(createObject('sfx', {
    text: 'BOOM!', w: 480, h: 220, x: 380, y: 700, sound: 'boom',
  }));
  comic.pages.push(createPage('story', '1'));
  return {
    name: 'boom-test.comic',
    mimeType: 'application/zip',
    buffer: Buffer.from(zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) })),
  };
}

/**
 * A stand-in for WebAudio, put into the reader before any of its own code runs.
 * It counts the contexts made (the reader may make one, and only on a tap) and
 * counts the audio nodes it is asked for; it wraps the reader's
 * `window.csPlaySound` as the page defines it, so each sound asked for is
 * written down with its name. Nothing is played for real.
 */
function installAudioSpy() {
  window.__played = [];
  window.__audioStarted = 0;
  window.__audioNodes = 0;
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  });
  const node = () => ({
    type: '',
    buffer: null,
    onended: null,
    frequency: param(),
    Q: param(),
    gain: param(),
    connect() { return this; },
    disconnect() {},
    start() {},
    stop() {},
  });
  class FakeAudioContext {
    constructor() {
      window.__audioStarted += 1;
      this.currentTime = 0;
      this.sampleRate = 44100;
      this.destination = node();
    }
    resume() {}
    createGain() { window.__audioNodes += 1; return node(); }
    createOscillator() { window.__audioNodes += 1; return node(); }
    createBufferSource() { window.__audioNodes += 1; return node(); }
    createBiquadFilter() { window.__audioNodes += 1; return node(); }
    createBuffer(channels, length) {
      return { getChannelData: () => new Float32Array(length) };
    }
  }
  window.AudioContext = FakeAudioContext;
  let real;
  Object.defineProperty(window, 'csPlaySound', {
    configurable: true,
    get: () => real,
    set: (fn) => {
      real = (ctx, id, options) => {
        window.__played.push(id);
        return fn(ctx, id, options);
      };
    },
  });
}

test('a sound word plays only when it is tapped, and the mute toggle works', async ({ page, browser }) => {
  test.setTimeout(120000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  // 1. Open the comic in the app and publish it.
  await page.goto('./');
  await page.locator('input[accept*=".comic"]').setInputFiles(boomComic());
  await expect(page.locator('.page-thumb')).toHaveCount(2, { timeout: 30000 });
  await page.locator('#tools button[data-tool="publish"]').click();
  await expect(page.getByText('Anyone can view this')).toBeVisible();
  await page.locator('.publish-dialog').getByLabel(/Comic name/i).fill('Boom test');
  await page.locator('.publish-dialog').getByLabel(/nickname/i).fill('MJ');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Make the zip/ }).click(),
  ]);

  // 2. Unpack it, ready to be opened as a file.
  const root = mkdtempSync(join(tmpdir(), 'reader-sounds-'));
  for (const [name, bytes] of Object.entries(unzipSync(new Uint8Array(readFileSync(await download.path()))))) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(bytes));
  }
  const slug = findSlug(root);
  const info = JSON.parse(readFileSync(join(root, slug, 'publication.json'), 'utf8'));
  // The spot travels in publication.json, so the gallery can carry it on.
  expect(info.sounds).toHaveLength(1);
  expect(info.sounds[0]).toEqual({ page: 0, x: 0.3065, y: 0.3991, w: 0.3871, h: 0.1254, sound: 'boom' });
  const html = readFileSync(join(root, slug, 'index.html'), 'utf8');
  expect(html).toContain('csPlaySound');
  expect(html).not.toContain('http://');
  expect(html).not.toContain('https://');
  // The page names its own script by hash, and no other inline script runs.
  expect(html).toMatch(
    /content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'sha256-[A-Za-z0-9+/=]+'"/,
  );
  expect(html).not.toContain("script-src 'unsafe-inline'");

  // 3. Read it from file:// with the WebAudio stand-in in place.
  const context = await browser.newContext({ viewport: { width: 1024, height: 800 }, hasTouch: true });
  const reader = await context.newPage();
  reader.on('pageerror', (e) => errors.push(e.message));
  await reader.addInitScript(installAudioSpy);
  const fetched = [];
  reader.on('request', (request) => fetched.push(request.url()));
  await reader.goto(pathToFileURL(join(root, slug, 'index.html')).href);

  const button = reader.locator('.reader-sound');
  await expect(button).toHaveCount(1);
  const box = await button.boundingBox();
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);

  // Nothing has been made or played: a sound needs a tap.
  expect(await reader.evaluate(() => window.__audioStarted)).toBe(0);
  expect(await reader.evaluate(() => window.__played)).toEqual([]);

  // Turning the page plays nothing either, and the word's button goes with it.
  await reader.getByRole('button', { name: /Next/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 2 of 2');
  await expect(button).toBeHidden();
  expect(await reader.evaluate(() => window.__audioStarted)).toBe(0);
  expect(await reader.evaluate(() => window.__played)).toEqual([]);
  await reader.getByRole('button', { name: /Back/ }).click();
  await expect(reader.locator('#reader-count')).toHaveText('Page 1 of 2');
  await expect(button).toBeVisible();
  expect(await reader.evaluate(() => window.__played)).toEqual([]);

  // 4. A tap makes one context and asks for this word's own recipe, once.
  await button.click();
  await reader.waitForFunction(() => window.__played.length > 0);
  await expect(reader.locator('#reader-count')).toHaveText('Page 1 of 2');
  expect(await reader.evaluate(() => window.__played)).toEqual(['boom']);
  expect(await reader.evaluate(() => window.__audioStarted)).toBe(1);
  expect(await reader.evaluate(() => window.__audioNodes)).toBeGreaterThan(0);

  // 5. Sounds off: the buttons say so, and a tap is still a tap — but nothing
  //    is made or played.
  await reader.getByRole('button', { name: '🔇 Sounds off' }).click();
  await expect(reader.getByRole('button', { name: '🔊 Sounds on' })).toBeVisible();
  // A child who muted sees the change where the sound is: the loudspeaker goes
  // grey, and a screen reader is told the button is off (review finding 2).
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveCSS('opacity', '0.55');
  // aria-disabled is a sign, not a lock: a finger still reaches the button and
  // nothing happens. Playwright's own actionability reads the sign as "not
  // enabled", so the tap is forced: that is the finger a child has.
  await button.click({ force: true });
  await reader.waitForTimeout(300);
  expect(await reader.evaluate(() => window.__played)).toEqual(['boom']);
  expect(await reader.evaluate(() => window.__audioStarted)).toBe(1);

  // 6. Sounds on again: the buttons look like buttons again and speak again.
  await reader.getByRole('button', { name: '🔊 Sounds on' }).click();
  await expect(reader.getByRole('button', { name: '🔇 Sounds off' })).toBeVisible();
  await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  await expect(button).toHaveCSS('opacity', '1');
  await button.click();
  await reader.waitForFunction(() => window.__played.length === 2);
  expect(await reader.evaluate(() => window.__played)).toEqual(['boom', 'boom']);

  // 7. On a phone held upright the buttons follow the picture exactly, even
  //    though the picture is bigger than the one stop its box shows.
  await reader.setViewportSize({ width: 390, height: 844 });
  await reader.waitForTimeout(400);
  const layer = await reader.locator('#reader-sounds').boundingBox();
  const picture = await reader.locator('#reader-page').boundingBox();
  const crop = await reader.locator('#reader-crop').boundingBox();
  expect(Math.abs(layer.x - picture.x)).toBeLessThan(2);
  expect(Math.abs(layer.y - picture.y)).toBeLessThan(2);
  expect(Math.abs(layer.width - picture.width)).toBeLessThan(2);
  expect(Math.abs(layer.height - picture.height)).toBeLessThan(2);
  // The picture is the size of the stop, so it fills the box it is seen through.
  expect(layer.height).toBeGreaterThanOrEqual(crop.height - 2);

  // 8. On the phone, a tap on the 🔊 belongs to the sound and never to the
  //    page; a tap on the picture away from it turns the page and plays
  //    nothing.
  await expect(reader.locator('#reader-count')).toHaveText('Page 1 · picture 1 of 1');
  const playedBefore = await reader.evaluate(() => window.__played.length);
  await button.tap();
  await reader.waitForFunction((n) => window.__played.length === n, playedBefore + 1);
  await expect(reader.locator('#reader-count')).toHaveText('Page 1 · picture 1 of 1');
  // The picture is a different shape on each page, so the box is measured
  // again before each tap: a tap must be on the picture, not beside it.
  let phoneBox = await reader.locator('#reader-crop').boundingBox();
  await reader.locator('#reader-crop').tap({ position: { x: phoneBox.width * 0.85, y: phoneBox.height * 0.9 } });
  await expect(reader.locator('#reader-count')).toHaveText('Page 2 · picture 1 of 1');
  expect(await reader.evaluate(() => window.__played.length)).toBe(playedBefore + 1);
  phoneBox = await reader.locator('#reader-crop').boundingBox();
  await reader.locator('#reader-crop').tap({ position: { x: phoneBox.width * 0.15, y: phoneBox.height * 0.9 } });
  await expect(reader.locator('#reader-count')).toHaveText('Page 1 · picture 1 of 1');
  expect(await reader.evaluate(() => window.__played.length)).toBe(playedBefore + 1);

  // 9. Nothing at all came from the network.
  expect(fetched.filter((url) => !url.startsWith('file:'))).toEqual([]);
  expect(errors).toEqual([]);
  await context.close();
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
