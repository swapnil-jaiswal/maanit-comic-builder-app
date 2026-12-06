import { test, expect } from '@playwright/test';

const PAGE = { width: 1240, height: 1754 };
const RED = { x: 100, y: 100, w: 200, h: 600 };
const PICTURE = { width: 400, height: 800 };

/**
 * A picture as a data URL: a solid rectangle on a white background, the way a
 * child's AI-made character arrives.
 * @param {{ fill: string, box: { x: number, y: number, w: number, h: number } }} spec
 */
function pictureUrl(spec) {
  return `(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = ${PICTURE.width};
    c.height = ${PICTURE.height};
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '${spec.fill}';
    g.fillRect(${spec.box.x}, ${spec.box.y}, ${spec.box.w}, ${spec.box.h});
    return c.toDataURL('image/png');
  })()`;
}

/** Turn a data URL into something setFiles() takes. */
function asFile(dataUrl, name) {
  return { name, mimeType: 'image/png', buffer: Buffer.from(dataUrl.split(',')[1], 'base64') };
}

/**
 * Count the interesting colours on the page canvas, and the box the red
 * character covers in it.
 */
async function pageColours(page) {
  return page.evaluate(() => {
    const c = globalThis.document.querySelector('#stage canvas.lower-canvas');
    const { width, height } = c;
    const data = c.getContext('2d').getImageData(0, 0, width, height).data;
    let red = 0;
    let blue = 0;
    let white = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 200 && g < 50 && b < 50) {
        red += 1;
        const at = i / 4;
        const x = at % width;
        const y = (at - x) / width;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (r < 50 && g < 50 && b > 200) blue += 1;
      if (r === 255 && g === 255 && b === 255) white += 1;
    }
    return {
      red,
      blue,
      white,
      canvas: { width, height },
      redBox: maxX < 0 ? null : { width: maxX - minX + 1, height: maxY - minY + 1 },
    };
  });
}

test('a character from a picture keeps its background off, gets a second pose, and goes back', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await page.locator('.page-add').click();

  // ---- 1. Robo, made from a picture -------------------------------------
  const redUrl = await page.evaluate(pictureUrl({ fill: '#ff0000', box: RED }));

  await page.locator('#tools button[data-tool="mychars"]').click();
  const dialog = page.getByRole('dialog', { name: 'My characters' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '➕ New character from a picture' }).click();

  // The background comes off by default.
  const cut = dialog.getByRole('checkbox', { name: '🪄 Remove background' });
  await expect(cut).toBeChecked();

  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: '📁 Choose a picture' }).click();
  await (await chooser).setFiles(asFile(redUrl, 'robo.png'));

  const save = dialog.getByRole('button', { name: '✅ Save character' });
  await expect(save).toBeEnabled();

  // The white background is gone and the picture cropped to the character, so
  // the preview is tall and thin (about 200 x 600), not the 400 x 800 that was
  // uploaded. A preview canvas only holds the picture: its see-through pixels
  // read as transparent, so this cannot be confused with the page colour.
  const preview = await dialog.locator('canvas.mychars-preview').evaluate((c) => ({ width: c.width, height: c.height }));
  const shape = preview.width / preview.height;
  expect(shape).toBeGreaterThan(0.28);
  expect(shape).toBeLessThan(0.4);

  await dialog.getByLabel('Name', { exact: true }).fill('Robo');
  await dialog.getByLabel('Pose name', { exact: true }).fill('standing');
  await save.click();

  // One undo step put Robo on the page, and the dialog is done.
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add Robo');
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(300);

  const placed = await pageColours(page);
  expect(placed.red).toBeGreaterThan(1000);
  // The page itself is painted pure white (src/canvas/page.js:52), so a count
  // of white pixels cannot tell the picture's background from the page: it is
  // the box the character was placed in that does. With the white cut away and
  // the picture cropped to the red rectangle, that box IS the red rectangle,
  // 200 x 600 page units. Had the background been kept, the picture would be
  // 400 x 800 and fitted as 300 x 600, leaving the red at 150 x 450.
  const redW = (placed.redBox.width / placed.canvas.width) * PAGE.width;
  const redH = (placed.redBox.height / placed.canvas.height) * PAGE.height;
  expect(Math.abs(redW - RED.w)).toBeLessThan(12);
  expect(Math.abs(redH - RED.h)).toBeLessThan(24);
  // And the page colour shows around the character: almost all of it is white.
  expect(placed.white).toBeGreaterThan(placed.red * 5);

  // ---- 2. A second pose, "waving" ---------------------------------------
  const blueUrl = await page.evaluate(pictureUrl({ fill: '#0000ff', box: { x: 100, y: 200, w: 200, h: 400 } }));

  await page.locator('#tools button[data-tool="mychars"]').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Add Robo' })).toBeVisible();
  await dialog.getByRole('button', { name: '➕ Add a pose' }).click();
  await expect(dialog.locator('.mychars-title')).toHaveText('➕ Add a pose to Robo');

  const chooser2 = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: '📁 Choose a picture' }).click();
  await (await chooser2).setFiles(asFile(blueUrl, 'robo-waving.png'));
  const addPose = dialog.getByRole('button', { name: '✅ Add pose' });
  await expect(addPose).toBeEnabled();
  await dialog.getByLabel('Pose name', { exact: true }).fill('waving');
  await addPose.click();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add waving pose');
  await dialog.getByRole('button', { name: '✖️ Close' }).click();
  await expect(dialog).toHaveCount(0);

  // ---- 3. The pose bar --------------------------------------------------
  // Selecting the character brings up one button per pose.
  const canvas = page.locator('#stage canvas.lower-canvas');
  const box = await canvas.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const bar = page.getByRole('toolbar', { name: 'Robo poses' });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('button')).toHaveCount(2);
  await expect(bar.getByRole('button', { name: 'standing' })).toBeVisible();
  const waving = bar.getByRole('button', { name: 'waving' });
  await expect(waving).toHaveAttribute('aria-pressed', 'false');

  await waving.click();
  await expect(waving).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo pose');
  await expect.poll(async () => (await pageColours(page)).blue).toBeGreaterThan(1000);
  const changed = await pageColours(page);
  expect(changed.red).toBeLessThan(200);

  // ---- 4. Undo ----------------------------------------------------------
  await page.keyboard.press('Control+z');
  await expect(bar.getByRole('button', { name: 'standing' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await pageColours(page)).red).toBeGreaterThan(1000);
  const back = await pageColours(page);
  expect(back.blue).toBeLessThan(200);

  // ---- 5. Removing a pose, and undo -------------------------------------
  await page.locator('#tools button[data-tool="mychars"]').click();
  await expect(dialog).toBeVisible();
  const removePose = dialog.getByRole('button', { name: '🗑️ Remove pose' });
  await expect(removePose).toBeEnabled();
  await removePose.click();
  await expect(dialog.getByText('Pick the pose to remove')).toBeVisible();
  await dialog.getByRole('button', { name: '🗑️ waving' }).click();
  // Robo is back to one pose, so there is nothing left to remove.
  await expect(dialog.getByRole('button', { name: '🗑️ Remove pose' })).toBeDisabled();
  await dialog.getByRole('button', { name: '✖️ Close' }).click();
  await expect(dialog).toHaveCount(0);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(bar.getByRole('button')).toHaveCount(1);
  // One Ctrl+Z brings the pose, and the picture it needed, back.
  await page.keyboard.press('Control+z');
  await expect(bar.getByRole('button')).toHaveCount(2);

  expect(errors).toEqual([]);
});

