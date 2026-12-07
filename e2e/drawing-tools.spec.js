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

/** Let Fabric draw the change (it renders on the next animation frames). */
async function drawn(page) {
  await page.evaluate(() => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(done));
  }));
}

/** The page pixel under a viewport point, as [r, g, b]. */
function pixelAt(page, p) {
  return page.evaluate(({ x, y }) => {
    const c = document.querySelector('#stage canvas.lower-canvas');
    const box = c.getBoundingClientRect();
    const scale = c.width / box.width;
    const d = c.getContext('2d').getImageData(
      Math.round((x - box.x) * scale),
      Math.round((y - box.y) * scale),
      1,
      1,
    ).data;
    return [d[0], d[1], d[2]];
  }, p);
}

/** Press and drag through every point, then let go. */
async function dragThrough(page, points) {
  await page.mouse.move(points[0].x, points[0].y);
  await page.mouse.down();
  for (const p of points.slice(1)) await page.mouse.move(p.x, p.y, { steps: 4 });
  await page.mouse.up();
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

test('drawing gives the page the screen: the strip goes, the bar is short, nothing hides the page', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The laptop this is for, whatever the runner's own window is.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('./');
  await page.locator('.page-add').click();
  await page.keyboard.press('d');
  await expect(page.locator('.draw-bar')).toBeVisible();
  // The page strip is put away while drawing, and the stage grows into it.
  await expect(page.locator('#pages')).toBeHidden();
  await expect.poll(async () => (await page.locator('#stage canvas.upper-canvas').boundingBox()).height).toBeGreaterThan(480);

  // Two rows of bar, not five: the page is two-thirds of the window where the
  // old bar and the strip left it just under half.
  const bar = await page.locator('.draw-bar').boundingBox();
  expect(bar.height).toBeLessThanOrEqual(180);
  // ✅ Done rides on the tool row, with Any colour and Keep.
  await expect(page.locator('.draw-tools .draw-done')).toBeVisible();
  await expect(page.locator('.draw-tools').getByRole('button', { name: '🌈 Any colour' })).toBeVisible();
  await expect(page.locator('.draw-tools').getByRole('button', { name: '⭐ Keep this colour' })).toBeVisible();
  await expect(page.getByRole('button', { name: '✅ Done' })).toBeVisible();

  // Wrapping the bar remeasures it: the page never sits under the bar, with
  // the shapes menu open (a taller bar) or after the window changes size.
  const covered = async () => page.evaluate(() => {
    const stage = document.querySelector('#stage').getBoundingClientRect();
    const barNow = document.querySelector('.draw-bar').getBoundingClientRect();
    return Math.round(stage.bottom - barNow.top);
  });
  expect(await covered()).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: '🔷 Shapes ▾' }).click();
  await expect(page.locator('[data-shapes-menu]')).toBeVisible();
  await expect.poll(covered).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 1100, height: 700 });
  await expect.poll(covered).toBeLessThanOrEqual(0);

  // Leaving drawing puts the strip back.
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByRole('button', { name: '✅ Done' }).click();
  await expect(page.locator('#pages')).toBeVisible();
  expect(errors).toEqual([]);
});

