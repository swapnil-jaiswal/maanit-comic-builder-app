import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { IDBFactory } from 'fake-indexeddb';
import {
  setCastSource, castHashes, safeToDelete, claimHashes, isClaimed, discardIfUnused,
  discardHashes, withPicturesLock, PICTURES_LOCK,
} from '../../src/core/castGuard.js';
import { AssetStore, openDatabase } from '../../src/core/assets.js';
import { CastStore } from '../../src/core/castStore.js';
import {
  writeComicFile, readComicFile, discardPicturesWrittenBy, picturesWrittenBy,
} from '../../src/save/comicFile.js';
import { createComic } from '../../src/format/comic.js';
import { hashBlob } from '../../src/core/assets.js';
import { png, memoryAssets } from './helpers.js';

/** The browser's own navigator, put back once a test has borrowed it. */
const REAL_NAVIGATOR = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

afterEach(() => {
  setCastSource(null);
  if (REAL_NAVIGATOR) Object.defineProperty(globalThis, 'navigator', REAL_NAVIGATOR);
  else delete globalThis.navigator;
});

/**
 * A stand-in for the Web Locks API. It queues callers by name, and records what
 * it saw: how many were ever inside a lock at once, and the order they arrived
 * in, so a test can tell a lock that queues from one that is never taken.
 */
function fakeLocks() {
  const tails = new Map();
  const stats = { names: [], events: [], most: 0 };
  let inside = 0;
  return {
    stats,
    locks: {
      request(name, options, fn) {
        stats.names.push(name);
        stats.events.push('request');
        const previous = tails.get(name) || Promise.resolve();
        const run = previous.then(async () => {
          inside += 1;
          stats.most = Math.max(stats.most, inside);
          stats.events.push('enter');
          try {
            return await fn();
          } finally {
            inside -= 1;
            stats.events.push('exit');
          }
        });
        tails.set(name, run.then(() => {}, () => {}));
        return run;
      },
    },
  };
}

/** Put a stand-in on the global navigator (or nothing at all). */
function useLocks(locks) {
  Object.defineProperty(globalThis, 'navigator', { value: { locks }, configurable: true, writable: true });
}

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

describe('one lock, held by every tab, around My cast and the pictures', () => {
  /** A real cast store and picture store, with one picture in the store. */
  async function ready(note) {
    const { cast, assets } = await stores();
    setCastSource(cast);
    const blob = new Blob([png({ note })], { type: 'image/png' });
    const entry = await assets.put(blob, { width: 1, height: 1 });
    const item = {
      castId: note, kind: 'object', name: 'Tree', hash: entry.hash,
      assets: { [entry.hash]: { mime: 'image/png', width: 1, height: 1 } },
    };
    return { cast, assets, blob, entry, item };
  }

  it('makes a save and a sweep of the same picture take turns, and keeps the picture', async () => {
    const { locks, stats } = fakeLocks();
    useLocks(locks);
    const { cast, assets, blob, entry, item } = await ready('locked');
    // A retry left over from another test may take the lock too; from here on,
    // every event this test caused is its own.
    const from = stats.events.length;
    // The save starts first and the sweep second, in the same turn: with no
    // lock the sweep reads My cast before the row is there.
    const saving = cast.put(item, { bytes: blob.size });
    const sweeping = discardIfUnused(assets, entry.hash);
    // Both asked for the lock before either was let in, in one turn.
    expect(stats.events.slice(from, from + 2)).toEqual(['request', 'request']);
    expect(await sweeping).toBe(false);
    await saving;
    expect(await assets.has(entry.hash)).toBe(true);
    // Only one of them was ever inside the lock.
    expect(stats.most).toBe(1);
  });

  it('still works with no Web Locks API at all, as one tab did before', async () => {
    useLocks(undefined);
    const { cast, assets, blob, entry, item } = await ready('unlocked');
    const saving = cast.put(item, { bytes: blob.size });
    const sweeping = discardIfUnused(assets, entry.hash);
    expect(await sweeping).toBe(false);
    await saving;
    expect(await assets.has(entry.hash)).toBe(true);
  });

  it('takes the lock for a sweep of a whole file read too', async () => {
    const { locks, stats } = fakeLocks();
    useLocks(locks);
    const blob = new Blob([png({ note: 'swept under lock' })], { type: 'image/png' });
    const hash = await hashBlob(blob);
    const source = memoryAssets();
    await source.put(blob, { width: 1, height: 1 });
    const comic = createComic();
    comic.assets[hash] = { hash, mime: 'image/png', width: 1, height: 1, shelf: 'object', label: 'Tree' };
    const file = await writeComicFile(comic, source);
    const assets = memoryAssets();
    const read = await readComicFile(file, assets);
    setCastSource({ usedHashes: async () => new Set() });
    const from = stats.names.length;
    expect(await discardPicturesWrittenBy(assets, null, read)).toEqual([hash]);
    expect(stats.names.slice(from, from + 1)).toEqual([PICTURES_LOCK]);
    expect(stats.most).toBe(1);
  });
});

