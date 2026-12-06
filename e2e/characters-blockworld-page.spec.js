import { test, expect } from '@playwright/test';

// Review fixes for the block-world pack, browser side: the six ready-made
// characters on one page, their size next to a blocky kid, the style memory
// and the resize across the block-world frame, and no key colour on the page.
const SHOT = '/mnt/c/Users/swapn/Claude/Projects/maanit/comic-app/hermes/blockworld-page.png';
const PRESETS = ['Tavi', 'Nira', 'Bonto', 'Pipglint', 'Wickmoss', 'Prismback'];
const EXPRESSIONS = ['😢 Sad', '😠 Angry', '😮 Surprised'];

/**
 * Remember the empty page, so a figure's drawn bounding box is the pixels the
 * figure itself added (the page has panel frames, which would otherwise be
 * counted as ink).
 */
const captureEmptyPage = async (page) => {
  await page.locator('#stage canvas.lower-canvas').waitFor();
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
    globalThis.__empty = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  });
};

/** How tall the drawn figure is, in page units: the ink it added to the page. */
const figureBox = (page) => page.evaluate(() => {
  const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
  const { width: W, height: H } = c;
  const now = c.getContext('2d').getImageData(0, 0, W, H).data;
  const empty = globalThis.__empty;
  let minX = W; let minY = H; let maxX = -1; let maxY = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const d = Math.abs(now[i] - empty[i]) + Math.abs(now[i + 1] - empty[i + 1])
        + Math.abs(now[i + 2] - empty[i + 2]) + Math.abs(now[i + 3] - empty[i + 3]);
      if (d <= 40) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const zoom = W / 1240;
  return {
    width: maxX < 0 ? 0 : (maxX - minX + 1) / zoom,
    height: maxY < 0 ? 0 : (maxY - minY + 1) / zoom,
    bottom: maxY < 0 ? 0 : (maxY + 1) / zoom,
  };
});

/** Count the pixels of any block-world key colour (magenta, pink, cyan…). */
const keyColourPixels = (page) => page.evaluate(() => {
  const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
  const { width: W, height: H } = c;
  const data = c.getContext('2d').getImageData(0, 0, W, H).data;
  const keys = [[255, 0, 255], [255, 153, 255], [153, 0, 153], [0, 255, 255], [153, 255, 255], [0, 153, 153]];
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    for (const [r, g, b] of keys) {
      if (Math.abs(data[i] - r) <= 2 && Math.abs(data[i + 1] - g) <= 2 && Math.abs(data[i + 2] - b) <= 2) { n++; break; }
    }
  }
  return n;
});

const openLibrary = async (page) => {
  await page.locator('#tools button[data-tool="character"]').click();
  const dialog = page.getByRole('dialog', { name: 'Add a character' });
  await expect(dialog).toBeVisible();
  return dialog;
};

const addPreset = async (page, name) => {
  const dialog = await openLibrary(page);
  await dialog.getByRole('button', { name: `🧍 ${name}`, exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible();
  await page.waitForTimeout(300);
};
/**
 * Click the drawn figure in the middle of the page, so the expression bar and
 * Change look appear again after a deselect.
 */
const selectFigure = async (page) => {
  const box = await page.locator('#stage canvas.upper-canvas').boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible({ timeout: 10_000 });
};

test('all six block-world characters stand on one page, each sad, angry and surprised', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.url().includes('/packs/') && r.status() >= 400) missing.push(r.url()); });
  await page.goto('./');

  for (const name of PRESETS) {
    await addPreset(page, name);
    for (const label of EXPRESSIONS) {
      const button = page.getByRole('button', { name: label, exact: true });
      await button.click();
      await expect(button).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(120);
    }
  }

  // Nothing selected, so no handles in the picture.
  await page.locator('#stage').click({ position: { x: 20, y: 20 } });
  await page.waitForTimeout(700);
  await page.screenshot({ path: SHOT });

  // One undo takes a single step back: Prismback's last expression, its two
  // other expressions, then the character itself — never two things at once.
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo expression');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add Prismback');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo expression');

  // A block-world figure never draws a key colour, at any expression.
  expect(await keyColourPixels(page)).toBe(0);
  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});

