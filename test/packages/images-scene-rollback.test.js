/**
 * Fix round, PR 58 (FY1), with the real command stack, the real size budget and
 * the real pending memory — no mocks:
 *
 * - ALL THREE reviews' blocker: a scene command that throws inside 'paste
 *   picture' used to undo the whole group, so the picture was lost because of
 *   its scene (guardGrowth at the 8,000,000-byte ceiling / ComicFullError).
 *   runSceneCommands() runs each scene in its own nested step: the picture
 *   stays, the undo history keeps ONE step for the picture, and the reason it
 *   was refused is only warned about.
 * - DeepSeek's should-fix: takePending() ran before the picture was in, so a
 *   refused paste ate the child's words. The words are now claimed in the
 *   command's do() and given back when the scene is refused.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CommandStack } from '../../src/core/commands.js';
import { ComicFullError, chargeGrowth, comicBytes, recount } from '../../src/core/sizeBudget.js';
import { FLIP_LIMITS } from '../../src/format/flipbook.js';
import { clearPending, notePending, takePending } from '../../src/packages/aipicture/continuity/pending.js';
import { backgroundSceneCommands, runSceneCommands } from '../../src/packages/images/sceneRecord.js';

const H = 'a'.repeat(63) + '1';
const OTHER = 'b'.repeat(63) + '2';
const WORDS = 'a castle on a hill at night, sunset, far away';

/** A comic with one picture already stored, as addAssetCommand leaves it. */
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

/** The one command a paste runs before its scene commands: the picture. */
function addPicture(comic, hash, state) {
  return {
    label: 'add picture',
    do() { comic.assets[hash] = { hash, mime: 'image/png', width: 4, height: 4 }; state.in = true; },
    undo() { delete comic.assets[hash]; state.in = false; },
  };
}

/** Fill the comic's byte budget to the ceiling, so any growth is refused. */
function fillToTheCeiling(comic) {
  chargeGrowth(comic, FLIP_LIMITS.maxComicBytes - comicBytes(comic));
}

describe('a scene never loses the picture', () => {
  let warn;
  beforeEach(() => {
    clearPending();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    clearPending();
  });

  it('still keeps the picture, in one undo step, when the scene is refused', () => {
    const comic = { id: 'c1', updatedAt: '', pages: [{ id: 'p1', objects: [] }], assets: {} };
    recount(comic);
    const state = { in: false };
    const commands = backgroundSceneCommands(comic, H, { mime: 'image/png', now: 0 });
    const stack = new CommandStack();
    // The asset is added inside the same step, then the budget is full: that is
    // the order a real paste has (addAssetCommand charges the picture first).
    fillToTheCeiling(comic);
    expect(() => stack.transaction('paste picture', () => {
      stack.execute(addPicture(comic, H, state));
      runSceneCommands(stack, commands);
    })).not.toThrow();
    expect(state.in).toBe(true);
    expect(comic.assets[H].scene).toBeUndefined();
    expect(stack.done).toHaveLength(1); // one Ctrl+Z, as the plan asks
    expect(stack.done[0].label).toBe('paste picture');
    expect(warn).toHaveBeenCalled();
    stack.undo();
    expect(comic.assets[H]).toBeUndefined();
  });

  it('keeps the scene and the picture in the same step when the scene fits', () => {
    const comic = comicWith(H);
    const commands = backgroundSceneCommands(comic, H, { mime: 'image/png', now: 0 });
    const stack = new CommandStack();
    stack.transaction('paste picture', () => runSceneCommands(stack, commands));
    expect(comic.assets[H].scene.at).toBe(new Date(0).toISOString());
    expect(stack.done).toHaveLength(1);
    // One Ctrl+Z takes the scene away with the picture it belongs to, exactly.
    stack.undo();
    expect(comic.assets[H].scene).toBeUndefined();
  });

  it('is still best-effort when the scene is asked for an asset that is not there', () => {
    const comic = comicWith(H);
    const commands = backgroundSceneCommands(comic, OTHER, { mime: 'image/png', now: 0 });
    const stack = new CommandStack();
    let after = false;
    stack.transaction('paste picture', () => {
      runSceneCommands(stack, commands);
      after = true;
    });
    expect(after).toBe(true);
    expect(comic.assets[OTHER]).toBeUndefined();
    expect(warn).toHaveBeenCalledWith('The scene was not remembered:', expect.any(Error));
  });

  it('does not record the scene as a step of its own outside a paste', () => {
    const comic = comicWith(H);
    const stack = new CommandStack();
    const kept = runSceneCommands(stack, backgroundSceneCommands(comic, H, { mime: 'image/png', now: 0 }));
    expect(kept).toBe(1);
    expect(stack.done).toHaveLength(1);
    expect(stack.done[0].label).toBe('remember scene');
  });
});