describe('a delete that was skipped for a claim is not forgotten', () => {
  it('retries it once the claim lets go, and the read keeps owning it meanwhile', async () => {
    const { file, hash } = await comicWithPicture('retried later');
    const assets = memoryAssets();
    const comic = await readComicFile(file, assets);
    setCastSource({ usedHashes: async () => new Set() });
    const release = claimHashes([hash]);
    expect(await discardPicturesWrittenBy(assets, null, comic)).toEqual([]);
    expect(await assets.has(hash)).toBe(true);
    // Skipped, not forgotten: the read still owns the hash, so it can be taken.
    expect(picturesWrittenBy(comic)).toEqual([hash]);
    release();
    // The retry is a sweep of its own, once the claim has gone.
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    expect(await assets.has(hash)).toBe(false);
    expect(picturesWrittenBy(comic)).toEqual([]);
    expect(await discardPicturesWrittenBy(assets, null, comic)).toEqual([]);
  });
});

describe('a hash whose bytes are not there', () => {
  it('is skipped and reported as nothing, with no call to the store', async () => {
    const assets = memoryAssets();
    const deleted = [];
    const watching = {
      ...assets,
      async delete(hash) { deleted.push(hash); return assets.delete(hash); },
    };
    setCastSource({ usedHashes: async () => new Set() });
    expect(await discardIfUnused(watching, 'f'.repeat(64))).toBe(false);
    expect(deleted).toEqual([]);
  });

  it('is not the end of the run when the store cannot say whether it is there', async () => {
    const inner = memoryAssets();
    const first = new Blob([png({ note: 'cannot be asked about' })], { type: 'image/png' });
    const second = new Blob([png({ note: 'the one after it' })], { type: 'image/png' });
    await inner.put(first, { width: 1, height: 1 });
    await inner.put(second, { width: 1, height: 1 });
    const firstHash = await hashBlob(first);
    const secondHash = await hashBlob(second);
    // One picture the store stumbles over, and one after it that it can handle.
    const stumbling = {
      ...inner,
      async has(hash) {
        if (hash === firstHash) throw new Error('the store is busy');
        return inner.has(hash);
      },
    };
    setCastSource({ usedHashes: async () => new Set() });
    // Cannot tell = do not delete: the first stays, and the run carries on.
    expect(await discardHashes(stumbling, [firstHash, secondHash])).toEqual([secondHash]);
    expect(await inner.has(firstHash)).toBe(true);
    expect(await inner.has(secondHash)).toBe(false);
  });
});

