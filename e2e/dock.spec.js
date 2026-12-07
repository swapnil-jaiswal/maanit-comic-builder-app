/**
 * The one contextual dock (round 2, Fable #6): at 1366x768 on a Tall page the
 * object bar and the style panels of bubbles, captions and sound words sit
 * beside the page; on a Wide page, where there is no room, they float above or
 * below the selected object. In both cases the selected object must stay
 * uncovered, everything must stay inside the stage (clear of the page strip),
 * and every control must be reachable.
 *
 * The object's box is read from the .comic file the app really writes (💾 Save
 * file) and mapped through the drawn page, the same way e2e/bubbles-v4.spec.js
 * does it, so the check is on what the app saved, not on a label.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';

const WIDE_FIXTURE = fileURLToPath(new URL('../test/fixtures/wide-3page.comic', import.meta.url));

/** The comic the app writes, parsed. */
async function savedComic(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#save-file').click(),
  ]);
  const entries = unzipSync(new Uint8Array(readFileSync(await download.path())));
  return JSON.parse(strFromU8(entries['comic.json']));
}

/** The objects of the blank page the test adds (page 2). */
function objectsOn(comic) {
  return comic.pages[1].objects;
}

/** The newest object of one type on that page. */
function newest(comic, type) {
  const objects = objectsOn(comic);
  for (let i = objects.length - 1; i >= 0; i -= 1) {
    if (objects[i].type === type) return objects[i];
  }
  throw new Error(`no ${type} on the page`);
}

/** Page units to viewport pixels, through the drawn page's own box. */
async function mapper(page, comic) {
  const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const scale = box.width / comic.page.width;
  return (object) => ({
    x: box.x + object.x * scale,
    y: box.y + object.y * scale,
    width: object.w * scale,
    height: object.h * scale,
  });
}

/** True when two boxes overlap by more than a pixel each way. */
function overlaps(a, b) {
  return Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1
    && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;
}

/** Every floating panel the dock speaks for (each keeps its own class). */
const PANELS = ['.dock', '.objects-bar', '.bubbles-pop', '.captions-style', '.captions-popover', '.sounds-bar', '.characters-pop'];

/**
 * Nothing the dock shows may cover the selected object: not the dock itself,
 * and not one of the panels inside it.
 */
async function expectUncovered(page, box, name) {
  for (const selector of PANELS) {
    const panel = page.locator(selector);
    if (await panel.count() === 0) continue;
    if (!(await panel.isVisible())) continue;
    const where = await panel.boundingBox();
    expect(where, `${selector} has no box`).not.toBeNull();
    expect(overlaps(where, box), `${selector} covers the selected ${name}`).toBe(false);
  }
}

/** The dock stays inside the stage, so it can never reach the page strip. */
async function expectInsideStage(page) {
  const dock = await page.locator('.dock').boundingBox();
  const stage = await page.locator('#stage').boundingBox();
  expect(dock.x).toBeGreaterThanOrEqual(stage.x - 1);
  expect(dock.y).toBeGreaterThanOrEqual(stage.y - 1);
  expect(dock.x + dock.width).toBeLessThanOrEqual(stage.x + stage.width + 1);
  expect(dock.y + dock.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
}

/**
 * Every control in the dock can be scrolled to and tapped where it is drawn.
 * Each section that has a panel in it is opened first (a folded section is a
 * control of its own), then every button is checked: inside the stage, after
 * its own scroll, and reachable by a tap in its middle.
 */
async function expectControlsReachable(page) {
  const sections = page.locator('.dock-section:not([hidden])');
  const sectionCount = await sections.count();
  expect(sectionCount).toBeGreaterThan(0);
  const stage = await page.locator('#stage').boundingBox();
  let checked = 0;
  for (let s = 0; s < sectionCount; s += 1) {
    const section = sections.nth(s);
    const head = section.locator('.dock-section-head').first();
    if (await head.getAttribute('aria-expanded') === 'false') await head.click();
    const buttons = section.locator('button');
    const count = await buttons.count();
    for (let i = 0; i < count; i += 1) {
      const button = buttons.nth(i);
      // A button the selection does not offer (Flip on words, Snap without a
      // panel) is put away by its package: there is nothing to reach.
      if (!(await button.isVisible())) continue;
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      expect(box, 'a control has no box').not.toBeNull();
      const name = (await button.textContent() || '').trim() || 'a control';
      expect(box.x, `${name} is off the left of the stage`).toBeGreaterThanOrEqual(stage.x - 1);
      expect(box.y, `${name} is above the stage`).toBeGreaterThanOrEqual(stage.y - 1);
      expect(box.x + box.width, `${name} runs past the right of the stage`).toBeLessThanOrEqual(stage.x + stage.width + 1);
      expect(box.y + box.height, `${name} runs past the bottom of the stage`).toBeLessThanOrEqual(stage.y + stage.height + 1);
      const reached = await button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return Boolean(hit && (hit === el || el.contains(hit)));
      });
      expect(reached, `${name} cannot be tapped`).toBe(true);
      checked += 1;
    }
  }
  expect(checked).toBeGreaterThan(8);
}

