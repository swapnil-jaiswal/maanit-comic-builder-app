import { describe, it, expect } from 'vitest';
import { keyAction, speedStep, playMode, modePatch, PLAY_MODES } from '../../src/packages/flipbook/controls.js';
import { playLayoutFor, frameLabel, PLAY_FRAME_BUDGET_MS } from '../../src/packages/flipbook/studio.js';
import { toStagePoint, shapeStroke, freehandStroke, eraserHits, STAGE_TOOLS } from '../../src/packages/flipbook/stage.js';
import { thumbsToRedraw } from '../../src/packages/flipbook/strip.js';
import { canEdit, newFlipbookBox } from '../../src/packages/flipbook/place.js';

const key = (k, mods = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

describe('keyAction', () => {
  it('maps the studio keys', () => {
    expect(keyAction(key('ArrowLeft'))).toBe('prev');
    expect(keyAction(key('ArrowRight'))).toBe('next');
    expect(keyAction(key(' '))).toBe('play');
    expect(keyAction(key('n'))).toBe('add');
    expect(keyAction(key('N', { shiftKey: true }))).toBe('add');
    expect(keyAction(key('z', { ctrlKey: true }))).toBe('undo');
    expect(keyAction(key('z', { metaKey: true }))).toBe('undo');
    expect(keyAction(key('y', { ctrlKey: true }))).toBe('redo');
    expect(keyAction(key('Z', { ctrlKey: true, shiftKey: true }))).toBe('redo');
    expect(keyAction(key('Escape'))).toBe('done');
  });

  it('leaves every other key alone (bare Z is not undo)', () => {
    expect(keyAction(key('z'))).toBeNull();
    expect(keyAction(key('n', { ctrlKey: true }))).toBeNull();
    expect(keyAction(key('Delete'))).toBeNull();
    expect(keyAction(key('a'))).toBeNull();
  });
});

describe('speedStep', () => {
  it('walks the speed steps and stops at the ends', () => {
    expect(speedStep(6, 1)).toBe(8);
    expect(speedStep(6, -1)).toBe(4);
    expect(speedStep(12, 1)).toBe(12);
    expect(speedStep(2, -1)).toBe(2);
    expect(speedStep(5, 1)).toBe(12); // an unknown speed snaps to the default first
  });
});

describe('stage input', () => {
  const rect = { left: 100, top: 50, width: 400, height: 300 };

  it('turns a pointer position into whole stage units, clamped to the stage', () => {
    expect(toStagePoint(100, 50, rect)).toEqual({ x: 0, y: 0 });
    expect(toStagePoint(500, 350, rect)).toEqual({ x: 1000, y: 750 });
    expect(toStagePoint(300, 200, rect)).toEqual({ x: 500, y: 375 });
    expect(toStagePoint(301, 201, rect)).toEqual({ x: 503, y: 378 }); // 502.5 and 377.5 round up
    expect(toStagePoint(0, 1000, rect)).toEqual({ x: 0, y: 750 });
  });

  it('has the six drawing tools with stage-unit widths, and the move tool after them', () => {
    expect(STAGE_TOOLS.map((t) => t.id)).toEqual(['pencil', 'brush', 'line', 'rect', 'ellipse', 'eraser', 'move']);
    expect(STAGE_TOOLS.map((t) => t.label)).toEqual(['Pencil', 'Brush', 'Line', 'Box', 'Circle', 'Eraser', 'Move']);
    expect(STAGE_TOOLS.find((t) => t.id === 'brush').width).toBe(18);
  });

  it('makes line, box and circle strokes of whole numbers', () => {
    const a = { x: 100, y: 100 };
    const b = { x: 301, y: 250 };
    expect(shapeStroke('line', a, b, '#000000')).toEqual({ color: '#000000', width: 6, points: [100, 100, 301, 250] });
    expect(shapeStroke('rect', a, b, '#e53935').points).toEqual([100, 100, 301, 100, 301, 250, 100, 250, 100, 100]);
    const circle = shapeStroke('ellipse', a, b, '#1e88e5');
    expect(circle.points.length).toBe(66);
    expect(circle.points.every(Number.isInteger)).toBe(true);
    expect(circle.points.slice(0, 2)).toEqual(circle.points.slice(-2)); // closed
  });

  it('simplifies a freehand line into whole stage units', () => {
    const raw = [];
    for (let i = 0; i <= 100; i++) raw.push(100 + i * 2.2, 200 + i * 0.01);
    const s = freehandStroke(raw, 'pencil', '#43a047');
    expect(s.color).toBe('#43a047');
    expect(s.width).toBe(6);
    expect(s.points.length).toBeLessThan(10);
    expect(s.points.slice(0, 2)).toEqual([100, 200]);
    expect(s.points.slice(-2)).toEqual([320, 201]);
    expect(s.points.every(Number.isInteger)).toBe(true);
    expect(freehandStroke([5.2, 6.7], 'brush', '#000000')).toEqual({ color: '#000000', width: 18, points: [5, 7] }); // a dot
  });

  it('the eraser finds the strokes it touches', () => {
    const frame = {
      id: 'f1',
      hold: 1,
      strokes: [
        { color: '#000000', width: 6, points: [0, 100, 1000, 100] },
        { color: '#000000', width: 6, points: [0, 400, 1000, 400] },
        { color: '#000000', width: 6, points: [500, 700] },
      ],
    };
    expect(eraserHits(frame, [500, 50, 500, 150])).toEqual([0]);
    expect(eraserHits(frame, [500, 0, 500, 750])).toEqual([0, 1, 2]);
    expect(eraserHits(frame, [900, 700])).toEqual([]);
  });
});

describe('thumbsToRedraw', () => {
  const frames = [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }];

  it('redraws only the frames a flipbook command names', () => {
    const command = { kind: 'flipbook', objectId: 'o1', frameIds: ['f2'] };
    expect(thumbsToRedraw({ type: 'execute', command }, 'o1', frames)).toEqual(['f2']);
    expect(thumbsToRedraw({ type: 'undo', command }, 'o1', frames)).toEqual(['f2']);
  });

  it('skips frames that are gone and changes to other objects', () => {
    expect(thumbsToRedraw({ type: 'execute', command: { kind: 'flipbook', objectId: 'o1', frameIds: ['f9'] } }, 'o1', frames)).toEqual([]);
    expect(thumbsToRedraw({ type: 'execute', command: { kind: 'flipbook', objectId: 'o2', frameIds: ['f1'] } }, 'o1', frames)).toEqual([]);
  });

  it('redraws everything for anything else', () => {
    expect(thumbsToRedraw({ type: 'clear', command: null }, 'o1', frames)).toBe('all');
    expect(thumbsToRedraw({ type: 'execute', command: { label: 'group' } }, 'o1', frames)).toBe('all');
    expect(thumbsToRedraw({ type: 'redo', command: { kind: 'updateObject', objectId: 'o1' } }, 'o1', frames)).toBe('all');
  });
});

