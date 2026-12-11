/**
 * Fix round, PR 59/60 (I1, Sol): the pending request was consumed even when the
 * outer paste rolled back after the scene had gone in. It is now given back
 * when the paste's transaction rolls back, and an ordinary undo / redo still
 * keeps the words as the scene command's own. Real CommandStack, real pending
 * memory, no mocks.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CommandStack } from '../../src/core/commands.js';
import { recount } from '../../src/core/sizeBudget.js';
import { clearPending, notePending, takePending } from '../../src/packages/aipicture/continuity/pending.js';
import { backgroundSceneCommands, runSceneCommands } from '../../src/packages/images/sceneRecord.js';

const H = 'a'.repeat(63) + '1';
const WORDS = 'a castle on a hill at night, sunset, far away';

function comicWith(hash) {
  const comic = {
    id: 'c1',
    updatedAt: '2026-12-11T00:00:00.000Z',
    pages: [{ id: 'p1', objects: [] }],
    assets: { [hash]: { hash, mime: 'image/png', width: 4, height: 4 } },
  };
  recount(comic);
  return comic;
}

function copied() {
  notePending({ comicId: 'c1', words: WORDS, mode: 'scene', choice: 'moment', continued: true, camera: 'far', at: 10 });
}

describe('the words survive a paste that rolls back after its scene', () => {
  let warn;
  beforeEach(() => {
    clearPending();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    clearPending();
  });

  it('gives the pending request back when a later step of the paste throws', () => {
    copied();
    const comic = comicWith(H);
    const stack = new CommandStack();
    const commands = backgroundSceneCommands(comic, H, { mime: 'image/png', now: 11 });
    expect(() => stack.transaction('paste picture', () => {
      runSceneCommands(stack, commands);
      throw new Error('the object was refused');
    })).toThrow('the object was refused');
    expect(comic.assets[H].scene).toBeUndefined();
    expect(stack.done).toHaveLength(0);
    // The next background still gets the words.
    const back = takePending('c1', 12);
    expect(back).not.toBeNull();
    expect(back.words).toBe(WORDS);
  });

  it('gives it back for every background of a rolled back press, once', () => {
    copied();
    const comic = comicWith(H);
    const stack = new CommandStack();
    const commands = backgroundSceneCommands(comic, H, { mime: 'image/png', now: 11 });
    try {
      stack.transaction('paste picture', () => {
        runSceneCommands(stack, commands);
        throw new Error('no');
      });
    } catch { /* expected */ }
    expect(takePending('c1', 12)).not.toBeNull();
    expect(takePending('c1', 12)).toBeNull();
  });

  it('keeps the words as the command\'s own when the paste commits, through undo and redo', () => {
    copied();
    const comic = comicWith(H);
    const stack = new CommandStack();
    const commands = backgroundSceneCommands(comic, H, { mime: 'image/png', now: 11 });
    stack.transaction('paste picture', () => runSceneCommands(stack, commands));
    const scene = comic.assets[H].scene;
    expect(scene.words).toBe(WORDS);
    expect(takePending('c1', 12)).toBeNull(); // claimed by the committed paste

    stack.undo();
    expect(comic.assets[H].scene).toBeUndefined();
    expect(takePending('c1', 12)).toBeNull(); // an ordinary undo does not hand them back
    stack.redo();
    expect(comic.assets[H].scene).toEqual(scene);
    expect(takePending('c1', 12)).toBeNull();
  });
});