/** A fresh blank page on the open comic, ready for one object. */
async function blankPage(page) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
}

test('a Tall page: the dock sits beside the page, clear of the bubble, caption and sound word', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await blankPage(page);

  // ---- a bubble, with its seven styles and its Style popover ----
  await page.keyboard.press('b');
  await expect(page.locator('.bubbles-pop')).toBeVisible();
  await expect(page.locator('.dock')).toBeVisible();
  await expect(page.locator('.dock')).toHaveClass(/dock-side/);

  let comic = await savedComic(page);
  const bubble = newest(comic, 'bubble');
  let box = (await mapper(page, comic))(bubble);
  await expectUncovered(page, box, 'bubble');

  // The page's own box is beside the dock, not under it.
  const dockBox = await page.locator('.dock').boundingBox();
  const pageBox = await page.locator('#stage canvas.lower-canvas').boundingBox();
  expect(dockBox.x >= pageBox.x + pageBox.width || dockBox.x + dockBox.width <= pageBox.x,
    'the dock sits beside the page, not on it').toBe(true);
  await expectInsideStage(page);

  // 🎨 Style opens the words' controls: still nothing covers the bubble.
  await page.locator('.bubbles-pop .bubbles-look').click();
  await expect(page.locator('.bubbles-pop .bubbles-look-pop')).toBeVisible();
  await expectUncovered(page, box, 'bubble');

  // ---- a caption, with its big style popover ----
  await page.keyboard.press('t');
  await expect(page.locator('.captions-style')).toBeVisible();
  comic = await savedComic(page);
  const caption = newest(comic, 'caption');
  box = (await mapper(page, comic))(caption);
  await expectUncovered(page, box, 'caption');
  await expectInsideStage(page);
  // The caption's controls are the tallest set in the app: all reachable.
  await expectControlsReachable(page);

  // ---- a sound word, with the sound bar and the sound words picker ----
  await page.keyboard.press('s');
  await expect(page.locator('.captions-popover')).toBeVisible();
  await expect(page.locator('.sounds-bar')).toBeVisible();
  comic = await savedComic(page);
  const sfx = newest(comic, 'sfx');
  box = (await mapper(page, comic))(sfx);
  await expectUncovered(page, box, 'sound word');
  await expectInsideStage(page);
  await expectControlsReachable(page);

  expect(errors).toEqual([]);
});

test('a Wide page: the dock floats above or below the sound word, still clear of it and of the page strip', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();

  // The checked-in Wide comic, opened the way a child opens one.
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(WIDE_FIXTURE);
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);

  // A bubble, a caption and a sound word, each checked while it is the one
  // selected (the dock follows the newest object).
  const checks = [
    async () => { await page.keyboard.press('b'); return 'bubble'; },
    async () => { await page.keyboard.press('t'); return 'caption'; },
    async () => { await page.keyboard.press('s'); return 'sfx'; },
  ];
  for (const add of checks) {
    const type = await add();
    await expect(page.locator('.dock')).toBeVisible();
    await expect(page.locator('.dock')).toHaveClass(/dock-float/);
    const comic = await savedComic(page);
    const object = newest(comic, type);
    const box = (await mapper(page, comic))(object);
    await expectUncovered(page, box, type);
    await expectInsideStage(page);
    // No room beside a Wide page: the dock is above or below the object.
    const dock = await page.locator('.dock').boundingBox();
    expect(dock.y >= box.y + box.height || dock.y + dock.height <= box.y,
      `the dock is above or below the ${type}, not over it`).toBe(true);
  }
  await expectControlsReachable(page);
  expect(errors).toEqual([]);
});

test('the dock hides while the child is drawing', async ({ page }) => {
  await blankPage(page);
  await page.keyboard.press('b');
  await expect(page.locator('.dock')).toBeVisible();

  await page.locator('#tools button[data-tool="draw"]').click();
  await expect(page.locator('.draw-done')).toBeVisible();
  await expect(page.locator('.dock')).toBeHidden();

  await page.locator('.draw-done').click();
  await expect(page.locator('.dock')).toBeVisible();
});

