/**
 * The dock on a phone (piece "mob-dock"), at 390x844 portrait and 844x390
 * landscape.
 *
 * On a phone the dock is no longer a floating panel over the page: portrait
 * gets a bottom sheet at most 45% of the window tall that folds to one row,
 * landscape gets a right drawer 280 px wide that takes its own width. Either
 * way it takes that room *from the stage*, so the view refits the page into
 * what is left and the selected thing can never be under the sheet.
 *
 * The object's box is read from the .comic file the app really writes (💾 Save
 * file) and mapped through the drawn page, the way e2e/dock.spec.js does it, so
 * the check is on what the app saved, not on a label. All the numbers come from
 * the page's own boxes, the ones a fixed sheet is placed with.
 */
/* global document, window, CustomEvent, requestAnimationFrame */
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';
import { addPage } from './joined.js';

/** The comic the app writes, parsed. */
async function savedComic(page) {
  // The top bar is wider than a phone, so the save button is not where a finger
  // could reach it: press it in the page instead, which is the same click its
  // own handler listens for.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => /** @type {HTMLElement} */ (document.getElementById('save-file')).click()),
  ]);
  const entries = unzipSync(new Uint8Array(readFileSync(await download.path())));
  return JSON.parse(strFromU8(entries['comic.json']));
}

/** The blank page the test adds: the strip's second page, which it opens on. */
function addedPage(comic) {
  return comic.pages[1];
}

/** The newest object of one type on a page. */
function newest(comicPage, type) {
  const objects = comicPage.objects || [];
  for (let i = objects.length - 1; i >= 0; i -= 1) {
    if (objects[i].type === type) return objects[i];
  }
  throw new Error(`no ${type} on the added page`);
}

/** Page units to viewport pixels, through the drawn page's own box. */
function mapper(pageBox, comic) {
  const scale = pageBox.width / comic.page.width;
  return (object) => ({
    x: pageBox.x + object.x * scale,
    y: pageBox.y + object.y * scale,
    width: object.w * scale,
    height: object.h * scale,
  });
}

/** True when two boxes overlap by more than a pixel each way. */
function overlaps(a, b) {
  return Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1
    && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;
}

/**
 * Every box the dock and the page are placed from, once they have stopped
 * moving.
 *
 * The dock places itself on an animation frame, and taking its room from the
 * stage makes the view fit the page again on the frame after that, so a box
 * read too early is a box from the layout before the sheet. Waiting for two
 * frames with no change at all waits for the whole of it, without assuming how
 * long any one part takes.
 */
async function settled(thePage) {
  const read = () => thePage.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    };
    return {
      page: box('#stage canvas.lower-canvas'),
      stage: box('#stage'),
      dock: box('.dock'),
      viewport: { width: window.innerWidth, height: window.innerHeight },
    };
  });
  let last = JSON.stringify(await read());
  for (let i = 0; i < 40; i += 1) {
    await thePage.evaluate(() => new Promise((done) => {
      requestAnimationFrame(() => requestAnimationFrame(done));
    }));
    const now = JSON.stringify(await read());
    if (now === last) return JSON.parse(now);
    last = now;
  }
  return JSON.parse(last);
}

/** Open the app on a blank second page, ready for one object. */
async function blankPage(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  // The strip's ➕ is inside the Pages tray on a phone (the shell's join-up),
  // and in its old place on a laptop.
  await addPage(page);
  await expect(page.locator('.page-thumb')).toHaveCount(4);
}

/** The three kinds of thing the dock styles, one at a time. */
const ADDS = [
  ['b', 'bubble', '.bubbles-pop'],
  ['t', 'caption', '.captions-style'],
  ['s', 'sfx', '.captions-popover'],
];

