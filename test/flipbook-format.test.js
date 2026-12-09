import { describe, it, expect } from 'vitest';
import {
  createComic, createPage, createObject, validateComic, migrateComic, FORMAT_VERSION, OBJECT_TYPES,
} from '../src/format/comic.js';
import {
  STAGE, FPS_STEPS, DEFAULT_FPS, MAX_HOLD, PENS, FLIP_LIMITS, FLIP_SIZES,
  flipbookDefaults, nextFrameId, frameInk, flipbookInk, comicInk,
  flipbookProblem, pageFlipbookProblem, inkProblem,
} from '../src/format/flipbook.js';
import {
  ComicFullError, utf8Length, jsonBytes, recount, comicBytes, guardGrowth, chargeGrowth,
  patchDelta, insertDelta, removeDelta, keyInsertDelta,
} from '../src/core/sizeBudget.js';
import { Editor } from '../src/core/editor.js';

/** A flipbook object with the given frames (default: one frame, one line). */
function flipbook(frames, props = {}) {
  return createObject('flipbook', {
    x: 100, y: 100, w: 400, h: 300,
    frames: frames || [{ id: 'f1', hold: 1, strokes: [{ color: '#000000', width: 6, points: [10, 10, 990, 740] }] }],
    ...props,
  });
}

/** A frame holding `n` points in one stroke (whole numbers inside the stage). */
function frameWithPoints(id, n) {
  const points = [];
  for (let i = 0; i < n; i++) points.push(i % 1000, i % 750);
  return { id, hold: 1, strokes: [{ color: '#1e88e5', width: 4, points }] };
}

function comicWith(...objects) {
  const comic = createComic('Flip');
  comic.pages[0].objects.push(...objects);
  return comic;
}

describe('flipbook constants (tuned after the laptop test, one place only)', () => {
  it('has the plan values', () => {
    expect(FORMAT_VERSION).toBe(6);
    expect(OBJECT_TYPES).toContain('flipbook');
    expect(STAGE).toEqual({ width: 1000, height: 750 });
    expect(FPS_STEPS).toEqual([2, 3, 4, 6, 8, 10, 12]);
    expect(DEFAULT_FPS).toBe(12);
    expect(MAX_HOLD).toBe(3);
    expect(PENS).toHaveLength(8);
    expect(PENS[0]).toBe('#000000');
    expect(FLIP_LIMITS).toEqual({
      maxFrames: 48,
      maxActors: 6,
      maxStrokesPerFrame: 150,
      maxPointsPerFrame: 4000,
      maxPointsPerFlipbook: 40000,
      maxPointsPerComic: 200000,
      maxStrokesPerComic: 20000,
      maxFlipbooksPerPage: 2,
      maxComicBytes: 8000000,
      maxStrokeWidth: 100,
    });
    expect(FLIP_SIZES).toEqual({
      stageCanvasMaxWidth: 800,
      stageCanvasMaxHeight: 600,
      thumbWidth: 96,
      thumbHeight: 72,
      gifWidth: 480,
      gifHeight: 360,
      viewerMaxWidth: 800,
      viewerMaxHeight: 600,
      playMaxWidth: 1000,
      playMaxHeight: 750,
      posterMaxSide: 1240,
    });
    expect(Object.isFrozen(FLIP_LIMITS)).toBe(true);
    expect(Object.isFrozen(FLIP_SIZES)).toBe(true);
  });
});

describe('createObject("flipbook")', () => {
  it('fills in the flipbook defaults and never shares frames between objects', () => {
    const a = createObject('flipbook');
    const b = createObject('flipbook');
    expect(a.fps).toBe(12);
    expect(a.loop).toBe(true);
    expect(a.frames).toEqual([{ id: 'f1', hold: 1, strokes: [] }]);
    a.frames[0].strokes.push({ color: '#000000', width: 1, points: [0, 0] });
    expect(b.frames[0].strokes).toEqual([]);
    expect(flipbookDefaults()).toEqual({ fps: 12, loop: true, frames: [{ id: 'f1', hold: 1, strokes: [] }] });
  });

  it('a new comic is version 5 and validates with a flipbook on it', () => {
    const comic = comicWith(flipbook());
    expect(comic.version).toBe(6);
    expect(validateComic(comic)).toEqual({ ok: true, errors: [] });
  });
});