/**
 * At 1366x768 the characters picker and the expression bar are dock sections:
 * they keep their own class, cards and "🧍 <name>" names but the dock owns
 * where they sit, so neither can reach past the dock's right edge (the follow-
 * up from the dock change) and neither covers the character it acts on.
 */
test('a Tall page: the characters picker and expression bar sit inside the dock', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await blankPage(page);

  // The picker, opened the way the Character tool opens it.
  await page.locator('#tools button[data-tool="character"]').click();
  const picker = page.getByRole('dialog', { name: 'Add a character' });
  await expect(picker).toBeVisible();
  await expect(page.locator('.dock')).toBeVisible();
  await expect(page.locator('#contextual-dock .characters-pop')).toHaveCount(1);

  let dock = await page.locator('.dock').boundingBox();
  let found = await picker.boundingBox();
  // Inside the dock: never out past its right edge, where it used to float.
  // (The picker is taller than the dock and scrolls inside its body, so only
  // its top and its left/right edges have to be inside.)
  expect(found.x).toBeGreaterThanOrEqual(dock.x - 1);
  expect(found.x + found.width).toBeLessThanOrEqual(dock.x + dock.width + 1);
  expect(found.y).toBeGreaterThanOrEqual(dock.y - 1);

  // Adding one selects it: the expression bar takes a section of its own.
  await picker.getByRole('button', { name: '🧍 JJ', exact: true }).click();
  await expect(picker).toBeHidden();
  const bar = page.locator('.characters-pop[aria-label="Expression"]');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveCount(1);

  dock = await page.locator('.dock').boundingBox();
  found = await bar.boundingBox();
  expect(found.x).toBeGreaterThanOrEqual(dock.x - 1);
  expect(found.x + found.width).toBeLessThanOrEqual(dock.x + dock.width + 1);

  // The dock and every panel in it stay clear of the character it acts on.
  const comic = await savedComic(page);
  const figure = newest(comic, 'character');
  const box = (await mapper(page, comic))(figure);
  expect(overlaps(dock, box), 'the dock covers the character').toBe(false);
  await expectUncovered(page, box, 'character');
  await expectInsideStage(page);

  expect(errors).toEqual([]);
});

/** A blank page on the sample Tall comic or on the checked-in Wide one. */
async function blankPageOf(page, shape) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  if (shape === 'wide') {
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#open-file').click();
    await (await chooser).setFiles(WIDE_FIXTURE);
    await expect(page.locator('.page-thumb')).toHaveCount(3);
  }
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
}

/** No two of these selector's visible boxes may intersect at 1366x768. */
async function expectNoOverlapAmong(page, selectors) {
  const boxes = [];
  for (const selector of selectors) {
    const panel = page.locator(selector).first();
    if (await panel.count() === 0 || !(await panel.isVisible())) continue;
    const where = await panel.boundingBox();
    if (where) boxes.push({ selector, where });
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      expect(overlaps(boxes[i].where, boxes[j].where),
        `${boxes[i].selector} intersects ${boxes[j].selector}`).toBe(false);
    }
  }
}

/**
 * The Story text panel is a 360 px dialog on the right, exactly where a Tall
 * page's dock sits. It now takes the screen alone: the dock steps aside while
 * the panel is open, so the two boxes can never intersect on a Tall or a Wide
 * page, and the dock comes back when the panel closes.
 */
for (const shape of ['Tall', 'Wide']) {
  test(`the Story text panel and the dock never share the screen, on a ${shape} page`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await blankPageOf(page, shape === 'Wide' ? 'wide' : 'tall');

    // A character, so the dock is up with both of its sections to be covered.
    await page.locator('#tools button[data-tool="character"]').click();
    await page.getByRole('button', { name: '🧍 JJ', exact: true }).click();
    await expect(page.locator('.dock')).toBeVisible();

    await page.locator('#tools button[data-tool="story"]').click();
    const panel = page.locator('.captions-panel');
    await expect(panel).toBeVisible();
    // The dock stands down: no two visible floating boxes share the screen.
    await expect(page.locator('.dock')).toBeHidden();
    await expectNoOverlapAmong(page, ['.dock', '.captions-panel']);

    // Closing the panel brings the dock back, still clear of the character.
    await panel.locator('.captions-close').click();
    await expect(panel).toBeHidden();
    await expect(page.locator('.dock')).toBeVisible();
    const comic = await savedComic(page);
    const box = (await mapper(page, comic))(newest(comic, 'character'));
    expect(overlaps(await page.locator('.dock').boundingBox(), box), `the dock covers the character on a ${shape} page`).toBe(false);
    await expectNoOverlapAmong(page, ['.dock', '.captions-panel']);

    expect(errors).toEqual([]);
  });
}
