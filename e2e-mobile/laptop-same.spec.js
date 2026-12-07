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
 * rail or a different colour is the failure this file exists to catch, and two
 * pictures taken by the same browser in the same run either are the same
 * picture or something moved: so the comparison allows no difference at all,
 * not one pixel and not one shade of one pixel (maxDiffPixels 0, threshold 0).
 *
 * Both pages are given a minute and a half: a cold run installs and builds
 * main before the first picture is taken, and six states over two builds is
 * more than Playwright's default 45 seconds on a slow machine.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { MAIN_URL } from './targets.js';

test.setTimeout(90000);

/** A Wide comic, three pages, used by the canvas and dock specs too. */
const WIDE_COMIC = fileURLToPath(new URL('../test/fixtures/wide-3page.comic', import.meta.url));

/** The checkout this spec runs in: main's own files are read from its git. */
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The words on this branch's Save button on a laptop (plan choice 5). */
const BRANCH_SAVE_LABEL = '💾 Save a copy';

/**
 * Refuse to run under `--update-snapshots`, before anything is pressed.
 *
 * The expected picture is main's, taken in this run and written over the
 * baseline every time, so the snapshot file is a run artifact and never a
 * committed one. Under `--update-snapshots` Playwright writes the *actual*
 * picture into that path instead: main's picture would be replaced by this
 * branch's, the comparison would then find them identical, and the one check
 * that says the laptop did not move would say nothing at all.
 * @param {import('@playwright/test').TestInfo} testInfo
 * @param {string} state
 */
function refuseSnapshotUpdates(testInfo, state) {
  const mode = testInfo.config.updateSnapshots;
  if (mode !== 'all' && mode !== 'changed') return;
  throw new Error(`--update-snapshots (${mode}) cannot be used with ${state}: this spec writes main's own picture over the baseline and compares against it straight away, so updating would write this branch's picture in its place and compare the branch with itself. Run the spec without that flag.`);
}

/**
 * Whatever main's own Save button says, read from main's own save code.
 *
 * The second build on the other port has to be main, not a second copy of this
 * branch: two copies of the branch would paint the same picture, pass every
 * assertion here, and say nothing about the laptop. Main's page does not hold
 * the words that reach the screen: `index.html` says "Save file" and then
 * `src/save/ui.js` renames the button as the page loads, so the words a
 * browser paints come from that file. Reading the file main was built from is
 * therefore the honest proof of which build answered, and it is the words
 * main itself puts on a laptop, not the ones this branch puts there.
 *
 * In CI the job hands us a checkout of main in MAIN_BUILD_DIR (main-build.js
 * builds it there), and its own source is read; the check then needs no git
 * ref at all (a shallow or detached checkout need not have origin/main).
 * Elsewhere the branch's own git has origin/main, and that is read instead.
 *
 * There is deliberately no fallback to a page: an unbuilt `index.html` holds
 * the words from before the rename, so it would name a label the browser never
 * shows -- the guard would pass while proving only that index.html had not
 * changed.
 * @returns {string}
 */
function mainSaveLabel() {
  const source = mainSaveSource();
  // Which constant main hands the button is main's business: take the name
  // from the line that puts it there, then read that constant's words.
  const puts = source.match(/getElementById\('save-file'\)[\s\S]*?\.textContent\s*=\s*([A-Za-z_$][\w$]*)/);
  if (!puts) {
    throw new Error("main's src/save/ui.js no longer says which words it puts on #save-file (looked for getElementById('save-file') ... .textContent = NAME): without that line this check cannot tell main from this branch");
  }
  const name = puts[1];
  const declared = source.match(new RegExp(`(?:export\\s+)?const\\s+${name}\\s*=\\s*'([^'\\n]*)'`));
  if (!declared || !declared[1].trim()) {
    throw new Error(`main's src/save/ui.js puts ${name} on #save-file but does not declare it as a single-quoted string: this check cannot tell main from this branch`);
  }
  return declared[1].trim();
}

/**
 * Main's own save code, `src/save/ui.js`: from CI's checkout of main, or from
 * the ref the branch's clone has.
 * @returns {string}
 */
function mainSaveSource() {
  const dir = process.env.MAIN_BUILD_DIR;
  if (dir) {
    const file = join(dir, 'src', 'save', 'ui.js');
    if (!existsSync(file)) {
      throw new Error(`MAIN_BUILD_DIR is ${dir}, but it holds no src/save/ui.js: the job hands us main's own checkout, source and all, and the Save words are read from it`);
    }
    return readFileSync(file, 'utf8');
  }
  try {
    return execFileSync('git', ['show', 'origin/main:src/save/ui.js'], { cwd: REPO_ROOT, encoding: 'utf8' });
  } catch {
    throw new Error("neither MAIN_BUILD_DIR nor origin/main:src/save/ui.js could be read: this check needs main's own save code, and will not guess the words");
  }
}