describe('a claim that lands while the store is being asked', () => {
  /** A picture store that claims a hash the first time it is asked about it. */
  function claimingAssets(blob) {
    const inner = memoryAssets();
    return { inner, add: () => inner.put(blob, { width: 1, height: 1 }) };
  }

  it('is owed the same once-only retry as a claim seen before the question', async () => {
    const blob = new Blob([png({ note: 'claimed mid-question' })], { type: 'image/png' });
    const { inner, add } = claimingAssets(blob);
    await add();
    const hash = await hashBlob(blob);
    /** @type {(() => void) | null} */
    let release = null;
    const watching = {
      ...inner,
      async has(h) {
        // The save begins in the moment between the guard's two looks.
        if (!release && h === hash) release = claimHashes([h]);
        return inner.has(h);
      },
    };
    setCastSource({ usedHashes: async () => new Set() });
    expect(await discardIfUnused(watching, hash)).toBe(false);
    expect(release).toBeTruthy();
    expect(await inner.has(hash)).toBe(true);
    // Skipped, not forgotten: when the save lets go, the retry takes the bytes.
    release();
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    expect(await inner.has(hash)).toBe(false);
  });

  it('tells every sweep that skipped the hash when the one retry takes it', async () => {
    const blob = new Blob([png({ note: 'two sweeps, one retry' })], { type: 'image/png' });
    const inner = memoryAssets();
    await inner.put(blob, { width: 1, height: 1 });
    const hash = await hashBlob(blob);
    setCastSource({ usedHashes: async () => new Set() });
    const release = claimHashes([hash]);
    const mine = [];
    const yours = [];
    const collects = (into) => (h) => into.push(h);
    // Two sweeps skip the same hash while the save holds it.
    expect(await discardHashes(inner, [hash], { onDeleted: collects(mine) })).toEqual([]);
    expect(await discardHashes(inner, [hash], { onDeleted: collects(yours) })).toEqual([]);
    expect(mine).toEqual([]);
    expect(yours).toEqual([]);
    release();
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    expect(await inner.has(hash)).toBe(false);
    // One retry took the bytes, and both owners were told they are gone.
    expect(mine).toEqual([hash]);
    expect(yours).toEqual([hash]);
  });
});

describe('a browser that will not give the lock', () => {
  it('still runs the work, with the in-tab claims as its cover', async () => {
    useLocks({ request: () => Promise.reject(new DOMException('no', 'SecurityError')) });
    const ran = [];
    const answer = await withPicturesLock(() => { ran.push('once'); return 'done'; });
    expect(answer).toBe('done');
    expect(ran).toEqual(['once']);
  });

  it('never runs the work twice when the lock fails after it started', async () => {
    useLocks({
      request: async (name, options, fn) => {
        await fn();
        throw new Error('lost the lock');
      },
    });
    let runs = 0;
    await expect(withPicturesLock(() => { runs += 1; return 'ran'; })).rejects.toThrow('lost the lock');
    expect(runs).toBe(1);
  });
});

describe('the sweeps that skipped a hash have a say in its retry', () => {
  it('never takes a picture a sweep with an open comic says is in use, whatever asked for the retry', async () => {
    const blob = new Blob([png({ note: 'shown by an open comic' })], { type: 'image/png' });
    const inner = memoryAssets();
    await inner.put(blob, { width: 1, height: 1 });
    const hash = await hashBlob(blob);
    setCastSource({ usedHashes: async () => new Set() });
    const release = claimHashes([hash]);
    // Sweep A has nothing but the claim in its way, and asks for the retry.
    expect(await discardHashes(inner, [hash])).toEqual([]);
    // Sweep B is the same tab with a comic open that shows the picture: its
    // own answer must sit next to its drop, or A's retry would take the bytes
    // out from under the picture the child is looking at.
    expect(await discardHashes(inner, [hash], { holds: (other) => other === hash })).toEqual([]);
    release();
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    expect(await inner.has(hash)).toBe(true);
  });
});

