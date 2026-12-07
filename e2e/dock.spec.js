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
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate';
import { test, expect } from '@playwright/test';
import { readyMadePick } from './helpers.js';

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
 * Let the dock do its own placement pass.
 *
 * The dock never lays itself out straight from an event: a click changes the
 * selection, the dock hears it, and it queues the placement pass on the next
 * animation frame (nextFrame() in src/ui/dock.js). A box read in the same task
 * as the click is the box the dock had for the object before it, so every read
 * of where the dock ended up waits for the frame it put its pass in first.
 */
async function dockSettled(page) {
  await page.evaluate(() => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(done));
  }));
}

/** The id of the page a written-out .comic file opens on. */
function firstPageId(file) {
  const entries = unzipSync(new Uint8Array(readFileSync(file)));
  return JSON.parse(strFromU8(entries['comic.json'])).pages[0].id;
}

/**
 * Start listening for the app's own "this page is drawn" signal.
 *
 * Opening a .comic file refits the canvas (which clears it) and draws the new
 * page's objects a moment later; until then the canvas shows the comic that
 * was left, or nothing at all. A click that lands in that gap hits no object,
 * so nothing is selected and the dock, rightly, has nothing to show. The view
 * says when a page is drawn (#stage's page-rendered, with the page's id), so
 * the click can wait for the page it is aimed at. Listen before the file is
 * opened: the draw comes later than the click that opens it.
 */
async function watchForDraw(page, pageId) {
  await page.evaluate((id) => {
    window.__pageDrawn = new Promise((resolve) => {
      const stage = document.getElementById('stage');
      const onDraw = (event) => {
        if (event.detail && event.detail.pageId === id) {
          stage.removeEventListener('page-rendered', onDraw);
          resolve();
        }
      };
      stage.addEventListener('page-rendered', onDraw);
    });
  }, pageId);
}

/** Wait for the page watchForDraw() was set up for to be on the canvas. */
async function drawnPage(page) {
  await page.evaluate(() => window.__pageDrawn);
}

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
  await dockSettled(page);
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
  await dockSettled(page);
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
  await watchForDraw(page, firstPageId(WIDE_FIXTURE));
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(WIDE_FIXTURE);
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  // The page strip answers before the Wide page is drawn, and a blank page
  // added in that gap would still sit on the canvas of the comic being left:
  // wait for the page itself, or the boxes mapped below are read off the old
  // one.
  await drawnPage(page);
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
    await dockSettled(page);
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
 * A child can drag a bubble anywhere, including under the dock, which is fixed
 * and would swallow the drop. The dock steps away for the whole gesture and
 * comes back where the object now is.
 */
