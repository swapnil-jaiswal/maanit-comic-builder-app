import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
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

/**
 * A 200 x 200 picture: a red disc on a white background. A disc rather than a
 * square, because the wand keeps a soft (half see-through) ring around what it
 * keeps, and a square's cropped corners would be that ring rather than truly
 * clear.
 */
function discUrl() {
  return `(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 200;
    c.height = 200;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#ff0000';
    g.beginPath();
    g.arc(100, 100, 60, 0, Math.PI * 2);
    g.fill();
    return c.toDataURL('image/png');
  })()`;
}

/** A 400 x 300 picture: a red square with a wide white border all round. */
function borderedUrl() {
  return `(() => {
    const c = globalThis.document.createElement('canvas');
    c.width = 400;
    c.height = 300;
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#ff0000';
    g.fillRect(20, 20, 360, 260);
    return c.toDataURL('image/png');
  })()`;
}

/** Turn a data URL into something setFiles() takes. */
function asFile(dataUrl, name) {
  return { name, mimeType: 'image/png', buffer: Buffer.from(dataUrl.split(',')[1], 'base64') };
}

/**
 * Save the comic to a file and read it back: the app's own JSON (shelf fields,
 * objects, panels) and the stored picture bytes, through the same save path a
 * child uses. The dialog must be closed: it is modal.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{ comic: object, zip: Record<string, Uint8Array> }>}
 */
async function savedComic(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save-file').click()]);
  const path = await download.path();
  const zip = unzipSync(new Uint8Array(readFileSync(path)));
  return { comic: JSON.parse(strFromU8(zip['comic.json'])), zip };
}

/**
 * Read the alpha of a PNG's four corners, by drawing it in the page.
 * @param {import('@playwright/test').Page} page
 * @param {Uint8Array} png
 * @returns {Promise<number[]>} 0 is see-through, 255 is solid
 */
async function cornerAlpha(page, png) {
  const dataUrl = `data:image/png;base64,${Buffer.from(png).toString('base64')}`;
  return page.evaluate(async (url) => {
    const img = new globalThis.Image();
    img.src = url;
    await img.decode();
    const c = globalThis.document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const g = c.getContext('2d');
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0);
    const alphaAt = (x, y) => g.getImageData(x, y, 1, 1).data[3];
    return [alphaAt(0, 0), alphaAt(c.width - 1, 0), alphaAt(0, c.height - 1), alphaAt(c.width - 1, c.height - 1)];
  }, dataUrl);
}