describe('nextFrameId', () => {
  it('gives the smallest unused f<n>', () => {
    expect(nextFrameId([])).toBe('f1');
    expect(nextFrameId([{ id: 'f1' }, { id: 'f2' }])).toBe('f3');
    expect(nextFrameId([{ id: 'f2' }, { id: 'x' }])).toBe('f1');
  });
});

describe('ink counts', () => {
  it('counts strokes and points (a point is one x, y pair)', () => {
    const f = { id: 'f1', hold: 1, strokes: [{ color: '#000000', width: 2, points: [1, 1] }, { color: '#000000', width: 2, points: [1, 1, 2, 2, 3, 3] }] };
    expect(frameInk(f)).toEqual({ strokes: 2, points: 4 });
    const fb = flipbook([f, { ...f, id: 'f2' }]);
    expect(flipbookInk(fb)).toEqual({ strokes: 4, points: 8 });
    const comic = comicWith(fb, createObject('caption'));
    comic.pages.push(createPage());
    comic.pages[1].objects.push(flipbook([f]));
    expect(comicInk(comic)).toEqual({ strokes: 6, points: 12 });
  });
});

describe('validateComic: flipbook objects', () => {
  const bad = (mutate) => {
    const fb = flipbook();
    mutate(fb);
    const result = validateComic(comicWith(fb));
    expect(result.ok).toBe(false);
    return result.errors.join('\n');
  };

  it('refuses a bad speed, loop or hold', () => {
    expect(bad((o) => { o.fps = 5; })).toMatch(/fps/);
    expect(bad((o) => { o.loop = 'yes'; })).toMatch(/loop/);
    expect(bad((o) => { o.frames[0].hold = 0; })).toMatch(/hold/);
    expect(bad((o) => { o.frames[0].hold = 4; })).toMatch(/hold/);
    expect(bad((o) => { o.frames[0].hold = 1.5; })).toMatch(/hold/);
  });

  it('accepts hold 1 to 3 and every speed step', () => {
    for (const fps of FPS_STEPS) {
      for (const hold of [1, 2, 3]) {
        const fb = flipbook();
        fb.fps = fps;
        fb.frames[0].hold = hold;
        expect(validateComic(comicWith(fb)).ok).toBe(true);
      }
    }
  });

  it('needs 1 to 48 frames with unique ids', () => {
    expect(bad((o) => { o.frames = []; })).toMatch(/frames/);
    expect(bad((o) => { o.frames = Array.from({ length: 49 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] })); })).toMatch(/frames/);
    expect(bad((o) => { o.frames.push({ ...o.frames[0] }); })).toMatch(/duplicate/);
    expect(bad((o) => { o.frames[0].id = ''; })).toMatch(/id/);
    const ok = flipbook(Array.from({ length: 48 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] })));
    expect(validateComic(comicWith(ok)).ok).toBe(true);
  });

  it('needs whole-number points inside the stage, an even count and at least one pair', () => {
    expect(bad((o) => { o.frames[0].strokes[0].points = [1.5, 2]; })).toMatch(/points/);
    expect(bad((o) => { o.frames[0].strokes[0].points = [1001, 2]; })).toMatch(/points/);
    expect(bad((o) => { o.frames[0].strokes[0].points = [10, 751]; })).toMatch(/points/);
    expect(bad((o) => { o.frames[0].strokes[0].points = [-1, 0]; })).toMatch(/points/);
    expect(bad((o) => { o.frames[0].strokes[0].points = [1, 2, 3]; })).toMatch(/points/);
    expect(bad((o) => { o.frames[0].strokes[0].points = []; })).toMatch(/points/);
    const dot = flipbook([{ id: 'f1', hold: 1, strokes: [{ color: '#000000', width: 6, points: [1000, 750] }] }]);
    expect(validateComic(comicWith(dot)).ok).toBe(true);
  });

  it('needs a #rrggbb colour and a whole-number width from 1 to 100; keeps any valid colour', () => {
    expect(bad((o) => { o.frames[0].strokes[0].color = 'red'; })).toMatch(/color/);
    expect(bad((o) => { o.frames[0].strokes[0].width = 0; })).toMatch(/width/);
    expect(bad((o) => { o.frames[0].strokes[0].width = 101; })).toMatch(/width/);
    expect(bad((o) => { o.frames[0].strokes[0].width = 2.5; })).toMatch(/width/);
    const odd = flipbook([{ id: 'f1', hold: 1, strokes: [{ color: '#123456', width: 100, points: [0, 0] }] }]);
    expect(validateComic(comicWith(odd)).ok).toBe(true);
  });

  it('enforces the per-frame and per-flipbook ink limits', () => {
    expect(bad((o) => { o.frames = [frameWithPoints('f1', 4001)]; })).toMatch(/points/);
    expect(bad((o) => {
      o.frames = [{ id: 'f1', hold: 1, strokes: Array.from({ length: 151 }, () => ({ color: '#000000', width: 1, points: [0, 0] })) }];
    })).toMatch(/strokes/);
    expect(bad((o) => { o.frames = Array.from({ length: 11 }, (_, i) => frameWithPoints(`f${i + 1}`, 4000)); })).toMatch(/points/);
    const full = flipbook(Array.from({ length: 10 }, (_, i) => frameWithPoints(`f${i + 1}`, 4000)));
    expect(validateComic(comicWith(full)).ok).toBe(true);
  });

  it('allows two flipbooks a page, not three', () => {
    expect(validateComic(comicWith(flipbook(), flipbook())).ok).toBe(true);
    const result = validateComic(comicWith(flipbook(), flipbook(), flipbook()));
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toMatch(/flipbook/);
  });

  it('enforces the comic-wide point budget', () => {
    const comic = createComic('Big');
    // 6 pages x 1 flipbook x 10 frames x 4000 points = 240,000 points > 200,000
    for (let p = 0; p < 6; p++) {
      const page = p === 0 ? comic.pages[0] : createPage();
      if (p > 0) comic.pages.push(page);
      page.objects.push(flipbook(Array.from({ length: 10 }, (_, i) => frameWithPoints(`f${i + 1}`, 4000))));
    }
    const result = validateComic(comic);
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toMatch(/points/);
    comic.pages.pop();
    comic.pages.pop(); // 4 x 40,000 = 160,000
    expect(validateComic(comic).ok).toBe(true);
  });

  it('enforces the comic-wide stroke budget', () => {
    const comic = createComic('Strokes');
    // 3 pages x 2 flipbooks x 34 frames x 100 one-point strokes = 20,400 strokes > 20,000
    for (let p = 0; p < 3; p++) {
      const page = p === 0 ? comic.pages[0] : createPage();
      if (p > 0) comic.pages.push(page);
      for (let k = 0; k < 2; k++) {
        page.objects.push(flipbook(Array.from({ length: 34 }, (_, i) => ({
          id: `f${i + 1}`, hold: 1, strokes: Array.from({ length: 100 }, () => ({ color: '#000000', width: 1, points: [5, 5] })),
        }))));
      }
    }
    const result = validateComic(comic);
    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toMatch(/strokes/);
  });
});

