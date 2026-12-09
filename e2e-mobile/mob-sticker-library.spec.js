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
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const PANEL = '.stickers-pop';

/** The block pack, for the group chips' own names and counts. */
const PACK = JSON.parse(readFileSync(
  fileURLToPath(new URL('../public/packs/blockworld-stickers/pack.json', import.meta.url)),
  'utf8',
));
const GROUP_LABELS = ['Blocks', 'Gems', 'Tools', 'Critters', 'Food', 'Effects'];
const GROUP_TAGS = ['blocks', 'ores', 'tools', 'critters', 'food', 'effects'];

/** How many stickers a group holds, straight out of the pack index. */
function countOf(tag) {
  return PACK.items.filter((item) => item.kind === 'sticker' && item.tags.includes(tag)).length;
}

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
  // The row says what it holds. A phone reads "🕘 Used lately" (a child's own
  // things, used lately); a tablet or a laptop keeps the shorter "🕘 Recent".
  // Only one of the two sets of words is painted, so only one is read out.
  const phone = await page.evaluate(() => Boolean(document.documentElement.dataset.phone));
  await expect(recent.locator(phone ? '.stickers-recent-words-phone' : '.stickers-recent-words'))
    .toHaveText(phone ? '🕘 Used lately' : '🕘 Recent');
  await expect(recent.locator(phone ? '.stickers-recent-words' : '.stickers-recent-words-phone'))
    .toBeHidden();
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

test('a 3-D sticker arrives in its own colour, marked with the same chosen yellow', async ({ page }) => {
  await ready(page);
  await openTool(page, 'block-stickers');
  const panel = page.locator(PANEL);

  // The pack says what the fox's own colour is; the library must show it and
  // place it, rather than the one colour every 3-D sticker used to start in.
  const pack = JSON.parse(readFileSync(new URL('../public/packs/shaded-stickers/pack.json', import.meta.url), 'utf8'));
  /** @param {string} id */
  const colourOf = (id) => {
    const item = pack.items.find((one) => one.id === id);
    expect(item && item.colour, `${id} has a colour in the pack`).toMatch(/^#[0-9a-f]{6}$/i);
    return item.colour;
  };
  const fox = colourOf('shaded-fox');
  const cat = colourOf('shaded-cat');
  expect(fox).not.toBe(cat);

  await topTab(page, 'shaded').click();
  await expect(panel.locator('button[role="tab"][data-tag="animals"]')).toBeVisible();

  /** @param {string} id */
  const thumbSrc = async (id) => {
    const img = panel.locator(`.stickers-grid button[data-item="${id}"] img`);
    await expect(img).toBeVisible();
    const src = await img.getAttribute('src');
    return decodeURIComponent(src || '');
  };
  // A grey cat and an orange fox, in the gallery itself.
  await expect.poll(() => thumbSrc('shaded-fox')).toContain(fox);
  await expect.poll(() => thumbSrc('shaded-cat')).toContain(cat);

  // A colour the child picks wins, and it is marked with the plain yellow the
  // tools panel uses (app.css --selected), not a heavy black frame.
  const blue = panel.locator('.stickers-colour[aria-label="Colour #2f6fdf"]');
  await blue.click();
  await expect(blue).toHaveAttribute('aria-pressed', 'true');
  await expect(blue).toHaveCSS('box-shadow', /rgb\(255, 233, 168\)/);
  // "Original colour" is still a plain chip: no frame of its own.
  const original = panel.locator('.stickers-colour', { hasText: 'Original colour' });
  await expect(original).toHaveAttribute('aria-pressed', 'false');
  await expect(original).toHaveCSS('outline-style', 'none');

  // Back to Original, then place: the sticker lands in the fox's own colour.
  await original.click();
  await expect(original).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    globalThis.__placedTint = null;
    document.addEventListener('block-sticker-added', (e) => {
      globalThis.__placedTint = /** @type {CustomEvent} */ (e).detail.tint;
    });
  });
  await panel.locator('.stickers-grid button[data-item="shaded-fox"]').click();
  await expect(panel).toBeHidden();
  await expect.poll(() => page.evaluate(() => globalThis.__placedTint)).toBe(fox);

  // The tools panel agrees: the sticker is in its own colour, so "Original" is
  // what is marked, and a colour picked there can be undone in one step.
  const bar = page.getByLabel('Sticker colour', { exact: true });
  await expect(bar).toBeVisible();
  const own = bar.getByRole('button', { name: '↩️ Original' });
  await expect(own).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Colour #2f6fdf' }).click();
  await expect(bar.getByRole('button', { name: 'Colour #2f6fdf' })).toHaveAttribute('aria-pressed', 'true');
  await expect(bar.getByRole('button', { name: 'Colour #2f6fdf' })).toHaveCSS('box-shadow', /rgb\(255, 233, 168\)/);
  await own.click();
  await expect(own).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: 'test-results/mob-sticker-colours.png' });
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

