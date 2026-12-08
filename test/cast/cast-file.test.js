import { describe, it, expect } from 'vitest';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { createCastItem, validateCastItem, CAST_ITEM_VERSION } from '../../src/format/cast.js';
import { writeCastFile, readCastFile, castFileName, MAX_CAST_FILE_BYTES, CAST_JSON } from '../../src/save/castFile.js';
import { MAX_FILE_BYTES } from '../../src/save/comicFile.js';
import { MAX_POSES } from '../../src/format/comic.js';
import { hashBlob } from '../../src/core/assets.js';
import { png, memoryAssets } from './helpers.js';

async function picture(assets, note) {
  return assets.put(new Blob([png({ note })], { type: 'image/png' }), { width: 1, height: 1 });
}

async function zap(assets) {
  const a = await picture(assets, 'standing');
  const b = await picture(assets, 'waving');
  return createCastItem({
    kind: 'character',
    name: 'Zap',
    poses: [{ name: 'standing', hash: a.hash }, { name: 'waving', hash: b.hash }],
    assets: { [a.hash]: { mime: a.mime, width: 1, height: 1 }, [b.hash]: { mime: b.mime, width: 1, height: 1 } },
  });
}

describe('format/cast.js', () => {
  it('createCastItem gives a fresh castId, a version and timestamps', async () => {
    const assets = memoryAssets();
    const one = await zap(assets);
    const two = await zap(assets);
    expect(one.castId).toMatch(/^[A-Za-z0-9_-]{8,}$/);
    expect(one.castId).not.toBe(two.castId);
    expect(one.version).toBe(CAST_ITEM_VERSION);
    expect(one.kind).toBe('character');
    expect(Number.isFinite(Date.parse(one.createdAt))).toBe(true);
    expect(one.updatedAt).toBe(one.createdAt);
    expect(validateCastItem(one)).toEqual([]);
  });

  it('accepts an object and a background holding one picture', async () => {
    const assets = memoryAssets();
    const p = await picture(assets, 'tree');
    for (const kind of ['object', 'background']) {
      const item = createCastItem({ kind, name: 'Tree', hash: p.hash, assets: { [p.hash]: { mime: 'image/png', width: 1, height: 1 } } });
      expect(validateCastItem(item)).toEqual([]);
    }
  });

  it('finds the problems in a bad item', async () => {
    const assets = memoryAssets();
    const good = await zap(assets);
    expect(validateCastItem({ ...good, kind: 'monster' }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, name: '' }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, name: 'x'.repeat(41) }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, castId: '' }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, poses: [] }).length).toBeGreaterThan(0);
    const many = Array.from({ length: MAX_POSES + 1 }, (_, i) => ({ name: `p${i}`, hash: good.poses[0].hash }));
    expect(validateCastItem({ ...good, poses: many }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, poses: [{ name: 'gone', hash: 'f'.repeat(64) }] }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, poses: [good.poses[0], { ...good.poses[1], name: ' Standing ' }] }).length).toBeGreaterThan(0);
    expect(validateCastItem({ ...good, kind: 'object', poses: undefined }).length).toBeGreaterThan(0);
    expect(validateCastItem(null).length).toBeGreaterThan(0);
  });
});

describe('save/castFile.js', () => {
  it('has its own smaller size cap', () => {
    expect(MAX_CAST_FILE_BYTES).toBeLessThan(MAX_FILE_BYTES);
    expect(CAST_JSON).toBe('cast.json');
  });

  it('writes a zip with cast.json and the pictures named by hash, never comic.json', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const blob = await writeCastFile(item, assets);
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const names = Object.keys(entries).sort();
    expect(names).toContain('cast.json');
    expect(names).not.toContain('comic.json');
    for (const hash of Object.keys(item.assets)) expect(names).toContain(`images/${hash}.png`);
    expect(names.length).toBe(1 + Object.keys(item.assets).length);
  });

  it('gives the same bytes for the same item', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const a = new Uint8Array(await (await writeCastFile(item, assets)).arrayBuffer());
    const b = new Uint8Array(await (await writeCastFile(item, assets)).arrayBuffer());
    expect(a).toEqual(b);
  });

  it('reads back the same item and stores its pictures', async () => {
    const from = memoryAssets();
    const item = await zap(from);
    const blob = await writeCastFile(item, from);
    const to = memoryAssets();
    const back = await readCastFile(blob, to);
    expect(back).toEqual(item);
    for (const hash of Object.keys(item.assets)) expect(await to.has(hash)).toBe(true);
  });

  it('refuses a missing picture when writing', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    await assets.delete(item.poses[0].hash);
    await expect(writeCastFile(item, assets)).rejects.toThrow();
  });

  it('refuses a .comic file, a damaged picture and a file that is too big', async () => {
    const assets = memoryAssets();
    const notCast = new Blob([zipSync({ 'comic.json': strToU8('{}') })]);
    await expect(readCastFile(notCast, memoryAssets())).rejects.toThrow(/not a My cast file/);

    const item = await zap(assets);
    const files = { 'cast.json': strToU8(JSON.stringify(item)) };
    for (const hash of Object.keys(item.assets)) files[`images/${hash}.png`] = png({ note: 'swapped' });
    await expect(readCastFile(new Blob([zipSync(files)]), memoryAssets())).rejects.toThrow();

    const huge = { size: MAX_CAST_FILE_BYTES + 1, arrayBuffer: async () => new ArrayBuffer(0) };
    await expect(readCastFile(huge, memoryAssets())).rejects.toThrow(/too big/);
  });

  it('refuses an item that does not validate', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const files = { 'cast.json': strToU8(JSON.stringify({ ...item, kind: 'monster' })) };
    for (const hash of Object.keys(item.assets)) {
      files[`images/${hash}.png`] = new Uint8Array(await (await assets.get(hash)).arrayBuffer());
    }
    await expect(readCastFile(new Blob([zipSync(files)]), memoryAssets())).rejects.toThrow();
  });

  it('names the file safely after the item', async () => {
    expect(castFileName({ name: 'Zap the Cat!' })).toBe('zap-the-cat.cast');
    expect(castFileName({ name: '***' })).toBe('cast-item.cast');
    expect(castFileName({ name: 'x'.repeat(80) }).length).toBeLessThanOrEqual(45);
  });

  it('every picture hash really is the hash of its bytes', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    for (const hash of Object.keys(item.assets)) expect(await hashBlob(await assets.get(hash))).toBe(hash);
  });
});