/** The sheet is under the stage, and the page is refitted clear of it. */
async function expectSheetClearOfPage(page) {
  const found = await settled(page);
  const { dock, stage, page: drawn, viewport } = found;
  expect(dock, 'no dock').not.toBeNull();

  // Nothing is drawn over the stage: the sheet took its room from it.
  expect(overlaps(dock, stage), 'the sheet covers the stage').toBe(false);
  expect(dock.y, 'the sheet starts below the stage').toBeGreaterThanOrEqual(stage.y + stage.height - 1);

  // The page itself is above the sheet, so every thing on it is too.
  expect(drawn.y + drawn.height, 'the page runs under the sheet').toBeLessThanOrEqual(dock.y + 1);

  // At most 45% of the window tall, and a row of page left above it.
  expect(dock.height, 'the sheet is taller than 45% of the window')
    .toBeLessThanOrEqual(Math.round(viewport.height * 0.45) + 1);
  expect(drawn.height, 'no page left above the sheet').toBeGreaterThan(60);

  // Inside the window, on every edge.
  expect(dock.x).toBeGreaterThanOrEqual(-1);
  expect(dock.x + dock.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(dock.y + dock.height).toBeLessThanOrEqual(viewport.height + 1);
  return found;
}

/** The drawer is right of the stage, and the page is clear of it. */
async function expectDrawerClearOfPage(page) {
  const found = await settled(page);
  const { dock, stage, page: drawn } = found;
  expect(dock, 'no dock').not.toBeNull();

  expect(overlaps(dock, stage), 'the drawer covers the stage').toBe(false);
  expect(dock.x, 'the drawer is not on the right of the stage')
    .toBeGreaterThanOrEqual(stage.x + stage.width - 1);
  expect(drawn.x + drawn.width, 'the page runs under the drawer').toBeLessThanOrEqual(dock.x + 1);
  // It takes its own width, and the whole height of the stage.
  expect(Math.round(dock.width)).toBe(280);
  expect(Math.round(dock.height)).toBe(Math.round(stage.height));
  return found;
}

/** Every control in the dock is at least 44 px and can be tapped where drawn. */
async function expectControlsTappable(page) {
  const sections = page.locator('.dock .dock-section:not([hidden])');
  const count = await sections.count();
  expect(count).toBeGreaterThan(0);
  let checked = 0;
  for (let s = 0; s < count; s += 1) {
    const section = sections.nth(s);
    const head = section.locator('.dock-section-head').first();
    if (await head.getAttribute('aria-expanded') === 'false') await head.click();
    const buttons = section.locator('button');
    const total = await buttons.count();
    for (let i = 0; i < total; i += 1) {
      const button = buttons.nth(i);
      if (!(await button.isVisible())) continue;
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      const name = (await button.textContent() || '').trim() || 'a control';
      expect(box.height, `${name} is shorter than a finger`).toBeGreaterThanOrEqual(43);
      const reached = await button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return Boolean(hit && (hit === el || el.contains(hit)));
      });
      expect(reached, `${name} cannot be tapped`).toBe(true);
      checked += 1;
    }
  }
  expect(checked).toBeGreaterThan(6);
}

