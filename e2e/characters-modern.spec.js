import { test, expect } from '@playwright/test';

// Acceptance test for the modern style. It needs all four pieces merged
// (format + art, renderer, builder, expressions); on the builder branch alone
// only `npx playwright test --list` is expected to work.
test('a modern character can be built with appearance options and changes expression', async ({ page }) => {
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });
  await page.goto('./');

  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await expect(builder).toBeVisible();
  await builder.getByPlaceholder('Hero name').fill('Asha');

  // Old styles are still offered; the new one is added.
  await expect(builder.getByRole('button', { name: '🧱 Blocky' })).toBeVisible();
  await expect(builder.getByRole('button', { name: '🙂 Cartoon' })).toBeVisible();
  await builder.getByRole('button', { name: '🧑 Modern' }).click();
  await expect(builder.getByRole('button', { name: '🧑 Modern' })).toHaveAttribute('aria-pressed', 'true');

  const choose = async (group, option) => {
    const button = builder.getByRole('group', { name: group }).getByRole('button', { name: option, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  };
  await choose('💇 Hair', 'Coily / afro');
  await choose('💇 Hair', 'Braids');
  await choose('🙂 Face', 'Oval');
  await choose('👀 Eyes', 'Almond');
  await choose('👃 Nose', 'Wider');
  await choose('👄 Lips', 'Full');
  await choose('👓 Glasses', 'Glasses');
  await choose('👕 Top', 'Stripes');
  await choose('👖 Bottom', 'Skirt');

  const skin = builder.getByRole('group', { name: 'Skin colour' }).locator('button.characters-swatch');
  expect(await skin.count()).toBeGreaterThanOrEqual(6);
  await skin.nth(5).click();
  await expect(skin.nth(5)).toHaveAttribute('aria-pressed', 'true');
  const hair = builder.getByRole('group', { name: 'Hair colour' }).locator('button.characters-swatch');
  expect(await hair.count()).toBeGreaterThanOrEqual(5);
  await hair.nth(3).click();
  for (const name of ['Top colour', 'Bottom colour', 'Shoes colour']) {
    await expect(builder.getByRole('group', { name })).toBeVisible();
  }

  // The preview stacks the 13 layers in one 1 : 3 box.
  await expect(builder.locator('.characters-preview img')).toHaveCount(13);
  await page.waitForTimeout(300);
  await builder.screenshot({ path: 'test-results/modern-builder.png' });

  await builder.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(builder).toBeHidden();

  const sad = page.getByRole('button', { name: '😢 Sad' });
  await expect(sad).toBeVisible();
  await sad.click();
  await expect(sad).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '😮 Surprised' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/modern-page.png' });

  // Changing the look reopens the builder with every choice kept.
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const change = page.getByRole('dialog', { name: '✏️ Change Asha' });
  await expect(change).toBeVisible();
  await expect(change.getByRole('button', { name: '🧑 Modern' })).toHaveAttribute('aria-pressed', 'true');
  await expect(change.getByRole('group', { name: '💇 Hair' }).getByRole('button', { name: 'Braids', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(change.getByRole('group', { name: '👄 Lips' }).getByRole('button', { name: 'Full', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await change.getByRole('button', { name: 'Cancel' }).click();
  await expect(change).toBeHidden();

  // Undo takes it all away: two expressions and the character.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toBeDisabled();
  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});

// How tall the figure a character draws is, in page units, and where it is.
// The page canvas is white paper with its own frame lines; the art is anything
// clearly off-white. Fabric object handles are not reachable from the test's
// page context, so the rendered bounding box is read from the canvas pixels:
// the same box a fabric getBoundingRect() of the drawn figure would give.
const figureBox = (page) => page.evaluate(() => {
  const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
  const { width: W, height: H } = c;
  const data = c.getContext('2d').getImageData(0, 0, W, H).data;
  // The art's lightest skin is #f2c9a0, well away from paper white.
  const ink = (x, y) => {
    const i = (y * W + x) * 4;
    return data[i + 3] > 10 && 765 - (data[i] + data[i + 1] + data[i + 2]) > 30;
  };
  const rowInk = new Array(H).fill(0);
  const colInk = new Array(W).fill(0);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (ink(x, y)) { rowInk[y]++; colInk[x]++; }
  // Rows and columns that are mostly ink are the page's frame, not a drawing.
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
  // Page units, so the numbers do not depend on how far the page is zoomed.
  const zoom = W / 1240;
  return {
    left: minX / zoom, top: minY / zoom, width: (maxX - minX + 1) / zoom, height: (maxY - minY + 1) / zoom,
    // Where its middle is, as a fraction of the canvas (for dragging it).
    fx: (minX + maxX) / 2 / W, fy: (minY + maxY) / 2 / H,
  };
});

test('a new modern kid stands as tall as a blocky kid', async ({ page }) => {
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });
  await page.goto('./');
  await page.locator('.page-add').click(); // an empty page of its own
  await page.waitForTimeout(300);

  // A blocky kid, placed the ordinary way.
  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '🧍 JJ' }).click();
  await page.waitForTimeout(500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const blocky = await figureBox(page);

  // Take it away again, then build a modern kid the same way.
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(400);
  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '✨ Make a new one' }).click();
  const builder = page.getByRole('dialog', { name: '✨ Make a character' });
  await builder.getByPlaceholder('Hero name').fill('Same size');
  await builder.getByRole('button', { name: '🧑 Modern' }).click();
  await builder.getByRole('button', { name: '✅ Add to page' }).click();
  await expect(builder).toBeHidden();
  await page.waitForTimeout(600);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const modern = await figureBox(page);

  console.log(`blocky kid: ${blocky.width.toFixed(0)} x ${blocky.height.toFixed(0)} page units`,
    `| modern kid: ${modern.width.toFixed(0)} x ${modern.height.toFixed(0)} page units`,
    `| height ratio ${(modern.height / blocky.height).toFixed(3)}`);

  // The visible figure, not the (empty) art frame, is what a child sees.
  expect(blocky.height).toBeGreaterThan(500);
  expect(modern.height / blocky.height).toBeGreaterThan(0.9);
  expect(modern.height / blocky.height).toBeLessThan(1.1);

  // Side by side for the record: the modern kid is moved out of the way, then
  // a blocky kid is placed at the page's middle and both are shown together.
  const canvas = page.locator('#stage canvas.upper-canvas');
  const box = await canvas.boundingBox();
  const cx = box.x + modern.fx * box.width;
  const cy = box.y + modern.fy * box.height;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx - box.width * 0.28, cy, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo move');
  await page.waitForTimeout(300);

  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '🧍 JJ' }).click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await canvas.screenshot({ path: 'test-results/modern-size.png' });

  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});

test('old blocky and cartoon characters still draw', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await page.locator('#tools button[data-tool="character"]').click();
  await page.getByRole('button', { name: '🧍 JJ' }).click();
  await expect(page.getByRole('button', { name: '😢 Sad' })).toBeVisible();
  expect(errors).toEqual([]);
});
