import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { test, expect } from '@playwright/test';

/**
 * Block stickers picker, driven the way a child does it (piece 15).
 *
 * The sticker art is drawn by other agents and changes while this piece is
 * written, so every sticker id, label and count is read from the pack index
 * (public/packs/blockworld-stickers/pack.json). Only the six tab names come
 * from the brief, and even a tab is looked up by its tag, not by a position.
 *
 * The comic the app really saves is the proof of what is on the page: the test
 * opens the .comic zip and counts the block stickers in it.
 */
const H = fileURLToPath(new URL('..', import.meta.url));
const PACK = JSON.parse(readFileSync(`${H}public/packs/blockworld-stickers/pack.json`, 'utf8'));
const PACK_ID = PACK.id;

/** The six tabs of the brief, in order, with the pack tag each one shows. */
const TABS = [
  { label: 'Blocks', tag: 'blocks' },
  { label: 'Gems', tag: 'ores' },
  { label: 'Tools', tag: 'tools' },
  { label: 'Critters', tag: 'critters' },
  { label: 'Food', tag: 'food' },
  { label: 'Effects', tag: 'effects' },
];

/** @param {string} tag */
function itemsOf(tag) {
  return PACK.items.filter((item) => item.kind === 'sticker' && item.tags.includes(tag));
}

/**
 * The block stickers of the comic the app really saves, page by page.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<string[]>} assetRefs, in page order
 */
async function savedStickerRefs(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#save-file').click(),
  ]);
  const entries = unzipSync(new Uint8Array(readFileSync(await download.path())));
  const comic = JSON.parse(strFromU8(entries['comic.json']));
  const refs = [];
  for (const pg of comic.pages) {
    for (const object of pg.objects) {
      if (object.type === 'sticker' && String(object.assetRef).startsWith(`${PACK_ID}/`)) {
        refs.push(object.assetRef);
      }
    }
  }
  return refs;
}

/**
 * `refs` with one occurrence of each ref in `baseline` taken out (duplicates
 * are counted, not collapsed), so the sample comic's own block stickers do not
 * count as stickers this test added.
 * @param {string[]} refs
 * @param {string[]} baseline
 * @returns {string[]}
 */
function addedOnly(refs, baseline) {
  const left = [...baseline];
  return refs.filter((ref) => {
    const i = left.indexOf(ref);
    if (i === -1) return true;
    left.splice(i, 1);
    return false;
  });
}

test('the block stickers picker adds one sticker per tab, and Undo takes it back', async ({ page }) => {
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (res) => {
    if (res.status() === 404 && res.url().includes('/packs/')) missing.push(res.url());
  });

  await page.goto('./');

  // This branch's sample comic already holds one block sticker
  // (blockworld-stickers/ore-treasure-chest on page 2), so record what it saves
  // before this test adds anything: the counts below are of the stickers this
  // test put there, not of the whole page.
  const baseline = await savedStickerRefs(page);

  // The toolbar button is a real button, tall enough for a child's finger.
  const tool = page.locator('#tools button[data-tool="block-stickers"]');
  await expect(tool).toBeVisible();
  await expect(tool).toContainText('Block stickers');
  const box = await tool.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  await tool.click();

  const dialog = page.getByRole('dialog', { name: '🧊 Block stickers' });
  await expect(dialog).toBeVisible();

  // Six tabs, each showing the count its pack tag really has.
  const tabs = dialog.locator('button[role="tab"]');
  await expect(tabs).toHaveCount(TABS.length);

  for (const t of TABS) {
    const items = itemsOf(t.tag);
    expect(items.length, `pack has no ${t.tag}`).toBeGreaterThan(0);
    const tab = dialog.locator(`button[role="tab"][data-tag="${t.tag}"]`);
    await expect(tab).toContainText(t.label);
    await expect(tab).toContainText(String(items.length));
  }

  // What the picker tells the page each time it adds something: the editor's
  // own count, and where the sticker landed. Nothing here is guessed.
  await page.evaluate(() => {
    globalThis.__stickerAdds = [];
    document.addEventListener('block-sticker-added', (e) => globalThis.__stickerAdds.push(e.detail));
  });
  const addedSoFar = () => page.evaluate(() => globalThis.__stickerAdds);

  // One sticker from each tab, taken from the pack index, not from a guess.
  const chosen = [];
  for (const t of TABS) {
    const items = itemsOf(t.tag);
    const item = items[0];
    chosen.push(item.id);
    const tab = dialog.locator(`button[role="tab"][data-tag="${t.tag}"]`);
    await tab.click();
    const thumbs = dialog.locator('.stickers-grid:not([hidden]) button[data-item]');
    await expect(thumbs).toHaveCount(items.length);
    const thumb = dialog.locator(`button[data-item="${item.id}"]`);
    await expect(thumb).toBeVisible();
    await thumb.click();

    // The picker gets out of the way, so the child sees the sticker.
    await expect(dialog).toBeHidden();
    // And the sticker really is on the page: the editor's object count grew.
    const adds = await addedSoFar();
    expect(adds).toHaveLength(chosen.length);
    const last = adds[adds.length - 1];
    expect(last.assetRef).toBe(`${PACK_ID}/${item.id}`);
    // One more object on the page than the tap before (the sample comic is
    // already a page of things, so the count is compared, not assumed).
    if (adds.length > 1) expect(last.count).toBe(adds[adds.length - 2].count + 1);
    else expect(last.count).toBeGreaterThan(1);
    // No two stickers sit in exactly the same place, so each tap is visible.
    const places = adds.map((a) => `${a.x},${a.y}`);
    expect(new Set(places).size).toBe(places.length);

    await expect(page.locator('#undo')).toHaveAttribute('title', 'Undo add sticker');
    // Open the picker again for the next tab.
    await tool.click();
    await expect(dialog).toBeVisible();
  }

  // Every button a child can press here is at least 44 px tall.
  const buttons = dialog.locator('button:visible');
  for (let i = 0; i < (await buttons.count()); i += 1) {
    const b = await buttons.nth(i).boundingBox();
    expect(b.height, `button ${i} is too short`).toBeGreaterThanOrEqual(44);
  }

  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/bw-stickers.png' });

  // Six stickers this test added really are in the saved comic, each pointing
  // into the pack (the sample's own block sticker is not one of them).
  const six = addedOnly(await savedStickerRefs(page), baseline);
  expect(six).toHaveLength(6);
  expect(six).toEqual(chosen.map((id) => `${PACK_ID}/${id}`));

  // Undo takes back only the last one.
  await page.locator('#undo').click();
  const five = addedOnly(await savedStickerRefs(page), baseline);
  expect(five).toHaveLength(5);
  expect(five).toEqual(chosen.slice(0, 5).map((id) => `${PACK_ID}/${id}`));

  // Escape closes the picker and leaves the page alone.
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  expect(missing).toEqual([]);
  expect(errors).toEqual([]);
});
