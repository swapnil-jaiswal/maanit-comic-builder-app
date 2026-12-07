import { test, expect } from '@playwright/test';
import { PAGE_SIZES } from '../src/format/shapes.js';
import { BLOCKWORLD_INK_HEIGHT, BLOCKWORLD_PLACE } from '../src/packages/characters/blockworld.js';

/**
 * The one combined behaviour of the page-shapes rebase: a block-world
 * character added to a Wide page and to a Square page sits inside the page
 * with its feet on the floor, at the same size relative to the page height as
 * on Tall.
 *
 * The placed size is a Tall-page size (326 x 978, feet on the floor of that
 * box), so on a 1760 x 990 page it has to be scaled by the live page height,
 * not used as it is: 978 of 990 rows would leave no page at all. Every
 * measurement here is in page units, read from the canvas the app is drawing
 * on, so nothing assumes the Tall page.
 *
 * The same page also gives the screenshot of the six ready-made characters
 * standing in a row on a Wide page, which is what the Wide artwork has to look
 * like.
 */
const PRESETS = ['Tavi', 'Nira', 'Bonto', 'Pipglint', 'Wickmoss', 'Prismback'];
/** A picture for a person to look at, saved only when BW_SHOT_DIR names a folder (CI has none). */
const SHOT_DIR = process.env.BW_SHOT_DIR;
/** The pack's shared frame, in its own SVG units. */
const FRAME_H = 900;
/** How far above the box's floor a figure's feet stand (blockworld.js). */
const FLOOR_GAP = 0.02;
const SIZES = [PAGE_SIZES.tall, PAGE_SIZES.wide, PAGE_SIZES.square];

/**
 * The live page size and the canvas zoom, read from the page the app is
 * drawing. The canvas keeps the page's aspect, so the ratio names the shape.
 * @param {import('@playwright/test').Page} page
 */
async function livePage(page) {
  const c = await page.evaluate(() => {
    const canvas = globalThis.document.querySelector('#stage canvas.lower-canvas');
    return { w: canvas.width, h: canvas.height };
  });
  const size = SIZES.find((s) => Math.abs(c.w / c.h - s.width / s.height) <= 0.01);
  if (!size) throw new Error(`the page canvas is ${c.w} x ${c.h}, which is none of the three shapes`);
  return { width: size.width, height: size.height, zoom: c.w / size.width };
}

/** The box a block-world figure is placed in on this page. */
function placedBox(units) {
  const scale = units.height / PAGE_SIZES.tall.height;
  return { w: Math.round(BLOCKWORLD_PLACE.w * scale), h: Math.round(BLOCKWORLD_PLACE.h * scale) };
}

/**
 * Remember the empty page, so a figure's drawn bounding box is the pixels the
 * figure itself added.
 * @param {import('@playwright/test').Page} page
 */
const captureEmptyPage = async (page) => {
  await page.locator('#stage canvas.lower-canvas').waitFor();
  const paint = () => page.evaluate(() => {
    const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    globalThis.__empty = d.data;
    let opaque = 0;
    let sum = 0;
    for (let i = 0; i < d.data.length; i += 4) {
      if (d.data[i + 3] > 200) opaque += 1;
      sum = (sum * 31 + d.data[i] + d.data[i + 3]) | 0;
    }
    return { share: opaque / (d.data.length / 4), sum };
  });
  const until = Date.now() + 30_000;
  let last = null;
  for (;;) {
    const now = await paint();
    if (now.share > 0.9 && last && last.sum === now.sum) return;
    if (Date.now() > until) {
      throw new Error(`the page never finished painting: ${(now.share * 100).toFixed(0)}% of it is opaque`);
    }
    last = now;
    await page.waitForTimeout(150);
  }
};

/**
 * The ink the figures added to the page, in page units, inside a window of the
 * page (the whole page when no window is given). Reading a window is how one
 * figure is measured on a page that holds others.
 * @param {import('@playwright/test').Page} page
 * @param {{ zoom: number }} units
 * @param {{ x: number, y: number, w: number, h: number } | null} [win] page units
 */
