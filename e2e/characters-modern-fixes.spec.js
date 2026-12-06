import { test, expect } from '@playwright/test';

// Review fixes for PR 13 (modern pack), browser side:
// 1. choosing a style keeps what was chosen in every style
// 2. Change look across the modern boundary resizes in the same undo step
// 8. a saved modern comic reopens from My comics with the same look
//
// How tall the drawn figure is, in page units (the ink on the canvas).
const figureBox = (page) => page.evaluate(() => {
  const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
  const { width: W, height: H } = c;
  const data = c.getContext('2d').getImageData(0, 0, W, H).data;
  const ink = (x, y) => {
    const i = (y * W + x) * 4;
    return data[i + 3] > 10 && 765 - (data[i] + data[i + 1] + data[i + 2]) > 30;
  };
  const rowInk = new Array(H).fill(0);
  const colInk = new Array(W).fill(0);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink(x, y)) { rowInk[y]++; colInk[x]++; }
  const frameRow = rowInk.map((n) => n > W * 0.5);
  const frameCol = colInk.map((n) => n > H * 0.5);
  let minX = W; let minY = H; let maxX = -1; let maxY = -1;
  for (let y = 0; y < H; y++) {
    if (frameRow[y]) continue;
    for (let x = 0; x < W; x++) {
      if (frameCol[x] || !ink(x, y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const zoom = W / 1240;
  return {
    width: (maxX - minX + 1) / zoom,
    height: (maxY - minY + 1) / zoom,
    bottom: (maxY + 1) / zoom,
    fx: (minX + maxX) / 2 / W,
    fy: (minY + maxY) / 2 / H,
  };
});

/** Click the drawn figure, so the expression bar (and Change look) appears. */
const selectFigure = async (page) => {
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  const figure = await figureBox(page);
  const shown = () => page.getByRole('button', { name: '✏️ Change look' }).isVisible();
  // A new character stands in its panel (review fix 9), not at the middle of
  // the page, so try the drawing's own middle first, then where a figure that
  // stands on a panel floor sits, and the page's middle last.
  const spots = [
    { x: figure.fx, y: figure.fy },
    { x: 0.5, y: 0.8 },
    { x: 0.5, y: 0.5 },
  ];
  for (const spot of spots) {
    await page.mouse.click(box.x + spot.x * box.width, box.y + spot.y * box.height);
    if (await shown()) break;
  }
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible();
  return figure;
};

const pressedIs = (el, value = 'true') => expect(el).toHaveAttribute('aria-pressed', value);

test('1. choosing the selected style changes nothing, and each style keeps its choices', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');

  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await expect(builder).toBeVisible();
  // The rows fill in when the pack indexes arrive; wait for them once.
  await expect(builder.locator('.characters-choices .characters-row').first()).toBeVisible();
  await builder.getByPlaceholder('Hero name').fill('Style keeper');

  const modern = builder.getByRole('button', { name: '🧑 Modern' });
  const blocky = builder.getByRole('button', { name: '🧱 Blocky' });
  const hairRow = builder.getByRole('group', { name: '💇 Hair' });
  const braids = hairRow.getByRole('button', { name: 'Braids', exact: true });
  await modern.click();
  await pressedIs(modern);
  await braids.click();
  await pressedIs(braids);

  // Choosing Modern again (the style that is already selected) keeps Braids.
  await modern.click();
  await pressedIs(modern);
  await pressedIs(braids);
  await expect(hairRow.getByRole('button', { name: 'Braids', exact: true })).toBeVisible();

  // The swatches say what they are (review fix 6: names, not hex codes).
  const skinSwatches = builder.getByRole('group', { name: 'Skin colour' }).locator('button.characters-swatch');
  await expect(skinSwatches.nth(2)).toHaveAttribute('aria-label', 'Skin Light tan');
  await expect(skinSwatches.nth(6)).toHaveAttribute('title', 'Skin Deep');
  const hairSwatches = builder.getByRole('group', { name: 'Hair colour' }).locator('button.characters-swatch');
  await expect(hairSwatches.nth(3)).toHaveAttribute('aria-label', 'Hair Blonde');
  await expect(hairSwatches.nth(5)).toHaveAttribute('title', 'Hair Grey');
  // A one-word option is at least 44 px wide, so small hands can hit it.
  const widths = await builder.locator('button.characters-option-text').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(44);

  // A colour choice survives the round trip too.
  const skin = builder.getByRole('group', { name: 'Skin colour' }).locator('button.characters-swatch');
  await skin.nth(6).click();
  await pressedIs(skin.nth(6));

  // Modern -> Blocky: the blocky choices are the child's own.
  await blocky.click();
  await pressedIs(blocky);
  const headRow = builder.getByRole('group', { name: '🙂 Head' });
  await headRow.getByRole('button', { name: 'Hair' }).click();

  // Blocky -> Modern: every modern choice is back.
  await modern.click();
  await pressedIs(braids);
  await pressedIs(skin.nth(6));

  // Modern -> Blocky: the blocky choice is back too.
  await blocky.click();
  await pressedIs(headRow.getByRole('button', { name: 'Hair' }));

  await builder.getByRole('button', { name: 'Cancel' }).click();
  expect(errors).toEqual([]);
});

test('2. Change look across the modern boundary resizes in one undo step', async ({ page }) => {
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });
  await page.goto('./');
  await page.locator('.page-add').click(); // a page of its own
  await page.waitForTimeout(300);

  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await expect(builder.locator('.characters-choices .characters-row').first()).toBeVisible();
  await builder.getByPlaceholder('Hero name').fill('Sizes');
  await builder.getByRole('button', { name: '🧑 Modern' }).click();
  await builder.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(builder).toBeHidden();
  await page.waitForTimeout(600);

  // Where the feet are, before the change: the bottom centre must not move.
  // Deselected: the selection frame is ink too, so measure with nothing selected.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const before = await figureBox(page);

  // Change the look to a blocky kid and save.
  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: 'Change Sizes' }).click();
  const change = page.getByRole('dialog', { name: '✏️ Change Sizes' });
  await expect(change).toBeVisible();
  await change.getByRole('button', { name: '🧱 Blocky' }).click();
  await change.getByRole('button', { name: '✅ Save' }).click();
  await expect(change).toBeHidden();
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  const after = await figureBox(page);
  console.log(`modern kid: ${before.height.toFixed(0)} high, bottom ${before.bottom.toFixed(1)}`,
    `| blocky kid: ${after.height.toFixed(0)} high, bottom ${after.bottom.toFixed(1)}`);
  // A blocky kid is as tall as the modern kid was, within 10 percent.
  expect(after.height / before.height).toBeGreaterThan(0.9);
  expect(after.height / before.height).toBeLessThan(1.1);
  // The feet stayed near the floor. The two packs put their art in their
  // boxes differently (a blocky kid's shoes stop short of its box floor), so
  // the visible ink moves a little; the object's box keeps its bottom-centre
  // exactly (test/packages/characters-modern-fixes.test.js).
  expect(Math.abs(after.bottom - before.bottom)).toBeLessThan(60);

  // One undo brings back both the modern look and the modern size.
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const undone = await figureBox(page);
  expect(undone.height / before.height).toBeGreaterThan(0.9);
  expect(undone.height / before.height).toBeLessThan(1.1);

  // The look itself is modern again: the builder opens on Modern for it.
  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: 'Change Sizes' }).click();
  const again = page.getByRole('dialog', { name: '✏️ Change Sizes' });
  await pressedIs(again.getByRole('button', { name: '🧑 Modern' }));
  await again.getByRole('button', { name: 'Cancel' }).click();

  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});

