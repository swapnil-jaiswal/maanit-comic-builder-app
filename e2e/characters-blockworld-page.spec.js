import { test, expect } from '@playwright/test';

// Review fixes for the block-world pack, browser side: the six ready-made
// characters on one page, their size next to a blocky kid, the style memory
// and the resize across the block-world frame, and no key colour on the page.

/**
 * A picture for a person to look at, written only when BW_SHOT_DIR names a
 * folder: CI has no /mnt/c and no writable place beside the tests, and an
 * assertion must never depend on writing one. The test itself always runs.
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
const saveShot = async (page, name) => {
  const dir = process.env.BW_SHOT_DIR;
  if (!dir) return;
  await page.screenshot({ path: `${dir.replace(/\/+$/, '')}/${name}` });
};
const PRESETS = ['Tavi', 'Nira', 'Bonto', 'Pipglint', 'Wickmoss', 'Prismback'];
const EXPRESSIONS = ['😢 Sad', '😠 Angry', '😮 Surprised'];
const PAGE_W = 1240;
const PAGE_H = 1754;
const CELL_W = PAGE_W / 3;
const CELL_H = PAGE_H / 2;

/**
 * Remember the empty page, so a figure's drawn bounding box is the pixels the
 * figure itself added (the page has panel frames and a sample comic, which
 * would otherwise be counted as ink).
 *
 * The page paints itself on its own schedule (fonts, panel frames, the sample
 * comic's characters), so a fixed pause is not a condition: the painted page
 * is. Wait for the paper (nearly every pixel opaque — a blank canvas is
 * see-through) and for two identical readings in a row, then keep the last.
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
 * figure is measured on a page that already holds others.
 * @param {import('@playwright/test').Page} page
 * @param {{ x: number, y: number, w: number, h: number } | null} win page units
 */
const figureBox = (page, win = null) => page.evaluate((win) => {
  const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
  const { width: W, height: H } = c;
  const now = c.getContext('2d').getImageData(0, 0, W, H).data;
  const empty = globalThis.__empty;
  const zoom = W / 1240;
  // The window in canvas pixels: the whole canvas unless one is asked for.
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
  const empty_ = maxX < 0;
  return {
    ink,
    left: empty_ ? 0 : minX / zoom,
    top: empty_ ? 0 : minY / zoom,
    width: empty_ ? 0 : (maxX - minX + 1) / zoom,
    height: empty_ ? 0 : (maxY - minY + 1) / zoom,
    bottom: empty_ ? 0 : (maxY + 1) / zoom,
    cx: empty_ ? 0 : (minX + maxX) / 2 / zoom,
    cy: empty_ ? 0 : (minY + maxY) / 2 / zoom,
  };
}, win);

/** Two readings of the same drawing, a pixel apart at most. */
const sameBox = (a, b) => Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1
  && Math.abs(a.left - b.left) <= 1 && Math.abs(a.top - b.top) <= 1;

/**
 * Wait until the ink has stopped changing, then measure it. A figure's layers
 * arrive as separate SVG files and are drawn when they are all parsed, so a
 * fixed pause is not a condition: the drawing itself is. This is what made the
 * size test read a figure half-drawn (and the blocky kid still on the page
 * after Ctrl+Z) when the suite ran with many workers.
 * @param {import('@playwright/test').Page} page
 * @param {{ x: number, y: number, w: number, h: number } | null} win page units
 * @param {number} [timeout]
 */
const settledBox = async (page, win = null, timeout = 30_000) => {
  const until = Date.now() + timeout;
  let last = await figureBox(page, win);
  for (;;) {
    await page.waitForTimeout(150);
    const now = await figureBox(page, win);
    if (now.height > 0 && sameBox(last, now)) return now;
    if (Date.now() > until) {
      throw new Error(`nothing settled on the page: ink ${now.ink} px, ${now.height.toFixed(0)} page units tall`);
    }
    last = now;
  }
};

/** Wait until the page shows only its own frames again (the figure is gone). */
const waitForEmptyPage = async (page, win = null, timeout = 30_000) => {
  await expect.poll(async () => (await figureBox(page, win)).height, { timeout, intervals: [100, 200, 400] })
    .toBe(0);
};

/** Count the pixels of any block-world key colour (magenta, pink, cyan…). */
const keyColourPixels = (page) => page.evaluate(() => {
  const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
  const { width: W, height: H } = c;
  const data = c.getContext('2d').getImageData(0, 0, W, H).data;
  const keys = [[255, 0, 255], [255, 153, 255], [153, 0, 153], [0, 255, 255], [153, 255, 255], [0, 153, 153]];
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    for (const [r, g, b] of keys) {
      if (Math.abs(data[i] - r) <= 2 && Math.abs(data[i + 1] - g) <= 2 && Math.abs(data[i + 2] - b) <= 2) { n++; break; }
    }
  }
  return n;
});

