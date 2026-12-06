import { test, expect } from '@playwright/test';

/**
 * The drawing tools end to end (wave piece 20): a shape tool, Fill, Mirror,
 * the eyedropper, the saved colour and the two eraser sizes.
 *
 * The saved comic is read back through `globalThis.csDrawingDebug`, the small
 * read-only window src/packages/drawing/index.js opens for these tests: it
 * reads the live comic and the byte books and writes nothing.
 */

/** A point on the stage canvas, as a share of its width and height. */
async function pointOf(page, fx, fy) {
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  return { x: box.x + box.width * fx, y: box.y + box.height * fy, box };
}

/** Press, drag to a second point and let go. */
async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

/** The strokes of the page's drawings, as the comic saves them. */
function strokesOf(page) {
  return page.evaluate(() => globalThis.csDrawingDebug.strokes());
}

/** Start a new page in drawing mode with the pencil. */
async function startDrawing(page) {
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.keyboard.press('d');
  await expect(page.locator('.draw-bar')).toBeVisible();
}

/** Drag a star out of the middle of the page. */
async function drawStar(page) {
  await page.getByRole('button', { name: '🔷 Shapes ▾' }).click();
  await page.getByRole('button', { name: '⭐ Star' }).click();
  await drag(page, await pointOf(page, 0.3, 0.3), await pointOf(page, 0.55, 0.55));
}

/** Tap the middle of the star, where its fill goes. */
async function tapStarCentre(page) {
  const middle = await pointOf(page, 0.425, 0.425);
  await page.mouse.click(middle.x, middle.y);
}

test('a star takes a red fill, and two undos take the fill and then the star', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await startDrawing(page);
  await drawStar(page);
  expect((await strokesOf(page)).length).toBe(1);

  await page.locator('.draw-swatch[data-colour="#e53935"]').click();
  await page.locator('.draw-btn[data-drawing-tool="fill"]').click();
  await tapStarCentre(page);

  const filled = await strokesOf(page);
  expect(filled.length).toBe(1);
  expect(filled[0].fill).toBe('#e53935');
  // The line itself keeps its own colour; the fill is laid under it.
  expect(filled[0].color).toBe('#000000');
  await page.screenshot({ path: 'test-results/drawing-tools.png' });

  await page.keyboard.press('Control+z');
  const unfilled = await strokesOf(page);
  expect(unfilled.length).toBe(1);
  expect(unfilled[0].fill).toBeUndefined();

  await page.keyboard.press('Control+z');
  expect((await strokesOf(page)).length).toBe(0);
  expect(errors).toEqual([]);
});

test('mirror is on: one drag saves two strokes', async ({ page }) => {
  await startDrawing(page);
  await page.getByRole('button', { name: '🪞 Mirror' }).click();
  await expect(page.getByRole('button', { name: '🪞 Mirror' })).toHaveAttribute('aria-pressed', 'true');
  await drag(page, await pointOf(page, 0.3, 0.35), await pointOf(page, 0.45, 0.45));

  const strokes = await strokesOf(page);
  expect(strokes.length).toBe(2);
  // The copy is the same line flipped in the drawing's own 0..1000 box.
  const first = strokes[0].points;
  const second = strokes[1].points;
  expect(second.length).toBe(first.length);
  expect(second[0]).toBeCloseTo(1000 - first[0], 1);
});

test('Pick on the red fill makes red the colour being used, and keeps it over a reload', async ({ page }) => {
  await startDrawing(page);
  await drawStar(page);
  await page.locator('.draw-swatch[data-colour="#e53935"]').click();
  await page.locator('.draw-btn[data-drawing-tool="fill"]').click();
  await tapStarCentre(page);

  // Pick starts on black, so the change is the dropper's doing.
  await page.locator('.draw-btn[data-drawing-tool="pick"]').click();
  await tapStarCentre(page);
  await expect(page.locator('.draw-swatch[data-colour="#e53935"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.draw-swatch[data-colour="#000000"]')).toHaveAttribute('aria-pressed', 'false');

  await page.getByRole('button', { name: '⭐ Keep this colour' }).click();
  await expect(page.locator('.draw-swatch[data-saved-colour="#e53935"]')).toBeVisible();

  await page.reload();
  // Wait for the editor to be open before the shortcut lands.
  await expect(page.locator('.page-add')).toBeVisible();
  await page.keyboard.press('d');
  await expect(page.locator('.draw-bar')).toBeVisible();
  await expect(page.locator('.draw-swatch[data-saved-colour="#e53935"]')).toBeVisible();
});

test('the large eraser removes a stroke that the medium one does not touch', async ({ page }) => {
  await startDrawing(page);
  await page.getByRole('button', { name: '📏 Line' }).click();
  await drag(page, await pointOf(page, 0.25, 0.35), await pointOf(page, 0.55, 0.35));
  expect((await strokesOf(page)).length).toBe(1);

  // 36 page units above the line: out of the medium eraser's reach (24 plus
  // half the line width), inside the large one's (48).
  const zoom = await page.evaluate(() => globalThis.csDrawingDebug.zoom());
  const onLine = await pointOf(page, 0.4, 0.35);
  const above = { x: onLine.x, y: onLine.y - 36 * zoom };

  await page.locator('.draw-btn[data-drawing-tool="eraser"]').click();
  await page.locator('.draw-btn[data-eraser-size="24"]').click();
  await page.mouse.click(above.x, above.y);
  expect((await strokesOf(page)).length).toBe(1);

  await page.locator('.draw-btn[data-eraser-size="48"]').click();
  await page.mouse.click(above.x, above.y);
  expect((await strokesOf(page)).length).toBe(0);
});

test('the byte total stays exact through a drawing session', async ({ page }) => {
  await startDrawing(page);
  await page.getByRole('button', { name: '🪞 Mirror' }).click();
  await drawStar(page);
  await page.locator('.draw-swatch[data-colour="#1e88e5"]').click();
  await page.locator('.draw-btn[data-drawing-tool="fill"]').click();
  await tapStarCentre(page);
  await drag(page, await pointOf(page, 0.6, 0.6), await pointOf(page, 0.7, 0.75));
  await page.keyboard.press('Control+z');

  const books = await page.evaluate(() => globalThis.csDrawingDebug.bytes());
  expect(books.comic).toBe(books.recount);
  expect(books.comic).toBeGreaterThan(0);
});
