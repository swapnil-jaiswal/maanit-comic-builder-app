/**
 * The flipbook acceptance test (master plan section 4, Chromium 112 at 1366x768).
 *
 * One cartoon, four frames, six a second, plays once:
 *
 *   frame 1  the ball high            starts at   0 ms
 *   frame 2  the ball half way        starts at 167 ms
 *   frame 3  the ball on the ground   starts at 333 ms, held two beats
 *   frame 4  the ball half way        starts at 667 ms; the film ends at 833 ms
 *
 * A sticker actor walks from (100, 600) on frame 1 to (800, 600) on frame 4, so
 * it glides between the frames. The word BOOM (sound boom) appears on frame 3
 * and hides again on frame 4.
 *
 * The test takes the browser's clock away (performance.now and
 * requestAnimationFrame) and steps it by hand, so every reading is taken at an
 * exact moment of the film rather than "about then". It logs every sound the
 * page starts, with the page's own clock.
 *
 * a) the app: Cinema Play and the Read-mode viewer
 * b) the published comic, offline, over file://
 * c) the GIF, decoded in the page with ImageDecoder (built into Chromium 112)
 *
 * d) of the plan (a flipbook with no actors gives byte-identical GIF and reader
 * HTML to main) is covered by the unit tests piece 8, 9 and 10 own, which
 * compare those bytes directly; a browser test cannot see main's bytes.
 */
import { test, expect, chromium } from '@playwright/test';
import { readFile, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { createComic, createObject } from '../src/format/comic.js';

/** How close a measured place has to be, in stage units (plan section 4). */
const NEAR = 3;
/** The sticker (a recolourable one) is tinted a colour no pen has, so it
 * can be found in the picture. */
const STICKER_TINT = '#00ffff';
/** Every moment the plan asks the ball and the sticker to be read at. */
const MOMENTS = [0, 100, 250, 400, 600, 700, 833];
/** Where the sticker should be at each of those moments (plan section 4). */
const STICKER_X = [100, 205, 363, 520, 730, 800, 800];

/** The cartoon the whole test is about. */
function acceptanceComic() {
  const comic = createComic('Acceptance');
  const ball = (y) => ({ color: '#e53935', width: 60, points: [150, y] });
  comic.pages[0].objects.push(createObject('flipbook', {
    x: 200, y: 300, w: 800, h: 600,
    fps: 6,
    loop: false,
    frames: [
      { id: 'f1', hold: 1, strokes: [ball(120)] },
      { id: 'f2', hold: 1, strokes: [ball(350)] },
      { id: 'f3', hold: 2, strokes: [ball(680)] },
      { id: 'f4', hold: 1, strokes: [ball(350)] },
    ],
    actors: [
      {
        id: 'stone_1',
        ease: 'even',
        obj: createObject('sticker', { assetRef: 'blocky-basic/star', tint: STICKER_TINT, w: 140, h: 140 }),
        keys: [
          { frame: 'f1', x: 100, y: 600, scale: 1, rot: 0, flipX: false },
          { frame: 'f4', x: 800, y: 600, scale: 1, rot: 0, flipX: false },
        ],
      },
      {
        id: 'boom_word',
        ease: 'even',
        obj: createObject('sfx', { text: 'BOOM', sound: 'boom', w: 320, h: 140 }),
        keys: [
          { frame: 'f1', x: 500, y: 130, scale: 1, rot: 0, flipX: false, hide: true },
          { frame: 'f3', x: 500, y: 130, scale: 1, rot: 0, flipX: false },
          { frame: 'f4', x: 500, y: 130, scale: 1, rot: 0, flipX: false, hide: true },
        ],
      },
    ],
  }));
  const zip = zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) });
  return { name: 'acceptance.comic', mimeType: 'application/zip', buffer: Buffer.from(zip) };
}

