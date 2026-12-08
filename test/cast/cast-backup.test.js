// @vitest-environment jsdom
/**
 * The My cast backup (src/save/castBackup.js) and its two buttons
 * (src/save/castBackupUi.js).
 *
 * The picture store is an in-memory one and the cast store is the real
 * CastStore on fake-indexeddb, so a backup is written, opened and merged by the
 * same code the app runs. The PIN box and the share offer are mocked: this is
 * about what happens before either of them is reached.
 */
import { IDBFactory } from 'fake-indexeddb';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { CastFullError, CastStore } from '../../src/core/castStore.js';
import { createCastItem } from '../../src/format/cast.js';
import { png, memoryAssets } from './helpers.js';
import {
  CAST_BACKUP_APP,
  CAST_BACKUP_EXT,
  castBackupFileName,
  readCastBackup,
  writeCastBackup,
} from '../../src/save/castBackup.js';
import { renderCastBackupButtons, restoreWords } from '../../src/save/castBackupUi.js';
import { offerFile } from '../../src/core/shareFile.js';

/** The PIN box and the share offer, replaced so no dialog and no download run. */
const { askPin } = vi.hoisted(() => ({ askPin: vi.fn() }));
vi.mock('../../src/ui/grownUpPin.js', () => ({ createGrownUpPin: () => ({ askPin }) }));
vi.mock('../../src/core/shareFile.js', () => ({ offerFile: vi.fn(() => null) }));

/**
 * The backup file itself is real; it is wrapped only so a test can see that a
 * button reached it at all.
 */
vi.mock('../../src/save/castBackup.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    writeCastBackup: vi.fn(real.writeCastBackup),
    readCastBackup: vi.fn(real.readCastBackup),
  };
});

/** A fresh My cast and a fresh device: nothing at all is shared between them. */
async function devices() {
  return { castStore: await CastStore.open(new IDBFactory()), assets: memoryAssets() };
}

async function picture(assets, note) {
  return assets.put(new Blob([png({ note })], { type: 'image/png' }), { width: 1, height: 1 });
}

/** A character with a picture per pose. */
async function character(assets, name = 'Zap', poses = ['standing', 'waving']) {
  const pics = [];
  for (const pose of poses) pics.push(await picture(assets, `${name}-${pose}`));
  return createCastItem({
    kind: 'character',
    name,
    poses: pics.map((pic, i) => ({ name: poses[i], hash: pic.hash })),
    assets: Object.fromEntries(pics.map((pic) => [pic.hash, { mime: pic.mime, width: 1, height: 1 }])),
  });
}

/** An object or a background: one picture and nothing else. */
async function single(assets, kind, name) {
  const pic = await picture(assets, name);
  return createCastItem({
    kind,
    name,
    hash: pic.hash,
    assets: { [pic.hash]: { mime: 'image/png', width: 1, height: 1 } },
  });
}

/** My cast with a character, an object and a background in it. */
async function filledCast() {
  const { castStore, assets } = await devices();
  const zap = await character(assets);
  const tree = await single(assets, 'object', 'Tree');
  const hills = await single(assets, 'background', 'Hills');
  for (const item of [zap, tree, hills]) await castStore.put(item, { bytes: 120 });
  return { castStore, assets, items: [zap, tree, hills], zap, tree, hills };
}

/** The names inside a zip blob. */
async function entryNamesOf(blob) {
  const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return Object.keys(entries).sort();
}

beforeEach(() => {
  vi.clearAllMocks();
  askPin.mockReset();
  document.body.textContent = '';
});

