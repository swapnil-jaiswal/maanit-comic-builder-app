// @vitest-environment jsdom
/* global document, HTMLCanvasElement -- provided by the jsdom environment */
import { describe, it, expect, beforeEach } from 'vitest';
import { createComic, createObject, validateComic } from '../../src/format/comic.js';
import { FLIP_LIMITS, STAGE } from '../../src/format/flipbook.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject } from '../../src/core/edits.js';
import { recount } from '../../src/core/sizeBudget.js';
import { createStrip } from '../../src/packages/flipbook/strip.js';
import { createActorBar } from '../../src/packages/flipbook/actorBar.js';
import { bouncingBall, waveLesson, waveOffer } from '../../src/packages/flipbook/starter.js';

/** jsdom has no 2D canvas; the strip and the bar draw nothing when they get no context. */
beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
  document.body.textContent = '';
});

const LINE = { color: '#000000', width: 6, points: [10, 10, 500, 400] };
/** The same line at the far corner of the stage: a stroke Fill in between can blend. */
const LINE2 = { color: '#000000', width: 6, points: [510, 410, 990, 740] };

/**
 * A real comic with one flipbook on its first page, a real command stack, and
 * the studio's little api on top of it, so a button press goes all the way
 * through edits.js exactly as it does in the studio. By default the flipbook
 * has two frames with one matching stroke each, ready to be filled in between.
 * @param {{ frames?: object[] }} [options]
 */
function studio(options = {}) {
  const comic = createComic('Strip tools');
  const book = createObject('flipbook', { w: 400, h: 300, x: 100, y: 100 });
  book.frames = options.frames || [
    { id: 'f1', hold: 1, strokes: [LINE] },
    { id: 'f2', hold: 1, strokes: [LINE2] },
  ];
  const stack = new CommandStack({ limit: 1000 });
  stack.execute(addObject(comic, comic.pages[0].id, book));
  recount(comic);
  stack.clear();
  const pageId = comic.pages[0].id;
  const objectId = book.id;
  const state = { index: 0, said: [] };
  const object = () => comic.pages[0].objects[0];
  const api = {
    editor: { comic, stack },
    pageId,
    objectId,
    getObject: object,
    getFrames: () => object().frames,
    getIndex: () => state.index,
    getFrame: () => object().frames[state.index] || null,
    say: (text) => state.said.push(text),
    run(command) {
      try {
        stack.execute(command);
        stack.sealLast();
        return true;
      } catch (e) {
        state.said.push(e && e.message ? e.message : 'That did not work.');
        return false;
      }
    },
    openFrame(index) { state.index = index; },
    openFrameById(id) {
      const at = object().frames.findIndex((frame) => frame.id === id);
      if (at >= 0) state.index = at;
    },
    play() {},
    stop() {},
    isPlaying: () => false,
  };
  return { comic, book, stack, pageId, objectId, state, api, object };
}

function buttonsOf(host) {
  return [...host.querySelectorAll('.flipbook-frameactions button')];
}

describe('Copy and change is the big default for the next frame', () => {
  it('copies the open frame, opens the copy and keeps the drawing', () => {
    const t = studio();
    const host = document.createElement('div');
    document.body.append(host);
    createStrip({ host, api: t.api });
    const copy = buttonsOf(host).find((b) => b.textContent.includes('Copy and change'));
    expect(copy).toBeTruthy();
    expect(copy.className).toContain('flipbook-big');

    copy.click();
    expect(t.object().frames.map((frame) => frame.id)).toEqual(['f1', 'f3', 'f2']);
    expect(t.object().frames[1].strokes).toEqual([LINE]);
    expect(t.state.index).toBe(1);
    // The frame it copied is untouched, so the page picture did not change.
    expect(t.object().frames[0].strokes).toEqual([LINE]);
  });

  it('stays grey at the 48-frame limit and says why', () => {
    const frames = Array.from({ length: FLIP_LIMITS.maxFrames }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] }));
    const t = studio({ frames });
    const host = document.createElement('div');
    document.body.append(host);
    createStrip({ host, api: t.api });
    const copy = buttonsOf(host).find((b) => b.textContent.includes('Copy and change'));
    expect(copy.disabled).toBe(true);
    expect(copy.title).toContain(String(FLIP_LIMITS.maxFrames));
  });
});

