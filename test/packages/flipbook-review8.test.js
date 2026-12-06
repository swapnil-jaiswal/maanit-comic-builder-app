import { describe, it, expect } from 'vitest';
import { createComic, createObject } from '../../src/format/comic.js';
import { CommandStack } from '../../src/core/commands.js';
import { addObject, updateObject } from '../../src/core/edits.js';
import { jsonBytes, comicBytes, recount, patchDelta, keyRemoveDelta } from '../../src/core/sizeBudget.js';
import { addStroke, moveFrame } from '../../src/packages/flipbook/edits.js';
import { thumbsToRedraw } from '../../src/packages/flipbook/strip.js';
import { createPlayer } from '../../src/packages/flipbook/player.js';
import { createFlick } from '../../src/packages/flipbook/sound.js';
import { objectCentre } from '../../src/packages/flipbook/place.js';
import { prepareImport } from '../../src/save/projects.js';
import { CanvasView } from '../../src/canvas/view.js';

/** `n` whole points, as the format stores them. */
function points(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(i % 1000, i % 750);
  return out;
}

/** A legal 40,000-point flipbook: 10 frames of 4,000 points each. */
function bigFlipbook() {
  return createObject('flipbook', {
    w: 400,
    h: 300,
    frames: Array.from({ length: 10 }, (_, i) => ({
      id: `f${i + 1}`,
      hold: 1,
      strokes: [{ color: '#000000', width: 4, points: points(4000) }],
    })),
  });
}

/** A comic holding that flipbook, with the byte total recounted. */
function comicWithBook() {
  const comic = createComic('Big');
  const page = comic.pages[0];
  const book = bigFlipbook();
  const stack = new CommandStack();
  stack.execute(addObject(comic, page.id, book));
  recount(comic);
  return { comic, pageId: page.id, book, stack };
}

describe('patchDelta counts key by key', () => {
  const plain = (target, patch) => {
    const after = { ...target };
    for (const key of Object.keys(patch)) {
      if (patch[key] === undefined) delete after[key];
      else after[key] = patch[key];
    }
    return jsonBytes(after) - jsonBytes(target);
  };

  it('matches the exact stringified difference for every kind of change', () => {
    const cases = [
      [{ a: 1, b: 'two' }, { a: 2 }],
      [{ a: 1, b: 'two' }, { c: 3 }], // a new key
      [{ a: 1, b: 'two', c: 3 }, { b: undefined }], // a removal, commas kept
      [{ a: 1 }, { a: undefined }], // the only key: no comma to lose
      [{ a: 1 }, { a: undefined, b: 2, c: 3 }], // removed one thing and added two
      [{ a: 1, b: 2 }, { b: undefined, c: 3 }],
      [{ a: 'é' }, { a: '🙂' }], // two-byte and four-byte characters
      [{ id: 'x', frames: [{ id: 'f1', strokes: [] }] }, { frames: [{ id: 'f1', strokes: [{ color: '#000000', width: 4, points: [1, 2] }] }] }],
      [{ a: 1 }, { zzz: undefined }], // removing a key that is not there
    ];
    for (const [target, patch] of cases) {
      expect(patchDelta(target, patch)).toBe(plain(target, patch));
    }
  });

  it('keyRemoveDelta is the exact removal of one key', () => {
    expect(keyRemoveDelta({ a: 1, b: 2 }, 'b')).toBe(-6); // "\"b\":2" and its comma
    expect(keyRemoveDelta({ a: 1 }, 'a')).toBe(-5); // the only pair, so no comma
    expect(keyRemoveDelta({ a: 1 }, 'gone')).toBe(0);
  });

  it('only the changed value is ever stringified (a big frame stays untouched)', () => {
    const target = { id: 'o1', frames: [{ id: 'f1', strokes: [{ color: '#000000', width: 4, points: points(4000) }] }] };
    const original = JSON.stringify;
    let biggest = 0;
    JSON.stringify = (value, ...rest) => {
      const text = original(value, ...rest);
      biggest = Math.max(biggest, text.length);
      return text;
    };
    try {
      patchDelta(target, { x: 100, y: 200 });
    } finally {
      JSON.stringify = original;
    }
    // The whole object is > 30 kB; a patch of two numbers must never build it.
    expect(biggest).toBeLessThan(1000);
  });
});

