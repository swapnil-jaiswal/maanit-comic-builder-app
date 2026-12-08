import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { setCastSource, castHashes, safeToDelete } from '../../src/core/castGuard.js';
import { writeComicFile, readComicFile, discardPicturesWrittenBy } from '../../src/save/comicFile.js';
import { createComic } from '../../src/format/comic.js';
import { hashBlob } from '../../src/core/assets.js';
import { png, memoryAssets } from './helpers.js';

afterEach(() => setCastSource(null));

async function comicWithPicture(note) {
  const blob = new Blob([png({ note })], { type: 'image/png' });
  const hash = await hashBlob(blob);
  const comic = createComic();
  comic.assets[hash] = { hash, mime: 'image/png', width: 1, height: 1, shelf: 'object', label: 'Tree' };
  const source = memoryAssets();
  await source.put(blob, { width: 1, height: 1 });
  return { comic, hash, file: await writeComicFile(comic, source) };
}

describe('castGuard', () => {
  it('has no cast hashes before a cast is open', async () => {
    expect(await castHashes()).toEqual(new Set());
  });

  it('asks the registered source for the hashes My cast holds', async () => {
    setCastSource({ usedHashes: async () => new Set(['h1']) });
    expect(await castHashes()).toEqual(new Set(['h1']));
  });

  it('answers null (unknown) when the cast cannot be read', async () => {
    setCastSource({ usedHashes: async () => { throw new Error('locked'); } });
    expect(await castHashes()).toBeNull();
  });

  it('safeToDelete is false for a picture My cast holds, a comic shows, or when the cast is unknown', async () => {
    const comic = createComic();
    comic.assets.shown = { hash: 'shown', mime: 'image/png', width: 1, height: 1, shelf: 'object', label: 'Tree' };
    setCastSource({ usedHashes: async () => new Set(['kept']) });
    expect(await safeToDelete('kept', comic)).toBe(false);
    expect(await safeToDelete('shown', comic)).toBe(false);
    expect(await safeToDelete('loose', comic)).toBe(true);
    expect(await safeToDelete('loose', comic, null)).toBe(true);
    setCastSource({ usedHashes: async () => { throw new Error('locked'); } });
    expect(await safeToDelete('loose', comic)).toBe(false);
  });
});

describe('discarding a file read never takes My cast pictures', () => {
  it('keeps the bytes of a picture My cast holds', async () => {
    const { file, hash } = await comicWithPicture('cast one');
    const assets = memoryAssets();
    const comic = await readComicFile(file, assets);
    setCastSource({ usedHashes: async () => new Set([hash]) });
    expect(await discardPicturesWrittenBy(assets, null, comic)).toEqual([]);
    expect(await assets.has(hash)).toBe(true);
  });

  it('still takes back a picture nothing holds', async () => {
    const { file, hash } = await comicWithPicture('loose one');
    const assets = memoryAssets();
    const comic = await readComicFile(file, assets);
    setCastSource({ usedHashes: async () => new Set() });
    expect(await discardPicturesWrittenBy(assets, null, comic)).toEqual([hash]);
    expect(await assets.has(hash)).toBe(false);
  });

  it('deletes nothing when the cast cannot be read', async () => {
    const { file, hash } = await comicWithPicture('unknown one');
    const assets = memoryAssets();
    const comic = await readComicFile(file, assets);
    setCastSource({ usedHashes: async () => { throw new Error('locked'); } });
    expect(await discardPicturesWrittenBy(assets, null, comic)).toEqual([]);
    expect(await assets.has(hash)).toBe(true);
  });
});

describe('My characters save paths ask the guard first', () => {
  it('every picture delete in mychars/index.js goes through safeToDelete', () => {
    const src = readFileSync(new URL('../../src/packages/mychars/index.js', import.meta.url), 'utf8');
    expect(src).toMatch(/from '..\/..\/core\/castGuard.js'/);
    const deletes = src.split('\n').filter((line) => line.includes('editor.assets.delete('));
    expect(deletes.length).toBeGreaterThan(0);
    for (const line of deletes) expect(line).toMatch(/safeToDelete|await ok|if \(ok/);
  });
});