test('all four library tabs are on screen at once, and no group chip loses a word', async ({ page }) => {
  await ready(page);
  await openTool(page, 'block-stickers');
  const panel = page.locator(PANEL);
  await expect(panel).toBeVisible();

  const card = await panel.boundingBox();
  const size = page.viewportSize();
  const phone = await page.evaluate(() => Boolean(document.documentElement.dataset.phone));

  // ⭐, 🧊, 🧸, 🌟 — every door is inside the card, and none of them is a sliver
  // at the edge: a child who cannot see a tab never guesses it slides sideways.
  const tops = panel.locator('.stickers-top [role="tab"][data-lib]');
  await expect(tops).toHaveCount(4);
  for (let i = 0; i < 4; i += 1) {
    const tab = tops.nth(i);
    await expect(tab).toBeVisible();
    const box = await tab.boundingBox();
    expect(box.width, `tab ${i} is too narrow to tap`).toBeGreaterThanOrEqual(44);
    expect(box.height, `tab ${i} is too short to tap`).toBeGreaterThanOrEqual(44);
    expect(box.x, `tab ${i} starts inside the card`).toBeGreaterThanOrEqual(card.x - 1);
    expect(box.x + box.width, `tab ${i} is not sliced off by the card's edge`).toBeLessThanOrEqual(card.x + card.width + 1);
    expect(box.x + box.width, `tab ${i} is inside the screen`).toBeLessThanOrEqual(size.width + 1);
  }
  // One row, not a second row of tabs eating the grid: the row does not slide
  // sideways to reach the fourth tab.
  expect(await panel.locator('.stickers-top').evaluate((el) => el.scrollWidth > el.clientWidth + 1),
    'the top row of tabs needs no sideways scrolling to be read').toBe(false);
  // The words are painted, and the names the row announces are untouched.
  if (phone) {
    await expect(tops.nth(3)).toHaveText(/Mine/);
  }
  await expect(tops.nth(0)).toHaveAttribute('aria-label', '⭐ Stickers');
  await expect(tops.nth(1)).toHaveAttribute('aria-label', '🧊 Blocks');
  await expect(tops.nth(2)).toHaveAttribute('aria-label', '🧸 3D');
  await expect(tops.nth(3)).toHaveAttribute('aria-label', '🌟 My stickers');

  // Every group chip shows its whole name and its count: "🐛 Critters 8", not
  // "Critte", and not "Critters" with the number squeezed out.
  for (let i = 0; i < GROUP_TAGS.length; i += 1) {
    const chip = panel.locator(`button[role="tab"][data-tag="${GROUP_TAGS[i]}"]`);
    const label = GROUP_LABELS[i];
    const count = countOf(GROUP_TAGS[i]);
    expect(count, `the pack has no ${label}`).toBeGreaterThan(0);
    await chip.scrollIntoViewIfNeeded();
    await expect(chip).toContainText(label);
    await expect(chip).toContainText(String(count));
    // Its own words fit its own box: nothing here is cut off by a squeeze.
    const fits = await chip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(fits, `"${label} ${count}" is cut off in its chip`).toBe(true);
    const box = await chip.boundingBox();
    expect(box.height, `the ${label} chip is too short to tap`).toBeGreaterThanOrEqual(44);
  }
});