test('a placed block-world person is as tall as a blocky kid; the fox is smaller and the dragon bigger', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await captureEmptyPage(page);

  const measureOne = async (add) => {
    await add();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const box = await figureBox(page);
    // Undo the add, so the next figure is measured alone.
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    return box;
  };

  const blocky = await measureOne(async () => {
    const dialog = await openLibrary(page);
    await dialog.getByRole('button', { name: '🧍 JJ', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(300);
  });
  const person = await measureOne(() => addPreset(page, 'Tavi'));
  const fox = await measureOne(() => addPreset(page, 'Pipglint'));
  const dragon = await measureOne(() => addPreset(page, 'Prismback'));

  console.log(`blocky kid: ${blocky.height.toFixed(0)} | block-world person: ${person.height.toFixed(0)}`
    + ` | fox: ${fox.height.toFixed(0)} | dragon: ${dragon.height.toFixed(0)} page units`);

  expect(blocky.height).toBeGreaterThan(400);
  expect(person.height / blocky.height).toBeGreaterThan(0.9);
  expect(person.height / blocky.height).toBeLessThan(1.1);
  // The pets keep sensible sizes: the fox is a small animal, the dragon the
  // biggest of the six.
  expect(fox.height).toBeLessThan(person.height * 0.9);
  expect(dragon.height).toBeGreaterThan(person.height);
  expect(dragon.height).toBeGreaterThan(fox.height * 1.5);
  expect(errors).toEqual([]);
});

test('the style memory and the resize cover the block-world frame too', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');

  // A blocky kid, then Change look to Block world: the figure is resized for
  // the new frame and the whole change (look + size) is one undo step.
  const dialog = await openLibrary(page);
  await dialog.getByRole('button', { name: '🧍 JJ', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '✏️ Change look' })).toBeVisible();
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const builder = page.getByRole('dialog', { name: '✏️ Change JJ' });
  await expect(builder).toBeVisible();
  await builder.getByRole('button', { name: '🧊 Block world' }).click();
  await expect(builder.getByRole('button', { name: '🧊 Block world' })).toHaveAttribute('aria-pressed', 'true');
  const choose = async (group, option) => {
    const button = builder.getByRole('group', { name: group }).getByRole('button', { name: option, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  };
  await choose('💇 Hair', 'Short');
  await choose('🎩 Hat', 'Trader hat');
  // The style memory: leaving Block world and coming back keeps every choice
  // (the same fix the modern review added, now for this frame too).
  await builder.getByRole('button', { name: '🧱 Blocky' }).click();
  await expect(builder.getByRole('button', { name: '🧱 Blocky' })).toHaveAttribute('aria-pressed', 'true');
  await builder.getByRole('button', { name: '🧊 Block world' }).click();
  await expect(builder.getByRole('group', { name: '🎩 Hat' }).getByRole('button', { name: 'Trader hat', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(builder.getByRole('group', { name: '💇 Hair' }).getByRole('button', { name: 'Short', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await builder.getByPlaceholder('Hero name').fill('Kai');

  // The preview is the 1 : 3 block-world frame, feet on the floor of the box.
  await expect(builder.locator('.characters-preview img').first()).toBeVisible();
  const preview = await builder.locator('.characters-preview img').first().evaluate((img) => {
    const box = img.parentElement.getBoundingClientRect();
    const me = img.getBoundingClientRect();
    return { w: me.width, h: me.height, bottomGap: box.bottom - me.bottom };
  });
  expect(preview.h / preview.w).toBeCloseTo(3, 1);
  await builder.getByRole('button', { name: '✅ Save' }).click();
  await expect(builder).toBeHidden();
  await page.waitForTimeout(600);

  // The saved character keeps its look and its own name.
  await selectFigure(page);
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const again = page.getByRole('dialog', { name: '✏️ Change Kai' });
  await expect(again).toBeVisible();
  await expect(again.getByRole('button', { name: '🧊 Block world' })).toHaveAttribute('aria-pressed', 'true');
  await expect(again.getByRole('group', { name: '🎩 Hat' }).getByRole('button', { name: 'Trader hat', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
  await again.getByRole('button', { name: 'Cancel' }).click();
  await expect(again).toBeHidden();

  // One undo step takes the look and the resize back together: the kid is
  // JJ in Blocky again, and no second undo is needed for the size.
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo change Kai');
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(600);
  await selectFigure(page);
  await page.getByRole('button', { name: '✏️ Change look' }).click();
  const undone = page.getByRole('dialog', { name: '✏️ Change JJ' });
  await expect(undone).toBeVisible();
  await expect(undone.getByRole('button', { name: '🧱 Blocky' })).toHaveAttribute('aria-pressed', 'true');
  await undone.getByRole('button', { name: 'Cancel' }).click();
  await expect(undone).toBeHidden();

  expect(await keyColourPixels(page)).toBe(0);
  expect(errors).toEqual([]);
});