describe('Stay here: the hold buttons', () => {
  it('holds the open frame for one, two or three turns through edits.setHold', () => {
    const t = studio();
    const host = document.createElement('div');
    document.body.append(host);
    createStrip({ host, api: t.api });
    const stay = buttonsOf(host).filter((b) => b.getAttribute('aria-label') && b.getAttribute('aria-label').startsWith('Stay here'));
    expect(stay.map((b) => b.textContent)).toEqual(['×1', '×2', '×3']);

    stay[1].click();
    expect(t.object().frames[0].hold).toBe(2);
    expect(stay[1].getAttribute('aria-pressed')).toBe('true');
    expect(stay[0].getAttribute('aria-pressed')).toBe('false');
    // One turn of Undo puts the timing back.
    t.stack.undo();
    expect(t.object().frames[0].hold).toBe(1);
  });

  it('marks a held frame on its thumbnail with a badge', () => {
    const frames = [
      { id: 'f1', hold: 1, strokes: [] },
      { id: 'f2', hold: 3, strokes: [] },
    ];
    const t = studio({ frames });
    const host = document.createElement('div');
    document.body.append(host);
    createStrip({ host, api: t.api });
    const thumbs = [...host.querySelectorAll('.flipbook-thumb')];
    expect(thumbs).toHaveLength(2);
    expect(thumbs[1].querySelector('.flipbook-thumb-hold').hidden).toBe(false);
    expect(thumbs[1].querySelector('.flipbook-thumb-hold').textContent).toBe('×3');
    expect(thumbs[0].querySelector('.flipbook-thumb-hold').hidden).toBe(true);
    expect(thumbs[1].getAttribute('aria-label')).toContain('kept for 3 turns');
  });

  it('does nothing at all when the frame already has that hold', () => {
    const frames = [{ id: 'f1', hold: 2, strokes: [] }];
    const t = studio({ frames });
    const host = document.createElement('div');
    document.body.append(host);
    createStrip({ host, api: t.api });
    const done = t.stack.done.length;
    buttonsOf(host).find((b) => b.getAttribute('aria-label') === 'Stay here for 2 turns').click();
    expect(t.stack.done.length).toBe(done);
  });
});

describe('Fill in between', () => {
  it('previews one picture first, and adds it with one Undo', () => {
    const t = studio();
    const host = document.createElement('div');
    document.body.append(host);
    createStrip({ host, api: t.api });
    const fill = buttonsOf(host).find((b) => b.textContent.includes('Fill in between'));
    fill.click();

    const panel = host.querySelector('.flipbook-preview');
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain('between frame 1 and frame 2');
    // Nothing has been added yet: a preview is only a picture.
    expect(t.object().frames).toHaveLength(2);
    expect(t.stack.done.length).toBe(0);

    panel.querySelector('.flipbook-preview-add').click();
    expect(t.object().frames).toHaveLength(3);
    expect(t.object().frames.map((frame) => frame.id)).toEqual(['f1', 'f3', 'f2']);
    expect(t.state.index).toBe(1); // the new picture is open, ready to change
    // The picture in the middle really is halfway between the two drawings.
    expect(t.object().frames[1].strokes[0].points).toEqual([260, 210, 745, 570]);
    expect(t.stack.done.length).toBe(1);
    expect(panel.hidden).toBe(true);

    t.stack.undo();
    expect(t.object().frames).toHaveLength(2);
  });

  it('says what is missing when there is no frame after this one', () => {
    const frames = [{ id: 'f1', hold: 1, strokes: [] }];
    const t = studio({ frames });
    const host = document.createElement('div');
    document.body.append(host);
    createStrip({ host, api: t.api });
    t.state.index = 0;
    buttonsOf(host).find((b) => b.textContent.includes('Fill in between')).click();
    expect(t.state.said).toContain('Fill in between needs a frame after this one.');
    expect(host.querySelector('.flipbook-preview').hidden).toBe(true);
  });

  it('is grey at the 48-frame limit and says what it needs', () => {
    const frames = Array.from({ length: FLIP_LIMITS.maxFrames }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] }));
    const t = studio({ frames });
    const host = document.createElement('div');
    document.body.append(host);
    createStrip({ host, api: t.api });
    t.state.index = 0;
    const fill = buttonsOf(host).find((b) => b.textContent.includes('Fill in between'));
    expect(fill.disabled).toBe(true);
    expect(fill.title).toBe(`Fill in between needs room for a new frame (${FLIP_LIMITS.maxFrames} is the most).`);
    fill.click();
    expect(t.object().frames).toHaveLength(FLIP_LIMITS.maxFrames);
  });
});

