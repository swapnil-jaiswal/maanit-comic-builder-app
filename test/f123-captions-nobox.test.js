// @vitest-environment jsdom
/**
 * "No box" captions (piece D1): words straight on the picture, letters chosen
 * to read, two ready-made looks and three snap buttons.
 *
 * The drawing is checked through the caption renderer itself, with a small
 * fake Fabric: the question is which parts are made at all, so a "No box"
 * caption is asked to have no Rect and no Path - no paper, and with it no box
 * line - and the words on their own.
 *
 * The comic checker (src/format/comic.js) is deliberately not asked here: the
 * 'none' value reaches it with piece A1's format change, and the join runs the
 * full check (D1.progress.txt says so too).
 */
import { describe, expect, it, vi } from 'vitest';
import { chooseInk, averageLuminance, luminance, INK_ON_DARK, INK_ON_LIGHT } from '../src/packages/captions/contrast.js';
import {
  NO_BOX, NO_BOX_LOOKS, NO_BOX_OUTLINE_WIDTH, SNAP_MARGIN, drawsPaper, frameFor, isNoBox, noBoxPatch, pickPatch, snapPatch,
} from '../src/packages/captions/noBox.js';
import { createObject } from '../src/format/comic.js';

// The renderer measures with a canvas, which jsdom has no context for: the
// measurement itself is another package's business, so it is answered here.
vi.mock('../src/core/textFit.js', async (importOriginal) => ({
  ...(await importOriginal()),
  canvasMeasure: () => () => 10,
  needsLetterWrap: () => false,
}));

/** A caption as createObject() gives it, with the fields this piece changes. */
function caption(props = {}) {
  return { ...createObject('caption', { text: 'Later that night...', w: 400, h: 120, x: 100, y: 100 }), ...props };
}

describe('choosing letters that read on the picture', () => {
  it('reads brightness the way the eye does', () => {
    expect(luminance([0, 0, 0])).toBe(0);
    expect(luminance([255, 255, 255])).toBeCloseTo(1, 5);
    // Green looks brighter than red, which looks brighter than blue.
    expect(luminance([0, 255, 0])).toBeGreaterThan(luminance([255, 0, 0]));
    expect(luminance([255, 0, 0])).toBeGreaterThan(luminance([0, 0, 255]));
  });

  it('picks white letters with a black outline on a dark area', () => {
    expect(chooseInk([[10, 12, 20, 255], [40, 30, 60, 255], [0, 0, 0, 255]])).toEqual(INK_ON_DARK);
    expect(chooseInk([[10, 12, 20]])).toMatchObject({ color: '#ffffff', outlineColor: '#000000' });
  });

  it('picks dark letters with a light outline on a light area', () => {
    expect(chooseInk([[250, 250, 250, 255], [255, 255, 255, 255]])).toEqual(INK_ON_LIGHT);
    expect(chooseInk([{ r: 245, g: 240, b: 230 }])).toMatchObject({ color: '#000000', outlineColor: '#ffffff' });
  });

  it('ignores the see-through parts and copes with nothing to sample', () => {
    // White paper with two holes punched in it is still white paper.
    expect(averageLuminance([[255, 255, 255, 255], [0, 0, 0, 0], null])).toBeCloseTo(1, 5);
    expect(averageLuminance([])).toBe(1);
    expect(chooseInk([])).toEqual(INK_ON_LIGHT);
  });

  it('gives a busy mix of colours one answer, not a flicker', () => {
    const busy = [[0, 0, 0], [255, 255, 255], [20, 20, 20], [240, 240, 240]];
    const ink = chooseInk(busy);
    const twice = chooseInk(busy);
    expect(ink).toEqual(twice);
    expect([INK_ON_DARK, INK_ON_LIGHT]).toContainEqual(ink);
  });
});