test('Make with ChatGPT builds the words, copies them and opens ChatGPT', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // The clipboard needs a permission on Chromium; older headless builds may
  // still refuse to read it back, which the check below allows for.
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('./');
  await page.locator('.page-add').click();

  await page.locator('#tools button[data-tool="mychars"]').click();
  const dialog = page.getByRole('dialog', { name: 'My characters' });
  await expect(dialog).toBeVisible();

  // The helper sits next to "New character from a picture".
  await dialog.getByRole('button', { name: '🤖 Make with ChatGPT' }).click();
  await expect(dialog.locator('.mychars-title')).toHaveText('🤖 Make with ChatGPT');
  // The safety tip stays in front of the child.
  await expect(dialog.getByText('Use made-up characters, not photos of real children.')).toBeVisible();

  await dialog.getByLabel('Who is it?').fill('a friendly robot');
  await dialog.getByLabel('Pose').selectOption('waving');

  // The preview follows the fields, without a single double space.
  const preview = dialog.getByLabel('The words to give ChatGPT');
  await expect(preview).toHaveValue(/friendly robot/);
  const words = await preview.inputValue();
  expect(words).toContain('friendly robot');
  expect(words).toContain('waving');
  expect(words).toContain('Plain white background');
  expect(words).not.toMatch(/ {2}/);

  // A new tab is opened by the app, and its address is recorded here.
  await page.evaluate(() => {
    globalThis.__opened = [];
    globalThis.window.open = (...args) => { globalThis.__opened.push(args); return {}; };
  });
  await dialog.getByRole('button', { name: '📋 Copy and open ChatGPT' }).click();
  await expect(dialog.getByText('1. Paste the words in ChatGPT.')).toBeVisible();

  const opened = await page.evaluate(() => globalThis.__opened.map((args) => args.slice(0, 3)));
  expect(opened).toEqual([['https://chatgpt.com/', '_blank', 'noopener']]);

  // The clipboard holds exactly those words. Chromium 112 headless reads it
  // back once the permission is granted; if a build ever refuses, this line is
  // the one to relax, as the brief allows.
  const copied = await page.evaluate(() => globalThis.navigator.clipboard.readText());
  expect(copied).toBe(words);

  await dialog.getByRole('button', { name: '⬅️ Back' }).click();
  await expect(dialog.locator('.mychars-title')).toHaveText('🧑‍🎨 My characters');

  expect(errors).toEqual([]);
});
