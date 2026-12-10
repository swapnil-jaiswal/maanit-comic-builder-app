/**
 * The two things the pose-sheet step decides before a child presses Save
 * (fix round on PR 53, piece B2):
 *
 * - B2-1: pasting a SECOND sheet over the first lost the poses of the new one.
 *   ChatGPT draws a pose the same way twice often enough that the new sheet's
 *   cells hold the FIRST sheet's hashes; letting "the previous sheet's
 *   pictures" go took those bytes out of the store while the new sheet was
 *   showing them, and saving it then saved four poses with no picture. These
 *   tests run that decision against the REAL AssetStore.
 * - B2-4: a pose that will not be added (the name is taken, or MAX_POSES is
 *   reached) has to be said in one line, not left to be guessed from the
 *   number on the button.
 */
import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { AssetStore, openDatabase } from '../../src/core/assets.js';
import { discardIfUnused } from '../../src/core/castGuard.js';
import { createComic, MAX_POSES } from '../../src/format/comic.js';
import { hashesToDiscard, leftOutLine } from '../../src/packages/mychars/poseSheetStep.js';
import { png } from '../cast/helpers.js';

/** A real picture store over a database of its own. */
async function freshStore() {
  return new AssetStore(await openDatabase(new IDBFactory()));
}

/** One picture in the store, the way the step writes a cell. */
async function put(assets, note) {
  return assets.put(new Blob([png({ note })], { type: 'image/png' }), { width: 1, height: 1 });
}

describe('a second sheet pasted over the first (B2-1)', () => {
  it('lets go of the previous sheet\'s pictures, except the ones the new one shows', async () => {
    const assets = await freshStore();
    const comic = createComic();
    const firstSheet = [];
    for (const note of ['sheet-one-standing', 'sheet-one-cheer', 'sheet-one-sit', 'sheet-one-wave']) {
      firstSheet.push(await put(assets, note));
    }
    const stored = firstSheet.map((entry) => entry.hash);
    // The second sheet: two poses drawn byte for byte the same as the first
    // sheet's (so its cells carry those hashes) and two new ones.
    const next = [{ entry: firstSheet[0] }, { entry: firstSheet[2] }];
    for (const note of ['sheet-two-run', 'sheet-two-jump']) next.push({ entry: await put(assets, note) });

    const drop = hashesToDiscard(stored, next);
    // Only the two the new sheet does not use, never all four.
    expect(drop).toEqual([firstSheet[1].hash, firstSheet[3].hash]);

    for (const hash of drop) await discardIfUnused(assets, hash, comic);

    // The pictures the new sheet shows are still there: a pose saved from it
    // lands with its picture.
    expect(await assets.has(firstSheet[0].hash)).toBe(true);
    expect(await assets.has(firstSheet[2].hash)).toBe(true);
    // The ones nothing shows any more are gone.
    expect(await assets.has(firstSheet[1].hash)).toBe(false);
    expect(await assets.has(firstSheet[3].hash)).toBe(false);
    // And the new sheet's own pictures are untouched.
    for (const cell of next.slice(2)) expect(await assets.has(cell.entry.hash)).toBe(true);
  });

  it('discards every picture of a sheet the new one does not share, and copes with none', async () => {
    const old = ['a', 'b', 'c', 'd'];
    expect(hashesToDiscard(old, [])).toEqual(old);
    expect(hashesToDiscard([], [{ entry: { hash: 'a' } }])).toEqual([]);
    expect(hashesToDiscard(old, [{ entry: { hash: 'a' } }, { entry: { hash: 'e' } }])).toEqual(['b', 'c', 'd']);
    // A cell switched off still shows its picture: its hash is in `next`, so
    // the bytes stay while the sheet is on screen.
    expect(hashesToDiscard(old, [{ entry: { hash: 'a' }, on: false }])).toEqual(['b', 'c', 'd']);
    // A blank cell has no entry at all.
    expect(hashesToDiscard(['a'], [{}])).toEqual(['a']);
  });

  it('says nothing when every picture of the old sheet is still used', () => {
    expect(hashesToDiscard(['a', 'b'], [{ entry: { hash: 'a' } }, { entry: { hash: 'b' } }])).toEqual([]);
  });
});

describe('poses that will not be added (B2-4)', () => {
  const taken = (...names) => new Set(names);
  const sheet = (...names) => names.map((name) => ({ name, on: true }));

  it('says how much room is left when the sheet has more poses than fit', () => {
    expect(leftOutLine(sheet('standing', 'cheer', 'sit', 'wave'), { taken: taken(), room: 2 }))
      .toBe(`Only 2 more poses fit (${MAX_POSES} is the most).`);
    expect(leftOutLine(sheet('standing', 'cheer'), { taken: taken(), room: 1 }))
      .toBe(`Only 1 more pose fits (${MAX_POSES} is the most).`);
    expect(leftOutLine(sheet('standing'), { taken: taken(), room: 0 }))
      .toBe(`No more poses fit (${MAX_POSES} is the most).`);
  });

  it('names a pose the character already has, in the plan\'s words', () => {
    expect(leftOutLine(sheet('standing', 'cheer'), { taken: taken('standing'), room: 5 }))
      .toBe('Standing is already a pose — left out.');
  });

  it('both reasons come as ONE line', () => {
    const line = leftOutLine(sheet('standing', 'cheer', 'sit', 'wave'), { taken: taken('standing'), room: 1 });
    expect(line).toBe(`Only 1 more pose fits (${MAX_POSES} is the most). Standing is already a pose — left out.`);
    expect(line.split('\n')).toHaveLength(1);
  });

  it('says nothing when every switched-on pose fits, and ignores switched-off cells', () => {
    expect(leftOutLine(sheet('standing', 'cheer'), { taken: taken(), room: 4 })).toBe('');
    // A cell switched off is not "left out": the child turned it down.
    expect(leftOutLine([{ name: 'standing', on: false }], { taken: taken('standing'), room: 0 })).toBe('');
    // A name with no case does not count twice.
    expect(leftOutLine(sheet('Standing '), { taken: taken('standing'), room: 4 }))
      .toBe('Standing is already a pose — left out.');
    expect(leftOutLine([], { taken: taken(), room: 0 })).toBe('');
  });
});