describe('a caption with no box', () => {
  it('is a caption whose box is none, and draws no paper at all', () => {
    const plain = caption();
    expect(isNoBox(plain)).toBe(false);
    expect(drawsPaper(plain)).toBe(true);
    expect(isNoBox(caption({ box: NO_BOX }))).toBe(true);
    expect(drawsPaper(caption({ box: NO_BOX }))).toBe(false);
    // Every shape a child could pick before is still paper.
    for (const box of ['square', 'rounded', 'torn', undefined]) {
      expect(drawsPaper(caption({ box }))).toBe(true);
    }
  });

  it('turns on the thin letter outline and the ink that reads, in one patch', () => {
    const object = caption({ color: '#000000', box: 'square' });
    const patch = noBoxPatch(object, INK_ON_DARK);
    expect(patch).toMatchObject({
      box: 'none',
      color: '#ffffff',
      outlineColor: '#000000',
      outlineWidth: NO_BOX_OUTLINE_WIDTH,
    });
    // A thin outline is the outline the panel already offers: 3 page units.
    expect(NO_BOX_OUTLINE_WIDTH).toBe(3);
  });

  it('writes only what changes, so a second tap is no second undo step', () => {
    const dark = caption({ box: 'none', color: '#ffffff', outlineColor: '#000000', outlineWidth: 3 });
    expect(noBoxPatch(dark, INK_ON_DARK)).toEqual({ box: 'none' });
  });

  it('picks letters for any caption without taking its box away', () => {
    const object = caption({ color: '#000000', box: 'rounded' });
    const patch = pickPatch(object, INK_ON_DARK);
    expect(patch).toEqual({ color: '#ffffff', outlineColor: '#000000', outlineWidth: 3 });
    expect(patch.box).toBeUndefined();
  });
});

describe('the two ready-made looks', () => {
  const look = (id) => NO_BOX_LOOKS.find((entry) => entry.id === id);

  it('has a story title and a place and time', () => {
    expect(NO_BOX_LOOKS.map((entry) => entry.label)).toEqual(['Story title', 'Place and time']);
    for (const entry of NO_BOX_LOOKS) expect(entry.patch.box).toBe(NO_BOX);
  });

  it('gives the story title big letters across the top', () => {
    expect(look('story-title').patch).toMatchObject({ fontSize: 80, bold: true, align: 'center' });
    expect(look('story-title').place).toBe('top');
  });

  it('gives the place and time small letters in the corner, and no words', () => {
    expect(look('place-time').patch).toMatchObject({ fontSize: 28, align: 'left' });
    expect(look('place-time').place).toBe('corner');
    // The example is a placeholder in the panel, never typed into the caption.
    for (const entry of NO_BOX_LOOKS) expect(entry.patch.text).toBeUndefined();
    expect(look('place-time').hint).toContain('Later that night');
  });
});

describe('snapping to the panel', () => {
  const page = { panels: [{ id: 'p1', x: 100, y: 200, w: 600, h: 500 }] };

  it('finds the frame of the panel the caption is in', () => {
    expect(frameFor(page, caption({ panelId: 'p1' }))).toEqual({ x: 100, y: 200, w: 600, h: 500 });
    expect(frameFor({ panels: [] }, caption())).toBeNull();
    // No panelId: the panel nearest the caption answers.
    expect(frameFor(page, caption({ x: 620, y: 620, w: 40, h: 40 }))).toEqual({ x: 100, y: 200, w: 600, h: 500 });
  });

  it('moves to the top, the bottom and the corner with a small margin', () => {
    const object = caption({ w: 300, h: 100 });
    const frame = frameFor(page, object);
    // Top: centred across the panel's top edge.
    expect(snapPatch(object, frame, 'top')).toEqual({ x: 250, y: 200 + SNAP_MARGIN });
    // Bottom: centred on its foot.
    expect(snapPatch(object, frame, 'bottom')).toEqual({ x: 250, y: 700 - SNAP_MARGIN - 100 });
    // Corner: the top-left of the panel.
    expect(snapPatch(object, frame, 'corner')).toEqual({ x: 100 + SNAP_MARGIN, y: 200 + SNAP_MARGIN });
  });

  it('never moves a caption out of its panel', () => {
    const huge = caption({ w: 900, h: 100 });
    const frame = { x: 0, y: 0, w: 600, h: 400 };
    for (const place of ['top', 'bottom', 'corner']) {
      const at = snapPatch(huge, frame, place);
      expect(at.x).toBeGreaterThanOrEqual(frame.x);
      expect(at.y).toBeGreaterThanOrEqual(frame.y);
    }
    const tall = caption({ w: 100, h: 500 });
    for (const place of ['bottom', 'corner']) {
      expect(snapPatch(tall, frame, place).y).toBeGreaterThanOrEqual(frame.y);
    }
  });

  it('keeps the size of the caption', () => {
    const object = caption({ w: 320, h: 90 });
    const at = snapPatch(object, frameFor(page, object), 'bottom');
    expect(Object.keys(at).sort()).toEqual(['x', 'y']);
  });
});