describe('a retry that a save put off by claiming the bytes again', () => {
  it('still tells the sweeps their drops when it finally runs', async () => {
    const blob = new Blob([png({ note: 'claimed again as the retry ran' })], { type: 'image/png' });
    const inner = memoryAssets();
    await inner.put(blob, { width: 1, height: 1 });
    const hash = await hashBlob(blob);
    setCastSource({ usedHashes: async () => new Set() });
    /** The save that starts in the moment the retry asks about the bytes. */
    let second = null;
    const watching = {
      ...inner,
      async has(h) {
        if (!second) second = claimHashes([h]);
        return inner.has(h);
      },
    };
    const mine = [];
    const release = claimHashes([hash]);
    expect(await discardHashes(watching, [hash], { onDeleted: (h) => mine.push(h) })).toEqual([]);
    release();
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    // The retry ran and was put off again: the bytes stay, and the sweep that
    // skipped them is still owed its drop.
    expect(second).toBeTruthy();
    expect(mine).toEqual([]);
    expect(await inner.has(hash)).toBe(true);
    second();
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    expect(mine).toEqual([hash]);
    expect(await inner.has(hash)).toBe(false);
  });

  it('gets one reschedule and no more, so a picture claimed again and again is left alone', async () => {
    const blob = new Blob([png({ note: 'never lets go' })], { type: 'image/png' });
    const inner = memoryAssets();
    await inner.put(blob, { width: 1, height: 1 });
    const hash = await hashBlob(blob);
    setCastSource({ usedHashes: async () => new Set() });
    /** Every ask claims the bytes again, and lets go a moment later. */
    let asks = 0;
    const watching = {
      ...inner,
      async has(h) {
        asks += 1;
        const again = claimHashes([h]);
        setTimeout(() => again(), 5);
        return inner.has(h);
      },
    };
    const release = claimHashes([hash]);
    expect(await discardHashes(watching, [hash])).toEqual([]);
    release();
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    // The run, its retry, and the one reschedule that retry was given: the
    // fourth attempt would be the first of an endless one.
    expect(asks).toBe(2);
    expect(await inner.has(hash)).toBe(true);
  });
});

describe('the My characters save paths ask the guard first', () => {
  const source = readFileSync(new URL('../../src/packages/mychars/index.js', import.meta.url), 'utf8');

  it('never takes a picture out of the store itself', () => {
    // A raw delete in a save path would take bytes a comic or My cast still
    // shows; the guard is the only door to assets.delete().
    expect(source).not.toMatch(/assets\s*\.\s*delete\s*\(/);
  });

  it('goes through the guard instead', () => {
    expect(source).toMatch(/import \{[^}]*discardIfUnused[^}]*\} from '\.\.\/\.\.\/core\/castGuard\.js'/);
    const asks = source.split('\n').filter((line) => line.includes('discardIfUnused('));
    expect(asks.length).toBeGreaterThan(0);
    // And one of them is the failed save: the bytes it wrote are taken back.
    expect(source).toMatch(/if \(entry && fresh\) discardIfUnused\(/);
  });
});

describe('a retry asks the sweeps that are still waiting, as things are NOW', () => {
  /** A picture in the store, and the hash that names it. */
  async function picture(note) {
    const blob = new Blob([png({ note })], { type: 'image/png' });
    const inner = memoryAssets();
    await inner.put(blob, { width: 1, height: 1 });
    return { inner, hash: await hashBlob(blob) };
  }

  it('does not let a comic that stopped using a picture block a retry it never armed', async () => {
    const { inner, hash } = await picture('was shown, then not');
    setCastSource({ usedHashes: async () => new Set() });
    let shows = true;
    // A sweep of a comic that shows the picture. Nothing is owed for it, so
    // nothing about it may outlive the sweep.
    expect(await discardHashes(inner, [hash], { used: () => (shows ? new Set([hash]) : new Set()) })).toEqual([]);
    shows = false;
    // Later, a save holds the picture and a sweep is owed the one retry. What
    // the old sweep saw must not still be in the way of it.
    const mine = [];
    const release = claimHashes([hash]);
    expect(await discardHashes(inner, [hash], { onDeleted: (h) => mine.push(h) })).toEqual([]);
    release();
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    expect(await inner.has(hash)).toBe(false);
    expect(mine).toEqual([hash]);
  });

  it('lets go of a picture once the comic that used it stops, and tells the sweeps', async () => {
    const { inner, hash } = await picture('used, then let go');
    setCastSource({ usedHashes: async () => new Set() });
    let shows = true;
    const mine = [];
    const release = claimHashes([hash]);
    // Sweep A has only the claim in its way, and asks for the retry.
    expect(await discardHashes(inner, [hash], { onDeleted: (h) => mine.push(h) })).toEqual([]);
    // Sweep B is the same tab with another comic that uses the picture. Its
    // answer is asked again when the retry is about to delete, not remembered.
    expect(await discardHashes(inner, [hash], { used: () => (shows ? new Set([hash]) : new Set()) })).toEqual([]);
    shows = false;
    release();
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    expect(await inner.has(hash)).toBe(false);
    expect(mine).toEqual([hash]);
  });

  it('takes the open comic\'s sweep first and keeps the picture it shows', async () => {
    const { locks, stats } = fakeLocks();
    useLocks(locks);
    const { inner, hash } = await picture('queued ahead of the retry');
    setCastSource({ usedHashes: async () => new Set() });
    const release = claimHashes([hash]);
    expect(await discardHashes(inner, [hash])).toEqual([]);
    // Hold the lock, so the next two requests really do queue behind it.
    let letGo;
    const holding = withPicturesLock(() => new Promise((resolve) => { letGo = resolve; }));
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    // Sweep B is the same tab with the comic open: it asks for the lock first,
    // A's retry is scheduled second.
    const sweeping = discardHashes(inner, [hash], { holds: (other) => other === hash });
    release();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    letGo();
    expect(await sweeping).toEqual([]);
    expect(await holding).toBeUndefined();
    await new Promise((resolve) => { setTimeout(resolve, 25); });
    // B's live answer was asked inside A's retry, and it kept the bytes.
    expect(await inner.has(hash)).toBe(true);
    expect(stats.most).toBe(1);
  });
});

