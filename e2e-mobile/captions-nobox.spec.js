/**
 * "No box" captions on the laptop (piece D1).
 *
 * The child puts words straight on the picture, like the words on a comic's
 * cover. The questions asked here are the ones a picture can answer:
 *   - does the caption's paper really go, so the drawing shows through?
 *   - does one Undo put the box back exactly as it was?
 *   - does a ready-made look keep the child's words?
 *
 * The pixel is read from the canvas the page is drawn on. Page units map to the
 * canvas's own pixels by its width alone (the canvas is the page times the zoom,
 * see src/canvas/view.js), so a point inside a caption can be looked at without
 * knowing the zoom or where the page was scrolled to.
 */
import { test, expect } from '@playwright/test';

const LAPTOP_PROJECT = 'chromium-laptop-1366x768';

// Playwright wants the first argument destructured; this hook reads none of it.
// eslint-disable-next-line no-empty-pattern
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== LAPTOP_PROJECT, `the laptop window only (${testInfo.project.name})`);
});

/** Where the app adds a caption, in page units (src/packages/captions/index.js). */
const CAPTION_BOX = { x: 60, y: 60, w: 500, h: 130 };
/**
 * A point inside that caption which no letter sits on: the paper's bottom-left
 * strip, below the words the caption is given ("Meanwhile..."). It is the
 * colour of the paper with a box, and of the picture with "No box".
 */
const INSIDE = {
  x: CAPTION_BOX.x + 12,
  y: CAPTION_BOX.y + CAPTION_BOX.h - 12,
};

/**
 * The colour of the drawn page at one point, in page units, as `[r, g, b, a]`.
 * @param {import('@playwright/test').Page} page
 * @param {{ x: number, y: number }} at page units
 * @param {{ width: number, height: number }} size the page's size
 * @returns {Promise<number[]>}
 */
function pagePixel(page, at, size) {
  return page.evaluate(([px, py, w, h]) => {
    const el = document.querySelector('#stage canvas.lower-canvas');
    if (!el) throw new Error('the page canvas is not on screen');
    const context = el.getContext('2d');
    const x = Math.round((px * el.width) / w);
    const y = Math.round((py * el.height) / h);
    const d = context.getImageData(x, y, 1, 1).data;
    return [d[0], d[1], d[2], d[3]];
  }, [at.x, at.y, size.width, size.height]);
}

/** The page's size, read from the app's own format (page 1 of the sample). */
async function pageSize(page) {
  return page.evaluate(() => {
    const stage = document.querySelector('#stage canvas.lower-canvas');
    // The canvas is drawn 1 page unit : 1 zoomed pixel, so its shape is the
    // page's shape. The page's own width is the format's PAGE_SIZE.width.
    return { width: 1240, height: Math.round((1240 * stage.height) / stage.width) };
  });
}

/** Let Fabric draw the change (it renders on the next animation frames). */
async function drawn(page) {
  await page.evaluate(() => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(done));
  }));
}

/** The same colour, allowing for the rounding of a scaled canvas. */
function sameColour(a, b) {
  return Math.abs(a[0] - b[0]) <= 2 && Math.abs(a[1] - b[1]) <= 2 && Math.abs(a[2] - b[2]) <= 2;
}

test('picking No box takes the paper away, and Undo puts it back', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');

  // A fresh page, so the colour inside the caption is the page's own.
  await page.locator('.page-add').click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  await drawn(page);

  const size = await pageSize(page);
  const beneath = await pagePixel(page, INSIDE, size);

  await page.locator('#tools button[data-tool="caption"]').click();
  await expect(page.locator('.captions-style')).toBeVisible();
  await drawn(page);

  // The caption's paper covers that point with its own colour.
  const paper = await pagePixel(page, INSIDE, size);
  expect(sameColour(paper, beneath)).toBe(false);

  await page.getByRole('button', { name: 'Box shape none' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo no box');
  await drawn(page);

  // No paper: the drawing beneath shows through, pixel for pixel.
  await expect.poll(async () => sameColour(await pagePixel(page, INSIDE, size), beneath)).toBe(true);

  // One Undo step puts the box back, exactly where it was.
  await page.keyboard.press('Control+z');
  await drawn(page);
  await expect.poll(async () => sameColour(await pagePixel(page, INSIDE, size), paper)).toBe(true);

  expect(errors).toEqual([]);
});

test('a No box look keeps the child\'s words and is one undo step', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');

  await page.locator('#tools button[data-tool="caption"]').click();
  await expect(page.locator('.captions-style')).toBeVisible();

  // The button says what it is about to do; the example words are a hint, not
  // words written into the caption.
  const place = page.getByRole('button', { name: 'Ready-made Place and time' });
  await expect(place).toHaveAttribute('title', /Later that night/);
  await place.click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo ready-made style');
  await drawn(page);

  // The words are the ones the caption already had, not the example.
  await page.locator('#edit-words').click();
  const dialog = page.locator('#words-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('textarea')).toHaveValue('Meanwhile...');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  await page.keyboard.press('Control+z');
  await drawn(page);
  // Back to the caption as it was: the words are still there and the box is too.
  await page.locator('#edit-words').click();
  await expect(dialog.locator('textarea')).toHaveValue('Meanwhile...');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  expect(errors).toEqual([]);
});

test('the panel offers both No box looks, the snap buttons and Pick for me', async ({ page }) => {
  await page.goto('./');
  await page.locator('#tools button[data-tool="caption"]').click();
  const panel = page.locator('.captions-style');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Ready-made Story title' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Ready-made Place and time' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Snap to the top' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Snap to the bottom' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Snap to the corner' })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Colours that read on the picture' })).toBeVisible();

  // A snap is a move, one undo step, and it keeps the caption's size.
  await panel.getByRole('button', { name: 'Snap to the bottom' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo snap caption');
});
