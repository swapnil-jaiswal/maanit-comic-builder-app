/**
 * "🎨 Panel colour" (design review piece 11) and the Layout tool's place in
 * the rail.
 *
 * A panel colour is stored as a plain locked drawing holding filled, closed
 * rectangles, so this spec checks the page itself: the colour is on screen
 * under everything, it changes in one undo step, a second colour replaces the
 * first, "No colour" takes it away, and changing the layout keeps it fitted to
 * its panel. Nothing new is saved, so the drawing is what exports, prints and
 * the published reader all see.
 *
 * The colours are read back off the page canvas (the same pixels a child
 * sees), not out of the model, so a colour that is stored but not drawn fails
 * here.
 */
import { test, expect } from '@playwright/test';

/**
 * The colour of one point of the page, as [r, g, b]. Fractions are of the
 * page's own drawing canvas, which is exactly the page.
 * @param {import('@playwright/test').Page} page
 * @param {number} fx
 * @param {number} fy
 * @returns {Promise<number[]>}
 */
async function colourAt(page, fx, fy) {
  return page.locator('#stage canvas.lower-canvas').evaluate((el, [x, y]) => {
    const ctx = el.getContext('2d');
    const px = Math.floor(el.width * x);
    const py = Math.floor(el.height * y);
    const data = ctx.getImageData(px, py, 1, 1).data;
    return [data[0], data[1], data[2]];
  }, [fx, fy]);
}

/** A colour as "r,g,b" close to the wanted one, so JPEG-free canvas rounding never matters. */
async function expectColour(page, fx, fy, want) {
  await expect.poll(async () => {
    const [r, g, b] = await colourAt(page, fx, fy);
    return [r, g, b].map((v, i) => Math.abs(v - want[i])).every((d) => d <= 12);
  }).toBe(true);
}

const RED = [0xe5, 0x39, 0x35];
const BLUE = [0x1e, 0x88, 0xe5];
const SKY = [0x81, 0xd4, 0xfa];
const GROUND = [0x43, 0xa0, 0x47];
const WHITE = [255, 255, 255];

/** Open the app and wait until the rail and the pages are ready to be used. */
async function openApp(page) {
  await page.goto('./');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('#tools button[data-tool="layout"]')).toBeVisible();
  await expect(page.locator('.page-add')).toBeVisible();
}

test('Layout sits near the top of its group, before the story and read tools', async ({ page }) => {
  await page.goto('./');
  // The rail is filled in once the packages have loaded.
  await expect(page.locator('#tools button[data-tool="layout"]')).toBeVisible();
  const ids = await page.locator('#tools button[data-tool]').evaluateAll((els) => els.map((el) => el.dataset.tool));
  // The page group, in the order the rail draws it.
  expect(ids.indexOf('change-shape')).toBeLessThan(ids.indexOf('layout'));
  expect(ids.indexOf('layout')).toBeLessThan(ids.indexOf('story'));
  expect(ids.indexOf('layout')).toBeLessThan(ids.indexOf('read'));
  expect(ids.indexOf('layout')).toBeLessThan(ids.indexOf('publish'));
  // The colour tool sits with the panel tools it belongs to.
  expect(ids.indexOf('layout')).toBeLessThan(ids.indexOf('panel-colour'));
  expect(ids.indexOf('panel-colour')).toBeLessThan(ids.indexOf('story'));
});

