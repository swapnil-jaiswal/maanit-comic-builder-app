// @vitest-environment jsdom
/* global document, HTMLCanvasElement -- provided by the jsdom environment */
/**
 * An actor made from a page sticker keeps the sticker's own art (format 6,
 * finding 5).
 *
 * The actor bar used to make the actor with `createObject('sticker', {
 * assetRef })` and nothing else, so a sticker the child had coloured and turned
 * came into the flipbook in its own colours, straight (and its mirrors were
 * dropped too). An actor now carries `tint`, `flipX`, `flipY`, `turnY` and
 * `tipX` across, so the flipbook moves the sticker the child sees.
 *
 * The bar, the comic and the command stack are the app's own.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createComic, createObject, validateComic } from '../../src/format/comic.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject } from '../../src/core/edits.js';
import { createActorBar } from '../../src/packages/flipbook/actorBar.js';

/** jsdom has no 2D canvas; the bar draws nothing when it gets no context. */
beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
  document.body.textContent = '';
});

/**
 * A real comic with one flipbook and one sticker on the page, a real command
 * stack, and the studio's little api on top of it.
 * @param {object} [stickerProps]
 */
function studio(stickerProps = {}) {
  const comic = createComic('Turns');
  const book = createObject('flipbook', {
    w: 400, h: 300, x: 100, y: 100,
    frames: [{ id: 'f1', hold: 1, strokes: [] }, { id: 'f2', hold: 1, strokes: [] }],
  });
  const sticker = createObject('sticker', {
    assetRef: 'blocky-basic/star', x: 20, y: 20, w: 120, h: 120, ...stickerProps,
  });
  const stack = new CommandStack({ limit: 1000 });
  stack.execute(addObject(comic, comic.pages[0].id, book));
  stack.execute(addObject(comic, comic.pages[0].id, sticker));
  stack.clear();
  const pageId = comic.pages[0].id;
  const object = () => comic.pages[0].objects[0];
  const api = {
    editor: { comic, stack },
    pageId,
    objectId: book.id,
    getObject: object,
    getFrames: () => object().frames,
    getIndex: () => 0,
    getFrame: () => object().frames[0] || null,
    say: () => {},
    run(command) {
      try {
        stack.execute(command);
        stack.sealLast();
        return true;
      } catch {
        return false;
      }
    },
    openFrame() {},
    openFrameById() {},
    play() {},
    stop() {},
    isPlaying: () => false,
  };
  return { comic, stack, api, object, sticker };
}

/** The actor bar on a host in the document. */
function bar(t) {
  const host = document.createElement('div');
  document.body.append(host);
  createActorBar({ host, api: t.api });
  return host;
}

/** Press the page sticker's button in the actor bar. */
function addSticker(host) {
  host.querySelector('.flipbook-page-picks button').click();
}

describe('a sticker actor', () => {
  it('keeps the colour the child gave the sticker', () => {
    const t = studio({ tint: '#e53935' });
    addSticker(bar(t));
    expect(t.object().actors[0].obj.tint).toBe('#e53935');
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('keeps both turns and both mirrors', () => {
    const t = studio({ turnY: 30, tipX: -15, flipX: true, flipY: true });
    addSticker(bar(t));
    const actor = t.object().actors[0].obj;
    expect(actor.turnY).toBe(30);
    expect(actor.tipX).toBe(-15);
    expect(actor.flipX).toBe(true);
    expect(actor.flipY).toBe(true);
    expect(validateComic(t.comic).ok).toBe(true);
  });

  it('writes no turn for a flat, untinted sticker', () => {
    const t = studio();
    addSticker(bar(t));
    const actor = t.object().actors[0].obj;
    expect('turnY' in actor).toBe(false);
    expect('tipX' in actor).toBe(false);
    expect(actor.tint).toBe(null);
    expect(actor.flipX).toBe(false);
  });

  it('asks the page sticker for its size, so the actor is the same shape', () => {
    const t = studio({ w: 220, h: 320, turnY: 45 });
    addSticker(bar(t));
    const [actor] = t.object().actors;
    // Longest side 300 stage units, the bar's own size, and the same shape.
    expect(actor.obj.h).toBe(300);
    expect(actor.obj.w / actor.obj.h).toBeCloseTo(220 / 320, 2);
    expect(actor.keys[0].frame).toBe('f1');
  });
});