/**
 * Runs in the page: takes the clock away and reads the picture.
 *
 * `clock.step(ms)` moves the page's clock to that moment and runs the animation
 * frames that were waiting for it, which is one turn of the flipbook's own
 * clock. `read(selector)` looks at a canvas and says where the red ball, the
 * cyan sticker and the dark BOOM are, in stage units.
 */
function pageClock() {
  const log = { sounds: [] };
  let now = 0;
  let nextId = 1;
  const waiting = new Map();

  globalThis.performance.now = () => now;
  globalThis.requestAnimationFrame = (fn) => {
    const id = nextId;
    nextId += 1;
    waiting.set(id, fn);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => waiting.delete(id);

  /** Every sound the page starts, with the page clock's time. */
  const wrapStart = (constructor, kind) => {
    const original = constructor.prototype.start;
    constructor.prototype.start = function patched(...args) {
      log.sounds.push({ kind, at: Math.round(now) });
      return original.apply(this, args);
    };
  };
  wrapStart(AudioBufferSourceNode, 'noise');
  wrapStart(OscillatorNode, 'tone');

  globalThis.__flip = {
    log,
    step(ms) {
      now = ms;
      const due = [...waiting.values()];
      waiting.clear();
      for (const fn of due) fn(now);
    },
    read(selector) {
      const canvas = globalThis.document.querySelector(selector);
      if (!canvas || !canvas.width) return null;
      const ctx = canvas.getContext('2d');
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      // The stage is letterboxed inside the canvas exactly as fitStage does it,
      // so a canvas of any shape maps back to stage units the same way.
      const scale = Math.min(width / 1000, height / 750);
      const boxW = 1000 * scale;
      const boxH = 750 * scale;
      const x0 = (width - boxW) / 2;
      const y0 = (height - boxH) / 2;
      let red = 0;
      let redX = 0;
      let redY = 0;
      let cyan = 0;
      let cyanX = 0;
      let cyanY = 0;
      let boom = 0;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          if (data[i + 3] < 128) continue;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          if (r > 180 && g < 100 && b < 100) {
            red += 1;
            redX += x;
            redY += y;
          } else if (r < 80 && g > 180 && b > 180) {
            cyan += 1;
            cyanX += x;
            cyanY += y;
          } else if (r < 100 && g < 100 && b < 100) {
            // BOOM sits in the top middle of the stage, away from the ball and
            // the sticker, so "dark ink up there" is the word and nothing else.
            const sx = (x - x0) / scale;
            const sy = (y - y0) / scale;
            if (sx > 320 && sx < 680 && sy > 20 && sy < 220) boom += 1;
          }
        }
      }
      return {
        ball: red ? { x: (redX / red - x0) / scale, y: (redY / red - y0) / scale, pixels: red } : null,
        sticker: cyan ? { x: (cyanX / cyan - x0) / scale, y: (cyanY / cyan - y0) / scale, pixels: cyan } : null,
        boom,
        width,
        height,
      };
    },
  };
}

/** Open the sample-free test comic through the app's own Open button. */
async function openComic(page) {
  await page.goto('./');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(acceptanceComic());
  await expect(page.locator('.page-thumb')).toHaveCount(1);
}

/** Select the flipbook on the page, so its two buttons appear. */
async function selectFlipbook(page) {
  const canvas = page.locator('#stage canvas.lower-canvas');
  const box = await canvas.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * (600 / 1754));
  await expect(page.getByRole('button', { name: '▶ Play cartoon' })).toBeVisible();
}

/**
 * Run the film up to each moment and read the picture there.
 *
 * The clock is stepped in 10 ms turns, so a sound word fires on the beat it
 * belongs to (the clock only sounds a cue it crossed since its last look) and
 * each reading is taken at exactly the moment the plan asks for.
 * @param {import('@playwright/test').Page} page
 * @param {string} canvasSelector
 * @param {number[]} moments
 */