describe("a failed scene gives the child's words back", () => {
  let warn;
  beforeEach(() => {
    clearPending();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    clearPending();
  });

  it('keeps the pending request until the picture is really in', () => {
    notePending({ comicId: 'c1', words: WORDS, mode: 'scene', choice: 'moment', continued: true, camera: 'far', at: 10 });
    const comic = comicWith(H);
    // Building the commands is not the paste: nothing is claimed yet.
    const commands = backgroundSceneCommands(comic, H, { mime: 'image/png', now: 11 });
    expect(takePending('c1', 12)).not.toBeNull(); // still there for the next try
    // …and it is claimed when the scene really runs.
    clearPending();
    notePending({ comicId: 'c1', words: WORDS, mode: 'scene', choice: 'moment', continued: true, camera: 'far', at: 10 });
    const stack = new CommandStack();
    stack.transaction('paste picture', () => runSceneCommands(stack, commands));
    expect(comic.assets[H].scene.words).toBe(WORDS);
    expect(takePending('c1', 12)).toBeNull(); // taken once, as the plan says
  });

  it('puts the words back when the scene is refused at the ceiling', () => {
    notePending({ comicId: 'c1', words: WORDS, mode: 'scene', choice: 'moment', continued: true, camera: 'far', at: 10 });
    const comic = comicWith(H);
    fillToTheCeiling(comic);
    const commands = backgroundSceneCommands(comic, H, { mime: 'image/png', now: 11 });
    const stack = new CommandStack();
    stack.transaction('paste picture', () => {
      runSceneCommands(stack, commands);
    });
    expect(comic.assets[H].scene).toBeUndefined();
    const back = takePending('c1', 12);
    expect(back).not.toBeNull();
    expect(back.words).toBe(WORDS);
    expect(warn).toHaveBeenCalled();
  });

  it('reuses the words on a redo instead of asking the tab again', () => {
    notePending({ comicId: 'c1', words: WORDS, mode: 'scene', choice: 'moment', continued: true, camera: 'far', at: 10 });
    const comic = comicWith(H);
    const commands = backgroundSceneCommands(comic, H, { mime: 'image/png', now: 11 });
    const stack = new CommandStack();
    stack.transaction('paste picture', () => runSceneCommands(stack, commands));
    const first = { ...comic.assets[H].scene };
    stack.undo();
    expect(comic.assets[H].scene).toBeUndefined();
    stack.redo();
    expect(comic.assets[H].scene).toEqual(first);
    expect(comic.assets[H].scene.words).toBe(WORDS);
  });

  it('never throws a ComicFullError at the paste', () => {
    notePending({ comicId: 'c1', words: WORDS, mode: 'scene', choice: 'moment', continued: true, camera: 'far', at: 10 });
    const comic = comicWith(H);
    fillToTheCeiling(comic);
    const stack = new CommandStack();
    const commands = backgroundSceneCommands(comic, H, { mime: 'image/png', now: 11 });
    let thrown = null;
    try {
      stack.transaction('paste picture', () => runSceneCommands(stack, commands));
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeNull();
    expect(warn.mock.calls.some((call) => call[1] instanceof ComicFullError)).toBe(true);
  });
});
