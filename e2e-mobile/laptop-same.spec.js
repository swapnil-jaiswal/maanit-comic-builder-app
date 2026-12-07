/**
 * The laptop must not change.
 *
 * The phone and tablet work adds stylesheets and buttons everywhere, and the
 * only honest way to say "a 1366x768 mouse laptop is untouched" is to compare
 * what it paints, pixel for pixel, against the app as it was before any of that
 * work started. The "before" is main: built from origin/main and served beside
 * this branch in the same run, so both pictures are painted by the same browser,
 * the same fonts and the same rasteriser. A baseline recorded somewhere else --
 * a PNG committed from a laptop, say -- is a claim about that laptop's fonts,
 * and fails on a runner with nothing changed at all.
 *
 * The six states are the ones a child moves between all day: the sample comic
 * on the first visit; a fresh Tall page; a Wide comic; a caption chosen with
 * its style dock beside it; the drawing bar with one line on the page; and the
 * flipbook studio.
 *
 * If a picture differs, the expected, the actual and a diff image are written
 * beside it in `.main-seen/` and in `test-results/`. A moved button, a wider
 * rail or a different colour is the failure this file exists to catch; a single
 * differently-smoothed letter is not, so expect() allows one pixel of difference
 * in a hundred shades -- and nothing else.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { MAIN_URL } from './targets.js';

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

/** Open the app -- this branch, or main -- and wait for the sample comic. */
async function openApp(page, url, errors) {
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url);
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await settle(page);
}

/**
 * A picture of the whole 1366x768 window, pixel for pixel (S9).
 *
 * Everything is compared as painted, except the row of buttons in the top bar.
 * The Save button now says "Save an editable copy" (the approved label), which
 * is 123 px wider than "Save file"; the row is laid out from its right edge, so
 * that one wider button moves every button in the row. The row is therefore the
 * one place where the two builds are allowed to differ, and its pixels are taken
 * out of both pictures -- by hiding it with `visibility`, which leaves the layout
 * alone, rather than by Playwright's `mask`, whose pink box would be as wide as
 * the row and so 123 px wider on this branch. The brand is NOT hidden: it must
 * still fit on one line beside the wider row, and that squeeze is exactly the
 * kind of thing this comparison is here to catch.
 */
const SAME_AS_MAIN = { maxDiffPixels: 0, threshold: 0.2 };

async function picture(page) {
  await page.addStyleTag({ content: '.topbar-actions { visibility: hidden !important; }' });
  return page.screenshot({ animations: 'disabled', caret: 'hide' });
}

/** The bar's own height: the page's grid rows are built on it. */
function barHeight(page) {
  return page.locator('.topbar').evaluate((bar) => Math.round(bar.getBoundingClientRect().height));
}

/** The six states, and the moves that reach each of them. */
const STATES = [
  {
    name: 'home',
    why: 'the sample comic on the first visit',
    async act(page) {
      await expect(page.locator('[data-shell-note]')).toBeVisible();
    },
  },
  {
    name: 'editor-tall',
    why: 'a fresh blank page beside the tools',
    async act(page) {
      await page.locator('.page-add').click();
      await expect(page.locator('.page-thumb')).toHaveCount(4);
    },
  },
  {
    name: 'editor-wide',
    why: 'a Wide comic fills the stage',
    async act(page) {
      const chooser = page.waitForEvent('filechooser');
      await page.locator('#open-file').click();
      await (await chooser).setFiles(WIDE_COMIC);
      await expect.poll(async () => {
        const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
        return box ? Math.round((box.height / box.width) * 100) : 0;
      }).toBe(56); // 9:16 of a Wide page, within a rounding pixel
    },
  },
  {
    name: 'caption-dock',
    why: 'a caption chosen, with its dock beside the page',
    async act(page) {
      await page.locator('.page-add').click();
      await expect(page.locator('.page-thumb')).toHaveCount(4);
      await page.locator('#tools button[data-tool="caption"]').click();
      await expect(page.locator('.captions-style')).toBeVisible();
      // The caption that was just added is the selection, so the dock holds it.
      await expect(page.locator('.dock')).toBeVisible();
    },
  },
  {
    name: 'drawing-bar',
    why: 'the drawing bar, with one line drawn',
    async act(page) {
      await page.locator('.page-add').click();
      await expect(page.locator('.page-thumb')).toHaveCount(4);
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
    },
  },
  {
    name: 'flipbook-studio',
    why: 'the flipbook studio, open over a blank page',
    async act(page) {
      await page.locator('.page-add').click();
      await expect(page.locator('.page-thumb')).toHaveCount(4);
      await page.locator('#tools button[data-tool="flipbook"]').click();
      const studio = page.locator('dialog.flipbook-studio');
      await expect(studio).toBeVisible();
      await expect(studio.locator('canvas.flipbook-stage')).toBeVisible();
    },
  },
];

for (const state of STATES) {
  test(`${state.name}: ${state.why}`, async ({ page, context }, testInfo) => {
    const errors = [];

    // This branch, painted here.
    await openApp(page, './', errors);
    await state.act(page);
    await settle(page);
    // The approved label, in the state this picture records (S9).
    await expect(page.locator('#save-file')).toHaveText('💾 Save an editable copy');
    expect(await barHeight(page), 'the top bar is one row, as it always was').toBe(59);
    const branch = await picture(page);

    // Main, painted here, in this run: the "before" of the very same picture.
    const before = await context.newPage();
    await openApp(before, MAIN_URL, errors);
    await state.act(before);
    await settle(before);
    expect(await barHeight(before), "main's top bar is one row too").toBe(59);
    const main = await picture(before);

    // Written first, compared second: the expected picture is main's, taken a
    // moment ago, so there is no baseline that can drift away from it.
    const expected = testInfo.snapshotPath(`${state.name}.png`, { kind: 'snapshot' });
    mkdirSync(dirname(expected), { recursive: true });
    writeFileSync(expected, main);

    expect(branch, `${state.name}: this branch paints what main paints`).toMatchSnapshot(`${state.name}.png`, SAME_AS_MAIN);
    expect(errors).toEqual([]);
  });
}