describe('the caption renderer', () => {
  /** A fake Fabric: enough for the parts to be built and looked at. */
  const fakeFabric = {
    Rect: class Rect { constructor(options) { Object.assign(this, options); this.kind = 'rect'; } set(next) { Object.assign(this, next); } },
    Path: class Path { constructor(d, options) { Object.assign(this, options); this.path = d; this.kind = 'path'; } set(next) { Object.assign(this, next); } },
    Textbox: class Textbox {
      constructor(text, options) { Object.assign(this, options); this.text = text; this.kind = 'textbox'; }
      set(next) { Object.assign(this, next); }
    },
    Text: class Text {
      constructor(text, options) { Object.assign(this, options); this.text = text; this.kind = 'text'; this.width = (options && options.fontSize ? options.fontSize : 40) * 0.6 * String(text).length; this.height = options && options.fontSize ? options.fontSize : 40; }
      set(next) { Object.assign(this, next); }
      getScaledWidth() { return this.width; }
      getScaledHeight() { return this.height; }
    },
    Group: class Group { constructor(parts, options) { this.parts = parts; Object.assign(this, options); this.kind = 'group'; } },
    LayoutManager: class LayoutManager { constructor(layout) { this.layout = layout; } },
    FixedLayout: class FixedLayout {},
  };
  const ctx = (fabric) => ({
    fabric, fontFamily: () => 'core/comic-body', replaceGroupParts: vi.fn(), comic: { page: { width: 1240, height: 1754 } },
  });

  /** The parts the renderer made for one caption. */
  async function partsFor(object) {
    const { renderers } = await import('../src/core/renderers.js');
    await import('../src/packages/captions/index.js');
    const group = await renderers.get('caption').create(object, ctx(fakeFabric));
    return group.parts;
  }

  it('draws paper and a box line for an ordinary caption', async () => {
    const parts = await partsFor(caption({ box: 'square', stroke: '#000000', borderWidth: 5 }));
    expect(parts.map((p) => p.kind)).toEqual(['rect', 'textbox']);
    expect(parts[0].fill).toBe('#fff6c8');
    expect(parts[0].stroke).toBe('#000000');
  });

  it('draws torn paper as a path, as it always did', async () => {
    const parts = await partsFor(caption({ box: 'torn' }));
    expect(parts.map((p) => p.kind)).toEqual(['path', 'textbox']);
  });

  it('draws no Rect and no Path - so no paper and no box line - with No box', async () => {
    const parts = await partsFor(caption({
      box: 'none', stroke: '#000000', borderWidth: 8, outlineColor: '#000000', outlineWidth: 3,
    }));
    expect(parts.map((p) => p.kind)).toEqual(['textbox']);
    expect(parts.some((p) => p.kind === 'rect' || p.kind === 'path')).toBe(false);
    // The words keep their own thin outline, which is the point of No box.
    const words = parts[0];
    expect(words.stroke).toBe('#000000');
    expect(Number(words.strokeWidth)).toBeGreaterThan(0);
  });

  it('draws a fancy title with the fancy parts, not with paper and plain letters', async () => {
    const parts = await partsFor(caption({ fancy: { look: 'hero', colours: 'red', curve: 1, pop: true } }));
    // The real fancy art (fancy/render.js): letters in the title font, and no
    // caption paper or plain caption words.
    const { FANCY_FONT_FAMILY } = await import('../src/packages/captions/fancy/render.js');
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.some((p) => p.kind === 'text' && p.fontFamily === FANCY_FONT_FAMILY)).toBe(true);
    expect(parts.some((p) => p.kind === 'textbox')).toBe(false);
    expect(parts.some((p) => p.kind === 'rect' && p.fill === '#fff6c8')).toBe(false);
  });
});
