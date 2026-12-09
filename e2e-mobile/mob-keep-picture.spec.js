/**
 * 🧺 My stuff on a phone: a child picks a picture and presses ✔️ Keep it.
 *
 * This is the piece that WebKit broke: Safari will not store a Blob in
 * IndexedDB, so on an iPhone the picture could not be saved at all, the
 * rejection carried no error, and ✔️ Keep it stayed disabled — a dead end the
 * child could not get out of. A kept picture has to come back as a card.
 *
 * Run against both phone projects (webkit-iphone-390x844 and
 * chromium-pixel-412x915): it fails on WebKit before the fix and passes after.
 */
import { deflateSync } from 'node:zlib';
import { test, expect } from '@playwright/test';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** CRC-32, as a PNG chunk needs it. */
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** One PNG chunk: its length, its name, its data and the CRC of the last two. */
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/**
 * A small PNG of our own, so the test carries no picture file: a flat gradient
 * a child could have drawn, `size` square.
 * @param {number} size
 * @returns {Buffer}
 */
function makePng(size = 72) {
  const stride = size * 3 + 1; // a filter byte, then three bytes a pixel
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    const row = y * stride;
    raw[row] = 0; // no filter
    for (let x = 0; x < size; x += 1) {
      const at = row + 1 + x * 3;
      raw[at] = 60 + Math.round((x / size) * 150);
      raw[at + 1] = 90;
      raw[at + 2] = 200 - Math.round((y / size) * 120);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bits a channel
  header[9] = 2; // truecolour RGB
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Tap a tool the way a child does: the Add grid on a phone, the rail on a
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
  await page.waitForTimeout(350);
}

test('My stuff keeps a picture picked on a phone', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('#stage canvas.lower-canvas')).toBeVisible({ timeout: 20000 });
  await page.waitForTimeout(400);

  await openTool(page, 'mychars');
  const dialog = page.locator('dialog.mychars-dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('#mychars-tab-characters').click();

  await dialog.locator('button', { hasText: 'New character from a picture' }).click();
  await expect(dialog.locator('button', { hasText: 'Choose a picture' })).toBeVisible();

  // The file box is opened by that button and is never put on the page at all,
  // so the picture is handed to the chooser the button opens, exactly as the
  // phone's own picker would hand one over.
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    dialog.locator('button', { hasText: 'Choose a picture' }).click(),
  ]);
  await chooser.setFiles({ name: 'robot.png', mimeType: 'image/png', buffer: makePng() });
  await dialog.getByLabel('Name', { exact: true }).fill('Robot');

  // In Characters the keep button is the one that saves a character (the
  // shelves' own is "✔️ Keep it"); it stays disabled until the picture is ready.
  const keep = dialog.locator('button', { hasText: 'Save character' });
  await expect(keep).toBeEnabled({ timeout: 20000 });
  await keep.click();

  // The save must go through: no message about a failure, and the character is
  // in My stuff's Characters, as a card with its picture on it.
  await expect(dialog).toBeHidden({ timeout: 20000 });
  await openTool(page, 'mychars');
  const again = page.locator('dialog.mychars-dialog');
  await expect(again).toBeVisible();
  const card = again.locator('.mychars-card', { hasText: 'Robot' });
  await expect(card).toBeVisible({ timeout: 20000 });
  await expect(card.locator('.mychars-thumb')).toHaveAttribute('src', /^blob:/);
  await expect(again.locator('.mychars-message')).toHaveText('');
});
