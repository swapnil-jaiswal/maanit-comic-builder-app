/**
 * Review fixes for pull request 26, group A.
 *
 * The frame swap now carries the actors with it, moving a frame no longer
 * reorders a key list another command saved, the MAX_ERRORS early-out reaches
 * the shared object check, and an actor's object is checked by the same common
 * fields a page object gets. Each test here fails on the code as it was.
 */
import { describe, it, expect } from 'vitest';
import {
  MAX_ERRORS, createComic, createObject, validateComic,
} from '../../src/format/comic.js';
import { toPlaybook } from '../../src/format/flipbook.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject } from '../../src/core/edits.js';
import { recount } from '../../src/core/sizeBudget.js';
import {
  addActor, deleteFrame, moveFrame, replaceFrames,
} from '../../src/packages/flipbook/edits.js';
import { bouncingBall, waveLesson } from '../../src/packages/flipbook/starter.js';

const LINE = { color: '#000000', width: 4, points: [10, 10, 500, 400] };

/** One actor key on one frame, complete, at (500, 400). */
function key(frame) {
  return { frame, x: 500, y: 400, scale: 1, rot: 0, flipX: false };
}

/** A sticker actor with a key on each frame id given. */
function actor(id, frameIds, objChanges = {}) {
  return {
    id,
    ease: 'even',
    obj: createObject('sticker', { w: 200, h: 200, assetRef: 'stickers/star', ...objChanges }),
    keys: frameIds.map((f) => key(f)),
  };
}

/** A comic with one flipbook of the given frame ids, and its own command stack. */
function setup(frameIds = ['f1', 'f2', 'f3']) {
  const comic = createComic('Flip');
  const fb = createObject('flipbook', {
    x: 100,
    y: 100,
    w: 400,
    h: 300,
    frames: frameIds.map((id) => ({ id, hold: 1, strokes: [LINE] })),
  });
  const stack = new CommandStack({ limit: 100 });
  stack.execute(addObject(comic, comic.pages[0].id, fb));
  recount(comic);
  stack.clear();
  return {
    comic,
    stack,
    pageId: comic.pages[0].id,
    objectId: fb.id,
    book: () => comic.pages[0].objects[0],
    ids: () => comic.pages[0].objects[0].frames.map((f) => f.id),
    keys: () => (comic.pages[0].objects[0].actors || []).map((a) => a.keys.map((k) => k.frame)),
  };
}

describe('replaceFrames carries the actors over to the new frames (A1)', () => {
  it('drops the keys on frames the wave lesson took away, and the comic still opens', () => {
    const t = setup(['f1', 'f2', 'f3', 'f4', 'f5']);
    t.book().actors = [actor('actor_a1', ['f1', 'f2', 'f3', 'f4', 'f5'])];
    recount(t.comic);
    t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, waveLesson()));
    // The wave lesson has f1, f2 and f3, so the keys on f4 and f5 go with them.
    expect(t.ids()).toEqual(['f1', 'f2', 'f3']);
    expect(t.keys()).toEqual([['f1', 'f2', 'f3']]);
    expect(validateComic(t.comic)).toEqual({ ok: true, errors: [] });
  });

  it('drops an actor left with no frames at all, and one Undo puts it back exactly', () => {
    const t = setup(['f1', 'f2', 'f3', 'f4', 'f5']);
    t.book().actors = [actor('actor_a1', ['f4', 'f5']), actor('actor_b2', ['f1'])];
    recount(t.comic);
    const actorsBefore = JSON.stringify(t.book().actors);
    const framesBefore = JSON.stringify(t.book().frames);
    t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, waveLesson()));
    expect(t.book().actors.map((a) => a.id)).toEqual(['actor_b2']);
    expect(validateComic(t.comic).ok).toBe(true);
    t.stack.undo();
    expect(JSON.stringify(t.book().frames)).toBe(framesBefore);
    expect(JSON.stringify(t.book().actors)).toBe(actorsBefore);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('drops the actors field when no actor is left, as a flipbook with no actors stores it', () => {
    const t = setup(['f1', 'f2', 'f3', 'f4']);
    t.book().actors = [actor('actor_a1', ['f4'])];
    recount(t.comic);
    t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, waveLesson()));
    expect('actors' in t.book()).toBe(false);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('puts the keys in the new film order when the frames change places', () => {
    const t = setup(['f1', 'f2']);
    t.book().actors = [actor('actor_a1', ['f1', 'f2'])];
    recount(t.comic);
    const swapped = t.book().frames.slice().reverse();
    t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, swapped));
    expect(t.ids()).toEqual(['f2', 'f1']);
    expect(t.keys()).toEqual([['f2', 'f1']]);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('refuses frames that would not open, and changes nothing', () => {
    const t = setup(['f1', 'f2', 'f3']);
    const before = JSON.stringify(t.comic);
    const twiceOneId = [{ id: 'f1', hold: 1, strokes: [] }, { id: 'f1', hold: 1, strokes: [] }];
    expect(() => t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, twiceOneId)))
      .toThrow();
    expect(JSON.stringify(t.comic)).toBe(before);
    expect(t.stack.canUndo).toBe(false);
  });

  it('still puts the bouncing ball in as one undo step when there are no actors', () => {
    const t = setup();
    t.stack.execute(replaceFrames(t.comic, t.pageId, t.objectId, bouncingBall()));
    expect(t.ids()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
    t.stack.undo();
    expect(t.ids()).toEqual(['f1', 'f2', 'f3']);
  });
});