test('the dock steps away while an object is dragged, and comes back after', async ({ page }) => {
  await blankPage(page);
  await page.keyboard.press('b');
  await expect(page.locator('.dock')).toBeVisible();

  const comic = await savedComic(page);
  const box = (await mapper(page, comic))(newest(comic, 'bubble'));
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 40, { steps: 6 });

  // Mid-drag: no floating dock for the pointer to land on.
  await expect(page.locator('.dock')).toBeHidden();

  await page.mouse.move(from.x + 120, from.y + 80, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.dock')).toBeVisible();

  // And it is placed from where the bubble ended up, still clear of it.
  const final = await savedComic(page);
  const after = (await mapper(page, final))(newest(final, 'bubble'));
  const dock = await page.locator('.dock').boundingBox();
  expect(overlaps(dock, after), 'the dock covers the bubble it was dragged with').toBe(false);
  await expectInsideStage(page);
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
  // The ready-made blocky JJ — the sample's own JJ is a block-world figure.
  await readyMadePick(picker, 'JJ').click();
  await expect(picker).toBeHidden();
  const bar = page.locator('.characters-pop[aria-label="Expression"]');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveCount(1);
  await dockSettled(page);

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
    await watchForDraw(page, firstPageId(WIDE_FIXTURE));
    const chooser = page.waitForEvent('filechooser');
    await page.locator('#open-file').click();
    await (await chooser).setFiles(WIDE_FIXTURE);
    await expect(page.locator('.page-thumb')).toHaveCount(3);
    // The page strip answers before the Wide page is drawn; a page added in
    // that gap still lands on the canvas of the comic being left.
    await drawnPage(page);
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
 * The Story text panel is a 360 px dialog on the right (z 45), exactly where a
 * Tall page's dock sits. Hiding the dock while it was open took Delete, Lock
 * and the style controls away from the child, so the dock now measures the
 * panel and takes the free side of the page: both are on screen, neither covers
 * the other, and every dock button can still be tapped. Escape, from a field in
 * the panel, closes it.
 */
for (const shape of ['Tall', 'Wide']) {
  test(`the Story text panel and the dock stand side by side, on a ${shape} page`, async ({ page }) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await blankPageOf(page, shape === 'Wide' ? 'wide' : 'tall');

    // A caption, so the dock is up with its object actions and its style
    // panel — the controls the child needs while writing the story.
    await page.locator('#tools button[data-tool="caption"]').click();
    await expect(page.locator('.captions-style')).toBeVisible();
    await expect(page.locator('.dock')).toBeVisible();

    await page.locator('#tools button[data-tool="story"]').click();
    const panel = page.locator('.captions-panel');
    await expect(panel).toBeVisible();
    // The panel is an obstacle the dock measures and moves away from: it moves
    // from the same event that opened the panel, on its own next frame.
    await dockSettled(page);

    // Both on screen, side by side, and the caption stays uncovered.
    await expect(page.locator('.dock')).toBeVisible();
    await expectNoOverlapAmong(page, ['.dock', '.captions-panel']);
    const comic = await savedComic(page);
    const box = (await mapper(page, comic))(newest(comic, 'caption'));
    await expectUncovered(page, box, 'caption');
    await expectInsideStage(page);
    // Delete, Lock, the style swatches: all still where the child can tap them.
    await expectControlsReachable(page);

    // Escape, with the cursor in the story fields, closes the panel.
    await panel.locator('.captions-input').first().click();
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(page.locator('.dock')).toBeVisible();

    expect(errors).toEqual([]);
  });
}

/** The Wide page's own size, for mapping page units to the screen. */
const WIDE_PAGE_SIZE = { width: 1760, height: 990 };

/** A written-out comic: the checked-in Wide one with these objects on page 1. */
function wideWith(objects, file) {
  const entries = unzipSync(new Uint8Array(readFileSync(WIDE_FIXTURE)));
  const comic = JSON.parse(strFromU8(entries['comic.json']));
  comic.pages[0].objects = [...(comic.pages[0].objects || []), ...objects];
  writeFileSync(file, Buffer.from(zipSync({ 'comic.json': strToU8(JSON.stringify(comic)) })));
  return file;
}

/** A caption object in the shape the app writes, for a fixture that needs one. */
function captionObject(props) {
  return {
    id: `obj_test_${Math.round(props.x)}_${Math.round(props.y)}`,
    type: 'caption',
    x: 0,
    y: 0,
    w: 1000,
    h: 260,
    rotation: 0,
    flipX: false,
    flipY: false,
    locked: false,
    panelId: null,
    text: 'Hello there!',
    fill: '#ffcc00',
    stroke: '#000000',
    font: 'core/comic-body',
    fontSize: null,
    color: '#000000',
    align: 'center',
    ...props,
  };
}

/** An object's upright box on screen, through the drawn page's own box. */
async function screenBox(page, object) {
  const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const scale = box.width / WIDE_PAGE_SIZE.width;
  return {
    x: box.x + object.x * scale,
    y: box.y + object.y * scale,
    width: object.w * scale,
    height: object.h * scale,
  };
}

/**
 * What a turned object really covers. Fabric turns an object about its own
 * top-left corner (originX/originY are 'left'/'top' in src/canvas/page.js), so
 * a turned caption reaches well past the upright box it is saved with.
 */
function turnedBounds(upright, degrees) {
  const turn = (Number(degrees) || 0) * (Math.PI / 180);
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([px, py]) => {
    const dx = px * upright.width;
    const dy = py * upright.height;
    return {
      x: upright.x + dx * Math.cos(turn) - dy * Math.sin(turn),
      y: upright.y + dx * Math.sin(turn) + dy * Math.cos(turn),
    };
  });
  const xs = corners.map((corner) => corner.x);
  const ys = corners.map((corner) => corner.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
    corners,
  };
}

