import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';

/**
 * Save the open comic through 💾 Save file and read the comic.json inside the
 * .comic file back, so the checks below look at what is really stored, not at
 * the screen.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<object>} the comic document
 */
async function comicDoc(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#save-file').click(),
  ]);
  const path = await download.path();
  if (!path) throw new Error('the comic was not written to a file');
  const files = unzipSync(new Uint8Array(readFileSync(path)));
  if (!files['comic.json']) throw new Error('the .comic file has no comic.json');
  return JSON.parse(strFromU8(files['comic.json']));
}

/**
 * The last object of one type on a page: a tool adds its object at the end.
 * @param {object} doc
 * @param {string} type
 * @param {number} [pageIndex]
 * @returns {object}
 */
function lastOfType(doc, type, pageIndex = 0) {
  const objects = doc.pages[pageIndex].objects;
  for (let i = objects.length - 1; i >= 0; i--) {
    if (objects[i].type === type) return objects[i];
  }
  throw new Error(`no ${type} on page ${pageIndex + 1}`);
}

/** Let Fabric draw the change (it renders on the next animation frames). */
async function drawn(page) {
  await page.evaluate(() => new Promise((done) => {
    requestAnimationFrame(() => requestAnimationFrame(done));
  }));
}

test('a ready-made caption saves its look, shows its words, and undoes as one step', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');

  await page.locator('#tools button[data-tool="caption"]').click();
  await expect(page.locator('.captions-style')).toBeVisible();
  const before = lastOfType(await comicDoc(page), 'caption');

  await page.getByRole('button', { name: 'Meanwhile' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo ready-made style');

  const after = lastOfType(await comicDoc(page), 'caption');
  expect(after.text).toBe('Meanwhile...');
  expect(after.fill).toBe('#ffe14d');
  expect(after.bold).toBe(true);
  expect(after.italic).toBe(true);
  // A square box is the default, so it is not written at all.
  expect(after.box === undefined || after.box === 'square').toBe(true);

  // The canvas text: ✏️ Edit words shows the words of the selected caption.
  await page.locator('#edit-words').click();
  const dialog = page.locator('#words-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('textarea')).toHaveValue('Meanwhile...');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();

  await page.keyboard.press('Control+z');
  const undone = lastOfType(await comicDoc(page), 'caption');
  expect(undone).toEqual(before);
  expect(errors).toEqual([]);
});

test('a ready-made caption is applied through applyPreset: the child keeps their words', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');

  await page.locator('#tools button[data-tool="caption"]').click();
  await expect(page.locator('.captions-style')).toBeVisible();

  // Words the child typed. applyPreset() keeps them and writes the preset's own
  // words only into an empty box, so a popover that read preset.patch instead
  // would replace "My rocket is ready" with "Meanwhile...".
  await page.locator('#edit-words').click();
  const dialog = page.locator('#words-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('textarea').fill('My rocket is ready');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Meanwhile' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo ready-made style');

  const styled = lastOfType(await comicDoc(page), 'caption');
  expect(styled.text).toBe('My rocket is ready');
  expect(styled.fill).toBe('#ffe14d');
  expect(styled.bold).toBe(true);
  expect(styled.italic).toBe(true);
  expect(errors).toEqual([]);

  // One Undo puts the look back and never touches the words either.
  await page.keyboard.press('Control+z');
  const undone = lastOfType(await comicDoc(page), 'caption');
  expect(undone.text).toBe('My rocket is ready');
  expect(undone.fill).toBe('#fff6c8');
  expect(undone.bold).toBeUndefined();
  expect(errors).toEqual([]);
});

test('a torn caption box draws a different edge from a square one', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');

  await page.locator('#tools button[data-tool="caption"]').click();
  const canvas = page.locator('#stage canvas.lower-canvas');
  await expect(canvas).toBeVisible();
  await drawn(page);
  const square = await canvas.screenshot();

  await page.getByRole('button', { name: 'Box shape torn' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo box shape');
  await drawn(page);
  const torn = await canvas.screenshot();
  expect(Buffer.compare(square, torn)).not.toBe(0);

  const afterTorn = lastOfType(await comicDoc(page), 'caption');
  expect(afterTorn.box).toBe('torn');

  await page.getByRole('button', { name: 'Box shape square' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo box shape');
  await drawn(page);
  const straight = await canvas.screenshot();
  expect(Buffer.compare(straight, torn)).not.toBe(0);
  const afterSquare = lastOfType(await comicDoc(page), 'caption');
  expect(afterSquare.box).toBeUndefined();
  expect(errors).toEqual([]);
});

test('KABOOM! sets the word, the art, the colours and the sound in one step', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');

  await page.locator('#tools button[data-tool="sfx"]').click();
  const before = lastOfType(await comicDoc(page), 'sfx');

  await page.getByRole('button', { name: 'KABOOM!' }).click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo sound word');

  const after = lastOfType(await comicDoc(page), 'sfx');
  expect(after.text).toBe('KABOOM!');
  expect(after.art).toBe('burst');
  expect(after.sound).toBe('boom');
  expect(after.fill2).toBe('#ff3300');
  expect(after.fill).toBe('#ffe066');

  await page.keyboard.press('Control+z');
  expect(lastOfType(await comicDoc(page), 'sfx')).toEqual(before);
  expect(errors).toEqual([]);
});

test('every style and sound button is at least 44 px tall', async ({ page }) => {
  await page.goto('./');
  await page.locator('#tools button[data-tool="caption"]').click();
  await expect(page.locator('.captions-style')).toBeVisible();
  const styleHeights = await page.locator('.captions-style button').evaluateAll(
    (buttons) => buttons.map((b) => b.getBoundingClientRect().height),
  );
  expect(styleHeights.length).toBeGreaterThan(20);
  expect(Math.min(...styleHeights)).toBeGreaterThanOrEqual(44);

  await page.locator('#tools button[data-tool="sfx"]').click();
  await expect(page.locator('.captions-popover')).toBeVisible();
  const soundHeights = await page.locator('.captions-popover button').evaluateAll(
    (buttons) => buttons.map((b) => b.getBoundingClientRect().height),
  );
  // 12 ready-made words and 4 colour pairs at least.
  expect(soundHeights.length).toBeGreaterThanOrEqual(16);
  expect(Math.min(...soundHeights)).toBeGreaterThanOrEqual(44);
});

test('a styled caption still comes out on a page of the PDF', async ({ page }) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');

  await page.locator('#tools button[data-tool="caption"]').click();
  await page.getByRole('button', { name: 'Meanwhile' }).click();

  await page.locator('#tools button[data-tool="export-pdf"]').click();
  await page.getByRole('button', { name: 'Letter' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /Make PDF/ }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const path = await download.path();
  if (!path) throw new Error('no PDF was written');
  const text = readFileSync(path).toString('latin1');
  expect(text.startsWith('%PDF-1.4')).toBe(true);
  expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  const pages = await page.locator('.page-thumb').count();
  expect((text.match(/\/Type \/Page\b/g) || []).length).toBe(pages);
  // One page picture per page, still drawn with the caption on it.
  expect((text.match(/\/Subtype \/Image/g) || []).length).toBe(pages);
  expect(errors).toEqual([]);
});