describe('problem helpers used by the command guards', () => {
  it('flipbookProblem gives friendly words or null', () => {
    expect(flipbookProblem(flipbook())).toBeNull();
    const many = flipbook(Array.from({ length: 49 }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] })));
    expect(flipbookProblem(many)).toBe('That is the last frame you can add (48).');
    const inky = flipbook(Array.from({ length: 11 }, (_, i) => frameWithPoints(`f${i + 1}`, 4000)));
    expect(flipbookProblem(inky)).toBe('This flipbook is out of ink. Rub something out or delete a frame.');
    expect(flipbookProblem(flipbook([frameWithPoints('f1', 4001)]))).toBe('This frame is full. Start the next frame.');
  });

  it('pageFlipbookProblem counts flipbooks on a page', () => {
    expect(pageFlipbookProblem([flipbook(), flipbook(), createObject('caption')])).toBeNull();
    expect(pageFlipbookProblem([flipbook(), flipbook(), flipbook()])).toBe('A page can hold up to 2 flipbooks.');
  });

  it('inkProblem checks the comic-wide budget after a swap of objects', () => {
    const big = () => flipbook(Array.from({ length: 10 }, (_, i) => frameWithPoints(`f${i + 1}`, 4000)));
    const comic = createComic('Ink');
    for (let p = 0; p < 5; p++) {
      const page = p === 0 ? comic.pages[0] : createPage();
      if (p > 0) comic.pages.push(page);
      page.objects.push(big());
    }
    expect(comicInk(comic).points).toBe(200000);
    const msg = 'This comic has used all its flipbook ink. Rub something out or delete a frame.';
    expect(inkProblem(comic, [], [flipbook()])).toBe(msg);
    expect(inkProblem(comic, [comic.pages[0].objects[0]], [flipbook()])).toBeNull();
    expect(inkProblem(comic, [], [createObject('caption')])).toBeNull();
  });
});