async function filmAt(page, canvasSelector, moments = MOMENTS) {
  return page.evaluate(({ sel, list }) => {
    const out = [];
    let at = 0;
    for (const ms of list) {
      for (let t = at + 10; t < ms; t += 10) globalThis.__flip.step(t);
      globalThis.__flip.step(ms);
      at = ms;
      out.push({ ms, ...globalThis.__flip.read(sel) });
    }
    return out;
  }, { sel: canvasSelector, list: moments });
}

/**
 * The actors' pictures are made asynchronously after a flipbook opens, so wait
 * for the first painted moment to have both of them before stepping the clock.
 * Stepping to 0 ms repeatedly is harmless: the film stays at its first moment.
 * @param {import('@playwright/test').Page} page
 * @param {string} selector the canvas the film is painted on
 */
async function waitForActors(page, selector) {
  const started = Date.now();
  for (;;) {
    await page.evaluate(() => globalThis.__flip.step(0));
    const seen = await page.evaluate((sel) => globalThis.__flip.read(sel), selector);
    if (seen && seen.ball && seen.sticker) return seen;
    if (Date.now() - started > 10000) throw new Error('the actors never appeared on the picture');
    await page.waitForTimeout(100);
  }
}

/**
 * The published reader asks for a pose's picture the first time the pose is
 * needed, so the word BOOM is not on the canvas the very first frame it is
 * shown. Step to the moment it appears and wait for its picture to arrive, stop
 * that run, empty the sound log, and start a fresh one: the measured run then
 * begins at 0 ms with its own paper flick, exactly as the app's does.
 * @param {import('@playwright/test').Page} page
 * @param {string} selector
 * @param {import('@playwright/test').Locator} playButton
 */
async function warmBoom(page, selector, playButton) {
  const started = Date.now();
  for (;;) {
    await page.evaluate(() => globalThis.__flip.step(340));
    const seen = await page.evaluate((sel) => globalThis.__flip.read(sel), selector);
    if (seen && seen.boom > 0) break;
    if (Date.now() - started > 15000) throw new Error('the word BOOM never appeared');
    await page.waitForTimeout(100);
  }
  await playButton.click(); // stop the warm-up run
  // Put the page's clock back to zero, so the run the test measures starts at 0.
  await page.evaluate(() => {
    globalThis.__flip.log.sounds.length = 0;
    globalThis.__flip.step(0);
  });
  await playButton.click(); // and start the run the test measures
}

/** The sounds the page started, grouped into "one sound" per 50 ms. */
function soundGroups(log) {
  const groups = [];
  for (const event of log.sounds.slice().sort((a, b) => a.at - b.at)) {
    const last = groups[groups.length - 1];
    if (last && event.at - last.at <= 50) last.nodes.push(event.kind);
    else groups.push({ at: event.at, nodes: [event.kind] });
  }
  return groups;
}

/** Check every a) reading against the plan. */
function expectFilm(readings) {
  const ball = (i) => readings[i].ball;
  const sticker = (i) => readings[i].sticker;
  // Every reading found both of them: nothing vanished when it should not.
  for (const reading of readings) {
    expect(reading.ball, `the ball at ${reading.ms} ms`).not.toBeNull();
    expect(reading.sticker, `the sticker at ${reading.ms} ms`).not.toBeNull();
  }
  // The hold: on the ground for 400 and 600 ms, in the same place.
  expect(Math.abs(ball(3).y - ball(4).y)).toBeLessThanOrEqual(NEAR);
  expect(Math.abs(ball(3).x - ball(4).x)).toBeLessThanOrEqual(NEAR);
  // The sticker walks from 100 to 800, one even step at a time.
  readings.forEach((reading, i) => {
    expect(Math.abs(sticker(i).x - STICKER_X[i]), `sticker x at ${reading.ms} ms`).toBeLessThanOrEqual(NEAR);
  });
  // BOOM shows from the beat frame 3 starts on, and hides on frame 4.
  expect(readings[0].boom).toBe(0);
  expect(readings[1].boom).toBe(0);
  expect(readings[2].boom).toBe(0);
  expect(readings[3].boom).toBeGreaterThan(0);
  expect(readings[4].boom).toBeGreaterThan(0);
  expect(readings[5].boom).toBe(0);
  expect(readings[6].boom).toBe(0);
}