const figureBox = (page, units, win = null) => page.evaluate(({ zoom, win }) => {
  const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
  const { width: W, height: H } = c;
  const now = c.getContext('2d').getImageData(0, 0, W, H).data;
  const empty = globalThis.__empty;
  const x0 = win ? Math.max(0, Math.floor(win.x * zoom)) : 0;
  const y0 = win ? Math.max(0, Math.floor(win.y * zoom)) : 0;
  const x1 = win ? Math.min(W, Math.ceil((win.x + win.w) * zoom)) : W;
  const y1 = win ? Math.min(H, Math.ceil((win.y + win.h) * zoom)) : H;
  let minX = x1; let minY = y1; let maxX = -1; let maxY = -1; let ink = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      const d = Math.abs(now[i] - empty[i]) + Math.abs(now[i + 1] - empty[i + 1])
        + Math.abs(now[i + 2] - empty[i + 2]) + Math.abs(now[i + 3] - empty[i + 3]);
      if (d <= 40) continue;
      ink += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return { ink: 0, left: 0, top: 0, width: 0, height: 0, bottom: 0, cx: 0, cy: 0 };
  return {
    ink,
    left: minX / zoom,
    top: minY / zoom,
    width: (maxX - minX + 1) / zoom,
    height: (maxY - minY + 1) / zoom,
    bottom: (maxY + 1) / zoom,
    cx: (minX + maxX) / 2 / zoom,
    cy: (minY + maxY) / 2 / zoom,
  };
}, { zoom: units.zoom, win });

/** Two readings of the same drawing, a pixel apart at most. */
const sameBox = (a, b) => Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1
  && Math.abs(a.left - b.left) <= 1 && Math.abs(a.top - b.top) <= 1;

/**
 * Wait until the ink has stopped changing, then measure it: a figure's layers
 * arrive as separate SVG files, so the drawing itself is the condition.
 * @param {import('@playwright/test').Page} page
 * @param {{ zoom: number }} units
 * @param {object|null} [win]
 * @param {number} [timeout]
 */
const settledBox = async (page, units, win = null, timeout = 30_000) => {
  const until = Date.now() + timeout;
  let last = await figureBox(page, units, win);
  for (;;) {
    await page.waitForTimeout(150);
    const now = await figureBox(page, units, win);
    if (now.height > 0 && sameBox(last, now)) return now;
    if (Date.now() > until) {
      throw new Error(`nothing settled on the page: ink ${now.ink} px, ${now.height.toFixed(0)} page units tall`);
    }
    last = now;
  }
};

/**
 * The middle of the selection rectangle's handles, in page units: the blue
 * Fabric draws around the selected object. After adding a character it is
 * selected, so this is where to take hold of it.
 * @param {import('@playwright/test').Page} page
 * @param {{ zoom: number }} units
 */
const rawSelectionBox = (page, units) => page.evaluate((zoom) => {
  const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
  const { width: W, height: H } = c;
  const data = c.getContext('2d').getImageData(0, 0, W, H).data;
  let minX = W; let minY = H; let maxX = -1; let maxY = -1;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 100) continue;
    if (Math.abs(data[i] - 47) > 12 || Math.abs(data[i + 1] - 111) > 12 || Math.abs(data[i + 2] - 223) > 12) continue;
    const at = i / 4;
    const x = at % W;
    const y = (at - x) / W;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX < 0) return null;
  return { cx: (minX + maxX) / 2 / zoom, cy: (minY + maxY) / 2 / zoom };
}, units.zoom);

const selectionBox = async (page, units, timeout = 20_000) => {
  const until = Date.now() + timeout;
  for (;;) {
    const box = await rawSelectionBox(page, units);
    if (box) return box;
    if (Date.now() > until) throw new Error('the new character never showed a selection box to take hold of');
    await page.waitForTimeout(100);
  }
};