/**
 * The selection rectangle and handles, in page units: the one blue (#2f6fdf)
 * thing Fabric draws around a selected object. After adding a character it is
 * selected, so this is where to take hold of it. The handles sit outside the
 * object's own box, so its middle is the middle of them.
 *
 * The drawing is repainted on the canvas's own frame, so wait for the box to
 * appear rather than reading the pixels once.
 */
const rawSelectionBox = (page) => page.evaluate(() => {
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
  const zoom = W / 1240;
  return { cx: (minX + maxX) / 2 / zoom, cy: (minY + maxY) / 2 / zoom };
});

const selectionBox = async (page, timeout = 20_000) => {
  const until = Date.now() + timeout;
  for (;;) {
    const box = await rawSelectionBox(page);
    if (box) return box;
    if (Date.now() > until) throw new Error('the new character never showed a selection box to take hold of');
    await page.waitForTimeout(100);
  }
};

/** Drag on the canvas between two points given in page units. */
const dragOnCanvas = async (page, from, to) => {
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const at = (p) => ({ x: box.x + (p.x / PAGE_W) * box.width, y: box.y + (p.y / PAGE_H) * box.height });
  const a = at(from);
  const b = at(to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
};

const openLibrary = async (page) => {
  await page.locator('#tools button[data-tool="character"]').click();
  const dialog = page.getByRole('dialog', { name: 'Add a character' });
  await expect(dialog).toBeVisible();
  return dialog;
};

/** Add one character from the library: the undo label says when it is on the page. */
const addCharacter = async (page, name) => {
  const dialog = await openLibrary(page);
  await dialog.getByRole('button', { name: `🧍 ${name}`, exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible();
  await expect(page.locator('#undo')).toHaveAttribute('title', `Undo add ${name}`);
};

const addPreset = (page, name) => addCharacter(page, name);

/**
 * A new blocky kid, made in the builder. The library's ready-made kids (JJ and
 * Mikey) are drawn in the block-world style by the sample, so a spec that
 * needs a blocky figure makes one: the builder starts in Blocky.
 * @param {import('@playwright/test').Page} page
 * @param {string} name
 */
const addBlockyKid = async (page, name) => {
  const dialog = await openLibrary(page);
  await dialog.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await expect(builder).toBeVisible();
  await builder.getByPlaceholder('Hero name').fill(name);
  await builder.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(builder).toBeHidden();
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible();
  await expect(page.locator('#undo')).toHaveAttribute('title', `Undo add ${name}`);
};

/**
 * Make sure the expression bar and Change look are up: click the drawn figure
 * in the middle of the page when nothing is selected.
 *
 * The click only happens while the bar is away. Since round 2 the object bar
 * sits in a dock beside the page instead of floating over it, so a click on
 * the middle of the page now reaches the paper and clears the selection when
 * the figure has moved off that point (it used to land on the floating bar).
 */
const selectFigure = async (page) => {
  const changeLook = page.getByRole('button', { name: '✏️ Change look' });
  if (!(await changeLook.isVisible())) {
    const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  }
  await expect(changeLook).toBeVisible({ timeout: 10_000 });
};

test('all six block-world characters stand on one page, each sad, angry and surprised', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });
  await page.goto('./');

  for (const name of PRESETS) {
    await addPreset(page, name);
    for (const label of EXPRESSIONS) {
      const button = page.getByRole('button', { name: label, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(120);
    }
  }

  // Nothing selected, so no handles in the picture.
  await page.locator('#stage').click({ position: { x: 20, y: 20 } });
  await page.waitForTimeout(700);
  await saveShot(page, 'blockworld-page.png');

  // One undo takes a single step back: Prismback's last expression, its two
  // other expressions, then the character itself — never two things at once.
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo expression');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add Prismback');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo expression');

  // A block-world figure never draws a key colour, at any expression.
  expect(await keyColourPixels(page)).toBe(0);
  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});

test('a placed block-world person is as tall as a blocky kid; the fox is smaller and the dragon bigger', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await captureEmptyPage(page);

  const measureOne = async (add) => {
    await add();
    await page.keyboard.press('Escape');
    // The figure's layers are separate SVGs: wait for the drawing to settle,
    // then undo it and wait for the page to be empty again, so the next
    // figure is measured alone.
    const box = await settledBox(page);
    await page.keyboard.press('Control+z');
    await waitForEmptyPage(page);
    return box;
  };

  const blocky = await measureOne(() => addBlockyKid(page, 'Blocky kid'));
  const person = await measureOne(() => addPreset(page, 'Tavi'));
  const fox = await measureOne(() => addPreset(page, 'Pipglint'));
  const dragon = await measureOne(() => addPreset(page, 'Prismback'));

  console.log(`blocky kid: ${blocky.height.toFixed(0)} | block-world person: ${person.height.toFixed(0)}`
    + ` | fox: ${fox.height.toFixed(0)} | dragon: ${dragon.height.toFixed(0)} page units`);

  expect(blocky.height).toBeGreaterThan(400);
  expect(person.height / blocky.height).toBeGreaterThan(0.9);
  expect(person.height / blocky.height).toBeLessThan(1.1);
  // The pets keep sensible sizes: the fox is a small animal, the dragon the
  // biggest of the six.
  expect(fox.height).toBeLessThan(person.height * 0.9);
  expect(dragon.height).toBeGreaterThan(person.height);
  expect(dragon.height).toBeGreaterThan(fox.height * 1.5);
  expect(errors).toEqual([]);
});