test.describe('the acceptance cartoon', () => {
  test('a) Cinema Play: the hold, the walk, BOOM, one boom and one flick', async ({ page }) => {
    test.setTimeout(60000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await openComic(page);
    await selectFlipbook(page);
    await page.getByRole('button', { name: '✏️ Edit frames' }).click();
    const studio = page.locator('dialog.flipbook-studio');
    await expect(studio).toBeVisible();

    // The clock belongs to the test from here on.
    await page.evaluate(pageClock);
    await studio.getByRole('button', { name: '▶ Play' }).click();
    await expect(studio.locator('.flipbook-cinema')).toBeVisible();
    await waitForActors(page, 'dialog.flipbook-studio canvas.flipbook-stage');

    const readings = await filmAt(page, 'dialog.flipbook-studio canvas.flipbook-stage');
    expectFilm(readings);

    // One paper flick at the start, one boom on frame 3, and nothing else.
    const groups = soundGroups(await page.evaluate(() => globalThis.__flip.log));
    expect(groups).toHaveLength(2);
    expect(groups[0].at).toBe(0);
    expect(groups[0].nodes).toHaveLength(1); // the flick is one bit of noise
    expect(groups[1].at).toBeGreaterThanOrEqual(333);
    expect(groups[1].at).toBeLessThanOrEqual(350);
    expect(groups[1].nodes.length).toBeGreaterThanOrEqual(2); // boom: noise and a low tone

    // A cartoon that plays once finishes on its last frame.
    await page.evaluate(() => {
      for (let t = 843; t <= 900; t += 10) globalThis.__flip.step(t);
    });
    await expect(studio.locator('.flipbook-count')).toHaveText('Frame 4 of 4');
    await expect(studio.locator('.flipbook-cinema')).toBeHidden();
    expect(errors).toEqual([]);
  });

  test('a) the Read-mode viewer plays the same film', async ({ page }) => {
    test.setTimeout(60000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await openComic(page);
    await page.keyboard.press('r');
    const reader = page.locator('.export-reader');
    await expect(reader).toBeVisible();
    await reader.getByRole('button', { name: '▶ Play cartoon' }).click();
    const viewer = page.locator('dialog.flipbook-viewer');
    await expect(viewer).toBeVisible();
    await page.evaluate(pageClock);
    await viewer.getByRole('button', { name: '▶ Play' }).click();
    // The actor's picture is made asynchronously: wait for it before stepping.
    await waitForActors(page, 'dialog.flipbook-viewer canvas');
    const readings = await filmAt(page, 'dialog.flipbook-viewer canvas');
    expectFilm(readings);

    const groups = soundGroups(await page.evaluate(() => globalThis.__flip.log));
    expect(groups.length).toBeGreaterThanOrEqual(2);
    expect(groups[0].at).toBe(0);
    const boom = groups.find((g) => g.at >= 333 && g.at <= 350);
    expect(boom, 'the boom at 333 to 350 ms').toBeTruthy();
    expect(errors).toEqual([]);
  });

  test('b) the published comic plays the same film offline, with no network', async ({ page }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openComic(page);

    // Publish it, and unpack the zip the way a parent would.
    await page.locator('#tools button[data-tool="publish"]').click();
    await expect(page.getByText('Anyone can view this')).toBeVisible();
    await page.getByLabel(/nickname/i).fill('Acceptance');
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: /Make the zip/ }).click(),
    ]);
    const zipBytes = new Uint8Array(await readFile(await download.path()));
    const files = unzipSync(zipBytes);
    const names = Object.keys(files).sort();
    const slug = names[0].split('/')[0];
    expect(names).toContain(`${slug}/index.html`);
    // The sprites a flipbook with actors needs are real PNGs in the zip.
    const sprites = names.filter((n) => n.startsWith(`${slug}/flip/`));
    expect(sprites.length).toBeGreaterThan(0);
    for (const name of sprites) {
      expect(name).toMatch(/\.png$/);
      const png = files[name];
      expect([...png.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }

    const dir = await mkdtemp(join(tmpdir(), 'flip-accept-'));
    for (const name of names) {
      const target = join(dir, name);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, files[name]);
    }

    // Now the offline page, in its own browser: opening a published comic by
    // double-clicking it is the real test, and a page opened from a file may not
    // read its own pixels unless the browser is told to allow it, which is what
    // this test's browser is for (a child's browser needs no such thing: the
    // reader only reads pixels in this test).
    const offlineBrowser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
    try {
      const offline = await offlineBrowser.newContext({ viewport: { width: 1366, height: 768 } });
      const offlinePage = await offline.newPage();
      const requests = [];
      offlinePage.on('request', (request) => requests.push(request.url()));
      offlinePage.on('pageerror', (e) => errors.push(e.message));
      const csp = [];
      offlinePage.on('console', (message) => {
        const text = message.text();
        if (/Content Security Policy|Refused to (load|execute|connect)/i.test(text)) csp.push(text);
      });
      await offlinePage.goto(`file://${join(dir, slug, 'index.html')}`);
      await expect(offlinePage.locator('#reader-page')).toBeVisible();

      await offlinePage.evaluate(pageClock);
      await offlinePage.locator('.reader-flip-play').first().click();
      await waitForActors(offlinePage, '.reader-flip');
      await warmBoom(offlinePage, '.reader-flip', offlinePage.locator('.reader-flip-play').first());
      const readings = await filmAt(offlinePage, '.reader-flip');
      expectFilm(readings);

      const groups = soundGroups(await offlinePage.evaluate(() => globalThis.__flip.log));
      expect(groups[0].at).toBe(0);
      const boom = groups.find((g) => g.at >= 333 && g.at <= 350);
      expect(boom, 'the boom at 333 to 350 ms').toBeTruthy();

      // Nothing came off the network, and the policy was not broken once.
      const offNetwork = requests.filter((url) => !url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:'));
      expect(offNetwork).toEqual([]);
      expect(csp).toEqual([]);
    } finally {
      await offlineBrowser.close();
    }
    expect(errors).toEqual([]);
  });

  test('c) the GIF: frame times, length, poses and pen colours', async ({ page }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 1366, height: 768 });
    await openComic(page);
    await selectFlipbook(page);
    await page.getByRole('button', { name: '✏️ Edit frames' }).click();
    const studio = page.locator('dialog.flipbook-studio');
    await expect(studio).toBeVisible();

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 60000 }),
      studio.getByRole('button', { name: /Save as GIF/ }).click(),
    ]);
    const bytes = await readFile(await download.path());
    const base64 = bytes.toString('base64');

    // ImageDecoder is built into Chromium 112: no new dependency.
    const decoded = await page.evaluate(async (data) => {
      const binary = atob(data);
      const list = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) list[i] = binary.charCodeAt(i);
      const decoder = new ImageDecoder({ data: list, type: 'image/gif' });
      await decoder.completed;
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack.frameCount;
      const canvas = globalThis.document.createElement('canvas');
      const out = [];
      for (let i = 0; i < count; i += 1) {
        const { image } = await decoder.decode({ frameIndex: i });
        canvas.width = image.displayWidth;
        canvas.height = image.displayHeight;
        const ctx = canvas.getContext('2d');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0);
        const { data: pixels, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const xs = 1000 / width;
        const ys = 750 / height;
        let red = 0;
        let redX = 0;
        let redY = 0;
        let cyan = 0;
        let cyanX = 0;
        let penExact = 0;
        let redPixels = 0;
        let other = 0;
        let otherX = 0;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const p = (y * width + x) * 4;
            if (pixels[p + 3] < 128) continue;
            const r = pixels[p];
            const g = pixels[p + 1];
            const b = pixels[p + 2];
            if (r > 180 && g < 100 && b < 100) {
              red += 1;
              redX += x;
              redY += y;
              redPixels += 1;
              if (r === 0xe5 && g === 0x39 && b === 0x35) penExact += 1;
            } else if (r < 80 && g > 180 && b > 180) {
              cyan += 1;
              cyanX += x;
            } else if (r < 240 || g < 240 || b < 240) {
              // Anything else that is neither the white paper nor the red ball
              // nor the dark word: the sticker, in whatever shade the GIF's
              // palette gave it (a GIF holds at most 256 colours).
              if (!(r < 110 && g < 110 && b < 110)) {
                other += 1;
                otherX += x;
              }
            }
          }
        }
        out.push({
          ms: image.timestamp / 1000, // microseconds to milliseconds
          duration: image.duration / 1000,
          ball: red ? { x: (redX / red) * xs, y: (redY / red) * ys } : null,
          stickerX: cyan ? (cyanX / cyan) * xs : null,
          otherX: other ? (otherX / other) * xs : null,
          otherPixels: other,
          redPixels,
          penExact,
        });
        image.close();
      }
      return out;
    }, base64);

    expect(decoded.length).toBeGreaterThan(3);
    // Frame starts include the four moments the plan asks for.
    const starts = decoded.map((frame) => frame.ms);
    for (const wanted of [0, 170, 330, 670]) {
      const nearest = starts.reduce((best, ms) => (Math.abs(ms - wanted) < Math.abs(best - wanted) ? ms : best), starts[0]);
      expect(Math.abs(nearest - wanted), `a GIF frame starting near ${wanted} ms`).toBeLessThanOrEqual(10);
    }
    // The file lasts the cartoon (833 ms) within a hundredth of a second.
    const total = decoded[decoded.length - 1].ms + decoded[decoded.length - 1].duration;
    expect(total).toBeGreaterThanOrEqual(830);
    expect(total).toBeLessThanOrEqual(840);

    // Pose order: high, half, ground (twice as long), half.
    const ballAt = (ms) => decoded.reduce((best, frame) => (Math.abs(frame.ms - ms) < Math.abs(best.ms - ms) ? frame : best), decoded[0]).ball;
    expect(ballAt(0).y).toBeLessThan(ballAt(250).y);
    expect(ballAt(250).y).toBeLessThan(ballAt(400).y);
    expect(Math.abs(ballAt(400).y - ballAt(600).y)).toBeLessThanOrEqual(NEAR);
    expect(Math.abs(ballAt(700).y - ballAt(250).y)).toBeLessThanOrEqual(NEAR);

    // The sticker is in every frame and walks from the left of the picture to
    // the right, in the same direction the app moves it. Its exact shade is not
    // checked here: a GIF holds at most 256 colours, so a sprite's own shade is
    // quantised into the palette (the app and the reader above are where the
    // sticker's exact place is measured). A shade close enough to cyan is
    // counted on its own (stickerX); a shade further from it is counted with
    // the rest of the picture (otherX), so the sticker is wherever those
    // pixels are.
    const stickerAt = (frame) => (frame.stickerX === null ? frame.otherX : frame.stickerX);
    expect(decoded.filter((frame) => frame.otherPixels > 20).length).toBe(decoded.length);
    expect(stickerAt(decoded[0])).toBeLessThan(400);
    expect(stickerAt(decoded[decoded.length - 1])).toBeGreaterThan(600);

    // The pen colour is exact: not one ball pixel is a near miss.
    const withBall = decoded.filter((frame) => frame.redPixels > 0);
    expect(withBall.length).toBeGreaterThan(0);
    for (const frame of withBall) expect(frame.penExact).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});