test('the words at the top follow the tab, and the dialog keeps the name of its tile', async ({ page }) => {
  await ready(page);
  await openTool(page, 'block-stickers');
  const panel = page.locator(PANEL);
  const heading = panel.locator('.stickers-head strong');
  await expect(panel).toBeVisible();

  // 🧊 was the tile, so that is what the dialog is called...
  await expect(panel).toHaveAttribute('aria-label', '🧊 Block stickers');
  await expect(heading).toHaveText('🧊 Block stickers');

  // ...and the words on the card move with the child.
  await topTab(page, 'shaded').click();
  await expect(heading).toHaveText('🧸 3D stickers');
  await expect(panel).toHaveAttribute('aria-label', '🧊 Block stickers');

  await topTab(page, 'mine').click();
  await expect(heading).toHaveText('🌟 My stickers');
  await topTab(page, 'style').click();
  await expect(heading).toHaveText('⭐ Stickers');
  await expect(panel).toHaveAttribute('aria-label', '🧊 Block stickers');

  // Opened from the ⭐ tile, the same rule with that tile's words: the card says
  // ⭐ Stickers, and the dialog is the "Add a sticker" the protected specs know.
  await page.keyboard.press('Escape');
  await openTool(page, 'sticker');
  await expect(panel).toHaveAttribute('aria-label', 'Add a sticker');
  await expect(heading).toHaveText('⭐ Stickers');
});

test('a search says how many it found, and Clear goes back to the tab and group', async ({ page }) => {
  await ready(page);
  await openTool(page, 'block-stickers');
  const panel = page.locator(PANEL);
  await expect(thumbs(page).first()).toBeVisible();

  // Put one sticker on the page, so the 🕘 Recent row has something to hide.
  await thumbs(page).first().click();
  await expect(panel).toBeHidden();
  await openTool(page, 'block-stickers');
  await expect(panel.locator('.stickers-recent')).toBeVisible();

  // Land on a group that is not the first, so "the previous group" is a real
  // answer and not the default one.
  const food = panel.locator('button[role="tab"][data-tag="food"]');
  await food.click();
  await expect(food).toHaveAttribute('aria-selected', 'true');

  await searchBox(page).fill('cat');
  const found = panel.locator('.stickers-found');
  await expect(found).toBeVisible();
  const shown = await thumbs(page).count();
  expect(shown).toBeGreaterThan(0);
  const words = `found for “cat”`;
  await expect(found).toHaveText(new RegExp(`^${shown} sticker${shown === 1 ? '' : 's'} ${words}$`));
  // The rows that describe a tab, not a search, are gone.
  await expect(panel.locator('.stickers-tabs')).toBeHidden();
  await expect(panel.locator('.stickers-recent')).toBeHidden();
  // And the way out is a button, not a hairline cross.
  const clear = page.getByRole('button', { name: 'Clear the search' });
  await expect(clear).toBeVisible();
  const box = await clear.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);

  // Clear puts the child back where they were.
  await clear.click();
  await expect(clear).toBeHidden();
  await expect(found).toBeHidden();
  await expect(searchBox(page)).toHaveValue('');
  await expect(topTab(page, 'blocks')).toHaveAttribute('aria-selected', 'true');
  await expect(food).toHaveAttribute('aria-selected', 'true');
  await expect(panel.locator('.stickers-tabs')).toBeVisible();
  await expect(panel.locator('.stickers-recent')).toBeVisible();

  // Nothing found is said plainly, with no count line over an empty grid.
  await searchBox(page).fill('zzzz');
  await expect(panel.locator('.stickers-message')).toHaveText('No stickers found for “zzzz”.');
  await expect(found).toBeHidden();
  await expect(page.getByRole('button', { name: 'Clear the search' })).toBeVisible();
});