test('8. a saved modern comic reopens from My comics with the same look', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await expect.poll(() => page.locator('.page-thumb').count()).toBeGreaterThan(1);

  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await expect(builder.locator('.characters-choices .characters-row').first()).toBeVisible();
  await builder.getByPlaceholder('Hero name').fill('Kept');
  await builder.getByRole('button', { name: '🧑 Modern' }).click();
  await builder.getByRole('group', { name: '💇 Hair' }).getByRole('button', { name: 'Braids', exact: true }).click();
  await builder.getByRole('group', { name: '👄 Lips' }).getByRole('button', { name: 'Full', exact: true }).click();
  await builder.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(builder).toBeHidden();
  await expect(page.locator('#saved')).toHaveText('Saved ✓');
  await page.waitForTimeout(400);

  // Start another comic (the sample is saved first), so the sample with the
  // modern kid shows up in My comics, then reload and open it from there.
  await page.getByRole('button', { name: /My comics/ }).click();
  await page.getByLabel('New comic name').fill('Somewhere else');
  await page.getByRole('button', { name: /Start a new comic/ }).click();
  await expect(page.locator('.page-thumb')).toHaveCount(1);
  await page.reload();
  await page.locator('#recover-dialog').getByRole('button', { name: 'Start a new comic' }).click();
  await page.getByRole('button', { name: /My comics/ }).click();
  const sample = page.getByRole('button', { name: /📖 .*JJ and Mikey/ });
  await expect(sample).toBeVisible();
  await sample.click();
  await page.waitForTimeout(800);
  // The comic being reopened is a page of pages: find the page with the kid.
  await page.locator('.page-thumb').first().click();
  await page.waitForTimeout(500);

  // The modern kid is still drawn, and its look is intact.
  const figure = await figureBox(page);
  expect(figure.height).toBeGreaterThan(400);
  await selectFigure(page);
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const change = page.getByRole('dialog', { name: '✏️ Change Kept' });
  await pressedIs(change.getByRole('button', { name: '🧑 Modern' }));
  await pressedIs(change.getByRole('group', { name: '💇 Hair' }).getByRole('button', { name: 'Braids', exact: true }));
  await pressedIs(change.getByRole('group', { name: '👄 Lips' }).getByRole('button', { name: 'Full', exact: true }));
  await change.getByRole('button', { name: 'Cancel' }).click();
  expect(errors).toEqual([]);
});
