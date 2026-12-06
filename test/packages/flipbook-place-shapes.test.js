import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { newFlipbookBox, objectCentre } from '../../src/packages/flipbook/place.js';
import { PAGE_SIZES, SHAPES } from '../../src/format/shapes.js';

/** The source of the module under test, for the "no Tall page size" check. */
const SOURCE = readFileSync(fileURLToPath(new URL('../../src/packages/flipbook/place.js', import.meta.url)), 'utf8');

/** A page with no saved panels: the new box goes in the middle of the page. */
const noPanels = { panels: [] };

/**
 * Is the box wholly on the page?
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @param {{ width: number, height: number }} size
 */
function inside(box, size) {
  return box.x >= 0
    && box.y >= 0
    && box.x + box.w <= size.width
    && box.y + box.h <= size.height;
}

describe('newFlipbookBox on every shape', () => {
  it('puts a box with no panel wholly inside a tall, wide and square page', () => {
    for (const shape of SHAPES) {
      const size = PAGE_SIZES[shape];
      const box = newFlipbookBox(noPanels, null, size);
      expect(box.panelId, shape).toBe(null);
      expect(inside(box, size), `${shape}: ${JSON.stringify(box)}`).toBe(true);
    }
  });

  it('is 600 x 450, the biggest 4:3 box it allows, on all three pages', () => {
    for (const shape of SHAPES) {
      const box = newFlipbookBox(noPanels, null, PAGE_SIZES[shape]);
      expect({ w: box.w, h: box.h }, shape).toEqual({ w: 600, h: 450 });
    }
  });

  it('centres the box on the page within one unit, on every shape', () => {
    for (const shape of SHAPES) {
      const size = PAGE_SIZES[shape];
      const box = newFlipbookBox(noPanels, null, size);
      expect(Math.abs(box.x + box.w / 2 - size.width / 2), shape).toBeLessThanOrEqual(1);
      expect(Math.abs(box.y + box.h / 2 - size.height / 2), shape).toBeLessThanOrEqual(1);
    }
  });

  it('keeps the 4:3 shape of the box on every shape', () => {
    for (const shape of SHAPES) {
      const box = newFlipbookBox(noPanels, null, PAGE_SIZES[shape]);
      expect(box.w / box.h, shape).toBeCloseTo(4 / 3, 2);
    }
  });

  it('scales the box down to fit a page too small for 600 x 450', () => {
    // Not a shape the app can save, but the arithmetic must never overflow.
    const tiny = { width: 400, height: 300 };
    const box = newFlipbookBox(noPanels, null, tiny);
    expect(inside(box, tiny)).toBe(true);
    expect(box.w / box.h).toBeCloseTo(4 / 3, 2);
  });
});

describe('newFlipbookBox inside a panel', () => {
  it('is unchanged from the Tall base when the page is Tall', () => {
    const page = { panels: [{ id: 'p1', x: 100, y: 200, w: 1000, h: 500 }] };
    expect(newFlipbookBox(page, 'p1', PAGE_SIZES.tall)).toEqual({ x: 300, y: 225, w: 600, h: 450, panelId: 'p1' });
    const small = { panels: [{ id: 'p2', x: 0, y: 0, w: 400, h: 600 }] };
    expect(newFlipbookBox(small, 'p2', PAGE_SIZES.tall)).toEqual({ x: 20, y: 165, w: 360, h: 270, panelId: 'p2' });
  });

  it('fits inside the panel and inside the page on every shape', () => {
    const panel = { id: 'p1', x: 120, y: 220, w: 900, h: 500 };
    const page = { panels: [panel] };
    for (const shape of SHAPES) {
      const size = PAGE_SIZES[shape];
      const box = newFlipbookBox(page, 'p1', size);
      expect(box.panelId, shape).toBe('p1');
      expect(box.x, shape).toBeGreaterThanOrEqual(panel.x);
      expect(box.y, shape).toBeGreaterThanOrEqual(panel.y);
      expect(box.x + box.w, shape).toBeLessThanOrEqual(panel.x + panel.w);
      expect(box.y + box.h, shape).toBeLessThanOrEqual(panel.y + panel.h);
      expect(inside(box, size), shape).toBe(true);
    }
  });

  it('follows the panel, not the page shape', () => {
    const page = { panels: [{ id: 'p1', x: 100, y: 200, w: 1000, h: 500 }] };
    expect(newFlipbookBox(page, 'p1', PAGE_SIZES.wide)).toEqual(newFlipbookBox(page, 'p1', PAGE_SIZES.tall));
  });

  it('falls back to the page when the panel id is not on it', () => {
    for (const shape of SHAPES) {
      const size = PAGE_SIZES[shape];
      const box = newFlipbookBox({ panels: [{ id: 'p1', x: 0, y: 0, w: 10, h: 10 }] }, 'gone', size);
      expect(box.panelId, shape).toBe(null);
      expect(inside(box, size), shape).toBe(true);
    }
  });
});

describe('objectCentre on a Wide page', () => {
  it('is the centre of the turned box, not of the unrotated one', () => {
    const size = PAGE_SIZES.wide;
    const box = newFlipbookBox(noPanels, null, size);
    const turned = { ...box, rotation: 30 };
    const radians = (30 * Math.PI) / 180;
    const wanted = {
      x: box.x + (box.w / 2) * Math.cos(radians) - (box.h / 2) * Math.sin(radians),
      y: box.y + (box.w / 2) * Math.sin(radians) + (box.h / 2) * Math.cos(radians),
    };
    const centre = objectCentre(turned);
    expect(centre.x).toBeCloseTo(wanted.x, 6);
    expect(centre.y).toBeCloseTo(wanted.y, 6);
    // The rule bites: a turned box is not centred on x + w/2, y + h/2.
    expect(Math.abs(centre.x - (box.x + box.w / 2))).toBeGreaterThan(1);
    expect(Math.abs(centre.y - (box.y + box.h / 2))).toBeGreaterThan(1);
  });

  it('is the middle of the box when it is not turned', () => {
    const box = newFlipbookBox(noPanels, null, PAGE_SIZES.wide);
    expect(objectCentre(box)).toEqual({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
  });
});

describe('place.js no longer knows the Tall page size', () => {
  it('does not import PAGE_SIZE and has no page size written out', () => {
    expect(SOURCE).not.toMatch(/\bPAGE_SIZE\b/);
    expect(SOURCE).not.toMatch(/1240|1754/);
    expect(SOURCE).not.toMatch(/A4 portrait/i);
  });
});