describe('dragging a full flipbook stays cheap', () => {
  it('runs 100 patches of a 40,000-point flipbook in under 50 ms', () => {
    const { comic, pageId, book } = comicWithBook();
    const stack = new CommandStack();
    const started = performance.now();
    for (let i = 0; i < 100; i++) {
      stack.execute(updateObject(comic, pageId, book.id, { x: 100 + i, y: 200 + i }, 'move'));
    }
    const elapsed = performance.now() - started;
    // A generous ceiling: the old whole-object stringify took far longer, and
    // even a slow laptop has room to spare at this bound.
    expect(elapsed).toBeLessThan(50);
    // The running total is still exact through the merged drag.
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
    expect(stack.done).toHaveLength(1); // the 100 patches merged into one step
    stack.undo();
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
    expect(comic.pages[0].objects[0].x).toBe(0); // back where the drag began
  });

  it('keeps the totals exact for a big frames patch too', () => {
    const { comic, pageId, book, stack } = comicWithBook();
    const frames = book.frames.map((frame, i) => (i === 9
      ? { ...frame, strokes: frame.strokes.map((stroke) => ({ ...stroke, width: 5 })) }
      : frame));
    stack.execute(updateObject(comic, pageId, book.id, { frames }));
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
    stack.undo();
    expect(comicBytes(comic)).toBe(jsonBytes(comic));
  });
});

