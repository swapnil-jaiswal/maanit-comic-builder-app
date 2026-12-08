import { describe, it, expect, afterEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import {
  setCastSource, castHashes, safeToDelete, claimHashes, isClaimed, discardIfUnused,
} from '../../src/core/castGuard.js';
import { AssetStore, openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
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

/** A real cast store and a real picture store, over one fake database. */
async function stores() {
  const idb = new IDBFactory();
  const cast = new CastStore(await openDatabase(idb));
  const assets = new AssetStore(await openDatabase(idb));
  return { cast, assets };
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

describe('a cast save holds its pictures while it is in flight', () => {
  it('a claim is seen by a read, and lets go when the save settles', async () => {
    const release = claimHashes(['claimed-1']);
    expect(isClaimed('claimed-1')).toBe(true);
    // A read of My cast answers with the save even before its row is there.
    expect(await castHashes()).toEqual(new Set(['claimed-1']));
    expect(await safeToDelete('claimed-1')).toBe(false);
    release();
    expect(isClaimed('claimed-1')).toBe(false);
    expect(await safeToDelete('claimed-1')).toBe(true);
  });

  it('two saves of the same pictures each hold their own claim', async () => {
    const first = claimHashes(['shared']);
    const second = claimHashes(['shared']);
    first();
    expect(isClaimed('shared')).toBe(true);
    second();
    expect(isClaimed('shared')).toBe(false);
  });

  it('a grace period keeps the claim a moment after the save said it was done', async () => {
    const release = claimHashes(['graceful']);
    release({ graceMs: 10 });
    // Still held in the same tick: a read that was already on its way is covered.
    expect(isClaimed('graceful')).toBe(true);
    await new Promise((resolve) => { setTimeout(resolve, 30); });
    expect(isClaimed('graceful')).toBe(false);
  });

  it('discardIfUnused keeps the bytes of a claimed picture', async () => {
    const assets = memoryAssets();
    await assets.put(new Blob([png({ note: 'mine' })], { type: 'image/png' }), { width: 1, height: 1 });
    const hash = await hashBlob(new Blob([png({ note: 'mine' })], { type: 'image/png' }));
    const release = claimHashes([hash]);
    expect(await discardIfUnused(assets, hash)).toBe(false);
    expect(await assets.has(hash)).toBe(true);
    release();
    expect(await discardIfUnused(assets, hash)).toBe(true);
    expect(await assets.has(hash)).toBe(false);
  });

  it('discardIfUnused keeps the bytes when My cast cannot be read, or shows the picture', async () => {
    const assets = memoryAssets();
    const blob = new Blob([png({ note: 'theirs' })], { type: 'image/png' });
    await assets.put(blob, { width: 1, height: 1 });
    const hash = await hashBlob(blob);
    setCastSource({ usedHashes: async () => { throw new Error('locked'); } });
    expect(await discardIfUnused(assets, hash)).toBe(false);
    expect(await assets.has(hash)).toBe(true);
    setCastSource({ usedHashes: async () => new Set([hash]) });
    expect(await discardIfUnused(assets, hash)).toBe(false);
    expect(await assets.has(hash)).toBe(true);
    setCastSource(null);
    expect(await discardIfUnused(assets, hash)).toBe(true);
    expect(await assets.has(hash)).toBe(false);
  });

  it('a save that starts while a discard is running keeps the picture', async () => {
    const { cast, assets } = await stores();
    setCastSource(cast);
    const blob = new Blob([png({ note: 'raced' })], { type: 'image/png' });
    const entry = await assets.put(blob, { width: 1, height: 1 });
    const item = {
      castId: 'raced', kind: 'object', name: 'Tree', hash: entry.hash,
      assets: { [entry.hash]: { mime: 'image/png', width: 1, height: 1 } },
    };
    // The sweep asked first and heard "nothing wants this"; the save is called
    // before that answer comes back, exactly as a child's quick tap would.
    const discard = discardIfUnused(assets, entry.hash);
    const saving = cast.put(item, { bytes: blob.size });
    expect(await discard).toBe(false);
    await saving;
    expect(await assets.has(entry.hash)).toBe(true);
    // And now the row is there, so a later sweep leaves the picture too.
    expect((await cast.usedHashes()).has(entry.hash)).toBe(true);
    expect(await discardIfUnused(assets, entry.hash)).toBe(false);
  });

  it('the bytes go once the save cannot write its row at all', async () => {
    const { cast, assets } = await stores();
    setCastSource(cast);
    const blob = new Blob([png({ note: 'refused' })], { type: 'image/png' });
    const entry = await assets.put(blob, { width: 1, height: 1 });
    const item = {
      castId: 'refused', kind: 'object', name: 'Tree', hash: entry.hash,
      assets: { [entry.hash]: { mime: 'image/png', width: 1, height: 1 } },
    };
    await expect(cast.put({ ...item, kind: 'monster' }, { bytes: 1 })).rejects.toThrow();
    // A save that never started holds nothing: the sweep may take the bytes.
    expect(isClaimed(entry.hash)).toBe(false);
    expect(await discardIfUnused(assets, entry.hash)).toBe(true);
    expect(await assets.has(entry.hash)).toBe(false);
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

  it('keeps a picture a cast save took while the comics were being read', async () => {
    const { file, hash } = await comicWithPicture('taken meanwhile');
    const assets = memoryAssets();
    const comic = await readComicFile(file, assets);
    // My cast answered "nothing" before the save began; the save holds the hash
    // by the time the bytes are about to go.
    setCastSource({ usedHashes: async () => new Set() });
    const release = claimHashes([hash]);
    expect(await discardPicturesWrittenBy(assets, null, comic)).toEqual([]);
    expect(await assets.has(hash)).toBe(true);
    release();
  });
});
