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
 * What proves the second server really is main -- and not a second copy of this
 * branch, which would paint the same picture, pass every assertion here and say
 * nothing about the laptop -- is the build itself, and only the build:
 *
 *   1. The `index.html` MAIN_URL hands out is byte-identical to
 *      `${MAIN_BUILD_DIR}/dist/index.html`, the file main's own build wrote.
 *      Every asset URL in it carries a content hash, so this is the whole build
 *      answering, not just a page that happens to look right.
 *   2. `git -C $MAIN_BUILD_DIR rev-parse HEAD` is `origin/main`, when that ref
 *      exists (skipped, with a note, where the checkout has no refs at all).
 *
 * It deliberately reads no words out of main's source: main's save button is
 * about to say what this branch says (the merge brings the short laptop label
 * with it), so a label read from a file would prove nothing after the merge and
 * would turn this check red for every later PR. Nor does it read a label off
 * main's page: main's `index.html` holds the words from before the rename.
 *
 * The six states are the ones a child moves between all day: the sample comic
 * on the first visit; a fresh Tall page; a Wide comic; a caption chosen with
 * its style dock beside it; the drawing bar with one line on the page; and the
 * flipbook studio. Main's save-button words are not asserted anywhere: the
 * button row is taken out of both pictures and its words are left out of the
 * row comparison, exactly as before.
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
import { mainBuildDir } from './main-build.js';
import { SAVE_SHORT_LABEL } from '../src/save/labels.js';

test.setTimeout(90000);

/** A Wide comic, three pages, used by the canvas and dock specs too. */
const WIDE_COMIC = fileURLToPath(new URL('../test/fixtures/wide-3page.comic', import.meta.url));

/** The checkout this spec runs in: it is main's build that is proved here. */
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Where the build of main that MAIN_URL serves was made (CI hands it over). */
const MAIN_DIR = mainBuildDir();

/** The words on this branch's Save button on a laptop (plan choice 5). */
const BRANCH_SAVE_LABEL = SAVE_SHORT_LABEL;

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
 * One `git rev-parse`, or null when git cannot answer at all.
 *
 * A checkout with no history -- an archive, or a worktree whose repository has
 * no refs -- is not an error here: it is a machine that cannot be asked this
 * part of the question, and the note says which part went unasked.
 * @param {string[]} args
 * @param {string} cwd
 * @returns {string | null}
 */