/** Every image object of a comic, with the page it sits on. */
function imageObjects(comic) {
  const found = [];
  for (const page of comic.pages) {
    for (const object of page.objects) if (object.type === 'image') found.push({ page, object });
  }
  return found;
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
  const dialog = page.getByRole('dialog', { name: 'My stuff' });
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

test('an object picture loses its background and goes on the page', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await page.locator('.page-add').click();

  const before = await savedComic(page);
  const imagesBefore = imageObjects(before.comic).length;

  // ---- 1. The tablist, and an empty Objects shelf ------------------------
  const dialog = page.getByRole('dialog', { name: 'My stuff' });
  await page.locator('#tools button[data-tool="mychars"]').click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.mychars-title')).toHaveText('🧺 My stuff');
  const tablist = dialog.getByRole('tablist');
  await expect(tablist.getByRole('tab')).toHaveCount(3);
  const characters = tablist.getByRole('tab', { name: '🧑‍🎨 Characters' });
  const objects = tablist.getByRole('tab', { name: '📦 Objects' });
  await expect(objects).toBeVisible();
  await expect(tablist.getByRole('tab', { name: '🏞️ Backgrounds' })).toBeVisible();
  await expect(characters).toHaveAttribute('aria-selected', 'true');

  await objects.click();
  await expect(objects).toHaveAttribute('aria-selected', 'true');
  await expect(characters).toHaveAttribute('aria-selected', 'false');
  const panel = dialog.getByRole('tabpanel');
  await expect(panel.getByText('No objects yet. Make one with ✨ Make with ChatGPT!')).toBeVisible();

  // ---- 2. A new object: the wand is on, and the picture is named ---------
  await panel.getByRole('button', { name: '➕ New object from a picture' }).click();
  const cut = dialog.getByRole('checkbox', { name: '🪄 Remove background' });
  await expect(cut).toBeChecked();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveAttribute('placeholder', 'a red car');

  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: '📁 Choose a picture' }).click();
  await (await chooser).setFiles(asFile(await page.evaluate(discUrl()), 'red-ball.png'));
  const keep = dialog.getByRole('button', { name: '✔️ Keep it' });
  await expect(keep).toBeEnabled();
  await dialog.getByLabel('Name', { exact: true }).fill('red box');
  await keep.click();

  // Back on the Objects tab, with one card and one undo step.
  await expect(panel.locator('.mychars-card')).toHaveCount(1);
  await expect(panel.getByText('red box')).toBeVisible();
  await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo keep red box');

  // ---- 3. Put on page: an ordinary image object ------------------------
  await dialog.getByRole('button', { name: '➕ Put on page' }).click();
  await expect(dialog).toHaveCount(0);
  const kept = await savedComic(page);
  const keptShelf = Object.values(kept.comic.assets).filter((entry) => entry.shelf === 'object');
  expect(keptShelf).toHaveLength(1);
  expect(keptShelf[0].label).toBe('red box');
  expect(typeof keptShelf[0].shelvedAt).toBe('string');
  const keptPng = kept.zip[`images/${keptShelf[0].hash}.png`];
  expect(keptPng).toBeTruthy();
  // The background came off: the corners of the kept picture are clear (the
  // wand's soft ring is at most half there, a kept white background would be
  // 255).
  for (const alpha of await cornerAlpha(page, keptPng)) expect(alpha).toBeLessThan(255);
  const images = imageObjects(kept.comic);
  expect(images.length).toBe(imagesBefore + 1);
  const placed = images[images.length - 1].object;
  expect(placed.type).toBe('image');
  expect(placed.assetHash).toBe(keptShelf[0].hash);

  // ---- 5. It is still there after a reload ------------------------------
  const pagesBefore = await page.locator('#pages .page-thumb').count();
  await page.reload();
  await page.locator('#recover-dialog').getByRole('button', { name: 'Yes, open it' }).click();
  await expect(page.locator('#recover-dialog')).toBeHidden();
  // The comic is read back from the browser AFTER the dialog closes (an
  // await in offerRecovery), so a tool opened straight away can land on the
  // sample comic and show an empty shelf. Wait for the recovered comic to be
  // the one on screen: the page strip has the pages it had before the reload
  // (the sample has fewer).
  await expect(page.locator('#pages .page-thumb')).toHaveCount(pagesBefore);
  await page.locator('#tools button[data-tool="mychars"]').click();
  await expect(dialog).toBeVisible();
  // The dialog remembers the last tab while the page is open, but a reload is
  // a new page: Objects is opened again by hand.
  await dialog.getByRole('tab', { name: '📦 Objects' }).click();
  await expect(dialog.getByRole('tabpanel').locator('.mychars-card')).toHaveCount(1);
  await expect(dialog.getByRole('tabpanel').getByText('red box')).toBeVisible();

  // ---- 6. Removing it from My stuff leaves the page picture alone ------
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(dialog.getByText('Sure?')).toBeVisible();
  await dialog.getByRole('button', { name: '✖️ No' }).click();
  await expect(dialog.getByText('Sure?')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await dialog.getByRole('button', { name: '✔️ Yes' }).click();
  await expect(dialog.getByRole('tabpanel').locator('.mychars-card')).toHaveCount(0);
  await expect(dialog.getByRole('tabpanel').getByText('No objects yet. Make one with ✨ Make with ChatGPT!')).toBeVisible();
  await dialog.getByRole('button', { name: '✖️ Close' }).click();
  await expect(dialog).toHaveCount(0);

  const afterRemove = await savedComic(page);
  const stillPlaced = imageObjects(afterRemove.comic).filter((image) => image.object.assetHash === keptShelf[0].hash);
  expect(stillPlaced).toHaveLength(1); // the picture on the page still shows
  expect(afterRemove.comic.assets[keptShelf[0].hash]).toBeTruthy(); // and its bytes are kept
  expect(afterRemove.comic.assets[keptShelf[0].hash].shelf).toBeUndefined();

  expect(errors).toEqual([]);
});