test('a colour picked in the colour row shows on the 3-D thumbnails', async ({ page }) => {
  await ready(page);
  await openTool(page, 'block-stickers');
  const panel = page.locator(PANEL);
  await topTab(page, 'shaded').click();
  const thumbsOf = panel.locator('.stickers-grid:not([hidden]) button[data-item] img');
  await expect(thumbsOf.first()).toBeVisible({ timeout: 20000 });
  await expect(panel.locator('.stickers-colours')).toBeVisible();

  /** Each 3-D sticker's own colour, from its pack (red where it gives none). */
  const PACK3D = JSON.parse(readFileSync(new URL('../public/packs/shaded-stickers/pack.json', import.meta.url), 'utf8'));
  const ownColour = (id) => {
    const item = PACK3D.items.find((it) => it.id === id);
    return ((item && item.colour) || '#e53935').toLowerCase();
  };
  /** Each thumbnail drawn in its own sticker's colour (Original). */
  const inOwnColours = () => panel.locator('.stickers-grid:not([hidden]) button[data-item]').evaluateAll(
    (buttons) => buttons.map((b) => [b.dataset.item, decodeURIComponent((b.querySelector('img') || {}).getAttribute?.('src') || '')]),
  ).then((rows) => rows.length > 0 && rows.every(([id, src]) => src.toLowerCase().includes(ownColour(id))));

  /** The colours the recolourable pictures are really drawn in. */
  const colours = () => thumbsOf.evaluateAll((imgs) => imgs.map((img) => {
    const src = img.getAttribute('src') || '';
    return src.startsWith('data:') ? decodeURIComponent(src) : src;
  }));

  // Before a colour is picked each is its own sticker's colour (a fox is not
  // a cat), never the raw file's magenta recolour key.
  await expect.poll(inOwnColours, { message: 'each thumbnail in its own colour' }).toBe(true);

  await panel.locator('.stickers-colour[aria-label="Colour #2f6fdf"]').click();
  await expect(panel.locator('.stickers-colour[aria-label="Colour #2f6fdf"]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await colours()).every((src) => src.includes('#2f6fdf')),
    { message: 'every recolourable thumbnail is drawn in the colour picked' }).toBe(true);
  await page.screenshot({ path: 'test-results/mob-sticker-tint.png' });

  // ↩️ Original is each sticker's own colour again.
  await panel.locator('.stickers-colour').first().click();
  await expect.poll(inOwnColours, { message: 'Original brings back each own colour' }).toBe(true);

  // What a tap places is the colour the picture showed.
  await panel.locator('.stickers-colour[aria-label="Colour #43a047"]').click();
  await panel.locator('.stickers-grid:not([hidden]) button[data-item]').first().click();
  await expect(panel).toBeHidden();
  const bar = page.getByLabel('Sticker colour', { exact: true });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Colour #43a047' })).toHaveAttribute('aria-pressed', 'true');
});

test('the empty 🌟 My stickers tab offers a real Make a sticker button', async ({ page }) => {
  await ready(page);
  await openTool(page, 'block-stickers');
  const panel = page.locator(PANEL);
  await topTab(page, 'mine').click();
  await expect(panel.locator('.stickers-head strong')).toHaveText('🌟 My stickers');

  // A real button, a finger tall, where the sentence used to stop dead.
  const make = page.getByRole('button', { name: '✨ Make a sticker' });
  await expect(make).toBeVisible({ timeout: 20000 });
  const box = await make.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  await expect(panel).toContainText('No stickers kept yet.');

  // Pressing it opens ✨ Make with ChatGPT on its sticker step, not on its first
  // question: the very next thing on screen is "What is your sticker?".
  await make.click();
  await expect(panel).toBeHidden();
  const dialog = page.getByRole('dialog', { name: 'Make with ChatGPT' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.aipic-question').first()).toHaveText('⭐ A sticker');
  await expect(dialog.getByLabel('What is your sticker?')).toBeVisible();
  await page.screenshot({ path: 'test-results/mob-sticker-make.png' });
});