describe('page side helpers', () => {
  it('a locked flipbook cannot be edited', () => {
    expect(canEdit({ type: 'flipbook', locked: false })).toBe(true);
    expect(canEdit({ type: 'flipbook', locked: true })).toBe(false);
    expect(canEdit({ type: 'caption', locked: false })).toBe(false);
  });

  it('places a new 4:3 flipbook inside the panel, or in the middle of the page', () => {
    const page = { panels: [{ id: 'p1', x: 100, y: 200, w: 1000, h: 500 }] };
    expect(newFlipbookBox(page, 'p1')).toEqual({ x: 300, y: 225, w: 600, h: 450, panelId: 'p1' });
    expect(newFlipbookBox({ panels: [] }, null)).toEqual({ x: 320, y: 652, w: 600, h: 450, panelId: null });
    const small = { panels: [{ id: 'p2', x: 0, y: 0, w: 400, h: 600 }] };
    expect(newFlipbookBox(small, 'p2')).toEqual({ x: 20, y: 165, w: 360, h: 270, panelId: 'p2' });
  });
});

describe('keyAction while a cartoon is playing', () => {
  const playing = { playing: true };

  it('Space and Esc stop, and nothing else does anything', () => {
    expect(keyAction(key(' '), playing)).toBe('stop');
    expect(keyAction(key('Escape'), playing)).toBe('stop');
    // Esc stops the cartoon; it must not close the studio out from under it.
    expect(keyAction(key('Escape'), playing)).not.toBe('done');
    for (const k of ['ArrowLeft', 'ArrowRight', 'n', 'z', 'y', 'a', 'Delete']) {
      expect(keyAction(key(k), playing)).toBeNull();
    }
    expect(keyAction(key('z', { ctrlKey: true }), playing)).toBeNull();
  });

  it('means what it always did while nothing is playing', () => {
    expect(keyAction(key(' '), { playing: false })).toBe('play');
    expect(keyAction(key('Escape'), { playing: false })).toBe('done');
    expect(keyAction(key('ArrowRight'), { playing: false })).toBe('next');
    expect(keyAction(key(' '))).toBe('play'); // no options at all, as before
  });
});