describe('flipbook edits mark the comic as changed', () => {
  /** A store that behaves like ComicStore's save/info pair. */
  function memoryStore() {
    const rows = new Map();
    return {
      rows,
      async save(comic) {
        rows.set(comic.id, { id: comic.id, updatedAt: comic.updatedAt });
        return comic.updatedAt;
      },
      async info(id) {
        return rows.get(id) || null;
      },
    };
  }

  function comicWithOneStroke() {
    const comic = createComic('Touch');
    const page = comic.pages[0];
    const book = createObject('flipbook', {
      w: 400,
      h: 300,
      frames: [{ id: 'f1', hold: 1, strokes: [] }],
    });
    const stack = new CommandStack();
    stack.execute(addObject(comic, page.id, book));
    return { comic, pageId: page.id, book, stack };
  }

  it('sets updatedAt on do() and undo() (redo goes through do)', () => {
    const { comic, pageId, book, stack } = comicWithOneStroke();
    const at = '2020-01-01T00:00:00.000Z';
    comic.updatedAt = at;
    const command = addStroke(comic, pageId, book.id, 'f1', { color: '#000000', width: 4, points: [1, 2, 3, 4] });
    stack.execute(command);
    expect(comic.updatedAt).not.toBe(at);
    expect(new Date(comic.updatedAt).getTime()).toBeGreaterThan(new Date(at).getTime());
    const afterDo = comic.updatedAt;
    stack.undo();
    expect(new Date(comic.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(afterDo).getTime());
    stack.redo();
    expect(new Date(comic.updatedAt).getTime()).toBeGreaterThanOrEqual(new Date(afterDo).getTime());
  });

  it('a backup taken before a stroke opens as a copy, so the newer comic is kept', async () => {
    const { comic, pageId, book, stack } = comicWithOneStroke();
    const store = memoryStore();
    await store.save(comic);
    // The backup file on the laptop is older than what is saved here.
    const backup = structuredClone(comic);
    backup.updatedAt = '2020-01-01T00:00:00.000Z';

    stack.execute(addStroke(comic, pageId, book.id, 'f1', { color: '#e53935', width: 4, points: [10, 20, 30, 40] }));
    await store.save(comic);

    const result = await prepareImport(backup, store);
    expect(result.copied).toBe(true);
    expect(result.comic.id).not.toBe(backup.id);
    // The newer comic is still the one in the store.
    const kept = await store.info(comic.id);
    expect(kept.updatedAt).toBe(comic.updatedAt);
  });
});

describe('moving a frame names both swapped frames', () => {
  function threeFrames() {
    const comic = createComic('Move');
    const page = comic.pages[0];
    const book = createObject('flipbook', {
      w: 400,
      h: 300,
      frames: [
        { id: 'f1', hold: 1, strokes: [{ color: '#000000', width: 4, points: [1, 2, 3, 4] }] },
        { id: 'f2', hold: 1, strokes: [{ color: '#e53935', width: 4, points: [5, 6, 7, 8] }] },
        { id: 'f3', hold: 1, strokes: [{ color: '#1e88e5', width: 4, points: [9, 10, 11, 12] }] },
      ],
    });
    const stack = new CommandStack();
    stack.execute(addObject(comic, page.id, book));
    return { comic, pageId: page.id, book, stack };
  }

  it('holds [frameId, neighbour.id] so both thumbnails are redrawn', () => {
    const { comic, pageId, book, stack } = threeFrames();
    const command = moveFrame(comic, pageId, book.id, 'f2', 1);
    expect(command.frameIds).toEqual(['f2', 'f3']);
    stack.execute(command);
    const ids = comic.pages[0].objects[0].frames.map((f) => f.id);
    expect(ids).toEqual(['f1', 'f3', 'f2']);
    expect(thumbsToRedraw({ type: 'execute', command }, book.id, comic.pages[0].objects[0].frames)).toEqual(['f2', 'f3']);
    stack.undo();
    expect(thumbsToRedraw({ type: 'undo', command }, book.id, comic.pages[0].objects[0].frames)).toEqual(['f2', 'f3']);
    expect(comic.pages[0].objects[0].frames.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
  });

  it('names one frame when there is no neighbour to swap with', () => {
    const { comic, pageId, book } = threeFrames();
    expect(moveFrame(comic, pageId, book.id, 'f1', -1).frameIds).toEqual(['f1']);
  });
});

describe('the player says when it stopped', () => {
  function fakeClock() {
    let t = 0;
    let next = 1;
    const queue = new Map();
    const listeners = new Set();
    const doc = {
      hidden: false,
      addEventListener: (name, fn) => { if (name === 'visibilitychange') listeners.add(fn); },
      removeEventListener: (name, fn) => listeners.delete(fn),
    };
    return {
      doc,
      now: () => t,
      raf: (fn) => { const id = next++; queue.set(id, fn); return id; },
      caf: (id) => queue.delete(id),
      pending: () => queue.size,
      advance(ms) {
        t += ms;
        const due = [...queue.values()];
        queue.clear();
        for (const fn of due) fn(t);
      },
      setHidden(hidden) { doc.hidden = hidden; for (const fn of listeners) fn(); },
    };
  }

  function make(clock, { frames = 3, fps = 6, loop = true, onStop } = {}) {
    const counts = { frame: 0, end: 0, stop: 0 };
    const player = createPlayer({
      getHolds: () => Array.from({ length: frames }, () => 1),
      getFps: () => fps,
      getLoop: () => loop,
      onFrame: () => { counts.frame += 1; },
      onEnd: () => { counts.end += 1; },
      onStop: () => {
        counts.stop += 1;
        if (onStop) onStop();
      },
      now: clock.now,
      raf: clock.raf,
      caf: clock.caf,
      doc: clock.doc,
    });
    return { player, counts };
  }

  it('calls onStop once for Stop and nothing when it was not playing', () => {
    const clock = fakeClock();
    const { player, counts } = make(clock);
    player.stop(); // not playing: nothing to reset
    expect(counts.stop).toBe(0);
    player.play();
    player.stop();
    player.stop();
    expect(counts.stop).toBe(1);
    expect(player.playing).toBe(false);
    expect(clock.pending()).toBe(0);
  });

  it('calls onStop when a cartoon that does not loop finishes', () => {
    const clock = fakeClock();
    const { player, counts } = make(clock, { frames: 2, fps: 2, loop: false });
    player.play();
    clock.advance(600);
    clock.advance(600);
    expect(player.playing).toBe(false);
    expect(counts.end).toBe(1);
    expect(counts.stop).toBe(1);
  });

  it('calls onStop when the tab is hidden, and not again on destroy', () => {
    const clock = fakeClock();
    const { player, counts } = make(clock);
    player.play();
    clock.setHidden(true);
    expect(counts.stop).toBe(1);
    expect(player.playing).toBe(false);
    player.destroy();
    expect(counts.stop).toBe(1);
  });

  it('is not re-entered when onStop stops the player again', () => {
    const clock = fakeClock();
    const counts = { stop: 0 };
    let player = null;
    const made = make(clock, { onStop: () => { counts.stop += 1; player.stop(); } });
    player = made.player;
    player.play();
    player.stop();
    expect(counts.stop).toBe(1);
    expect(player.playing).toBe(false);
  });
});

describe('the flick sound after the audio wakes', () => {
  function fakeAudio() {
    const made = { contexts: 0, starts: 0, closes: 0 };
    const node = () => ({
      connect: (n) => n,
      disconnect() {},
      gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, value: 1 },
      frequency: { value: 0, setValueAtTime() {} },
      Q: { value: 0 },
      type: '',
    });
    class Ctx {
      constructor() {
        made.contexts += 1;
        this.state = 'suspended';
        this.sampleRate = 8000;
        this.currentTime = 0;
        this.destination = node();
      }
      resume() { this.state = 'running'; return Promise.resolve(); }
      close() { made.closes += 1; this.state = 'closed'; return Promise.resolve(); }
      createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len), length: len }; }
      createBufferSource() { return { ...node(), buffer: null, start() { made.starts += 1; }, stop() {} }; }
      createBiquadFilter() { return node(); }
      createGain() { return node(); }
    }
    return { made, makeContext: () => new Ctx() };
  }

  const storage = () => ({ getItem: () => null, setItem() {} });

  it('plays one flick once the resume settles, so frame 1 is heard', async () => {
    const audio = fakeAudio();
    const flick = createFlick({ makeContext: audio.makeContext, storage: storage() });
    flick.unlock();
    expect(audio.made.starts).toBe(0); // still resuming
    await Promise.resolve();
    expect(audio.made.starts).toBe(1);
  });

  it('does not double the flick when the first frame already played one', async () => {
    const audio = fakeAudio();
    const flick = createFlick({ makeContext: audio.makeContext, storage: storage() });
    flick.unlock();
    await Promise.resolve(); // the settled resume plays its one flick
    // The player's first frame comes right after the click.
    expect(flick.flick()).toBe(true);
    await Promise.resolve();
    expect(audio.made.starts).toBe(2);
  });

  it('frees the shared context when the studio or the viewer closes it', () => {
    const audio = fakeAudio();
    const flick = createFlick({ makeContext: audio.makeContext, storage: storage() });
    flick.unlock();
    expect(flick.flick()).toBe(true);
    flick.close();
    expect(audio.made.closes).toBe(1);
    expect(flick.flick()).toBe(false);
  });
});

