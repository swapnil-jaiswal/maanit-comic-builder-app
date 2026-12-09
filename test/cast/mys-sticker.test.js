// @vitest-environment jsdom
/**
 * 🌟 My stickers: the fourth kind My cast keeps (plan: stickers wave 2).
 *
 * A sticker is one picture and nothing else, with the same rules as an object
 * or a background: its own limit of 50, the device's own store, the bin, a
 * backup file behind the PIN, and a Drive folder of its own. The real CastStore
 * runs on fake-indexeddb and the real backup and sync code runs against a fake
 * Drive, so what is checked here is what the app does.
 *
 * An item of a kind this build has never heard of is a file from a newer
 * version: it is counted as one that could not be read and stepped over, never
 * a crash and never a lost restore.
 */
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { CAST_KINDS as STORE_KINDS, CastFullError, CastStore } from '../../src/core/castStore.js';
import { CAST_KINDS, createCastItem, validateCastItem } from '../../src/format/cast.js';
import { createFakeDrive } from '../../src/save/drive/fakeDrive.js';
import { CAST_FOLDER_NAMES, ensureCastFolders, folderForKind } from '../../src/save/drive/castFolders.js';
import { CAST_APP } from '../../src/save/drive/castPlan.js';
import { runCastSync } from '../../src/save/drive/castSync.js';
import { readCastBackup, writeCastBackup } from '../../src/save/castBackup.js';
import { CAST_JSON, writeCastFile } from '../../src/save/castFile.js';
import { renderCastTab } from '../../src/packages/mychars/castTab.js';
import { createComic } from '../../src/format/comic.js';
import { memoryAssets, png } from './helpers.js';

/** One device: its own store and its own pictures. */
async function device() {
  return { castStore: await CastStore.open(new IDBFactory()), assets: memoryAssets() };
}

/** One picture in the store, and the assets entry that names it. */
async function picture(where, note) {
  const pic = await where.assets.put(new Blob([png({ note })], { type: 'image/png' }), { width: 1, height: 1 });
  return { hash: pic.hash, entry: { mime: pic.mime || 'image/png', width: 1, height: 1 } };
}

/** A sticker item, made the way the app makes one. */
async function sticker(where, { name = 'Gold star', note = name, now } = {}) {
  const pic = await picture(where, note);
  const item = createCastItem({
    kind: 'sticker',
    name,
    hash: pic.hash,
    width: 1,
    height: 1,
    assets: { [pic.hash]: pic.entry },
    now,
  });
  return { item, pic };
}

/** A one-picture item of any kind, for the comparisons. */
async function onePicture(where, kind, name, note = name) {
  const pic = await picture(where, note);
  return { item: createCastItem({ kind, name, hash: pic.hash, assets: { [pic.hash]: pic.entry } }), pic };
}

/** What the tab shows: the words in the panel it drew. */
const wordsOf = (node) => [...node.querySelectorAll('h3, .mychars-name, .mychars-empty, button')]
  .map((el) => el.textContent.trim());

describe('the sticker kind', () => {
  it('is one of My cast kinds, in both lists', () => {
    expect(STORE_KINDS).toContain('sticker');
    expect(CAST_KINDS).toContain('sticker');
    expect(STORE_KINDS).toEqual([...CAST_KINDS]);
  });

  it('is one picture with a size, and never a pose', async () => {
    const here = await device();
    const { item, pic } = await sticker(here);
    expect(validateCastItem(item)).toEqual([]);
    expect(item.width).toBe(1);
    expect(item.height).toBe(1);
    // A sticker with poses is not a sticker: one picture is all it has.
    expect(validateCastItem({ ...item, poses: [{ name: 'up', hash: pic.hash }] }).join(' '))
      .toMatch(/Only a character has poses/);
    // And a sticker with no picture at all cannot be saved either.
    expect(validateCastItem({ ...item, hash: undefined }).join(' ')).toMatch(/needs its one picture/);
  });
});

