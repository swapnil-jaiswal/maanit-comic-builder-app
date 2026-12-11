// @vitest-environment jsdom
/**
 * R5: the caption fixes of the f123 review round.
 *
 * 1. "📖 Make my cover title" is a page-1 button: the fancy panel is mounted
 *    without `onCover` on any other page, so the button is not there at all
 *    (before: it was drawn everywhere and its press did nothing).
 * 2. The cover frame is page 1's first panel in reading order, from
 *    effectivePanels() - the same helper the editor places objects with. A new
 *    page whose panels are still empty used to get the whole page minus its
 *    margin, so the hero title was laid out across a page it does not fill.
 * 3. Snap reads its frame from effectivePanels() too, so a caption on a new
 *    multi-panel page snaps into the panel it sits in instead of the page.
 * 4. The fancy title's font is started by the first fancy caption, not at
 *    module import: a comic with no fancy title never fetches it, and
 *    captionsReady() answers at once (its docblock now says the truth: nothing
 *    in the app awaits it, every draw waits for the font itself through the
 *    caption renderer's async create()).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '../src/core/editor.js';
import { createComic, createObject, createPage } from '../src/format/comic.js';
import { effectivePanels } from '../src/packages/panels/effective.js';

// The renderer measures with a canvas, which jsdom has no context for: the
// measurement itself is another package's business, so it is answered here.
vi.mock('../src/core/textFit.js', async (importOriginal) => ({
  ...(await importOriginal()),
  canvasMeasure: () => () => 10,
  needsLetterWrap: () => false,
}));

/** How many times the fancy font was asked for, at module level so the mock can count. */
const fontCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock('../src/packages/captions/fancy/render.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    fancyFontReady: () => {
      fontCalls.count += 1;
      return real.fancyFontReady();
    },
  };
});

const { setup: setupCaptions, captionsReady } = await import('../src/packages/captions/index.js');
const { renderers } = await import('../src/core/renderers.js');

/** A caption as createObject() gives it, placed in page units. */
function caption(x, y, props = {}) {
  return createObject('caption', { x, y, w: 300, h: 90, text: 'Later that night…', ...props });
}

/**
 * An editor on the comic, with a view that samples nothing: neither the snap
 * buttons nor the cover button read the canvas, so a plain stand-in is enough.
 */
function editorOn(comic) {
  const editor = new Editor({ comic });
  editor.view = {
    canvas: null,
    pageToScreen: (p) => p,
    screenToPage: (p) => p,
    requestRender() {},
  };
  return editor;
}

/** The first live button on the page with this spoken name. */
function button(aria) {
  const found = [...document.querySelectorAll('button')]
    .find((b) => b.getAttribute('aria-label') === aria && b.isConnected);
  expect(found, `no button "${aria}" on the page`).toBeTruthy();
  return found;
}

/** The cover button of the fancy panel, or null when the page has no cover. */
function coverButton() {
  return [...document.querySelectorAll('button')]
    .find((b) => b.getAttribute('aria-label') === 'Make my cover title' && b.isConnected) || null;
}

/** A fake Fabric: enough for the caption parts to be built and looked at. */
const fakeFabric = {
  Rect: class Rect { constructor(options) { Object.assign(this, options); this.kind = 'rect'; } set(next) { Object.assign(this, next); } },
  Path: class Path { constructor(d, options) { Object.assign(this, options); this.path = d; this.kind = 'path'; } set(next) { Object.assign(this, next); } },
  Textbox: class Textbox {
    constructor(text, options) { Object.assign(this, options); this.text = text; this.kind = 'textbox'; }
    set(next) { Object.assign(this, next); }
  },
  Text: class Text {
    constructor(text, options) {
      Object.assign(this, options);
      this.text = text;
      this.kind = 'text';
      this.width = (options && options.fontSize ? options.fontSize : 40) * 0.6 * String(text).length;
      this.height = options && options.fontSize ? options.fontSize : 40;
    }
    set(next) { Object.assign(this, next); }
    getScaledWidth() { return this.width; }
    getScaledHeight() { return this.height; }
  },
  Group: class Group { constructor(parts, options) { this.parts = parts; Object.assign(this, options); this.kind = 'group'; } },
  LayoutManager: class LayoutManager { constructor(layout) { this.layout = layout; } },
  FixedLayout: class FixedLayout {},
};
const ctx = {
  fabric: fakeFabric,
  fontFamily: () => 'core/comic-body',
  replaceGroupParts: vi.fn(),
  comic: { page: { width: 1240, height: 1754 } },
};

/** @type {(() => void)[]} */
const stops = [];
afterEach(() => {
  while (stops.length) stops.pop()();
  document.body.innerHTML = '';
});

/** Wire the caption panels to the editor, and clean them up after the test. */
function withCaptions(editor) {
  stops.push(setupCaptions(editor));
  return editor;
}