describe('thumbnails and actors', () => {
  it('marks the frames an actor has a key on', () => {
    const t = studio();
    t.object().actors = [{
      id: 'actor_1', ease: 'even',
      obj: createObject('sticker', { assetRef: 'blocky-basic/block-stone', w: 100, h: 100 }),
      keys: [{ frame: 'f2', x: 500, y: 375, scale: 1, rot: 0, flipX: false }],
    }];
    const host = document.createElement('div');
    document.body.append(host);
    createStrip({ host, api: t.api });
    const thumbs = [...host.querySelectorAll('.flipbook-thumb')];
    expect(thumbs[1].querySelector('.flipbook-thumb-actor').hidden).toBe(false);
    expect(thumbs[0].querySelector('.flipbook-thumb-actor').hidden).toBe(true);
    expect(thumbs[1].getAttribute('aria-label')).toContain('has an actor');
  });
});

describe('the actor bar', () => {
  /** A comic with one character in its cast and a sticker on the page. */
  function withCast(options = {}) {
    const t = studio(options);
    t.comic.characters.push({ id: 'ch1', name: 'Mia', style: 'modern', parts: {}, colors: {} });
    t.comic.pages[0].objects.push(createObject('sticker', {
      assetRef: 'blocky-basic/block-stone', x: 20, y: 20, w: 120, h: 120,
    }));
    return t;
  }

  it('lists the cast, the page stickers and a sound word, and adds onto the open frame', () => {
    const t = withCast();
    const host = document.createElement('div');
    document.body.append(host);
    const bar = createActorBar({ host, api: t.api });

    expect([...host.querySelectorAll('.flipbook-cast button')].map((b) => b.textContent)).toEqual(['Mia']);
    expect([...host.querySelectorAll('.flipbook-page-picks button')]).toHaveLength(1);

    host.querySelector('.flipbook-cast button').click();
    const actors = t.object().actors;
    expect(actors).toHaveLength(1);
    expect(actors[0].obj.type).toBe('character');
    expect(actors[0].obj.characterId).toBe('ch1');
    expect(actors[0].keys).toHaveLength(1);
    expect(actors[0].keys[0].frame).toBe('f1');
    expect(actors[0].keys[0].x).toBe(STAGE.width / 2);
    expect(actors[0].keys[0].y).toBe(STAGE.height / 2);
    expect(actors[0].ease).toBe('even');
    expect(actors[0].squash).toBeUndefined();

    // The bar shows the actor it made, and the comic still opens.
    expect([...host.querySelectorAll('.flipbook-actors-list button')].map((b) => b.textContent)).toHaveLength(1);
    expect(validateComic(t.comic).ok).toBe(true);
    bar.retire();
    expect(host.textContent).toBe('');
  });

  it('adds a sound word from the bar, with its own sound', () => {
    const t = withCast();
    const host = document.createElement('div');
    document.body.append(host);
    createActorBar({ host, api: t.api });
    const text = host.querySelector('.flipbook-word-text');
    text.value = 'BOOM!';
    host.querySelector('.flipbook-word-sound').value = 'boom';
    host.querySelector('.flipbook-word-add').click();
    const actor = t.object().actors[0];
    expect(actor.obj.type).toBe('sfx');
    expect(actor.obj.text).toBe('BOOM!');
    expect(actor.obj.sound).toBe('boom');
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('changes an actor between steady and gentle', () => {
    const t = withCast();
    const host = document.createElement('div');
    document.body.append(host);
    createActorBar({ host, api: t.api });
    host.querySelector('.flipbook-cast button').click();
    const gentle = host.querySelector('.flipbook-ease-gentle');
    expect(host.querySelector('.flipbook-ease-even').getAttribute('aria-pressed')).toBe('true');
    gentle.click();
    expect(t.object().actors[0].ease).toBe('gentle');
    expect(gentle.getAttribute('aria-pressed')).toBe('true');
    t.stack.undo();
    expect(t.object().actors[0].ease).toBe('even');
  });

  it('keeps Bouncy landing off by default and shows an actor that has it', () => {
    const t = withCast();
    const host = document.createElement('div');
    document.body.append(host);
    createActorBar({ host, api: t.api });
    host.querySelector('.flipbook-cast button').click();
    const bouncy = host.querySelector('.flipbook-squash');
    expect(bouncy.getAttribute('aria-pressed')).toBe('false');

    t.object().actors[0].squash = true;
    const fresh = document.createElement('div');
    document.body.append(fresh);
    createActorBar({ host: fresh, api: t.api });
    expect(fresh.querySelector('.flipbook-squash').getAttribute('aria-pressed')).toBe('true');
  });

  it('removes the selected actor, and Undo brings it back', () => {
    const t = withCast();
    const host = document.createElement('div');
    document.body.append(host);
    createActorBar({ host, api: t.api });
    host.querySelector('.flipbook-cast button').click();
    host.querySelector('.flipbook-actor-remove').click();
    expect(t.object().actors).toBeUndefined();
    t.stack.undo();
    expect(t.object().actors).toHaveLength(1);
  });

  it('stops at six actors in plain words', () => {
    const t = withCast();
    const host = document.createElement('div');
    document.body.append(host);
    createActorBar({ host, api: t.api });
    for (let i = 0; i < FLIP_LIMITS.maxActors; i += 1) host.querySelector('.flipbook-cast button').click();
    expect(t.object().actors).toHaveLength(FLIP_LIMITS.maxActors);
    expect(host.querySelector('.flipbook-cast button').disabled).toBe(true);
    expect(t.state.said).toContain(`A flipbook can have up to ${FLIP_LIMITS.maxActors} actors.`);
  });
});

describe('the starters', () => {
  it('draws a six-frame bouncing ball with good spacing', () => {
    const frames = bouncingBall();
    expect(frames.map((frame) => frame.id)).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
    expect(frames.every((frame) => frame.strokes.length === 2)).toBe(true);
    // Every frame carries the same ground line, and the ball's centre drops
    // further as the ball falls: small steps at the top, big ones near the floor.
    const centres = frames.map((frame) => {
      const points = frame.strokes[1].points;
      let min = Infinity;
      let max = -Infinity;
      for (let i = 1; i < points.length; i += 2) {
        min = Math.min(min, points[i]);
        max = Math.max(max, points[i]);
      }
      return Math.round((min + max) / 2);
    });
    expect(centres[0]).toBeLessThan(centres[1]);
    expect(centres[1] - centres[0]).toBeLessThan(centres[3] - centres[2]);
    expect(frames[3].hold).toBe(2); // the landing stays on the floor for a turn
  });

  it('offers the wave lesson only into an empty flipbook, or after asking', () => {
    const wave = waveLesson();
    expect(wave).toHaveLength(3);
    expect(wave.map((frame) => frame.id)).toEqual(['f1', 'f2', 'f3']);
    // The arm moves and the feet do not.
    const feet = wave.map((frame) => frame.strokes[0].points.slice());
    expect(feet[0]).toEqual(feet[1]);
    expect(feet[1]).toEqual(feet[2]);
    expect(wave[0].strokes[3].points).not.toEqual(wave[1].strokes[3].points);

    const empty = { frames: [{ id: 'f1', hold: 1, strokes: [] }] };
    const drawn = { frames: [{ id: 'f1', hold: 1, strokes: [LINE] }] };
    expect(waveOffer(empty)).toEqual({ show: true, ask: false });
    expect(waveOffer(drawn)).toEqual({ show: true, ask: true });
    expect(waveOffer(drawn, true)).toEqual({ show: true, ask: false });
    expect(waveOffer(empty, true)).toEqual({ show: true, ask: false });
  });
});