describe('a sticker in the store', () => {
  let here;

  beforeEach(async () => {
    here = await device();
  });

  it('is put and read back as a sticker', async () => {
    const { item } = await sticker(here, { name: 'Gold star' });
    await here.castStore.put(item);
    const row = await here.castStore.get(item.castId);
    expect(row).toMatchObject({ kind: 'sticker', name: 'Gold star', hash: item.hash, width: 1, height: 1 });
    expect(await here.castStore.list({ kind: 'sticker' })).toHaveLength(1);
    expect(await here.castStore.list({ kind: 'object' })).toHaveLength(0);
  });

  it('has 50 places of its own, and an object still fits beside it', async () => {
    for (let i = 0; i < 50; i += 1) {
      const { item } = await sticker(here, { name: `Star ${i}`, note: `star-${i}` });
      await here.castStore.put(item);
    }
    expect(await here.castStore.list({ kind: 'sticker' })).toHaveLength(50);
    const { item: oneMore } = await sticker(here, { name: 'Star 50', note: 'star-50' });
    await expect(here.castStore.put(oneMore)).rejects.toBeInstanceOf(CastFullError);
    // The limit is the kind's own: an object is not blocked by 50 stickers.
    const { item: anObject } = await onePicture(here, 'object', 'A red car', 'car');
    await expect(here.castStore.put(anObject)).resolves.toBeTruthy();
  });

  it('goes to the bin and comes back by itself', async () => {
    const { item } = await sticker(here, { name: 'Gold star' });
    await here.castStore.put(item);
    await here.castStore.bin(item.castId);
    expect(await here.castStore.list({ kind: 'sticker' })).toHaveLength(0);
    const bin = await here.castStore.binList();
    expect(bin.map((row) => [row.castId, row.kind])).toEqual([[item.castId, 'sticker']]);
    await here.castStore.restore(item.castId);
    expect((await here.castStore.list({ kind: 'sticker' })).map((row) => row.name)).toEqual(['Gold star']);
    // Its picture is still in use while it sits anywhere in My cast.
    expect([...(await here.castStore.usedHashes())]).toContain(item.hash);
  });
});

describe('a backup with a sticker', () => {
  it('holds it and puts it back, size and all', async () => {
    const here = await device();
    const { item } = await sticker(here, { name: 'Gold star' });
    await here.castStore.put(item);
    const { item: anObject } = await onePicture(here, 'object', 'A red car', 'car');
    await here.castStore.put(anObject);

    const file = await writeCastBackup({ castStore: here.castStore, assets: here.assets });
    const other = await device();
    const report = await readCastBackup(file, {
      castStore: other.castStore, assets: other.assets, comicsStore: null, comic: null,
    });

    expect(report).toEqual({ added: 2, same: 0, keptBoth: 0, failed: 0 });
    const rows = await other.castStore.list({ kind: 'sticker' });
    expect(rows).toHaveLength(1);
    // The size a sticker carries on the item travels in the file too, so the
    // card on the other laptop is laid out from the item itself.
    expect(rows[0]).toMatchObject({ name: 'Gold star', hash: item.hash, width: 1, height: 1 });
    expect(await other.assets.has(item.hash)).toBe(true);
  });

  it('counts an item of a kind it has never heard of, and keeps the rest', async () => {
    const here = await device();
    const { item } = await sticker(here, { name: 'Gold star' });
    await here.castStore.put(item);
    const good = new Uint8Array(await (await writeCastFile(item, here.assets)).arrayBuffer());

    // A `.cast` from a newer version: every field is right except the kind.
    const future = new Blob([zipSync({ [CAST_JSON]: strToU8(JSON.stringify({ ...item, kind: 'future-thing' })) })], { type: 'application/zip' });
    const bundle = new Blob([zipSync({
      'manifest.json': strToU8(JSON.stringify({ app: 'comic-studio-cast-backup', version: 1, count: 2 })),
      [`items/${item.castId}.cast`]: [good, { level: 0 }],
      'items/cast-from-the-future.cast': [new Uint8Array(await future.arrayBuffer()), { level: 0 }],
    }, { level: 0 })], { type: 'application/zip' });

    const other = await device();
    const report = await readCastBackup(bundle, {
      castStore: other.castStore, assets: other.assets, comicsStore: null, comic: null,
    });

    expect(report).toEqual({ added: 1, same: 0, keptBoth: 0, failed: 1 });
    expect((await other.castStore.list()).map((row) => row.kind)).toEqual(['sticker']);
  });
});