test.describe('a phone held upright', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the dock is a bottom sheet, and the selected thing is never under it', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await blankPage(page);

    for (const [key, type, panel] of ADDS) {
      await page.keyboard.press(key);
      await expect(page.locator(panel)).toBeVisible();
      await expect(page.locator('.dock')).toBeVisible();
      await expect(page.locator('.dock')).toHaveClass(/dock-sheet/);

      const found = await expectSheetClearOfPage(page);
      // The saved object's own box, mapped where the page draws it now.
      const comic = await savedComic(page);
      const object = newest(addedPage(comic), type);
      const box = mapper(found.page, comic)(object);
      expect(overlaps(found.dock, box), `the sheet covers the ${type}`).toBe(false);
    }

    // The caption's are the tallest set of controls in the app: all reachable.
    await expectControlsTappable(page);
    expect(errors).toEqual([]);
  });

  test('the grab folds the sheet to one row and gives the page its room back', async ({ page }) => {
    await blankPage(page);
    await page.keyboard.press('t');
    await expect(page.locator('.dock')).toBeVisible();
    const open = await expectSheetClearOfPage(page);

    const grab = page.locator('.dock-grab');
    await expect(grab).toBeVisible();
    expect((await grab.boundingBox()).height).toBeGreaterThanOrEqual(43);

    await grab.click();
    await expect(page.locator('.dock')).toHaveClass(/dock-tucked/);
    await expect(grab).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('.dock-section').first()).toBeHidden();

    const tucked = await expectSheetClearOfPage(page);
    expect(tucked.dock.height, 'a tucked sheet is one row').toBeLessThan(open.dock.height / 2);
    // The stage grew by most of what the sheet gave back, so the page did too.
    expect(tucked.stage.height).toBeGreaterThan(open.stage.height);
    expect(tucked.page.height).toBeGreaterThan(open.page.height);

    // And a tap brings it all back.
    await grab.click();
    await expect(page.locator('.dock-section').first()).toBeVisible();
    await expectSheetClearOfPage(page);
  });

  test('another sheet takes the screen, and the next selection brings the dock back', async ({ page }) => {
    await blankPage(page);
    await page.keyboard.press('t');
    await expect(page.locator('.dock')).toBeVisible();
    const open = await expectSheetClearOfPage(page);

    // The pages tray (piece "mob-pages") says it opened. The dock answers by
    // putting `data-sheet-press="1"` on itself, and the answer is read in the
    // same evaluate as the announce: the word is only up for the press's
    // quarter second, and a second round trip can outlast it -- which would
    // make the wait below pass on a dock that never said anything at all.
    const pressed = await page.evaluate(() => {
      document.dispatchEvent(new CustomEvent('comic:sheet-open', { bubbles: true, detail: { id: 'pages' } }));
      return /** @type {HTMLElement | null} */ (document.querySelector('.dock'))?.dataset.sheetPress;
    });
    expect(pressed, 'the dock says the press is still running').toBe('1');
    await expect(page.locator('.dock')).toBeHidden();
    // The stage got its full height back, so the page is as big as it can be.
    const alone = await settled(page);
    expect(alone.stage.height).toBeGreaterThan(open.stage.height);

    // A sheet's own press may move the selection itself (the tray clears what
    // the page being left had selected), so the dock gives that press a quarter
    // of a second before a new selection is taken as the child's own. The dock
    // says when that moment is over: `data-sheet-press` is on it for exactly
    // that window. Wait for the word to go, not for a guessed number of
    // milliseconds, and a tap after it is news again.
    await expect(page.locator('.dock')).not.toHaveAttribute('data-sheet-press');

    // Picking another thing opens the dock again.
    await page.keyboard.press('b');
    await expect(page.locator('.dock')).toBeVisible();
    await expect(page.locator('.dock')).toHaveClass(/dock-sheet/);
    await expectSheetClearOfPage(page);
  });
});

test.describe('a big phone held upright', () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test('is a bottom sheet too, at 412x915', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await blankPage(page);

    for (const [key, type, panel] of ADDS) {
      await page.keyboard.press(key);
      await expect(page.locator(panel)).toBeVisible();
      await expect(page.locator('.dock')).toHaveClass(/dock-sheet/);
      const found = await expectSheetClearOfPage(page);
      const comic = await savedComic(page);
      const object = newest(addedPage(comic), type);
      expect(overlaps(found.dock, mapper(found.page, comic)(object))).toBe(false);
    }
    expect(errors).toEqual([]);
  });
});

test.describe('a phone on its side', () => {
  test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

  test('the dock is a right drawer that takes its own width', async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await blankPage(page);

    for (const [key, type, panel] of ADDS) {
      await page.keyboard.press(key);
      await expect(page.locator(panel)).toBeVisible();
      await expect(page.locator('.dock')).toBeVisible();
      await expect(page.locator('.dock')).toHaveClass(/dock-drawer/);

      const found = await expectDrawerClearOfPage(page);
      const comic = await savedComic(page);
      const object = newest(addedPage(comic), type);
      const box = mapper(found.page, comic)(object);
      expect(overlaps(found.dock, box), `the drawer covers the ${type}`).toBe(false);
    }

    await expectControlsTappable(page);
    expect(errors).toEqual([]);
  });

  test('every control in the drawer is a finger target', async ({ page }) => {
    await blankPage(page);
    await page.keyboard.press('t');
    await expect(page.locator('.dock-drawer')).toBeVisible();
    await expectControlsTappable(page);
  });
});

test.describe('a laptop window', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test("keeps today's dock: beside the page, no grab, no room taken", async ({ page }) => {
    await blankPage(page);
    await page.keyboard.press('t');
    await expect(page.locator('.dock')).toBeVisible();
    await expect(page.locator('.dock')).toHaveClass(/dock-side/);
    await expect(page.locator('.dock-grab')).toHaveCount(0);

    const found = await settled(page);
    // The stage still fills its grid area: nothing was taken from it.
    expect(found.stage.height).toBeGreaterThan(500);
    expect(Math.round(found.stage.width)).toBe(1366 - 168);
    // The dock is beside the page, not on it.
    expect(found.dock.x >= found.page.x + found.page.width
      || found.dock.x + found.dock.width <= found.page.x).toBe(true);
  });
});