describe('the fancy title font', () => {
  it('is asked for by the first fancy caption, never at module import', async () => {
    // Importing the package (above) draws nothing and needs no font.
    await captionsReady();
    expect(fontCalls.count).toBe(0);

    const renderer = renderers.get('caption');
    await renderer.create(caption(100, 100), ctx);
    expect(fontCalls.count).toBe(0);

    const fancy = caption(100, 100, { fancy: { look: 'hero', colours: 'red', curve: 0, pop: false } });
    await renderer.create(fancy, ctx);
    expect(fontCalls.count).toBe(1);

    // However many fancy titles follow, the font is fetched once.
    await renderer.create({ ...fancy, id: 'caption_second' }, ctx);
    await renderer.create({ ...fancy, id: 'caption_third' }, ctx);
    expect(fontCalls.count).toBe(1);
  });
});

describe('the snap frame of a caption', () => {
  it('is the panel the caption sits in, on a new page whose panels are still empty', () => {
    const comic = createComic('Test', 'tall');
    const page = createPage('story', '2');
    comic.pages.push(page);
    const frames = effectivePanels(comic, page);
    expect(frames.length).toBe(2);
    const second = frames[1];
    const object = caption(second.x + 60, second.y + 140);
    page.objects.push(object);
    const editor = withCaptions(editorOn(comic));
    editor.setCurrentPage(page.id);

    editor.select([object.id]);
    button('Snap to the top').click();

    const margin = Math.min(24, second.w / 4, second.h / 4);
    const after = page.objects.find((o) => o.id === object.id);
    expect(after.y).toBe(Math.round(second.y + margin));
    expect(after.x).toBeGreaterThanOrEqual(second.x);
    expect(after.x + after.w).toBeLessThanOrEqual(second.x + second.w + 0.01);
  });

  it('keeps the caption inside the second panel when it snaps to the bottom', () => {
    const comic = createComic('Test', 'tall');
    const page = createPage('story', '2');
    comic.pages.push(page);
    const frames = effectivePanels(comic, page);
    const second = frames[1];
    const object = caption(second.x + 60, second.y + 140);
    page.objects.push(object);
    const editor = withCaptions(editorOn(comic));
    editor.setCurrentPage(page.id);

    editor.select([object.id]);
    button('Snap to the bottom').click();

    const margin = Math.min(24, second.w / 4, second.h / 4);
    const after = page.objects.find((o) => o.id === object.id);
    expect(after.y).toBe(Math.round(second.y + second.h - margin - after.h));
  });
});

describe('"Make my cover title"', () => {
  it('is offered on page 1 only', () => {
    const comic = createComic('Space Cats', 'tall');
    const page1 = comic.pages[0];
    const page2 = createPage('story', '2');
    comic.pages.push(page2);
    const first = caption(100, 100, { text: 'One' });
    const second = caption(100, 100, { text: 'Two' });
    page1.objects.push(first);
    page2.objects.push(second);
    const editor = withCaptions(editorOn(comic));

    editor.select([first.id]);
    button('Fancy title').click();
    expect(coverButton()).not.toBeNull();

    editor.setCurrentPage(page2.id);
    editor.select([second.id]);
    button('Fancy title').click();
    expect(coverButton()).toBeNull();
  });

  it('is written across page 1\'s first panel in reading order', () => {
    const comic = createComic('Space Cats', 'tall');
    const page = comic.pages[0];
    page.layout = '4';
    page.panels = [];
    const frames = effectivePanels(comic, page);
    expect(frames.length).toBe(4);
    const first = frames[0];
    const object = caption(200, 900, { text: 'Somewhere' });
    page.objects.push(object);
    const editor = withCaptions(editorOn(comic));

    editor.select([object.id]);
    button('Fancy title').click();
    button('Make my cover title').click();

    const made = page.objects.filter((o) => o.fancy);
    expect(made.length).toBe(2);
    for (const o of made) {
      expect(o.x).toBeGreaterThanOrEqual(first.x);
      expect(o.y).toBeGreaterThanOrEqual(first.y);
      expect(o.x + o.w).toBeLessThanOrEqual(first.x + first.w);
      expect(o.y + o.h).toBeLessThanOrEqual(first.y + first.h);
    }
  });

  it('takes the first panel in reading order, not the one nearest the page corner', () => {
    const comic = createComic('Space Cats', 'tall');
    const page = comic.pages[0];
    // A page saved by a child: a big panel, and a thin strip across the very
    // top of the page. The strip is read first; the big panel's middle is
    // nearer the page's own corner, which is what frameFor(page, null) used.
    const strip = { id: 'panel_strip', x: 600, y: 0, w: 600, h: 80 };
    const big = { id: 'panel_big', x: 40, y: 120, w: 1160, h: 1000 };
    page.panels = [big, strip];
    const object = caption(100, 300, { text: 'Somewhere' });
    page.objects.push(object);
    const editor = withCaptions(editorOn(comic));

    editor.select([object.id]);
    button('Fancy title').click();
    button('Make my cover title').click();

    const made = page.objects.filter((o) => o.fancy);
    expect(made.length).toBe(2);
    for (const o of made) {
      expect(o.x).toBeGreaterThanOrEqual(strip.x);
      expect(o.y).toBeGreaterThanOrEqual(strip.y);
      expect(o.x + o.w).toBeLessThanOrEqual(strip.x + strip.w);
      expect(o.y + o.h).toBeLessThanOrEqual(strip.y + strip.h);
    }
  });
});
