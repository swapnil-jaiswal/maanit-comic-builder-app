import { describe, it, expect } from 'vitest';
import { createCastItem, keepBothCopy, validateCastItem } from '../../src/format/cast.js';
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

describe('keepBothCopy', () => {
  it('keepBothCopy gives a new castId and a suffixed name', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const copy = keepBothCopy(item, 'from Drive');
    expect(copy.castId).not.toBe(item.castId);
    expect(copy.castId).toMatch(/^[A-Za-z0-9_-]{8,}$/);
    expect(copy.name).toBe('Zap (from Drive)');
    expect(copy.poses).toEqual(item.poses);
    expect(copy.assets).toEqual(item.assets);
    // The item it was made from is left alone.
    expect(item.name).toBe('Zap');
    expect(copy.kind).toBe(item.kind);
  });

  it('keepBothCopy trims a long name to 40', async () => {
    const assets = memoryAssets();
    const p = await picture(assets, 'tree');
    const item = createCastItem({
      kind: 'object',
      name: 'The Very Long Name Of A Tree That Goes On And On',
      hash: p.hash,
      assets: { [p.hash]: { mime: p.mime, width: 1, height: 1 } },
    });
    const copy = keepBothCopy(item, 'from Drive');
    expect(copy.name.length).toBeLessThanOrEqual(40);
    expect(copy.name.endsWith('(from Drive)')).toBe(true);
    expect(copy.name.startsWith('The Very Long Name')).toBe(true);
  });

  it('keepBothCopy result validates', async () => {
    const assets = memoryAssets();
    const item = await zap(assets);
    const copy = keepBothCopy(item, 'from another device');
    expect(validateCastItem(copy)).toEqual([]);
    expect(copy.castId).not.toBe(item.castId);
  });
});