describe('a wake while a retry is still running', () => {
  async function picture(note) {
    const blob = new Blob([png({ note })], { type: 'image/png' });
    const inner = memoryAssets();
    await inner.put(blob, { width: 1, height: 1 });
    return { inner, hash: await hashBlob(blob) };
  }

  const tick = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });

  it('keeps the record an in-flight retry answers to, so an open comic keeps its picture', async () => {
    const { locks } = fakeLocks();
    useLocks(locks);
    const { inner, hash } = await picture('waiting on the lock');
    setCastSource({ usedHashes: async () => new Set() });
    // Sweep A has only a save's claim in its way, so it leaves a retry.
    const first = claimHashes([hash]);
    expect(await discardHashes(inner, [hash])).toEqual([]);
    // Sweep B is the same tab with a comic open that shows the picture. It
    // joins the retry that A left, with its own live question.
    let phase = 'before';
    const asked = [];
    const holds = (other) => { asked.push(phase); return other === hash; };
    expect(await discardHashes(inner, [hash], { holds })).toEqual([]);
    // Hold the lock, so the retry really does wait on it.
    let letGo;
    const holding = withPicturesLock(() => new Promise((resolve) => { letGo = resolve; }));
    await tick();
    first();
    await tick(10);
    expect(await inner.has(hash)).toBe(true);
    // A second save holds the bytes a moment and lets go with no grace, all
    // while the retry waits on the lock. Deleting the record here would drop
    // B's veto, and the retry would take a picture an open comic shows.
    const blink = claimHashes([hash]);
    blink();
    phase = 'retry';
    letGo();
    await tick(40);
    expect(await inner.has(hash)).toBe(true);
    expect(asked).toContain('retry');
    expect(await holding).toBeUndefined();
  });

  it('does not take a newer record for the same hash with it when the old retry finishes', async () => {
    useLocks(undefined);
    const { inner, hash } = await picture('a newer record');
    setCastSource({ usedHashes: async () => new Set() });
    let letGo;
    const gate = new Promise((resolve) => { letGo = resolve; });
    let reads = 0;
    const used = () => {
      reads += 1;
      // The sweep's own answer is ready; the retry it arms waits here, which
      // leaves the moment open in which a newer sweep can take the record.
      return reads === 1 ? new Set() : gate;
    };
    const first = claimHashes([hash]);
    expect(await discardHashes(inner, [hash], { used })).toEqual([]);
    first();
    await tick(10);
    // A save claims the bytes and lets go while the retry waits on its answer.
    const blink = claimHashes([hash]);
    blink();
    // A newer sweep skips the hash for its own claim, and is owed its drop.
    const told = [];
    const mine = claimHashes([hash]);
    expect(await discardHashes(inner, [hash], { onDeleted: (h) => told.push(h) })).toEqual([]);
    mine();
    letGo(new Set());
    await tick(50);
    expect(await inner.has(hash)).toBe(false);
    expect(told).toEqual([hash]);
  });
});