describe('objectCentre', () => {
  it('is the middle of the box when it is not turned', () => {
    expect(objectCentre({ x: 200, y: 300, w: 800, h: 600 })).toEqual({ x: 600, y: 600 });
  });

  it('follows the canvas: a turned box turns about its top-left corner', () => {
    const box = { x: 620, y: 300, w: 800, h: 600, rotation: 90 };
    const at = (rotation) => objectCentre({ ...box, rotation });
    expect(at(90).x).toBeCloseTo(320, 6);
    expect(at(90).y).toBeCloseTo(700, 6);
    expect(at(180).x).toBeCloseTo(220, 6); // turned right round: back to the top left
    expect(at(180).y).toBeCloseTo(0, 6);
    expect(at(270).x).toBeCloseTo(920, 6);
    expect(at(270).y).toBeCloseTo(-100, 6);
  });

  it('is not moved by a flip, which mirrors the box about its own middle', () => {
    const box = { x: 620, y: 300, w: 800, h: 600, rotation: 90 };
    const flipped = objectCentre({ ...box, flipX: true, flipY: true });
    expect(flipped.x).toBeCloseTo(320, 6);
    expect(flipped.y).toBeCloseTo(700, 6);
  });
});

describe('the canvas view on a change from another page', () => {
  /** A view with just what onChange() touches. */
  function fakeView() {
    const seen = [];
    const view = Object.create(CanvasView.prototype);
    view.editor = { currentPageId: 'p1' };
    view.stage = { dispatchEvent: (event) => seen.push(event.type) };
    view.renderPage = async () => { seen.push('renderPage'); };
    return { view, seen };
  }

  it('jumps to the flipbook page even when the change skips the redraw', async () => {
    const { view, seen } = fakeView();
    await view.onChange({ type: 'undo', command: { pageId: 'p2', noRedraw: true, kind: 'flipbook' } });
    expect(seen).toEqual(['page-changed']);
  });

  it('skips the redraw on the same page when the command says so', async () => {
    const { view, seen } = fakeView();
    await view.onChange({ type: 'execute', command: { pageId: 'p1', noRedraw: true, kind: 'flipbook' } });
    expect(seen).toEqual([]);
  });
});