/**
 * The top bar's buttons, as the child sees them: in order, with their words and
 * whether they can be seen at all.
 *
 * The picture leaves this row out (its spacing is the approved change, so its
 * pixels legitimately differ), and that hiding would also hide a button that
 * moved, lost its words or vanished. This is the part the picture cannot say:
 * both builds must offer the same buttons in the same order, saying the same
 * words, in the same ones of them visible, in the same ones of them inside the
 * window and in the same ones of them enabled. The row is squeezed to fit one
 * line at 1366 px, so a button can be pushed past the window's edge -- and a
 * button whose enabled state changed would look the same in a hidden row --
 * without either picture saying a word: `inView` and `disabled` are what say it.
 * The Save button's own words are the approved difference and are compared
 * separately.
 * @param {import('@playwright/test').Page} page
 */
function actionsRow(page) {
  return page.locator('.topbar-actions button').evaluateAll((buttons) => buttons.map((button) => {
    const style = getComputedStyle(button);
    const box = button.getBoundingClientRect();
    return {
      id: button.id || '',
      // The approved label (S9) is the one word this row is allowed to change.
      text: button.id === 'save-file' ? '' : (button.textContent || '').replace(/\s+/g, ' ').trim(),
      visible: style.visibility !== 'hidden' && style.display !== 'none'
        && box.width > 0 && box.height > 0,
      // Wholly inside the window, not just measured: the row is laid out from
      // its right edge, so one wider button can push its left-hand neighbours
      // off the screen while the hidden row's pixels say nothing.
      inView: box.left >= 0 && box.right <= window.innerWidth,
      // A button that stopped being pressable is a different button to a child,
      // and no picture shows it.
      disabled: Boolean(button.disabled),
    };
  }));
}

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
 * Main's backup button says "Save an editable copy" and this branch's says
 * "Save a copy": the row is laid out from its right edge, so a wider button
 * moves every button in the row. That one row is therefore the only place
 * where the two builds are allowed to differ, and its pixels are taken out of
 * both pictures -- by hiding
 * it with `visibility`, which leaves the layout alone, rather than by
 * Playwright's `mask`, whose pink box would be as wide as the row and so a few
 * pixels wider on this branch. The row holds #saved, #my-comics, #open-file,
 * #save-file, #edit-words, the zoom buttons and Undo/Redo, so every button that
 * slides with the save words is inside it. The brand is NOT hidden: it must
 * still fit on one line beside the row, and that squeeze is exactly the kind of
 * thing this comparison is here to catch.
 */
const SAME_AS_MAIN = { maxDiffPixels: 0, threshold: 0 };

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
    refuseSnapshotUpdates(testInfo, state.name);
    const errors = [];

    // This branch, painted here.
    await openApp(page, './', errors);
    await state.act(page);
    await settle(page);
    // The laptop's own words, in the state this picture records (S9): the long
    // sentence is a phone's, where the copy is how a comic reaches the
    // home-screen app.
    await expect(page.locator('#save-file')).toHaveText(BRANCH_SAVE_LABEL);
    const branchRow = await actionsRow(page);

    // Main, painted here, in this run: the "before" of the very same picture.
    const before = await context.newPage();
    await openApp(before, MAIN_URL, errors);
    // The second build really is main, and not a second copy of this branch:
    // main's own Save words, read from main's own save code, and not the words
    // this branch paints. A run whose MAIN_URL answered with the branch would
    // compare the branch with itself, pass, and say nothing about the laptop.
    const mainLabel = mainSaveLabel();
    expect(mainLabel, 'MAIN_URL serves a build that is not main: MOB_PORT and MAIN_PORT must be two different builds').not.toBe(BRANCH_SAVE_LABEL);
    await expect(before.locator('#save-file')).toHaveText(mainLabel);
    await state.act(before);
    await settle(before);

    // The bar's own height is the page's first grid row, so it decides where
    // everything under it lands. It must be main's height, measured by the same
    // browser in this run -- not the number 59 typed here, which both builds
    // could drift away from together.
    const mainHeight = await barHeight(before);
    expect(mainHeight, "main's top bar is one row").toBeGreaterThan(0);
    expect(await barHeight(page), "this branch's top bar is exactly as tall as main's").toBe(mainHeight);

    // The picture leaves the actions row out, so the row is checked here: same
    // buttons, same order, same words, same ones of them visible.
    expect(await actionsRow(before), 'the two builds offer the same top-bar buttons, in the same order, saying the same words').toEqual(branchRow);

    const branch = await picture(page);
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