describe('a sticker on Drive', () => {
  let here;
  let drive;

  beforeEach(async () => {
    here = await device();
    drive = createFakeDrive();
  });

  /** localStorage enough for one laptop's sync state. */
  const storage = () => {
    const cells = new Map();
    return {
      getItem: (name) => (cells.has(name) ? cells.get(name) : null),
      setItem: (name, value) => { cells.set(name, String(value)); },
      removeItem: (name) => { cells.delete(name); },
    };
  };

  it('has a folder of its own, called Stickers', async () => {
    const folders = await ensureCastFolders(drive);
    expect(folderForKind(folders, 'sticker')).toBeTruthy();
    expect(folderForKind(folders, 'sticker')).not.toBe(folders.root);
    const folder = drive.files.get(folders.sticker);
    expect(folder.name).toBe(CAST_FOLDER_NAMES.sticker);
    expect(folder.name).toBe('Stickers');
    expect(folder.parents).toEqual([folders.root]);
  });

  it('is sent into the Stickers folder and arrives as a sticker', async () => {
    const { item } = await sticker(here, { name: 'Gold star' });
    await here.castStore.put(item);

    const sent = await runCastSync({ api: drive, castStore: here.castStore, assets: here.assets, storage: storage() });
    expect(sent.sent).toBe(1);

    const file = (await drive.listByApp(CAST_APP)).find((meta) => meta.appProperties.castId === item.castId);
    expect(file.appProperties.kind).toBe('sticker');
    const folders = await ensureCastFolders(drive);
    expect(drive.files.get(file.id).parents).toEqual([folders.sticker]);

    // A second laptop syncs the same Drive and gets the same sticker.
    const other = await device();
    const got = await runCastSync({ api: drive, castStore: other.castStore, assets: other.assets, storage: storage() });
    expect(got.received).toBe(1);
    const rows = await other.castStore.list({ kind: 'sticker' });
    expect(rows.map((row) => [row.name, row.hash])).toEqual([['Gold star', item.hash]]);
  });

  it('does not crash on a file of an unknown kind: it is counted as failed', async () => {
    const { item } = await sticker(here, { name: 'Gold star' });
    await here.castStore.put(item);
    await runCastSync({ api: drive, castStore: here.castStore, assets: here.assets, storage: storage() });

    // The file as a newer version would have written it: every field right
    // except the kind, which this build has never heard of.
    const meta = (await drive.listByApp(CAST_APP)).find((file) => file.appProperties.castId === item.castId);
    const blob = await drive.download(meta.id, {});
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const future = { ...JSON.parse(strFromU8(entries[CAST_JSON])), kind: 'future-thing' };
    const rewritten = new Blob([zipSync({ ...entries, [CAST_JSON]: strToU8(JSON.stringify(future)) })], { type: 'application/zip' });
    await drive.upload({
      fileId: meta.id, folderId: meta.folderId || undefined, name: meta.name, blob: rewritten, appProperties: meta.appProperties,
    });

    const other = await device();
    const got = await runCastSync({ api: drive, castStore: other.castStore, assets: other.assets, storage: storage() });

    // Counted, never a crash, and nothing of that kind reaches My cast.
    expect(got).toEqual({ sent: 0, received: 0, keptBoth: 0, removed: 0, failed: 1 });
    expect(await other.castStore.list()).toEqual([]);
  });
});

describe('the 🎭 My cast tab', () => {
  it('shows a 🌟 Stickers section with the same card as the others', async () => {
    const here = await device();
    const { item } = await sticker(here, { name: 'Gold star' });
    await here.castStore.put(item);
    const assets = here.assets;
    const editor = {
      comic: createComic('test'),
      assets: { url: vi.fn(async (hash) => `blob:${hash}`), release: vi.fn(), parent: assets },
    };
    const container = document.createElement('div');
    document.body.append(container);
    const onUse = vi.fn(async () => {});
    const tab = renderCastTab(container, { editor, castStore: here.castStore, onUse, say: () => {} });
    await tab.refresh();

    const words = wordsOf(container);
    expect(words).toContain('🌟 Stickers');
    expect(words).toContain('Gold star');
    const use = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Use');
    expect(use).toBeTruthy();
    use.click();
    await vi.waitFor(() => expect(onUse).toHaveBeenCalledWith(item.castId));

    // A sticker is binned from its own card, like every other kind.
    const bin = [...container.querySelectorAll('button')].find((b) => b.textContent.includes('Put in the bin'));
    bin.click();
    await vi.waitFor(async () => expect(await here.castStore.list({ kind: 'sticker' })).toHaveLength(0));
    tab.destroy();
  });
});