describe('two retries running for one hash', () => {
  const tick = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });

  /** A promise a test lets go of when the retry it holds should go on. */
  function gate() {
    let open;
    const promise = new Promise((resolve) => { open = resolve; });
    return { promise, open };
  }

  /**
   * The sequence the three timing regimes below share:
   *   save1 claims h; sweep1 skips it (its used() is gated, so the retry it
   *   arms waits there); sweep2 is the same tab with an open comic showing h;
   *   save1 releases -> retry 1 runs and blocks; save2 claims h; sweep3 skips
   *   it (a second retry is armed); save2 releases -> retry 2 runs and blocks;
   *   retry 1 is let go first, then retry 2.
   *
   * Retry 1 finishing must not take the record retry 2 still answers to: the
   * record is where sweep2's live "an open comic shows this" lives, and with it
   * gone retry 2 would delete a picture the child is looking at.
   *
   * `queued` is the same sequence with a lock that hand-outs one retry at a
   * time: the test holds the lock, so sweep 3 queues ahead of retry 1 and retry
   * 1 is already in flight (waiting for the lock) when the second retry is
   * armed. That is the order a real browser sees when the tab is busy.
   */
  async function overlappingRetries({ locks = undefined, slowHas = false, queued = false, note }) {
    useLocks(locks);
    const blob = new Blob([png({ note })], { type: 'image/png' });
    const stored = memoryAssets();
    await stored.put(blob, { width: 1, height: 1 });
    const hash = await hashBlob(blob);
    // A store that takes its time answering has() leaves the two retries
    // further apart, which is where a count matters and a flag does not.
    const inner = slowHas
      ? { ...stored, async has(h) { await tick(2); return stored.has(h); } }
      : stored;
    setCastSource({ usedHashes: async () => new Set() });

    const firstGate = gate();
    let firstAsks = 0;
    const usedFirst = () => {
      firstAsks += 1;
      return firstAsks === 1 ? new Set() : firstGate.promise;
    };
    const save1 = claimHashes([hash]);
    // Sweep 1 has only the save's claim in its way, so it leaves a retry, whose
    // own used() is the gate.
    expect(await discardHashes(inner, [hash], { used: usedFirst })).toEqual([]);
    // Sweep 2 is the same tab with a comic open that shows the picture: its
    // live answer is the veto that has to outlast every retry.
    expect(await discardHashes(inner, [hash], { holds: (other) => other === hash })).toEqual([]);

    // With a lock that queues, hold it, so the order is sweep 3, retry 1, then
    // the retry sweep 3 arms.
    let letGo = null;
    let holding = null;
    if (queued) {
      holding = withPicturesLock(() => new Promise((resolve) => { letGo = resolve; }));
      await tick();
    }

    save1();
    const secondGate = gate();
    let secondAsks = 0;
    const usedSecond = () => {
      secondAsks += 1;
      return secondAsks === 1 ? new Set() : secondGate.promise;
    };
    const save2 = claimHashes([hash]);
    // Without a queueing lock, let retry 1 start and block on its gate first.
    if (!queued) await tick(10);
    // Sweep 3 skips the hash for the second claim, and is owed a retry of its
    // own: the record now has two retries to run on it.
    const sweeping = discardHashes(inner, [hash], { used: usedSecond });
    if (queued) {
      // Retry 1's timer has fired: it is in flight, queued behind sweep 3.
      await tick(5);
      letGo();
    }
    expect(await sweeping).toEqual([]);
    save2();
    await tick(10);

    // Retry 1 goes on first: it asks again, finds nothing claimed, and keeps
    // the bytes because the open comic's sweep still says it shows them.
    firstGate.open(new Set());
    await tick(40);
    expect(await inner.has(hash)).toBe(true);

    // Retry 2 is still running and must hear the same answer.
    secondGate.open(new Set());
    await tick(60);
    expect(await inner.has(hash)).toBe(true);
    if (holding) expect(await holding).toBeUndefined();

    // And no record outlived the retries: with nothing holding the hash now, a
    // plain sweep really takes the bytes (a leaked record's stale veto would
    // keep them for ever).
    expect(await discardHashes(inner, [hash])).toEqual([hash]);
    expect(await inner.has(hash)).toBe(false);
  }

  it('keeps the picture an open comic shows when no lock is taken', async () => {
    await overlappingRetries({ note: 'two retries, no lock' });
  });

  it('keeps it when a lock queues the retries', async () => {
    await overlappingRetries({ locks: fakeLocks().locks, queued: true, note: 'two retries, queued' });
  });

  it('keeps it when the store is slow to answer', async () => {
    await overlappingRetries({ slowHas: true, note: 'two retries, a slow store' });
  });
});