describe('migrateComic', () => {
  it('upgrades a version 1 comic in place', () => {
    const doc = createComic('Old');
    doc.version = 1;
    const out = migrateComic(doc);
    expect(doc.version).toBe(6);
    expect(out).toBe(doc);
    expect(validateComic(doc).ok).toBe(true);
  });

  it('refuses a newer version with the friendly message', () => {
    const doc = createComic('New');
    doc.version = 7;
    expect(() => migrateComic(doc)).toThrow(/newer version/);
  });

  it('Editor.loadComic opens a version 1 comic (the return value is ignored there)', () => {
    const editor = new Editor({ comic: createComic('A') });
    const old = createComic('B');
    old.version = 1;
    editor.loadComic(old);
    expect(editor.comic.version).toBe(6);
  });
});

describe('sizeBudget', () => {
  it('measures compact UTF-8 bytes', () => {
    expect(utf8Length('abc')).toBe(3);
    expect(utf8Length('é')).toBe(2);
    expect(utf8Length('🎞️')).toBe(7);
    expect(jsonBytes({ a: [1, 2] })).toBe('{"a":[1,2]}'.length);
    expect(jsonBytes(undefined)).toBe(0);
  });

  it('recounts the exact size and keeps a running total', () => {
    const comic = createComic('Size');
    const exact = utf8Length(JSON.stringify(comic));
    expect(recount(comic)).toBe(exact);
    expect(comicBytes(comic)).toBe(exact);
    chargeGrowth(comic, 100);
    expect(comicBytes(comic)).toBe(exact + 100);
    chargeGrowth(comic, -100);
    expect(comicBytes(comic)).toBe(exact);
    const other = createComic('Other');
    expect(comicBytes(other)).toBe(utf8Length(JSON.stringify(other))); // counted on first use
  });

  it('patchDelta is the exact change in compact size, including commas and removed keys', () => {
    const cases = [
      [{ a: 1, b: 'x' }, { b: 'longer' }],
      [{ a: 1 }, { c: [1, 2, 3] }],
      [{ a: 1, b: 2 }, { b: undefined }],
      [{ a: 1 }, { a: undefined }],
      [{}, { z: 'é' }],
      [{ a: 1, gone: undefined }, { gone: 5 }],
      [{ text: 'hi', fontSize: null }, { text: 'hello', fontSize: 40, extra: undefined }],
    ];
    for (const [target, patch] of cases) {
      const after = { ...target };
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) delete after[k];
        else after[k] = v;
      }
      expect(patchDelta(target, patch)).toBe(jsonBytes(after) - jsonBytes(target));
    }
  });

  it('insertDelta and removeDelta count the item and its comma', () => {
    expect(insertDelta([], { a: 1 })).toBe(jsonBytes([{ a: 1 }]) - jsonBytes([]));
    expect(insertDelta([1], { a: 1 })).toBe(jsonBytes([1, { a: 1 }]) - jsonBytes([1]));
    expect(removeDelta([{ a: 1 }], { a: 1 })).toBe(jsonBytes([]) - jsonBytes([{ a: 1 }]));
    expect(removeDelta([1, { a: 1 }], { a: 1 })).toBe(jsonBytes([1]) - jsonBytes([1, { a: 1 }]));
    expect(keyInsertDelta({}, 'k', 'v')).toBe(jsonBytes({ k: 'v' }) - jsonBytes({}));
    expect(keyInsertDelta({ a: 1 }, 'k', 'v')).toBe(jsonBytes({ a: 1, k: 'v' }) - jsonBytes({ a: 1 }));
  });

  it('refuses growth past 8,000,000 bytes and always allows shrinking', () => {
    const comic = createComic('Full');
    const size = recount(comic);
    chargeGrowth(comic, FLIP_LIMITS.maxComicBytes - size - 10);
    expect(() => guardGrowth(comic, 10)).not.toThrow();
    expect(() => guardGrowth(comic, 11)).toThrow(ComicFullError);
    expect(() => guardGrowth(comic, 11)).toThrow('This comic is full. Rub something out or delete a frame or a page.');
    chargeGrowth(comic, 1000); // an oversized older comic
    expect(() => guardGrowth(comic, -5)).not.toThrow();
    expect(() => guardGrowth(comic, 0)).not.toThrow();
  });
});