describe('save/castBackup.js', () => {
  it('a backup holds one .cast per active item and a manifest', async () => {
    const { castStore, assets, items } = await filledCast();
    const blob = await writeCastBackup({ castStore, assets });
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const names = Object.keys(entries).sort();

    expect(names).toContain('manifest.json');
    for (const item of items) expect(names).toContain(`items/${item.castId}.cast`);
    expect(names.length).toBe(1 + items.length);

    const manifest = JSON.parse(strFromU8(entries['manifest.json']));
    expect(manifest).toEqual({ app: CAST_BACKUP_APP, version: 1, count: items.length });

    // Each item is the .cast file a child could hand over on its own: cast.json
    // and its pictures, named by hash, with no store-only fields in it.
    const zapEntry = entries[`items/${items[0].castId}.cast`];
    const inside = unzipSync(zapEntry);
    expect(Object.keys(inside)).toContain('cast.json');
    expect(Object.keys(inside)).not.toContain('comic.json');
    const kept = JSON.parse(strFromU8(inside['cast.json']));
    expect(kept.name).toBe('Zap');
    expect(kept.bytes).toBeUndefined();
    expect(kept.binnedAt).toBeUndefined();
    for (const hash of Object.keys(kept.assets)) expect(Object.keys(inside)).toContain(`images/${hash}.png`);

    // The name the button downloads: my-cast-YYYY-MM-DD.mycast.
    expect(CAST_BACKUP_EXT).toBe('.mycast');
    expect(castBackupFileName(new Date(2026, 11, 8, 12, 0, 0))).toBe('my-cast-2026-12-08.mycast');
  });

  it('binned items are not in the backup', async () => {
    const { castStore, assets, zap, tree, hills } = await filledCast();
    await castStore.bin(zap.castId);

    const names = await entryNamesOf(await writeCastBackup({ castStore, assets }));
    expect(names).not.toContain(`items/${zap.castId}.cast`);
    expect(names).toContain(`items/${tree.castId}.cast`);
    expect(names).toContain(`items/${hills.castId}.cast`);
    expect(names.length).toBe(3);

    const entries = unzipSync(new Uint8Array(await (await writeCastBackup({ castStore, assets })).arrayBuffer()));
    expect(JSON.parse(strFromU8(entries['manifest.json'])).count).toBe(2);
  });

  it('restore into an empty cast adds every item and its pictures', async () => {
    const from = await filledCast();
    const blob = await writeCastBackup({ castStore: from.castStore, assets: from.assets });

    const to = await devices();
    const report = await readCastBackup(blob, to);

    expect(report).toEqual({ added: 3, same: 0, keptBoth: 0, failed: 0 });
    const restored = await to.castStore.list();
    expect(restored.length).toBe(3);
    const names = restored.map((item) => item.name).sort();
    expect(names).toEqual(['Hills', 'Tree', 'Zap']);
    // Every picture the items name is really in this device's store.
    for (const item of restored) {
      for (const hash of Object.keys(item.assets)) {
        expect(to.assets.rows.has(hash)).toBe(true);
        expect(item.assets[hash].width).toBe(1);
      }
      expect(item.bytes).toBeGreaterThan(0);
    }
    const zap = restored.find((item) => item.name === 'Zap');
    expect(zap.poses.map((pose) => pose.name)).toEqual(['standing', 'waving']);
  });

  it('restoring the same backup twice adds nothing', async () => {
    const from = await filledCast();
    const blob = await writeCastBackup({ castStore: from.castStore, assets: from.assets });
    const to = await devices();

    await readCastBackup(blob, to);
    const again = await readCastBackup(blob, to);

    expect(again).toEqual({ added: 0, same: 3, keptBoth: 0, failed: 0 });
    expect((await to.castStore.list()).length).toBe(3);
  });

  it('a changed item is kept as both', async () => {
    const from = await filledCast();
    const blob = await writeCastBackup({ castStore: from.castStore, assets: from.assets });
    const to = await devices();
    await readCastBackup(blob, to);

    // The child renamed Zap on this device after the backup was made.
    const before = (await to.castStore.list()).find((item) => item.name === 'Zap');
    await to.castStore.put({ ...before, name: 'Zap the Second' }, { bytes: before.bytes });

    const report = await readCastBackup(blob, to);
    expect(report).toEqual({ added: 0, same: 2, keptBoth: 1, failed: 0 });

    const items = await to.castStore.list();
    expect(items.length).toBe(4);
    // The one on this device is untouched...
    const mine = items.find((item) => item.castId === before.castId);
    expect(mine.name).toBe('Zap the Second');
    // ...and the one from the file sits beside it, under a new id.
    const copy = items.find((item) => item.castId !== before.castId && item.name.startsWith('Zap'));
    expect(copy).toBeTruthy();
    expect(copy.name.endsWith('(from backup)')).toBe(true);
    expect(copy.kind).toBe('character');
    expect(copy.poses.length).toBe(2);
  });

  it('one broken .cast inside does not stop the rest', async () => {
    const from = await filledCast();
    const good = await writeCastBackup({ castStore: from.castStore, assets: from.assets });
    const entries = unzipSync(new Uint8Array(await good.arrayBuffer()));
    entries['items/broken.cast'] = strToU8('this is not a zip at all');
    const damaged = new Blob([zipSync(entries)], { type: 'application/zip' });

    const to = await devices();
    const report = await readCastBackup(damaged, to);

    expect(report.failed).toBe(1);
    expect(report.added).toBe(3);
    expect((await to.castStore.list()).length).toBe(3);
  });

  it('an item the full store refuses takes its pictures back out', async () => {
    const from = await filledCast();
    const blob = await writeCastBackup({ castStore: from.castStore, assets: from.assets });
    // The store that made the file holds its pictures for CLAIM_GRACE_MS after
    // a save; a second device in this one process would see that claim, so the
    // test waits it out (in the app the two devices are two tabs).
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const to = await devices();
    const full = {
      get: (castId) => to.castStore.get(castId),
      put: async () => { throw new CastFullError(); },
    };

    await expect(readCastBackup(blob, { castStore: full, assets: to.assets })).rejects.toBeInstanceOf(CastFullError);
    // Nothing was written, so nothing of the refused item's stays in the store.
    expect(await to.castStore.list()).toEqual([]);
    expect(await to.assets.keys()).toEqual([]);
  });

  it('a file that is not a backup is refused', async () => {
    const { castStore, assets } = await devices();
    const stores = { castStore, assets };

    await expect(readCastBackup(new Blob(['hello, this is a shopping list']), stores))
      .rejects.toThrow(/not a My cast backup file/i);

    // A zip of somebody else's thing: no manifest at all.
    const zip = zipSync({ 'readme.txt': strToU8('hello') });
    await expect(readCastBackup(new Blob([zip]), stores))
      .rejects.toThrow(/not a My cast backup file/i);

    // A manifest that is not ours: a different app name.
    const wrong = zipSync({
      'manifest.json': strToU8(JSON.stringify({ app: 'another-app', version: 1, count: 0 })),
    });
    await expect(readCastBackup(new Blob([wrong]), stores))
      .rejects.toThrow(/not a My cast backup file/i);
  });

  it('both buttons ask for the grown-up PIN before doing anything', async () => {
    const { castStore, assets } = await devices();
    const container = document.createElement('div');
    document.body.append(container);
    const say = vi.fn();
    renderCastBackupButtons(container, { castStore, assets, say });

    const buttons = [...container.querySelectorAll('button')];
    const saveButton = buttons.find((b) => b.textContent.includes('Save My cast'));
    const restoreButton = buttons.find((b) => b.textContent.includes('Restore My cast'));
    const picker = container.querySelector('input[type="file"]');
    const openPicker = vi.spyOn(picker, 'click');
    expect(saveButton).toBeTruthy();
    expect(restoreButton).toBeTruthy();
    expect(picker.hidden).toBe(true);

    // The grown-up says no: nothing is made, nothing is opened, nothing is said.
    askPin.mockResolvedValue(false);
    saveButton.click();
    await vi.waitFor(() => expect(askPin).toHaveBeenCalledTimes(1));
    restoreButton.click();
    await vi.waitFor(() => expect(askPin).toHaveBeenCalledTimes(2));
    expect(writeCastBackup).not.toHaveBeenCalled();
    expect(readCastBackup).not.toHaveBeenCalled();
    expect(openPicker).not.toHaveBeenCalled();
    expect(offerFile).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();

    // The grown-up says yes: the file is made and offered.
    askPin.mockResolvedValue(true);
    saveButton.click();
    await vi.waitFor(() => expect(writeCastBackup).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(offerFile).toHaveBeenCalledTimes(1));
    expect(say).toHaveBeenCalledWith(expect.stringContaining('Making your My cast file'));
    expect(offerFile.mock.calls[0][1]).toMatch(/^my-cast-\d{4}-\d{2}-\d{2}\.mycast$/);
    expect(askPin).toHaveBeenCalledTimes(3);

    // And a restore with the PIN opens the picker instead of reading by itself.
    restoreButton.click();
    await vi.waitFor(() => expect(openPicker).toHaveBeenCalledTimes(1));
    expect(readCastBackup).not.toHaveBeenCalled();

    // Drawn again, the tab gets one row of buttons, not two.
    renderCastBackupButtons(container, { castStore, assets, say });
    expect(container.querySelectorAll('button').length).toBe(2);
    expect(container.querySelectorAll('input[type="file"]').length).toBe(1);
  });
});

describe('restoreWords', () => {
  it('says only what happened', () => {
    expect(restoreWords({ added: 3, same: 0, keptBoth: 0, failed: 0 })).toBe('My cast: put back 3.');
    expect(restoreWords({ added: 0, same: 2, keptBoth: 1, failed: 1 }))
      .toBe('My cast: 2 already there, 1 kept as both, 1 could not be read.');
    expect(restoreWords({ added: 0, same: 0, keptBoth: 0, failed: 0 })).toMatch(/nothing new/i);
  });
});