describe('moving a frame leaves the keys another command saved alone (A2)', () => {
  it('sorts a copy of an actor’s keys, never the saved list deleteFrame kept', () => {
    // The actor has no key on f2, so deleting f2 keeps the very actor object
    // that deleteFrame saves for its Undo — and the key array it holds.
    const t = setup(['f1', 'f2', 'f3', 'f4']);
    t.book().actors = [actor('actor_a1', ['f3', 'f4'])];
    recount(t.comic);
    t.stack.execute(deleteFrame(t.comic, t.pageId, t.objectId, 'f2'));
    const saved = t.book().actors[0].keys;
    const savedOrder = saved.map((k) => k.frame);
    t.stack.execute(moveFrame(t.comic, t.pageId, t.objectId, 'f4', -1));
    expect(t.keys()).toEqual([['f4', 'f3']]); // the live list follows the frames
    expect(saved.map((k) => k.frame)).toEqual(savedOrder); // the saved one did not move
    expect(validateComic(t.comic).ok).toBe(true);
  });
});

describe('the shared object check stops at MAX_ERRORS (A3)', () => {
  it('does not walk a drawing’s strokes once the error list is full', () => {
    const comic = createComic('Broken');
    let reads = 0;
    const counted = () => ({
      width: 4,
      points: [0, 0, 10, 10],
      get color() {
        reads += 1;
        return '#000000';
      },
    });
    // Twenty strokes that are not objects fill the error list exactly, then
    // three good strokes follow; nothing should read those.
    const strokes = new Array(MAX_ERRORS).fill(null).concat([counted(), counted(), counted()]);
    comic.pages[0].objects.push(createObject('drawing', { x: 10, y: 10, w: 100, h: 100, strokes }));
    const result = validateComic(comic);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(MAX_ERRORS);
    expect(reads).toBe(0);
  });
});

describe('an actor’s object gets a page object’s common-field checks (A4)', () => {
  const bookWith = (actorObject) => {
    const comic = createComic('Turned');
    comic.pages[0].objects.push(createObject('flipbook', {
      x: 100,
      y: 100,
      w: 400,
      h: 300,
      frames: [{ id: 'f1', hold: 1, strokes: [] }],
      actors: [actorObject],
    }));
    return comic;
  };

  it('refuses an actor object whose rotation is not a number, as it would a page object', () => {
    const comic = bookWith(actor('actor_a1', ['f1'], { rotation: 'sideways' }));
    expect(validateComic(comic).errors)
      .toContain('pages[0].objects[0].actors[0].obj.rotation: must be a number');
  });

  it('refuses an actor object with no lock flag, as it would a page object', () => {
    const noLock = actor('actor_a1', ['f1']);
    delete noLock.obj.locked;
    expect(validateComic(bookWith(noLock)).errors)
      .toContain('pages[0].objects[0].actors[0].obj.locked: must be true or false');
  });

  it('wants an actor object’s panel to be a panel on its page', () => {
    const comic = bookWith(actor('actor_a1', ['f1'], { panelId: 'pn_nowhere' }));
    expect(validateComic(comic).errors)
      .toContain('pages[0].objects[0].actors[0].obj.panelId: must be null or a panel on this page');
  });

  it('refuses to add such an actor in the studio, and says which field is wrong', () => {
    const t = setup();
    expect(() => t.stack.execute(addActor(t.comic, t.pageId, t.objectId, actor('actor_a1', ['f1'], { flipX: 'yes' }))))
      .toThrow(/cannot go in this flipbook \(flipbook\.actors\[0\]\.obj\.flipX: must be true or false\)/);
  });
});

describe('a flipbook with no pingpong plays forwards only, looping (A5)', () => {
  it('reads an absent pingpong as false and keeps the loop on', () => {
    const book = createObject('flipbook', {
      x: 100,
      y: 100,
      w: 400,
      h: 300,
      frames: [{ id: 'f1', hold: 1, strokes: [] }, { id: 'f2', hold: 1, strokes: [] }],
    });
    const play = toPlaybook(book);
    expect(play.pingpong).toBe(false);
    expect(play.loop).toBe(true);
  });
});
