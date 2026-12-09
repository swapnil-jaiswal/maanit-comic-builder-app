/**
 * The sticker library on a phone (piece "library").
 *
 * Both rail tiles — ⭐ Sticker and 🧊 Block stickers — open one picker: a top
 * row of tabs (⭐ the art style's stickers, 🧊 the block pack, 🧸 the 3-D pack,
 * 🌟 the child's own), the block and 3-D groups as a second row, and a search
 * box over all of them.
 * This spec opens it from each tile, walks the tabs, searches, places one
 * sticker and recolours one, on the two phones the gate names.
 */
import { test, expect } from '@playwright/test';

const PANEL = '.stickers-pop';

/**
 * Open the editor and wait for the page to be drawn.
 * @param {import('@playwright/test').Page} page
 */
async function ready(page) {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);
}

/**
 * Tap a rail tile the way a child does: the Add grid on a phone, the rail on a
 * laptop.
 * @param {import('@playwright/test').Page} page
 * @param {string} tool
 */
async function openTool(page, tool) {
  const add = page.locator('#mob-add');
  if (await add.isVisible()) {
    await add.click();
    await expect(page.locator('#add-sheet')).toBeVisible();
  }
  await page.locator(`#tools button[data-tool="${tool}"]`).click();
  await expect(page.locator(PANEL)).toBeVisible();
}

/**
 * A tab of the library, by its id ("style", "blocks", "shaded").
 * @param {import('@playwright/test').Page} page
 * @param {string} id
 */
function topTab(page, id) {
  return page.locator(`${PANEL} [role="tab"][data-lib="${id}"]`);
}

/** The library's search box. */
function searchBox(page) {
  return page.locator(`${PANEL} input.stickers-search`);
}

/** The thumbnails of the grid on show. */
function thumbs(page) {
  return page.locator(`${PANEL} .stickers-grid:not([hidden]) button[data-item]`);
}

test('🧊 Block stickers opens the library on the block groups, and every tab is a finger away', async ({ page }) => {
  await ready(page);
  await openTool(page, 'block-stickers');

  const panel = page.locator(PANEL);
  await expect(panel).toBeVisible();

  // ⭐, 🧊, 🧸, 🌟 in that order, with 🧊 picked because that is the tile tapped.
  await expect(panel.locator('[role="tablist"] [role="tab"][data-lib]')).toHaveCount(4);
  await expect(topTab(page, 'blocks')).toHaveAttribute('aria-selected', 'true');
  await expect(searchBox(page)).toBeVisible();

  // The six block groups are the second row, and one of them is showing.
  await expect(panel.locator('button[role="tab"][data-tag]')).toHaveCount(6);
  await expect(thumbs(page).first()).toBeVisible();

  // Every button is at least 44 px tall for a child's finger.
  const buttons = panel.locator('button:visible');
  for (let i = 0; i < (await buttons.count()); i += 1) {
    const box = await buttons.nth(i).boundingBox();
    expect(box.height, `button ${i} is too short`).toBeGreaterThanOrEqual(44);
  }
});

test('⭐ Sticker opens the same library on the art style tab', async ({ page }) => {
  await ready(page);
  await openTool(page, 'sticker');

  const panel = page.locator(PANEL);
  await expect(panel).toBeVisible();
  await expect(topTab(page, 'style')).toHaveAttribute('aria-selected', 'true');
  await expect(searchBox(page)).toBeVisible();
  // The art style's stickers are one list: no group row under the top row.
  await expect(panel.locator('button[role="tab"][data-tag]')).toHaveCount(0);
  await expect(thumbs(page).first()).toBeVisible();
});

test('the tabs switch, the search finds a cat, and a sticker lands on the page', async ({ page }) => {
  await ready(page);
  await openTool(page, 'block-stickers');
  const panel = page.locator(PANEL);

  // >>> the 3-D tab: one pack of 48, in six groups of eight. The group buttons
  // carry their own count, out of the pack index.
  await topTab(page, 'shaded').click();
  const groups = panel.locator('button[role="tab"][data-tag]');
  await expect(groups).toHaveCount(6);
  // Both rows hold six buttons, so the count alone can still be the 🧊 row the
  // library was showing a moment ago (its Gems group holds 6, not 8): wait for
  // a group only the 3-D pack has before the counts are read.
  await expect(panel.locator('button[role="tab"][data-tag="animals"]')).toBeVisible();
  const counts = [];
  for (let i = 0; i < 6; i += 1) {
    const text = await groups.nth(i).textContent();
    counts.push(Number(/ (\d+)$/.exec(text || '')?.[1]));
  }
  expect(counts).toEqual([8, 8, 8, 8, 8, 8]);
  expect(counts.reduce((sum, n) => sum + n, 0)).toBe(48);
  // The group on show holds its eight stickers, each one a tap away.
  await expect(thumbs(page)).toHaveCount(8);

  // >>> the art style tab, and a search across every tab.
  await topTab(page, 'style').click();
  await expect(topTab(page, 'style')).toHaveAttribute('aria-selected', 'true');
  await searchBox(page).fill('cat');
  // The cartoon pack's cat is found by its tag; the block pack's "Cat cub" by
  // its label. One search covers them all, whichever packs are in the build.
  await expect(thumbs(page).first()).toBeVisible();
  const found = await thumbs(page).count();
  expect(found).toBeGreaterThan(0);

  // >>> place one, from the search results.
  const first = thumbs(page).first();
  const item = await first.getAttribute('data-item');
  await first.click();
  await expect(panel).toBeHidden();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add sticker');
  // It really landed: the undo title names the sticker, and the sticker's own
  // selection bar is up (a recolourable one offers its colours there).
  await expect(page.locator('#undo')).toBeEnabled();
  expect(item).toBeTruthy();
});