/** A point inside a turned object: the middle of the four turned corners. */
function middleOf(shape) {
  const corners = shape.corners;
  return {
    x: corners.reduce((sum, corner) => sum + corner.x, 0) / corners.length,
    y: corners.reduce((sum, corner) => sum + corner.y, 0) / corners.length,
  };
}

/** Open a .comic file from the top bar and select the object it holds. */
async function openAndSelect(page, object, file) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible();
  await watchForDraw(page, firstPageId(file));
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(file);
  await expect(page.locator('.page-thumb')).toHaveCount(3);

  // The page strip answers before the page is drawn (on a loaded machine, over
  // a second later): click now and the click lands on the comic being left, or
  // on the canvas the refit just cleared, so nothing is selected and the dock
  // stays away. Click once the page under the pointer is really drawn.
  await drawnPage(page);

  const upright = await screenBox(page, object);
  const shape = turnedBounds(upright, object.rotation);
  const at = middleOf(shape);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator('.dock')).toBeVisible();
  await dockSettled(page);
  return shape;
}

/**
 * A caption turned 30 degrees reaches well past its upright box. Measured by
 * that box alone, the dock used to sit under a corner the child can see, which
 * is where the resize handles are.
 */
test('a rotated caption on a Wide page: the dock clears its turned corners', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const object = captionObject({ x: 300, y: 260, w: 700, h: 200, rotation: 30 });
  const turned = await openAndSelect(page, object, wideWith([object], testInfo.outputPath('turned.comic')));

  const dock = await page.locator('.dock').boundingBox();
  expect(overlaps(dock, turned), 'the dock covers the turned caption').toBe(false);
  // Beside a Wide page the dock floats, inside the stage.
  expect(dock.y >= turned.y + turned.height || dock.y + dock.height <= turned.y,
    'the dock is above or below the turned caption, not over it').toBe(true);
  await expectInsideStage(page);
  await expectControlsReachable(page);
  expect(errors).toEqual([]);
});

/**
 * A caption dragged out to nearly the page: the gaps above and below it are too
 * small for a dock, so the old fallback clamped the dock onto the caption
 * itself, over the handles. The dock now squeezes into the strip between the
 * caption and the stage's edge, over the page, never over the caption.
 */
test('a nearly page-sized caption on a Wide page: the dock never covers it', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const object = captionObject({ x: 60, y: 60, w: 1450, h: 870 });
  const bounds = await openAndSelect(page, object, wideWith([object], testInfo.outputPath('big.comic')));

  // Nothing above or below it, and the page leaves no room of its own: only the
  // strip beside the caption is left.
  const stage = await page.locator('#stage').boundingBox();
  expect(stage.y + 120 > bounds.y, 'no room above the caption').toBe(true);

  const dock = await page.locator('.dock').boundingBox();
  expect(overlaps(dock, bounds), 'the dock covers the caption').toBe(false);
  expect(dock.x, 'the dock squeezed into the strip on the right').toBeGreaterThanOrEqual(bounds.x + bounds.width);
  await expectInsideStage(page);
  await expectControlsReachable(page);
  expect(errors).toEqual([]);
});