/** Drag on the canvas between two points given in page units. */
const dragOnCanvas = async (page, units, from, to) => {
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const at = (p) => ({
    x: box.x + (p.x / units.width) * box.width,
    y: box.y + (p.y / units.height) * box.height,
  });
  const a = at(from);
  const b = at(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
};

/** Start a comic of one shape from "📚 My comics". */
async function newComic(page, shape, name) {
  await page.getByRole('button', { name: /My comics/ }).click();
  const dialog = page.locator('#comics-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('New comic name').fill(name);
  await dialog.locator(`.choose-card[data-shape="${shape}"]`).click();
  await dialog.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  // The page strip answers before the new comic is open: the comic being left
  // had one page too, so the count is back at 1 while the store is still
  // saving and the canvas is still showing the page of the comic being left
  // (on a loaded CI machine, over a second later). The canvas taking the
  // shape that was asked for is the comic being open.
  const want = PAGE_SIZES[shape].width / PAGE_SIZES[shape].height;
  await expect.poll(async () => {
    const c = await page.evaluate(() => {
      const canvas = globalThis.document.querySelector('#stage canvas.lower-canvas');
      return canvas ? { w: canvas.width, h: canvas.height } : null;
    });
    return c === null ? null : Math.abs(c.w / c.h - want) <= 0.01;
  }, { timeout: 30_000 }).toBe(true);
}

/** Add one character from the library; it is selected afterwards. */
async function addPreset(page, name) {
  await page.locator('#tools button[data-tool="character"]').click();
  const library = page.getByRole('dialog', { name: 'Add a character' });
  await expect(library).toBeVisible();
  const button = library.getByRole('button', { name: `🧍 ${name}`, exact: true });
  await expect(button).toBeVisible();
  await button.click();
  await expect(library).toBeHidden();
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible();
}

/** Nothing selected, so no handles in the picture (or in a reading). */
const deselect = async (page) => {
  await page.locator('#stage').click({ position: { x: 20, y: 20 } });
  await page.keyboard.press('Escape');
};

/**
 * Put a figure's feet on a floor line (page units) at a given place across the
 * page, taking a reading and nudging again until it is there: a drag lands
 * close to where the pointer stopped, not exactly on it. The window keeps the
 * reading to this figure when the page holds others.
 *
 * The canvas only picks a figure up where it is drawn, and a small animal's
 * box has empty space in the middle, so a nudge tries the feet first and then
 * a few other points on the drawing until one takes hold.
 * @param {import('@playwright/test').Page} page
 * @param {{ width: number, height: number, zoom: number }} units
 * @param {{ bottom: number, cx: number }} at where the feet should end up, in page units
 * @param {object|null} win the window to read the figure in, in page units
 */
async function standOnFloor(page, units, { bottom, cx }, win = null) {
  let box = await settledBox(page, units, win);
  const grabs = (b) => [
    { x: b.cx, y: b.bottom - Math.min(5, b.height / 8) },
    { x: b.cx, y: b.bottom - b.height * 0.25 },
    { x: b.cx, y: b.cy },
    { x: b.cx, y: b.top + b.height * 0.2 },
  ];
  for (let tries = 0; tries < 8; tries++) {
    const dx = cx - box.cx;
    const dy = bottom - box.bottom;
    if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2) break;
    let moved = null;
    for (const grab of grabs(box)) {
      const x = Math.min(Math.max(grab.x, 2), units.width - 2);
      const y = Math.min(Math.max(grab.y, 2), units.height - 2);
      await dragOnCanvas(page, units, { x, y }, { x: x + dx, y: y + dy });
      await page.keyboard.press('Escape');
      const after = await settledBox(page, units, win);
      if (Math.abs(after.cx - box.cx) > 0.5 || Math.abs(after.bottom - box.bottom) > 0.5) {
        moved = after;
        break;
      }
    }
    if (!moved) throw new Error('the figure could not be picked up to place it');
    box = moved;
  }
  return box;
}

test('a block-world figure keeps its share of the page height on Wide and Square, feet on the floor', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(0);

  const measured = {};
  for (const shape of ['tall', 'wide', 'square']) {
    await newComic(page, shape, `${shape} check`);
    const units = await livePage(page);
    expect({ width: units.width, height: units.height }).toEqual(PAGE_SIZES[shape]);
    await captureEmptyPage(page);

    await addPreset(page, 'Tavi');
    // Feet on the floor of the page: the whole figure must stay on the page.
    const box = await standOnFloor(page, units, { bottom: units.height - 6, cx: units.width / 2 });
    const size = PAGE_SIZES[shape];

    // Wholly inside the page: no part over an edge, whatever the shape.
    expect(box.left).toBeGreaterThanOrEqual(-1);
    expect(box.top).toBeGreaterThanOrEqual(-1);
    expect(box.left + box.width).toBeLessThanOrEqual(size.width + 1);
    expect(box.bottom).toBeLessThanOrEqual(size.height + 1);
    // Feet on the floor: the ink stops FLOOR_GAP of the box above the box's
    // floor, so it lands just above the bottom edge it was dragged to.
    expect(box.bottom).toBeGreaterThan(size.height - 6 - FLOOR_GAP * box.height - 12);
    // The ink is the 542 rows of the frame's 900, not the whole 978-unit box.
    expect(box.height).toBeGreaterThan(0);
    expect(box.height).toBeLessThan(placedBox(units).h * (BLOCKWORLD_INK_HEIGHT / FRAME_H) * 1.1);

    measured[shape] = { share: box.height / size.height, height: box.height, width: box.width };
    console.log(`${shape}: figure ${box.width.toFixed(0)} x ${box.height.toFixed(0)} page units,`
      + ` ${(measured[shape].share * 100).toFixed(1)}% of the ${size.height}-high page, feet at`
      + ` ${box.bottom.toFixed(0)} of ${size.height}`);
  }

  // The same figure, the same share of the page height, on all three shapes.
  // On Tall its ink is 542 rows of the 900-row frame in the 978-high box: 589
  // of the 1754 page, 33.6%.
  const expectedShare = (BLOCKWORLD_INK_HEIGHT / FRAME_H) * BLOCKWORLD_PLACE.h / PAGE_SIZES.tall.height;
  expect(Math.abs(measured.tall.share - expectedShare)).toBeLessThan(0.01);
  for (const shape of ['wide', 'square']) {
    expect(measured[shape].share / measured.tall.share).toBeGreaterThan(0.98);
    expect(measured[shape].share / measured.tall.share).toBeLessThan(1.02);
  }
  // A Wide page is shorter, so the figure itself is smaller there — the point
  // of scaling it: 978 of 990 rows would not fit any other way.
  expect(measured.wide.height).toBeLessThan(measured.tall.height);
  expect(measured.square.height).toBeLessThan(measured.tall.height);

  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});

