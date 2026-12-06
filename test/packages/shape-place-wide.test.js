/**
 * A duplicate, a paste and a newly added picture on a Wide page land inside
 * that page, not inside the Tall page they were measured against before the
 * shapes work (plan v2 C7, lead note (b)).
 *
 * The callers in objects/index.js and images/index.js pass the live
 * `comic.page`; these tests pin the maths they rely on, on a Wide page.
 */
import { describe, it, expect } from 'vitest';
import { duplicateObject, pasteObjects, DUPLICATE_OFFSET } from '../../src/packages/objects/ops.js';
import { placeOnPage, PAGE_SHARE } from '../../src/packages/images/resize.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';

const WIDE = PAGE_SIZES.wide;

/**
 * Is the box wholly on the page?
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @param {{ width: number, height: number }} size
 */
function inside(box, size) {
  return box.x >= 0 && box.y >= 0 && box.x + box.w <= size.width && box.y + box.h <= size.height;
}

/** A plain image object of the format. */
function picture(over = {}) {
  return { id: 'obj_1', type: 'image', x: 700, y: 400, w: 200, h: 150, rotation: 0, ...over };
}

describe('a duplicate on a Wide page', () => {
  it('lands 30 units along while there is room', () => {
    const copy = duplicateObject(picture(), DUPLICATE_OFFSET, WIDE);
    expect(copy.x).toBe(730);
    expect(copy.y).toBe(430);
    expect(inside(copy, WIDE)).toBe(true);
  });

  it('is pulled back inside the Wide page at its right and bottom edges', () => {
    const copy = duplicateObject(picture({ x: 1700, y: 960 }), DUPLICATE_OFFSET, WIDE);
    expect(copy.x).toBe(WIDE.width - 200);
    expect(copy.y).toBe(WIDE.height - 150);
    expect(inside(copy, WIDE)).toBe(true);
  });

  it('would land outside the Wide page if it had been measured against Tall', () => {
    // The Tall clamp lets y reach 990 (the Wide bottom edge) plus the object's
    // height, so a duplicate measured against Tall hangs off a Wide page.
    const copy = duplicateObject(picture({ x: 1700, y: 960 }), DUPLICATE_OFFSET, WIDE);
    const tall = duplicateObject(picture({ x: 1700, y: 960 }), DUPLICATE_OFFSET);
    expect(inside(tall, WIDE)).toBe(false);
    expect(inside(copy, WIDE)).toBe(true);
  });
});

describe('a paste on a Wide page', () => {
  it('keeps every pasted object inside the Wide page', () => {
    const clipboard = [
      picture({ id: 'obj_1', x: 1690, y: 940, w: 300, h: 200 }),
      picture({ id: 'obj_2', x: 0, y: 0, w: 300, h: 200 }),
    ];
    const pasted = pasteObjects(clipboard, 'page_1', WIDE);
    expect(pasted).toHaveLength(2);
    for (const copy of pasted) {
      expect(inside(copy, WIDE), JSON.stringify(copy)).toBe(true);
      expect(copy.panelId).toBe(null);
    }
    expect(pasted[0].x).toBe(WIDE.width - 300);
    expect(pasted[1].x).toBe(DUPLICATE_OFFSET);
    expect(pasted[1].y).toBe(DUPLICATE_OFFSET);
  });
});

describe('a new picture on a Wide page', () => {
  it('is fitted into the Wide page and centred there', () => {
    const place = placeOnPage(4000, 3000, WIDE.width, WIDE.height);
    expect(inside(place, WIDE)).toBe(true);
    // At most 60% of the page on each side, and the picture's own 4:3 shape.
    expect(place.w).toBeLessThanOrEqual(WIDE.width * PAGE_SHARE);
    expect(place.h).toBeLessThanOrEqual(WIDE.height * PAGE_SHARE);
    expect(place.w / place.h).toBeCloseTo(4000 / 3000, 2);
    expect(Math.abs(place.x + place.w / 2 - WIDE.width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(place.y + place.h / 2 - WIDE.height / 2)).toBeLessThanOrEqual(1);
  });

  it('fits a tall picture into the Wide height, not the Tall height', () => {
    const place = placeOnPage(1000, 4000, WIDE.width, WIDE.height);
    expect(inside(place, WIDE)).toBe(true);
    const tallDefault = placeOnPage(1000, 4000);
    expect(place.h).toBeLessThan(tallDefault.h);
    expect(place.y).toBeLessThan(tallDefault.y);
  });
});