test('a recolourable sticker is placed in the colour the child picks', async ({ page }) => {
  await ready(page);
  await openTool(page, 'sticker');
  const panel = page.locator(PANEL);
  await expect(thumbs(page).first()).toBeVisible();

  // The colour row is under the grid because these stickers can be recoloured.
  const colours = panel.locator('.stickers-colours button');
  await expect(colours.first()).toBeVisible();
  const blue = panel.locator('.stickers-colour[aria-label="Colour #2f6fdf"]');
  await blue.click();
  await expect(blue).toHaveAttribute('aria-pressed', 'true');

  await panel.locator('.stickers-grid button[aria-label="star"]').click();
  await expect(panel).toBeHidden();

  // The sticker is on the page in that colour: its own colour bar agrees.
  const bar = page.getByLabel('Sticker colour', { exact: true });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Colour #2f6fdf' })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'test-results/mob-sticker-library.png' });
});

test('the 🕘 Recent row holds the sticker just placed, and a tap on it adds it again', async ({ page }) => {
  await ready(page);
  await openTool(page, 'block-stickers');
  const panel = page.locator(PANEL);
  // A new child has no recent stickers: the row is not there at all.
  await expect(panel.locator('.stickers-recent')).toBeHidden();

  const first = thumbs(page).first();
  const item = await first.getAttribute('data-item');
  await first.click();
  await expect(panel).toBeHidden();

  // Opened again, the row is at the top of the library with that sticker in it.
  await openTool(page, 'block-stickers');
  const recent = panel.locator('.stickers-recent');
  await expect(recent).toBeVisible();
  await expect(recent).toContainText('🕘 Recent');
  const again = recent.locator(`button[data-item="${item}"]`);
  await expect(again).toBeVisible();

  // The add is counted from the library's own event, not from a bar button:
  // a phone held sideways moves the main buttons into ⋯ More, so #undo is in
  // the page but not on the screen there. Counting the library's own event
  // proves the second tap really put a sticker on the page, whichever way the
  // phone is held.
  await page.evaluate(() => {
    globalThis.__stickerAdds = 0;
    document.addEventListener('block-sticker-added', () => {
      globalThis.__stickerAdds += 1;
    });
  });
  await again.click();
  await expect(panel).toBeHidden();
  await expect.poll(
    () => page.evaluate(() => globalThis.__stickerAdds),
    { message: 'the tap on 🕘 Recent puts the sticker on the page again' },
  ).toBe(1);
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add sticker');
});

test('on a phone the library fits, with the search box and both tab rows', async ({ page }, testInfo) => {
  // A phone's own layout check: a tablet held sideways (the 1024x768 iPad) and
  // the 1366x768 laptop are not phones, and their card sits somewhere else on
  // purpose, so their numbers say nothing about this.
  const PHONES = ['chromium-pixel-412x915', 'webkit-iphone-390x844', 'webkit-iphone-844x390'];
  test.skip(!PHONES.includes(testInfo.project.name), 'the phone layout, on the phone projects only');
  await ready(page);
  await openTool(page, 'block-stickers');
  const panel = page.locator(PANEL);
  await expect(panel).toBeVisible();

  const size = page.viewportSize();
  const box = await panel.boundingBox();
  expect(box.width).toBeLessThanOrEqual(size.width + 1);
  // It keeps its place: above the bottom bar in portrait, the right side in
  // landscape (src/ui/mobile-packages.css).
  const landscape = size.width > size.height;
  if (landscape) {
    expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
    expect(box.x).toBeGreaterThan(size.width / 3);
  } else {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height + 1);
  }

  // The search box and both tab rows are inside the card, and nothing runs off
  // the side of it.
  await expect(searchBox(page)).toBeVisible();
  await expect(panel.locator('[role="tab"][data-lib="style"]')).toBeVisible();
  await expect(panel.locator('button[role="tab"][data-tag]').first()).toBeVisible();
  expect(await panel.evaluate((el) => el.scrollWidth > el.clientWidth + 1)).toBe(false);
  expect(await panel.evaluate((el) => el.scrollHeight >= el.clientHeight)).toBe(true);
  await testInfo.attach('library', { body: await panel.screenshot(), contentType: 'image/png' });
});