test('the six ready-made block-world characters stand in a row on a Wide page', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(0);

  await newComic(page, 'wide', 'Wide six');
  const units = await livePage(page);
  expect({ width: units.width, height: units.height }).toEqual(PAGE_SIZES.wide);
  await captureEmptyPage(page);

  // One row of six: each figure in its own sixth of the Wide page, feet on the
  // page's floor, so the six can be compared with the approved sample sheet.
  const box = placedBox(units);
  const cellW = units.width / PRESETS.length;
  const bottom = units.height - 24;
  const laid = [];
  for (let i = 0; i < PRESETS.length; i++) {
    await addPreset(page, PRESETS[i]);
    // It is placed near the middle of the page and is selected: take hold of
    // the middle of its selection box, and put the middle of its box where the
    // figure's box has its feet on the floor line.
    const held = await selectionBox(page, units);
    const targetY = bottom + Math.round(box.h * FLOOR_GAP) - box.h / 2;
    await dragOnCanvas(page, units, { x: held.cx, y: held.cy }, { x: cellW * (i + 0.5), y: targetY });
    await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo move');
    await page.keyboard.press('Escape');

    const win = { x: i * cellW, y: 0, w: cellW, h: units.height };
    const stand = await standOnFloor(page, units, { bottom, cx: cellW * (i + 0.5) }, win);
    console.log(`${PRESETS[i]}: ${stand.width.toFixed(0)} x ${stand.height.toFixed(0)} page units at`
      + ` ${stand.cx.toFixed(0)},${stand.bottom.toFixed(0)} in cell ${(cellW * (i + 0.5)).toFixed(0)},${bottom}`);
    expect(stand.ink).toBeGreaterThan(200);
    expect(Math.abs(stand.bottom - bottom)).toBeLessThan(6);
    // Whole in its own sixth: no part over the gutter into a neighbour's cell.
    expect(stand.left).toBeGreaterThan(i * cellW - 1);
    expect(stand.left + stand.width).toBeLessThan((i + 1) * cellW + 1);
    laid.push(stand);
  }

  // Six figures, none overlapping: each one's ink stays inside its sixth.
  for (let i = 0; i < laid.length; i++) {
    expect(laid[i].cx).toBeGreaterThan(cellW * i + 20);
    expect(laid[i].cx).toBeLessThan(cellW * (i + 1) - 20);
  }

  // The "New comic ... started" note stays over the page until the next
  // action; take it out of the picture so nothing covers a figure.
  await page.locator('#status').evaluate((el) => { el.style.display = 'none'; });
  await deselect(page);
  await settledBox(page, units);
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR.replace(/\/+$/, '')}/blockworld-wide.png` });

  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});