test('the style memory and the resize cover the block-world frame too', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await captureEmptyPage(page);

  // A blocky kid, then Change look to Block world: the figure is resized for
  // the new frame and the whole change (look + size) is one undo step.
  await addBlockyKid(page, 'Mover');
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const builder = page.getByRole('dialog', { name: '✏️ Change Mover' });
  await expect(builder).toBeVisible();
  const preview = builder.locator('.characters-preview');
  await builder.getByRole('button', { name: '🧊 Block world' }).click();
  await expect(builder.getByRole('button', { name: '🧊 Block world' })).toHaveAttribute('aria-pressed', 'true');
  // The preview redraws from the pack's SVGs, a frame at a time: data-style is
  // set when the new frame's layers are in the box. Waiting here (not on a
  // timer) keeps the old blocky parts from being measured as the new figure.
  await expect(preview).toHaveAttribute('data-style', 'blockworld');
  const choose = async (group, option) => {
    const button = builder.getByRole('group', { name: group }).getByRole('button', { name: option, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  };
  await choose('💇 Hair', 'Short');
  await choose('🎩 Hat', 'Trader hat');
  // The style memory: leaving Block world and coming back keeps every choice
  // (the same fix the modern review added, now for this frame too).
  await builder.getByRole('button', { name: '🧱 Blocky' }).click();
  await expect(builder.getByRole('button', { name: '🧱 Blocky' })).toHaveAttribute('aria-pressed', 'true');
  await expect(preview).toHaveAttribute('data-style', 'blocky');
  await builder.getByRole('button', { name: '🧊 Block world' }).click();
  await expect(builder.getByRole('button', { name: '🧊 Block world' })).toHaveAttribute('aria-pressed', 'true');
  await expect(builder.getByRole('group', { name: '🎩 Hat' }).getByRole('button', { name: 'Trader hat', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(builder.getByRole('group', { name: '💇 Hair' }).getByRole('button', { name: 'Short', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await builder.getByPlaceholder('Hero name').fill('Kai');

  // The preview is the 1 : 3 block-world frame, feet on the floor of the box.
  await expect(preview).toHaveAttribute('data-style', 'blockworld');
  await expect(preview.locator('img').first()).toBeVisible();
  const frame = await preview.locator('img').first().evaluate((img) => {
    const box = img.parentElement.getBoundingClientRect();
    const me = img.getBoundingClientRect();
    return { w: me.width, h: me.height, bottomGap: box.bottom - me.bottom };
  });
  expect(frame.h / frame.w).toBeCloseTo(3, 1);
  await builder.getByRole('button', { name: '✅ Save' }).click();
  await expect(builder).toBeHidden();
  // Saved: the change is one undo step, read from the button that says so.
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo change Kai');

  // The saved character keeps its look and its own name.
  await selectFigure(page);
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const again = page.getByRole('dialog', { name: '✏️ Change Kai' });
  await expect(again).toBeVisible();
  await expect(again.getByRole('button', { name: '🧊 Block world' })).toHaveAttribute('aria-pressed', 'true');
  await expect(again.getByRole('group', { name: '🎩 Hat' }).getByRole('button', { name: 'Trader hat', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await again.getByRole('button', { name: 'Cancel' }).click();
  await expect(again).toBeHidden();

  // One undo step takes the look and the resize back together: the kid is
  // Mover in Blocky again, and no second undo is needed for the size.
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo change Kai');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add Mover');
  await settledBox(page);
  await selectFigure(page);
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const undone = page.getByRole('dialog', { name: '✏️ Change Mover' });
  await expect(undone).toBeVisible();
  await expect(undone.getByRole('button', { name: '🧱 Blocky' })).toHaveAttribute('aria-pressed', 'true');
  await undone.getByRole('button', { name: 'Cancel' }).click();
  await expect(undone).toBeHidden();

  expect(await keyColourPixels(page)).toBe(0);
  expect(errors).toEqual([]);
});

test('the six ready-made block-world characters stand side by side on an empty Tall page', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });
  await page.goto('./');
  // A page of its own, tall and empty: no panels, no frames but the page's.
  await page.locator('.page-add').click();
  await captureEmptyPage(page);

  // Two rows of three: one character per cell of a 3 x 2 grid, so a person can
  // compare the six with the approved sample sheet.
  const cells = PRESETS.map((name, i) => ({
    name,
    col: i % 3,
    row: Math.floor(i / 3),
    x: (i % 3) * CELL_W,
    y: Math.floor(i / 3) * CELL_H,
    cx: (i % 3) * CELL_W + CELL_W / 2,
    cy: Math.floor(i / 3) * CELL_H + CELL_H / 2,
  }));

  for (const cell of cells) {
    await addPreset(page, cell.name);
    // It is placed near the middle of the page and is selected: take hold of
    // the middle of its selection box and drag it into its own cell.
    const held = await selectionBox(page);
    expect(held).not.toBeNull();
    await dragOnCanvas(page, { x: held.cx, y: held.cy }, { x: cell.cx, y: cell.cy });
    await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo move');
    // The figure's ink sits below the middle of its box (its feet are on the
    // box's floor, and the empty frame above them is not ink), so nudge the
    // figure itself into the middle of its cell. Two or three tries at most:
    // each drag brings the measured ink closer, so the reading stops being
    // clipped by the cell's edge and the middle settles exactly.
    await page.keyboard.press('Escape');
    const cellWin = { x: cell.x, y: cell.y, w: CELL_W, h: CELL_H };
    let box = await settledBox(page, cellWin);
    for (let tries = 0; tries < 3; tries++) {
      if (Math.abs(box.cx - cell.cx) <= 8 && Math.abs(box.cy - cell.cy) <= 8) break;
      await dragOnCanvas(page, { x: box.cx, y: box.cy }, { x: cell.cx, y: cell.cy });
      await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo move');
      await page.keyboard.press('Escape');
      box = await settledBox(page, cellWin);
    }
    console.log(`${cell.name}: ${box.width.toFixed(0)} x ${box.height.toFixed(0)} page units,`
      + ` middle ${box.cx.toFixed(0)},${box.cy.toFixed(0)} in cell ${cell.cx.toFixed(0)},${cell.cy.toFixed(0)}`);
    expect(Math.abs(box.cx - cell.cx)).toBeLessThan(30);
    expect(Math.abs(box.cy - cell.cy)).toBeLessThan(40);
    cell.size = box;
  }

  // Nothing selected, so no handles in the picture.
  await page.locator('#stage').click({ position: { x: 20, y: 20 } });
  await settledBox(page);
  await saveShot(page, 'blockworld-six.png');

  // None overlapping, and every figure whole in its own cell: each figure's
  // ink sits inside its cell with a gutter to spare, and the six cells' ink
  // adds up to all the ink on the page. Had two figures overlapped, or one
  // strayed over a gutter, the two numbers could not agree.
  const gutter = 30;
  const all = await figureBox(page);
  let counted = 0;
  for (const cell of cells) {
    const inner = {
      x: cell.x + gutter, y: cell.y + gutter, w: CELL_W - gutter * 2, h: CELL_H - gutter * 2,
    };
    const got = await figureBox(page, inner);
    expect(got.ink).toBeGreaterThan(200);
    // The same drawing as it was alone: whole, and at the same size.
    expect(Math.abs(got.height - cell.size.height)).toBeLessThanOrEqual(cell.size.height * 0.04);
    expect(Math.abs(got.width - cell.size.width)).toBeLessThanOrEqual(cell.size.width * 0.04);
    expect(Math.abs(got.ink - cell.size.ink)).toBeLessThanOrEqual(cell.size.ink * 0.04);
    counted += got.ink;
  }
  expect(counted).toBe(all.ink);

  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});