describe('one used() read a run', () => {
  it('asks used() once for a sweep of many hashes, and each new run reads again', async () => {
    useLocks(undefined);
    const inner = memoryAssets();
    const hashes = [];
    for (let i = 0; i < 3; i += 1) {
      const blob = new Blob([png({ note: `used-once-${i}` })], { type: 'image/png' });
      await inner.put(blob, { width: 1, height: 1 });
      hashes.push(await hashBlob(blob));
    }
    setCastSource({ usedHashes: async () => new Set() });
    let reads = 0;
    const onlyUsed = () => { reads += 1; return new Set(); };
    // A first sweep skips all three because a save holds them, and leaves one
    // live question per hash, all asked through the same used().
    const releases = hashes.map((hash) => claimHashes([hash]));
    expect(await discardHashes(inner, hashes, { used: onlyUsed })).toEqual([]);
    const before = reads;
    releases.forEach((release) => release());
    // The next sweep asks every one of those questions; used() answers once.
    expect(await discardHashes(inner, hashes, { used: onlyUsed })).toEqual(hashes);
    expect(reads - before).toBe(1);
  });
});

describe('a drop that throws', () => {
  it('does not stop the other sweeps from hearing the bytes are gone', async () => {
    const blob = new Blob([png({ note: 'one drop falls over' })], { type: 'image/png' });
    const inner = memoryAssets();
    await inner.put(blob, { width: 1, height: 1 });
    const hash = await hashBlob(blob);
    setCastSource({ usedHashes: async () => new Set() });
    const release = claimHashes([hash]);
    const told = [];
    // Two sweeps skip the same hash while the save holds it. The first drop
    // throws; the second must still be told when the one retry takes it.
    expect(await discardHashes(inner, [hash], {
      onDeleted: () => { throw new Error('this drop fell over'); },
    })).toEqual([]);
    expect(await discardHashes(inner, [hash], { onDeleted: (h) => told.push(h) })).toEqual([]);
    release();
    await new Promise((resolve) => { setTimeout(resolve, 40); });
    expect(await inner.has(hash)).toBe(false);
    expect(told).toEqual([hash]);
  });
});

describe('what a skipped sweep is told', () => {
  it('is only TOLD about a hash a save is holding, never about one a comic shows', async () => {
    const blob = new Blob([png({ note: 'told or not' })], { type: 'image/png' });
    const inner = memoryAssets();
    await inner.put(blob, { width: 1, height: 1 });
    const hash = await hashBlob(blob);
    setCastSource({ usedHashes: async () => new Set() });
    const skipped = [];
    // A picture an open comic shows is not coming back to a sweep later: saying
    // "skipped, for now" about it would be a promise nothing keeps.
    expect(await discardHashes(inner, [hash], {
      holds: (other) => other === hash, onSkipped: (h) => skipped.push(h),
    })).toEqual([]);
    expect(skipped).toEqual([]);
    // A claim is different: the bytes are being kept for a moment, and the
    // retry really will hear the answer.
    const release = claimHashes([hash]);
    expect(await discardHashes(inner, [hash], { onSkipped: (h) => skipped.push(h) })).toEqual([]);
    expect(skipped).toEqual([hash]);
    release();
  });
});