test('S, M and L change how thick the pencil and the brush draw, and M is today', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await startDrawing(page);

  // The pencil draws its usual 6 page units until the child picks a size.
  await drag(page, await pointOf(page, 0.2, 0.2), await pointOf(page, 0.3, 0.25));
  await expect(page.locator('[data-pen-size="M"]')).toHaveAttribute('aria-pressed', 'true');
  expect((await strokesOf(page))[0].width).toBe(6);

  await page.locator('[data-pen-size="L"]').click();
  await drag(page, await pointOf(page, 0.2, 0.4), await pointOf(page, 0.3, 0.45));
  expect((await strokesOf(page))[1].width).toBe(12);

  await page.locator('[data-pen-size="S"]').click();
  await drag(page, await pointOf(page, 0.2, 0.6), await pointOf(page, 0.3, 0.65));
  expect((await strokesOf(page))[2].width).toBe(3);

  // The brush keeps its own normal of 18, so a brush line from before is
  // still a brush line: only the size on top of it is new.
  await page.getByRole('button', { name: '🖌️ Brush' }).click();
  await expect(page.locator('[data-pen-sizes]')).toBeVisible();
  await page.locator('[data-pen-size="M"]').click();
  await drag(page, await pointOf(page, 0.55, 0.2), await pointOf(page, 0.7, 0.25));
  expect((await strokesOf(page))[3].width).toBe(18);
  await page.locator('[data-pen-size="L"]').click();
  await drag(page, await pointOf(page, 0.55, 0.4), await pointOf(page, 0.7, 0.45));
  expect((await strokesOf(page))[4].width).toBe(36);

  // A tool that has no sizes of its own puts the size row away.
  await page.getByRole('button', { name: '📏 Line' }).click();
  await expect(page.locator('[data-pen-sizes]')).toBeHidden();
  expect(errors).toEqual([]);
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

test('two filled boxes each paint under their own outline, not in the drawing corner', async ({ page }) => {
  await startDrawing(page);
  await page.locator('.draw-btn[data-drawing-tool="rect"]').click();
  const a = await pointOf(page, 0.2, 0.2);
  const b = await pointOf(page, 0.4, 0.35);
  await drag(page, a, b);
  const c = await pointOf(page, 0.6, 0.55);
  const d = await pointOf(page, 0.8, 0.7);
  await drag(page, c, d);
  expect((await strokesOf(page)).length).toBe(2);

  const firstCentre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  await page.locator('.draw-swatch[data-colour="#e53935"]').click();
  await page.locator('.draw-btn[data-drawing-tool="fill"]').click();
  await page.mouse.click(firstCentre.x, firstCentre.y);

  const secondCentre = { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 };
  await page.locator('.draw-swatch[data-colour="#1e88e5"]').click();
  await page.locator('.draw-btn[data-drawing-tool="fill"]').click();
  await page.mouse.click(secondCentre.x, secondCentre.y);

  // The model says both strokes are filled, one red and one blue.
  expect((await strokesOf(page)).map((s) => s.fill)).toEqual(['#e53935', '#1e88e5']);

  // The pixels say each colour sits inside its own box: #e53935 is (229, 57,
  // 53) and #1e88e5 is (30, 136, 229). A fill painted at the drawing's own
  // corner would leave the second box white and blue in the first.
  await drawn(page);
  const first = await pixelAt(page, firstCentre);
  expect(first[0]).toBeGreaterThan(180);
  expect(first[1]).toBeLessThan(140);
  expect(first[2]).toBeLessThan(140);
  const second = await pixelAt(page, secondCentre);
  expect(second[2]).toBeGreaterThan(180);
  expect(second[0]).toBeLessThan(120);

  // And the drawing's own top-left corner, beside both boxes, stays paper.
  const corner = await pixelAt(page, { x: a.x - 6, y: a.y - 6 });
  expect(corner[0]).toBeGreaterThan(200);
  expect(corner[1]).toBeGreaterThan(200);
});

test('a filled scribble stays closed when the box shrinks, so the comic opens again', async ({ page }) => {
  await startDrawing(page);
  // A square whose last point stops one screen pixel short of its first:
  // near enough for the format to call it closed, but still a gap.
  const a = await pointOf(page, 0.22, 0.32);
  const corner = await pointOf(page, 0.3, 0.4);
  const square = [
    a,
    await pointOf(page, 0.3, 0.32),
    corner,
    await pointOf(page, 0.22, 0.4),
    { x: a.x + 1, y: a.y + 1 },
  ];
  await dragThrough(page, square);
  // A second stroke far away, so the drawing's box is much bigger than the
  // square; rubbing it out later makes the box shrink to the square.
  const farStart = await pointOf(page, 0.72, 0.7);
  const farEnd = await pointOf(page, 0.82, 0.8);
  await drag(page, farStart, farEnd);
  expect((await strokesOf(page)).length).toBe(2);

  await page.locator('.draw-swatch[data-colour="#e53935"]').click();
  await page.locator('.draw-btn[data-drawing-tool="fill"]').click();
  const middle = { x: (a.x + corner.x) / 2, y: (a.y + corner.y) / 2 };
  await page.mouse.click(middle.x, middle.y);
  let strokes = await strokesOf(page);
  expect(strokes[0].fill).toBe('#e53935');
  // Filling closed it by hand: the last point is the first, so a smaller box
  // cannot turn the gap into an open stroke.
  expect(strokes[0].points.slice(-2)).toEqual(strokes[0].points.slice(0, 2));

  // Rub the far stroke out: the box shrinks and every point is renormalised.
  await page.locator('.draw-btn[data-drawing-tool="eraser"]').click();
  await page.locator('.draw-btn[data-eraser-size="24"]').click();
  await page.mouse.click((farStart.x + farEnd.x) / 2, (farStart.y + farEnd.y) / 2);
  strokes = await strokesOf(page);
  expect(strokes.length).toBe(1);
  expect(strokes[0].fill).toBe('#e53935');
  expect(strokes[0].points.slice(-2)).toEqual(strokes[0].points.slice(0, 2));

  // The save is fine; opening it again is the check the review failed.
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await page.reload();
  const dialog = page.locator('#recover-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Yes, open it' }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(4);
  // The new page was added beside the cover, so it is the second thumb; open
  // it and the fill is still there, still closed.
  await page.locator('.page-thumb').nth(1).click();
  const reopened = await strokesOf(page);
  expect(reopened.length).toBe(1);
  expect(reopened[0].fill).toBe('#e53935');
  expect(reopened[0].points.slice(-2)).toEqual(reopened[0].points.slice(0, 2));
});