test('a background picture stays whole and fills the panel', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('./');
  await page.locator('.page-add').click();

  // A page with two panels: the Layout tool, then the "2" button.
  await page.locator('#tools button[data-tool="layout"]').click();
  await page.getByRole('button', { name: '2️⃣ 2' }).click();
  const layout = await savedComic(page);
  const twoPanels = layout.comic.pages.find((p) => Array.isArray(p.panels) && p.panels.length === 2);
  expect(twoPanels).toBeTruthy();
  const firstPanelId = twoPanels.panels[0].id;

  // ---- 1. A background never has its background taken off --------------
  const dialog = page.getByRole('dialog', { name: 'My stuff' });
  await page.locator('#tools button[data-tool="mychars"]').click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('tab', { name: '🏞️ Backgrounds' }).click();
  const panel = dialog.getByRole('tabpanel');
  await expect(panel.getByText('No backgrounds yet. Make one with ✨ Make with ChatGPT!')).toBeVisible();
  await panel.getByRole('button', { name: '➕ New background from a picture' }).click();
  await expect(dialog.getByRole('checkbox', { name: '🪄 Remove background' })).toBeHidden();
  await expect(dialog.getByLabel('Name', { exact: true })).toHaveAttribute('placeholder', 'the school yard');

  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: '📁 Choose a picture' }).click();
  await (await chooser).setFiles(asFile(await page.evaluate(borderedUrl()), 'school-yard.png'));
  const keep = dialog.getByRole('button', { name: '✔️ Keep it' });
  await expect(keep).toBeEnabled();
  await keep.click();
  await expect(panel.locator('.mychars-card')).toHaveCount(1);
  await expect(panel.getByText('Background', { exact: true })).toBeVisible();

  // ---- 2. Put on page: the whole picture, inside the panel -------------
  await dialog.getByRole('button', { name: '➕ Put on page' }).click();
  await expect(dialog).toHaveCount(0);
  const kept = await savedComic(page);
  const shelved = Object.values(kept.comic.assets).filter((entry) => entry.shelf === 'background');
  expect(shelved).toHaveLength(1);
  const keptPng = kept.zip[`images/${shelved[0].hash}.png`];
  // Nothing was cut away: every corner of the kept picture is solid.
  for (const alpha of await cornerAlpha(page, keptPng)) expect(alpha).toBe(255);
  const placed = imageObjects(kept.comic).find((image) => image.object.assetHash === shelved[0].hash);
  expect(placed).toBeTruthy();
  expect(placed.object.type).toBe('image');
  // Nothing was selected, and nothing was remembered, so the picture goes on
  // the page itself; had a panel been remembered or selected it would be the
  // first panel.
  if (placed.object.panelId !== null) expect(placed.object.panelId).toBe(firstPanelId);
  // The picture keeps its own shape: 400 x 300 is 4:3, within a pixel.
  expect(Math.abs(placed.object.w - (placed.object.h * 4) / 3)).toBeLessThanOrEqual(1);

  expect(errors).toEqual([]);
});

test('Ask ChatGPT for this pose only copies, into the chat the character was made in', async ({ page, context }) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);

  // ---- 1. Robo, made from a picture -------------------------------------
  await page.goto('./');
  await page.locator('.page-add').click();
  const redUrl = await page.evaluate(pictureUrl({ fill: '#ff0000', box: RED }));

  await page.locator('#tools button[data-tool="mychars"]').click();
  const dialog = page.getByRole('dialog', { name: 'My stuff' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '➕ New character from a picture' }).click();
  const chooser = page.waitForEvent('filechooser');
  await dialog.getByRole('button', { name: '📁 Choose a picture' }).click();
  await (await chooser).setFiles(asFile(redUrl, 'robo.png'));
  const save = dialog.getByRole('button', { name: '✅ Save character' });
  await expect(save).toBeEnabled();
  await dialog.getByLabel('Name', { exact: true }).fill('Robo');
  await save.click();
  await expect(dialog).toHaveCount(0);

  // ---- 2. A pose: the words are copied, and nothing is opened ------------
  let tabs = 0;
  context.on('page', () => { tabs += 1; });

  await page.locator('#tools button[data-tool="mychars"]').click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '➕ Add a pose' }).click();
  await expect(dialog.locator('.mychars-title')).toHaveText('➕ Add a pose to Robo');
  // A pose needs no new name for the character, so the Name field is hidden
  // (a class rule must not outrank the browser's own [hidden]).
  await expect(dialog.getByLabel('Name', { exact: true })).toBeHidden();
  // The name it offers keeps the poses apart; the number is not for ChatGPT.
  await expect(dialog.getByLabel('Pose name', { exact: true })).toHaveValue('standing 2');

  await dialog.getByRole('button', { name: '🤖 Ask ChatGPT for this pose' }).click();

  const poseWords = dialog.getByLabel('The words to give ChatGPT for this pose');
  await expect(poseWords).toBeVisible();
  await expect(poseWords).toHaveValue(/same look and colours/);
  const words = await poseWords.inputValue();
  expect(words).toContain('now standing.');
  expect(words).not.toContain('standing 2');
  await expect(dialog.getByText('Paste this in the same ChatGPT chat where you made Robo. '
    + "If you can't find it, start a new chat and attach the picture of Robo first.")).toBeVisible();
  expect(tabs).toBe(0);

  const copied = await page.evaluate(() => globalThis.navigator.clipboard.readText());
  expect(copied).toBe(words);

  expect(errors).toEqual([]);
});
