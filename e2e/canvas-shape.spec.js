import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const WIDE = fileURLToPath(new URL('../test/fixtures/wide-3page.comic', import.meta.url));

/** Height over width of the page canvas as it is drawn on screen. */
async function canvasRatio(page) {
  const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
  return box.height / box.width;
}

/** The drawn page keeps its shape within 1% (plan: no distortion). */
async function expectRatio(page, want) {
  await expect.poll(() => canvasRatio(page)).toBeGreaterThan(want * 0.99);
  await expect.poll(() => canvasRatio(page)).toBeLessThan(want * 1.01);
}

/** Open a file through the studio's own Open button, as the child does. */
async function openFile(page, path) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(path);
}

test('the canvas takes the shape of the comic it shows', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.locator('.page-thumb')).toHaveCount(3);

  // A Wide comic opens Wide (1760 x 990, so 9:16) without any window resize.
  await openFile(page, WIDE);
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await expectRatio(page, 9 / 16);

  // A new comic is Tall (1240 x 1754): the canvas refits again on load.
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Shape Test');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await expectRatio(page, 1754 / 1240);

  // Back to the Wide comic: the far right of the page is still on the canvas,
  // so a click 10 px in from the edge lands on the drawing, not on nothing.
  await openFile(page, WIDE);
  await expectRatio(page, 9 / 16);
  const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
  const point = { x: box.x + box.width - 10, y: box.y + box.height / 2 };
  const under = await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el ? `${el.tagName.toLowerCase()} ${el.className}` : 'nothing';
  }, point);
  expect(under).toContain('upper-canvas');
  await page.mouse.click(point.x, point.y);
  // The click neither leaves the page nor throws.
  await expectRatio(page, 9 / 16);
  expect(errors).toEqual([]);
});

// A page-size change made by a command (Change shape, then Undo and Redo) is
// covered in test/canvas-refit.test.js: the studio exposes no editor or debug
// hook on window, and this piece adds none. This spec covers the same refit
// through the path a child can reach today: opening a comic file.