function gitRef(args, cwd) {
  try {
    const out = execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

/**
 * Prove the second server serves main's build, from the build itself.
 *
 * The second build on the other port has to be main, not a second copy of this
 * branch: two copies of the branch would paint the same picture, pass every
 * assertion here, and say nothing about the laptop. The words on the button
 * were once the proof, because main renamed it to words no page held; after
 * this PR merges main says what the branch says, so those words prove nothing
 * and the check has to stand on the build:
 *
 *   1. The `index.html` MAIN_URL hands out is byte-identical to the one main's
 *      build wrote into `${MAIN_BUILD_DIR}/dist/`. Every asset URL in a built
 *      index.html carries a content hash, so the file says which build it came
 *      from: a server answering with this branch's build cannot hand out main's
 *      bytes, and a stale build on that port cannot hand out today's.
 *   2. `git -C $MAIN_BUILD_DIR rev-parse HEAD` is `origin/main`, so the build
 *      that wrote that file was made from main's commit and not from a checkout
 *      of something else under that name. The ref is looked for in the build's
 *      own repository first (that is where git resolves it for a CI worktree),
 *      then in this checkout; where neither has one, the note says so and the
 *      check stands on the bytes alone.
 *
 * Where the build itself is missing, this throws rather than guessing: a run
 * with no `dist/index.html` in MAIN_BUILD_DIR cannot say what answered, and a
 * silent pass would be the very thing this file exists to prevent.
 * @param {import('@playwright/test').APIRequestContext} request
 */
async function expectServerServesMain(request) {
  const built = join(MAIN_DIR, 'dist', 'index.html');
  if (!existsSync(built)) {
    throw new Error(`no ${built}: this spec proves which build answered from the build itself, and MAIN_BUILD_DIR (CI hands it a checkout of main) must hold one`);
  }
  // index.html is served as the folder's own file; the trailing name keeps a
  // server that redirects to a directory listing from passing for a page.
  const response = await request.get(`${MAIN_URL}index.html`);
  expect(response.ok(), `MAIN_URL answers with main's index.html (${response.status()})`).toBe(true);
  const served = await response.body();
  const wrote = readFileSync(built);
  expect(served.length, `MAIN_URL hands out the file main's build wrote (${served.length} bytes served, ${wrote.length} written)`).toBe(wrote.length);
  expect(served.equals(wrote), 'MAIN_URL serves main\'s own build: MOB_PORT and MAIN_PORT must be two different builds, and MAIN_BUILD_DIR must hold the one on MAIN_PORT').toBe(true);

  // The build's own commit, when this machine can be asked. In CI the job
  // makes MAIN_BUILD_DIR a detached worktree of origin/main, so the ref lives
  // in the branch's repository and answers from inside the worktree too.
  const head = gitRef(['rev-parse', 'HEAD'], MAIN_DIR);
  const want = gitRef(['rev-parse', 'origin/main'], MAIN_DIR) || gitRef(['rev-parse', 'origin/main'], REPO_ROOT);
  if (!head || !want) {
    // A run that was handed main's build is held to the commit as well as the
    // bytes: CI makes MAIN_BUILD_DIR a worktree of origin/main (and setting it
    // by hand says the same thing), so a ref that cannot be read there means
    // the build's provenance is unknown, and bytes that happen to match would
    // let a build of some other commit pass for main.
    if (process.env.CI || process.env.MAIN_BUILD_DIR) {
      throw new Error(`no git ref to compare: HEAD=${head || 'unknown'}, origin/main=${want || 'absent'} (MAIN_BUILD_DIR ${MAIN_DIR}); a CI or MAIN_BUILD_DIR run must be able to say which commit its build came from, so fetch main into that checkout (git fetch --no-tags origin main) before the tests run`);
    }
    // Logged, not silently dropped: the bytes are the whole proof here.
    console.log(`[laptop-same] no git ref to compare: HEAD=${head || 'unknown'}, origin/main=${want || 'absent'} (MAIN_BUILD_DIR ${MAIN_DIR}); main is proved by the served bytes alone`);
    return;
  }
  expect(head, "the build MAIN_URL serves was made from origin/main, not from another checkout under the same name").toBe(want);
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
      // off the screen while the hidden row's pixels say nothing. One pixel of
      // tolerance each side: a fractional layout rounds differently between
      // the two builds by a hair, and the window's own width is the
      // documentElement's client width (innerWidth includes the scrollbar the
      // phone layout may or may not draw).
      inView: box.left >= -1 && box.right <= document.documentElement.clientWidth + 1,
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
 * The save button's words are the approved difference between the two builds
 * today ("Save an editable copy" there, "Save a copy" here, and both after the
 * merge): the row is laid out from its right edge, so a wider button moves
 * every button in the row. That one row is therefore the only place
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

/*
 * The page pictures inside the bottom strip are the second approved difference
 * (2026-12-10, owner's OK): on this branch they are sized to fit the strip at
 * 1366x768 instead of running past its lower edge. Only the <img> inside each
 * strip button is hidden, with `visibility` so nothing moves; the buttons, their
 * borders and the rest of the strip are still compared pixel for pixel, and
 * mob-laptop-strip.spec.js measures that the pictures now fit. Once main has
 * the fitted strip this line can go again.
 */
async function picture(page) {
  await page.addStyleTag({ content: '.topbar-actions, .page-thumb img { visibility: hidden !important; }' });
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
  test(`${state.name}: ${state.why}`, async ({ page, context, request }, testInfo) => {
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

    // The second build really is main, and not a second copy of this branch:
    // proved from the build on MAIN_PORT, before its picture is taken. A run
    // whose MAIN_URL answered with the branch would compare the branch with
    // itself, pass, and say nothing about the laptop. Main's own Save words are
    // not part of that proof, and are not asserted here or anywhere else: the
    // merge makes them this branch's words, and the row is out of the picture.
    await expectServerServesMain(request);

    // Main, painted here, in this run: the "before" of the very same picture.
    const before = await context.newPage();
    await openApp(before, MAIN_URL, errors);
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