test('a panel gets a colour, a new one replaces it, and No colour takes it away', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.locator('.page-add').click();
  // Two panels, one above the other.
  await page.locator('#tools button[data-tool="layout"]').click();
  await page.locator('.panels-choice', { hasText: '2' }).first().click();
  await page.keyboard.press('Escape');

  const before = await page.locator('#undo').getAttribute('title');
  await page.locator('#tools button[data-tool="panel-colour"]').click();
  const popover = page.locator('.panels-colour-popover');
  await expect(popover).toBeVisible();
  await expect(popover.getByRole('heading', { name: /Panel colour/ })).toBeVisible();

  // The panels of the page, and Panel 1 picked to start with.
  const panels = popover.locator('.panels-colour-panel');
  await expect(panels).toHaveCount(2);
  await expect(panels.nth(0)).toHaveAttribute('aria-pressed', 'true');
  for (let i = 0; i < 2; i++) {
    const box = await panels.nth(i).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  // The 24 colours of the drawing palette, each a big enough tap target.
  const swatches = popover.locator('.panels-colour-swatch');
  await expect(swatches).toHaveCount(24);
  const swatchBox = await swatches.nth(0).boundingBox();
  expect(swatchBox.width).toBeGreaterThanOrEqual(44);
  expect(swatchBox.height).toBeGreaterThanOrEqual(44);

  // Red on Panel 1: the top half of the page turns red, in one undo step.
  await popover.getByRole('button', { name: 'Red', exact: true }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo colour panel');
  await expectColour(page, 0.5, 0.3, RED);
  // The frame's own black line is still there above the fill: the page's
  // margin is 40 of 1754, so the frame sits 2.3% down.
  expect(await colourAt(page, 0.5, 0.023)).toEqual([0, 0, 0]);

  // Blue replaces red on the same panel: not a second drawing behind it.
  // Layout "2" keeps room for story text at the bottom of the page, so the
  // lower panel runs from about 38% to 72% of the page.
  await popover.getByRole('button', { name: 'Blue', exact: true }).click();
  await expectColour(page, 0.5, 0.2, BLUE);
  await expectColour(page, 0.5, 0.66, WHITE);

  // Sky and ground on Panel 2: sky above, ground below, in the lower half.
  await panels.nth(1).click();
  await expect(panels.nth(1)).toHaveAttribute('aria-pressed', 'true');
  await popover.getByRole('button', { name: /Sky and ground/ }).click();
  await expectColour(page, 0.5, 0.5, SKY);
  await expectColour(page, 0.5, 0.66, GROUND);
  await expectColour(page, 0.5, 0.2, BLUE);

  // Select all leaves a panel colour alone: there is nothing for a child to
  // move, so the bar does not even open.
  await page.keyboard.press('Escape');
  await page.locator('#tools button[data-tool="arrange"]').click();
  await expect(page.locator('#status')).toHaveText(/There is nothing to move yet/);

  // "No colour" on Panel 1 takes its colour away and leaves Panel 2's alone.
  await page.locator('#tools button[data-tool="panel-colour"]').click();
  await expect(page.locator('.panels-colour-panel')).toHaveCount(2);
  await expectColour(page, 0.5, 0.2, BLUE);
  await page.getByRole('button', { name: /No colour/ }).click();
  await expectColour(page, 0.5, 0.2, WHITE);
  await expectColour(page, 0.5, 0.66, GROUND);
  await page.keyboard.press('Escape');
  // The layout is still two panels: the frames are drawn, the fill is gone.
  expect(await colourAt(page, 0.5, 0.023)).toEqual([0, 0, 0]);

  // Each choice is one undo step: back to blue, then to red (blue replaced
  // it), then to the plain page, with the undo list where it started.
  await page.keyboard.press('Control+z');
  await expectColour(page, 0.5, 0.2, BLUE);
  await page.keyboard.press('Control+z');
  await expectColour(page, 0.5, 0.66, WHITE);
  await page.keyboard.press('Control+z');
  await expectColour(page, 0.5, 0.2, RED);
  await page.keyboard.press('Control+z');
  await expectColour(page, 0.5, 0.2, WHITE);
  await expect(page.locator('#undo')).toHaveAttribute('title', before);

  expect(errors).toEqual([]);
});

test('a panel colour follows its panel when the layout changes', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await page.locator('.page-add').click();
  await page.locator('#tools button[data-tool="layout"]').click();
  await page.locator('.panels-choice', { hasText: '2' }).first().click();
  await page.keyboard.press('Escape');

  await page.locator('#tools button[data-tool="panel-colour"]').click();
  await page.locator('.panels-colour-popover').getByRole('button', { name: 'Red', exact: true }).click();
  await page.keyboard.press('Escape');
  await expectColour(page, 0.5, 0.3, RED);

  // Four panels: the red one is now the top-left quarter, still red.
  await page.locator('#tools button[data-tool="layout"]').click();
  await page.locator('.panels-choice', { hasText: '4' }).first().click();
  await page.keyboard.press('Escape');
  await expectColour(page, 0.3, 0.25, RED);
  await expectColour(page, 0.75, 0.75, WHITE);

  // One undo puts the two-panel layout back, and the colour is fitted to it.
  await page.keyboard.press('Control+z');
  await expectColour(page, 0.5, 0.3, RED);
  await expectColour(page, 0.5, 0.75, WHITE);
  expect(errors).toEqual([]);
});
