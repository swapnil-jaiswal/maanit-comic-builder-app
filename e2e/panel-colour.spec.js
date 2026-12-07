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
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

const WIDE_FIXTURE = fileURLToPath(new URL('../test/fixtures/wide-3page.comic', import.meta.url));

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

/** Open a .comic file through the studio's own Open button, as the child does. */
async function openComic(page, path) {
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#open-file').click();
  await (await chooser).setFiles(path);
}

/**
 * A real .comic file: the checked-in Wide comic with its middle page holding
 * three saved panels — a 12-unit one, a 3-unit one and a normal one. A panel
 * this small is unusual but a valid comic, and the app has to open it.
 * @param {import('@playwright/test').TestInfo} testInfo
 * @returns {string} the path of the file
 */
function smallPanelsComic(testInfo) {
  const entries = unzipSync(new Uint8Array(readFileSync(WIDE_FIXTURE)));
  const comic = JSON.parse(strFromU8(entries['comic.json']));
  const page = comic.pages[1];
  page.layout = 'w3';
  page.panels = [
    { id: 'panel_twelve', x: 40, y: 40, w: 12, h: 12 },
    { id: 'panel_three', x: 200, y: 40, w: 3, h: 3 },
    { id: 'panel_big', x: 300, y: 120, w: 900, h: 500 },
  ];
  page.objects = [];
  entries['comic.json'] = strToU8(JSON.stringify(comic));
  const path = testInfo.outputPath('small-panels.comic');
  writeFileSync(path, zipSync(entries));
  return path;
}

test('a 12-unit panel takes a colour, and the saved comic opens again (blocker)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openApp(page);
  await openComic(page, smallPanelsComic(testInfo));
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await page.locator('.page-thumb').nth(1).click();

  await page.locator('#tools button[data-tool="panel-colour"]').click();
  const popover = page.locator('.panels-colour-popover');
  const panels = popover.locator('.panels-colour-panel');
  await expect(panels).toHaveCount(3);

  // Panel 1 is the 12-unit one. The fill is shrunk to fit inside it, and the
  // comic does not complain: the old code wrote a 0 x 0 object here, which
  // saved fine and then made the whole file "damaged" on the next open.
  await popover.getByRole('button', { name: 'Red', exact: true }).click();
  await expect(page.locator('#status')).toBeHidden();

  // Panel 2 is 3 units: too small to hold a fill, so it is refused in plain
  // words that stay on screen, and nothing changes.
  await panels.nth(1).click();
  await expect(panels.nth(1)).toHaveAttribute('aria-pressed', 'true');
  const undoBefore = await page.locator('#undo').getAttribute('title');
  await popover.getByRole('button', { name: 'Blue', exact: true }).click();
  await expect(page.locator('#status')).toHaveText(/too small to colour/i);
  await expect(page.locator('.status-close')).toBeVisible();
  expect(await page.locator('#undo').getAttribute('title')).toBe(undoBefore);
  await page.locator('.status-close').click();
  await page.keyboard.press('Escape');

  // The real round trip: save the file the app makes, then open that file.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#save-file').click(),
  ]);
  const savedPath = await download.path();
  const saved = JSON.parse(strFromU8(unzipSync(new Uint8Array(readFileSync(savedPath)))['comic.json']));
  const colour = saved.pages[1].objects.find((o) => o.type === 'drawing');
  expect(colour).toBeTruthy();
  expect(colour.panelId).toBe('panel_twelve');
  expect(colour.w).toBeGreaterThanOrEqual(1);
  expect(colour.h).toBeGreaterThanOrEqual(1);

  await page.reload();
  await page.locator('#recover-dialog').getByRole('button', { name: 'Start a new comic' }).click();
  await openComic(page, savedPath);
  await expect(page.locator('.page-thumb')).toHaveCount(3);
  await expect(page.locator('#status')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a panel colour is not a thing the child can pick: it never selects', async ({ page }) => {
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
  await expectColour(page, 0.5, 0.2, RED);

  const box = await page.locator('#stage canvas.lower-canvas').boundingBox();
  // A click on the coloured panel selects nothing: the object bar stays away,
  // so it can never offer to Unlock or copy the colour.
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.25);
  await expect(page.locator('.objects-bar')).toBeHidden();

  // A drag inside the panel is a box-select that catches nothing, instead of
  // grabbing the colour and stopping the box from starting.
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.15);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.3, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.objects-bar')).toBeHidden();
  // The colour is still exactly where it was.
  await expectColour(page, 0.5, 0.2, RED);
  expect(errors).toEqual([]);
});

test('Backward never sends an object under the panel colour', async ({ page }) => {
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

  // A sticker on top of the colour, then Backward pressed three times: it
  // goes no further back than just above the colour, where it still shows.
  await page.locator('#tools button[data-tool="sticker"]').click();
  await page.getByRole('button', { name: 'star' }).click();
  await page.waitForTimeout(300);
  const bar = page.locator('.objects-bar');
  await expect(bar).toBeVisible();
  for (let i = 0; i < 3; i += 1) await bar.getByRole('button', { name: /Backward/ }).click();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#save-file').click(),
  ]);
  const saved = JSON.parse(strFromU8(
    unzipSync(new Uint8Array(readFileSync(await download.path())))['comic.json'],
  ));
  const objects = saved.pages[1].objects;
  expect(objects).toHaveLength(2);
  // The colour keeps index 0 (the back of the page); the sticker is above it.
  expect(objects[0].type).toBe('drawing');
  expect(objects[0].strokes.some((s) => s.fill === '#e53935')).toBe(true);
  expect(objects[1].type).toBe('sticker');
  expect(errors).toEqual([]);
});
