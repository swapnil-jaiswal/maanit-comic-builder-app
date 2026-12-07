// @vitest-environment jsdom
/* global HTMLCanvasElement -- provided by the jsdom environment */
/**
 * 🔗 A join is 2 to 4 bubbles (docs/FORMAT.md:183).
 *
 * The format is permissive on purpose: a valid saved page may carry a joinId on
 * one bubble, or on five, and nothing is refused — those bubbles are simply
 * "drawn apart". The renderer is where that promise has to hold: bandPartner()
 * in src/packages/bubbles/index.js draws the one connector behind the first
 * bubble of a join, and it must draw nothing at all unless the group is 2, 3 or
 * 4 bubbles. Before this test, five bubbles sharing a joinId drew a band
 * between the first two, which the format says should never happen.
 *
 * The checks are on what the renderer hands to Fabric: the bubble's parts are
 * built by the real renderer (registered by importing the package) against a
 * small Fabric stand-in, and the band is the part with strokeWidth 0 (the
 * outline has a border, the words have no stroke).
 */
import { describe, expect, it } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { renderers } from '../../src/core/renderers.js';
// Registering the bubble renderer is the side effect this test needs.
import '../../src/packages/bubbles/index.js';

/** A stand-in for the Fabric classes the bubble renderer builds. */
function makeFabric() {
  class Shape {
    constructor(props = {}) {
      Object.assign(this, props);
    }

    set(props) {
      Object.assign(this, props);
      return this;
    }
  }
  /** Path takes its path data first, then the options, like Fabric's own. */
  class Path extends Shape {
    constructor(data, props = {}) {
      super(props);
      this.pathData = data;
    }
  }
  class Textbox extends Shape {
    constructor(text, props = {}) {
      super(props);
      this.text = text;
    }
  }
  class Control {
    constructor(props = {}) {
      Object.assign(this, props);
    }
  }
  class Group extends Shape {
    constructor(objects = [], props = {}) {
      super(props);
      this.objects = [...objects];
      this.controls = props.controls || {};
    }

    add(...objects) {
      this.objects.push(...objects);
      return this;
    }
  }
  class FixedLayout {}
  class LayoutManager {
    constructor(layout) {
      this.layout = layout;
    }
  }
  return { Path, Textbox, Control, Group, FixedLayout, LayoutManager };
}

/**
 * jsdom has no canvas, so words are measured by a plain count. The bubbles
 * here carry their own fontSize, so nothing shrinks: the measure only has to
 * not throw.
 */
function stubMeasure() {
  HTMLCanvasElement.prototype.getContext = () => ({
    font: '',
    measureText: (text) => ({ width: String(text).length * 10 }),
  });
}

/** A bubble with a box, ready to place. */
function bubble(props = {}) {
  return createObject('bubble', {
    text: 'Hi!', w: 300, h: 180, fontSize: 24, tail: { x: 80, y: 200 }, ...props,
  });
}

/** One page holding `objects`, and a render context for it. */
function pageContext(objects) {
  const comic = createComic('Test');
  const page = createPage('story', '1');
  page.objects.push(...objects);
  comic.pages.push(page);
  return { comic, ctx: { fabric: makeFabric(), comic, fontFamily: () => 'sans-serif' } };
}

/** The parts the renderer draws for one bubble of a page. */
function partsFor(objects, object) {
  stubMeasure();
  const { ctx } = pageContext(objects);
  const renderer = renderers.get('bubble');
  return renderer.create(object, ctx).objects;
}

/** The join bands among a bubble's parts: the only part with no border. */
function bands(parts) {
  return parts.filter((part) => part.strokeWidth === 0);
}

describe('🔗 A join of 2 to 4 bubbles draws one band', () => {
  for (const size of [2, 3, 4]) {
    it(`joins ${size} bubbles: the first draws the one band and the rest draw none`, () => {
      const group = [];
      for (let i = 0; i < size; i++) group.push(bubble({ x: 40 + i * 320, y: 60, joinId: 'join_four' }));

      const first = bands(partsFor(group, group[0]));
      expect(first).toHaveLength(1);
      // The band runs from this bubble's box to the next member's.
      expect(first[0].fill).toBe(group[0].stroke);

      for (const later of group.slice(1)) {
        expect(bands(partsFor(group, later))).toHaveLength(0);
      }
    });
  }
});

describe('🔗 A join drawn apart draws no band', () => {
  it('draws no band for five bubbles sharing one joinId', () => {
    const group = [];
    for (let i = 0; i < 5; i++) group.push(bubble({ x: 40 + i * 220, y: 60, joinId: 'join_five' }));

    for (const member of group) {
      expect(bands(partsFor(group, member))).toHaveLength(0);
    }
  });

  it('draws no band for six bubbles sharing one joinId', () => {
    const group = [];
    for (let i = 0; i < 6; i++) group.push(bubble({ x: 40 + i * 180, y: 60, joinId: 'join_six' }));

    for (const member of group) {
      expect(bands(partsFor(group, member))).toHaveLength(0);
    }
  });

  it('draws no band for a join of one, and still draws the bubble itself', () => {
    const only = bubble({ x: 40, y: 60, joinId: 'join_one' });
    const parts = partsFor([only], only);

    expect(bands(parts)).toHaveLength(0);
    // The bubble's outline and its words are still drawn.
    expect(parts).toHaveLength(2);
  });

  it('keeps a group of four joined beside a fifth bubble that is not in it', () => {
    const group = [];
    for (let i = 0; i < 4; i++) group.push(bubble({ x: 40 + i * 300, y: 60, joinId: 'join_four' }));
    const apart = bubble({ x: 40, y: 900, joinId: 'join_other' });

    expect(bands(partsFor([...group, apart], group[0]))).toHaveLength(1);
    expect(bands(partsFor([...group, apart], apart))).toHaveLength(0);
  });
});