describe('once, loop and there and back', () => {
  it('offers exactly the three ways a cartoon can play', () => {
    expect(PLAY_MODES.map((m) => m.id)).toEqual(['once', 'loop', 'pingpong']);
    expect(PLAY_MODES.map((m) => m.label)).toEqual(['Play once', 'Loop', 'There and back']);
  });

  it('reads the saved settings, and an old book still loops', () => {
    expect(playMode({ loop: true })).toBe('loop');
    expect(playMode({ loop: true, pingpong: false })).toBe('loop');
    expect(playMode({ loop: true, pingpong: true })).toBe('pingpong');
    expect(playMode({ loop: false })).toBe('once');
    expect(playMode({})).toBe('loop'); // no loop field means it loops, as before
    expect(playMode(null)).toBe('loop');
  });

  it('writes loop and pingpong, and never writes a field at its default', () => {
    expect(modePatch('once')).toEqual({ loop: false, pingpong: false });
    expect(modePatch('loop')).toEqual({ loop: true, pingpong: false });
    expect(modePatch('pingpong')).toEqual({ loop: true, pingpong: true });
    // There and back is a loop with pingpong on; edits.setPlayback deletes a
    // pingpong sent as false, so switching back to Loop writes no field at all.
    for (const mode of ['once', 'loop', 'pingpong']) {
      expect(playMode(modePatch(mode))).toBe(mode);
    }
  });
});

describe('Cinema Play decides its own size', () => {
  it('keeps the big play stage while a frame fits in 16 ms', () => {
    expect(PLAY_FRAME_BUDGET_MS).toBe(16);
    expect(playLayoutFor(0)).toBe('play');
    expect(playLayoutFor(9.5)).toBe('play');
    expect(playLayoutFor(16)).toBe('play'); // exactly the budget is still fine
  });

  it('falls back to the 800 x 600 drawing stage past the budget', () => {
    expect(playLayoutFor(16.5)).toBe('draw');
    expect(playLayoutFor(40)).toBe('draw');
    expect(playLayoutFor(Number.NaN)).toBe('play'); // an unmeasurable tick is not a reason to shrink
  });

  it('says which frame is showing in both counters', () => {
    expect(frameLabel(0, 4)).toBe('Frame 1 of 4');
    expect(frameLabel(3, 4)).toBe('Frame 4 of 4');
    expect(frameLabel(9, 4)).toBe('Frame 4 of 4'); // never past the last frame
    expect(frameLabel(0, 0)).toBe('No frames yet');
  });
});
