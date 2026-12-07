/**
 * The laptop must not change.
 *
 * The phone and tablet work adds stylesheets and buttons everywhere, and the
 * only honest way to say "a 1366x768 mouse laptop is untouched" is to compare
 * what it paints, pixel for pixel, with what this same app painted before any
 * of that work started: six ordinary states, recorded from the base commit and
 * kept in laptop-same.spec.js-snapshots/.
 *
 * The six states are the ones a child moves between all day: the sample comic
 * on the first visit; a fresh Tall page; a Wide comic; a caption chosen with
 * its style dock beside it; the drawing bar with one line on the page; and the
 * flipbook studio.
 *
 * If a picture differs, look at `test-results/` : Playwright writes the
 * expected, the actual and a diff image there. A moved button, a wider rail or
 * a different colour is the failure this file exists to catch. A handful of
 * differently-smoothed letters is not: expect() allows a few pixels, below.
 */
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

/** A Wide comic, three pages, used by the canvas and dock specs too. */
const WIDE_COMIC = fileURLToPath(new URL('../test/fixtures/wide-3page.comic', import.meta.url));

/**
 * Wait until the app has finished the painting that a click started.
 *
 * Three things are still moving after a click: the look fonts load, the page
 * strip redraws a page's picture a third of a second after it is drawn, and
 * the autosave writes ("Saving…", then "Saved ✓"). A picture taken in the
 * middle of one of those is not a picture of any state the child ever sees.
 * The strip counts as settled once no thumbnail has changed for 400 ms, which
 * is longer than the strip's own 300 ms redraw delay.
 */
async function settle(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const pictures = () => [...document.querySelectorAll('.page-thumb img')]
      .map((img) => `${img.closest('.page-thumb').dataset.pageId}:${img.src.length}:${img.src.slice(-40)}`)
      .join('|');
    let last = pictures();
    let quietSince = performance.now();
    await new Promise((done) => {
      const tick = () => {
        const now = pictures();
        if (now !== last) {
          last = now;
          quietSince = performance.now();
        }
        if (performance.now() - quietSince > 400) done();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  await expect(page.locator('#saved')).not.toHaveText('Saving…');
  await expect(page.locator('#status')).toBeHidden();
}

/** Open the app and wait for the sample comic. */
async function openApp(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await settle(page);
  return errors;
}

/** A picture of the whole 1366x768 window, pixel for pixel (S9). */
const SAME_AS_BASE = { fullPage: false, maxDiffPixels: 0, threshold: 0.2 };

async function expectSameAsBase(page, name) {
  await expect(page).toHaveScreenshot(name, SAME_AS_BASE);
}

test('home: the sample comic on the first visit', async ({ page }) => {
  const errors = await openApp(page);
  await expect(page.locator('[data-shell-note]')).toBeVisible();
  // The approved label, in the picture this baseline records (S9).
  await expect(page.locator('#save-file')).toHaveText('💾 Save an editable copy');
  await expectSameAsBase(page, 'home.png');
  expect(errors).toEqual([]);
});

test('editor Tall: a fresh blank page beside the tools', async ({ page }) => {
  const errors = await openApp(page);
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await settle(page);
  await expectSameAsBase(page, 'editor-tall.png');
  expect(errors).toEqual([]);
});

test('editor Wide: a Wide comic fills the stage', async ({ page }) => {
  const errors = await openApp(page);
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(WIDE_COMIC);
  await expect.poll(async () => {
    const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
    return box ? Math.round((box.height / box.width) * 100) : 0;
  }).toBe(56); // 9:16 of a Wide page, within a rounding pixel
  await settle(page);
  await expectSameAsBase(page, 'editor-wide.png');
  expect(errors).toEqual([]);
});

test('a caption chosen, with its dock beside the page', async ({ page }) => {
  const errors = await openApp(page);
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await page.locator('#tools button[data-tool="caption"]').click();
  await expect(page.locator('.captions-style')).toBeVisible();
  // The caption that was just added is the selection, so the dock holds it.
  await expect(page.locator('.dock')).toBeVisible();
  await settle(page);
  await expectSameAsBase(page, 'caption-dock.png');
  expect(errors).toEqual([]);
});

test('the drawing bar, with one line drawn', async ({ page }) => {
  const errors = await openApp(page);
  await page.locator('.page-add').click();
  await page.keyboard.press('d');
  await expect(page.getByRole('button', { name: '✅ Done' })).toBeVisible();
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const x = box.x + box.width * 0.3;
  const y = box.y + box.height * 0.3;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 120, y + 40, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add drawing');
  await settle(page);
  await expectSameAsBase(page, 'drawing-bar.png');
  expect(errors).toEqual([]);
});

test('the flipbook studio, open over a blank page', async ({ page }) => {
  const errors = await openApp(page);
  await page.locator('.page-add').click();
  await page.locator('#tools button[data-tool="flipbook"]').click();
  const studio = page.locator('dialog.flipbook-studio');
  await expect(studio).toBeVisible();
  await expect(studio.locator('canvas.flipbook-stage')).toBeVisible();
  await settle(page);
  await expectSameAsBase(page, 'flipbook-studio.png');
  expect(errors).toEqual([]);
});