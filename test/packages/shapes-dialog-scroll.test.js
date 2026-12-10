// @vitest-environment jsdom
/* global document, window -- this test runs in the jsdom environment */
/**
 * The warnings stay readable while the Change shape dialog changes shape
 * under them (review fix 4).
 *
 * They sit in the scrolling part of the dialog, just above the sticky footer,
 * and are scrolled clear of it when they appear. But more than their arrival
 * can push them back under the footer: the preview finishing loading makes the
 * preview box taller, the preview failing swaps the picture for two lines of
 * words, and the copy's result adds a message and "Open it" to the footer,
 * which grows upwards. Each of those has to scroll them clear again.
 *
 * jsdom has no layout, so every box is given by hand — and, the way a browser
 * would, the warnings' box moves up with `dialog.scrollTop` while the footer,
 * being sticky, does not.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { createComic, createPage } from '../../src/format/comic.js';
import { setup } from '../../src/packages/shapes/index.js';
import { renderPageImage } from '../../src/canvas/view.js';

vi.mock('../../src/canvas/view.js', () => ({
  renderPageImage: vi.fn(async () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='),
}));

/** Enough narration that the Wide page cannot hold it. */
const LONG_STORY_WORDS = 2000;

/** A canvas that measures, so the dialog takes its real preview path. */
const FAKE_CANVAS = {
  font: '',
  measureText: (text) => ({ width: String(text).length * 10 }),
};

/** Let every pending promise of the dialog settle (the preview is async). */
async function settle() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('Change shape: the warnings stay clear of the footer', () => {
  let cleanUp = null;

  beforeEach(() => {
    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    // The dialog probes the canvas once, so this has to be in place first.
    window.HTMLCanvasElement.prototype.getContext = () => FAKE_CANVAS;
    renderPageImage.mockClear();
    renderPageImage.mockImplementation(async () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==');
  });

  afterEach(() => {
    if (cleanUp) cleanUp();
    cleanUp = null;
    vi.restoreAllMocks();
    delete window.HTMLCanvasElement.prototype.getContext;
  });

  /**
   * An editor on a Tall comic whose one story page holds too many words for a
   * Wide page, with the dialog's geometry stubbed.
   * @returns {{ dialog: HTMLElement, footer: HTMLElement, area: HTMLElement,
   *   picture: HTMLElement, note: HTMLElement, layout: object, editor: Editor,
   *   scrolled: () => number, scrollTo: (v: number) => void, wheel: () => void }}
   */
  function start() {
    const comic = createComic('Scroll test');
    const page = createPage('story', '1');
    page.narration = 'word '.repeat(LONG_STORY_WORDS).trim();
    comic.pages = [page];
    const editor = new Editor({ comic });
    editor.services = {
      saveNewComic: async (copy) => copy.id,
      openComic: async () => {},
    };
    cleanUp = setup(editor);
    registry.get('change-shape').activate(editor);

    const dialog = document.querySelector('dialog.shapes-dialog');
    const footer = dialog.querySelector('.shapes-footer');
    const area = dialog.querySelector('.shapes-warnings-area');
    const picture = dialog.querySelector('.shapes-preview-image');
    const note = dialog.querySelector('.shapes-preview-note');
    // The warnings are the dialog's own scrolling content, not part of the
    // sticky footer: their box moves with scrollTop and the footer's does not
    // (fix 5). A footer that contained them would make every scroll below lie.
    expect(footer.contains(area)).toBe(false);

    // Content coordinates: what the boxes would be at scrollTop 0.
    const layout = { footerTop: 300, areaTop: 280, areaBottom: 340 };
    let scrollTop = 0;
    Object.defineProperty(dialog, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value) => { scrollTop = value; },
    });
    dialog.getBoundingClientRect = () => ({ top: 100, bottom: 460, height: 360 });
    footer.getBoundingClientRect = () => ({
      top: layout.footerTop, bottom: 460, height: 460 - layout.footerTop,
    });
    area.getBoundingClientRect = () => ({
      top: layout.areaTop - scrollTop,
      bottom: layout.areaBottom - scrollTop,
      height: layout.areaBottom - layout.areaTop,
    });
    return {
      dialog,
      footer,
      area,
      picture,
      note,
      layout,
      editor,
      scrolled: () => scrollTop,
      scrollTo: (value) => { scrollTop = value; },
      /** The child turns the wheel over the dialog. */
      wheel: () => { dialog.dispatchEvent(new window.Event('wheel', { bubbles: true })); },
    };
  }

  /** Pick Wide, which has warnings on this comic, and let the dialog settle. */
  async function pickWide(h) {
    h.dialog.querySelector('.shape-card[data-shape="wide"]').click();
    expect(h.dialog.querySelectorAll('.shapes-warning').length).toBeGreaterThan(0);
    await settle();
  }

  it('scrolls them clear again when the preview finishes loading', async () => {
    const h = start();
    // The preview appearing pushes the warnings down by 120 px.
    h.area.getBoundingClientRect = () => {
      const shift = h.picture.hidden ? 0 : 120;
      return {
        top: h.layout.areaTop + shift - h.scrolled(),
        bottom: h.layout.areaBottom + shift - h.scrolled(),
        height: h.layout.areaBottom - h.layout.areaTop,
      };
    };
    h.dialog.querySelector('.shape-card[data-shape="wide"]').click();
    expect(h.dialog.querySelectorAll('.shapes-warning').length).toBeGreaterThan(0);
    // 40 px for the warnings themselves, then 120 px for the taller preview.
    expect(h.scrolled(), 'the warnings are clear of the footer while the picture loads').toBe(40);
    await vi.waitFor(() => {
      expect(h.picture.hidden, 'the preview picture is shown').toBe(false);
    });
    await settle();
    expect(h.scrolled(), 'the warnings were scrolled clear again when the picture arrived').toBe(160);
  });

  it('scrolls them clear again when the browser has decoded the picture', async () => {
    const h = start();
    // A decode that settles later, the way a phone decodes a big picture after
    // `src` is set: the box only grows to its real height then.
    let decoded = null;
    let grown = false;
    h.picture.decode = () => new Promise((resolve) => { decoded = resolve; });
    h.area.getBoundingClientRect = () => {
      const shift = grown ? 200 : (h.picture.hidden ? 0 : 120);
      return {
        top: h.layout.areaTop + shift - h.scrolled(),
        bottom: h.layout.areaBottom + shift - h.scrolled(),
        height: h.layout.areaBottom - h.layout.areaTop,
      };
    };
    h.dialog.querySelector('.shape-card[data-shape="wide"]').click();
    expect(h.dialog.querySelectorAll('.shapes-warning').length).toBeGreaterThan(0);
    await vi.waitFor(() => {
      expect(h.picture.hidden, 'the preview picture is shown').toBe(false);
    });
    await settle();
    expect(h.scrolled(), 'clear of the footer while the box is still short').toBe(160);
    expect(typeof decoded, 'the dialog asked the picture to decode').toBe('function');
    // The height arrives: 200 px instead of 120, and the warnings move down.
    grown = true;
    decoded();
    await settle();
    expect(h.scrolled(), 'the warnings were scrolled clear again after the decode').toBe(240);
  });

  it("leaves the child's own scroll alone when the picture decodes", async () => {
    const h = start();
    // The picture's decode is slow, the way a phone's is, and the child reads
    // the preview and scrolls while it is still out.
    let decoded = null;
    h.picture.decode = () => new Promise((resolve) => { decoded = resolve; });
    h.area.getBoundingClientRect = () => ({
      top: h.layout.areaTop - h.scrolled(),
      bottom: h.layout.areaBottom - h.scrolled(),
      height: h.layout.areaBottom - h.layout.areaTop,
    });
    await pickWide(h);
    expect(h.scrolled(), 'the warnings were scrolled clear when they arrived').toBe(40);
    // The child turns the wheel, and the dialog follows their finger.
    h.wheel();
    h.scrollTo(300);
    decoded();
    await settle();
    expect(h.scrolled(), "the decode left the child's scroll where the child put it").toBe(300);
  });

  it('keeps the place of a child who scrolled while the picture was being made', async () => {
    const h = start();
    // A decode that settles later, and a wheel the browser has not acted on
    // yet: the child is scrolling, but `scrollTop` is still where this code put
    // it, so the position alone would take the wheel for the code's own scroll.
    let decoded = null;
    let grown = false;
    h.picture.decode = () => new Promise((resolve) => { decoded = resolve; });
    const area = h.area.getBoundingClientRect;
    h.area.getBoundingClientRect = () => {
      const shift = grown ? 200 : (h.picture.hidden ? 0 : 120);
      const now = area();
      return { top: now.top + shift, bottom: now.bottom + shift, height: now.height };
    };
    await pickWide(h);
    expect(h.scrolled(), 'the warnings were scrolled clear while the picture loaded').toBe(160);
    h.wheel();
    expect(h.scrolled(), 'the wheel has not moved the dialog yet').toBe(160);
    grown = true;
    decoded();
    await settle();
    expect(h.scrolled(), 'the decode did not pull the dialog back from the child').toBe(160);
  });

  it('re-scrolls when the browser trims the scroll and the child did not', async () => {
    const h = start();
    // The browser trims the scroll range itself -- a shorter preview box, or
    // scroll anchoring after a reflow -- with nobody touching anything. That
    // moved `scrollTop`, but it is not the child, so the warnings must still be
    // scrolled clear when the picture arrives.
    let decoded = null;
    let grown = false;
    h.picture.decode = () => new Promise((resolve) => { decoded = resolve; });
    const area = h.area.getBoundingClientRect;
    h.area.getBoundingClientRect = () => {
      const shift = grown ? 200 : (h.picture.hidden ? 0 : 120);
      const now = area();
      return { top: now.top + shift, bottom: now.bottom + shift, height: now.height };
    };
    await pickWide(h);
    expect(h.scrolled(), 'the warnings were scrolled clear while the picture loaded').toBe(160);
    h.scrollTo(120); // the browser's own trim: no wheel, no finger, no key
    grown = true;
    decoded();
    await settle();
    expect(h.scrolled(), 'the trim was not taken for the child scrolling').toBe(240);
  });

  it('leaves a child who is scrolling alone when the picture fails', async () => {
    let fail = null;
    renderPageImage.mockImplementation(() => new Promise((resolve, reject) => { fail = reject; }));
    const h = start();
    const area = h.area.getBoundingClientRect;
    h.area.getBoundingClientRect = () => {
      // The failure note takes two lines where the picture would have been.
      const failed = h.note.textContent.startsWith('The picture could not be made');
      const now = area();
      const shift = failed ? 120 : 0;
      return { top: now.top + shift, bottom: now.bottom + shift, height: now.height };
    };
    h.dialog.querySelector('.shape-card[data-shape="wide"]').click();
    expect(h.dialog.querySelectorAll('.shapes-warning').length).toBeGreaterThan(0);
    expect(h.scrolled(), 'the warnings were clear of the footer while the picture was made').toBe(40);
    // The renderer is loaded on the fly, so the call is a moment after the tap.
    await settle();
    expect(typeof fail, 'the dialog asked for the picture').toBe('function');
    h.wheel();
    fail(new Error('no picture'));
    await settle();
    expect(h.note.textContent).toBe('The picture could not be made, but Change still works.');
    expect(h.scrolled(), 'the failure did not pull the dialog back from the child').toBe(40);
  });

  it('scrolls them clear again when the preview fails', async () => {
    renderPageImage.mockImplementation(async () => { throw new Error('no picture'); });
    const h = start();
    // The failure note takes two lines where the picture would have been.
    h.area.getBoundingClientRect = () => {
      const failed = h.note.textContent.startsWith('The picture could not be made');
      const shift = failed ? 120 : 0;
      return {
        top: h.layout.areaTop + shift - h.scrolled(),
        bottom: h.layout.areaBottom + shift - h.scrolled(),
        height: h.layout.areaBottom - h.layout.areaTop,
      };
    };
    await pickWide(h);
    expect(h.note.textContent).toBe('The picture could not be made, but Change still works.');
    expect(h.scrolled(), 'the warnings were scrolled clear again when the picture failed').toBe(160);
  });

  it('scrolls them clear again when the copy result makes the footer taller', async () => {
    const h = start();
    // The message and "Open it" grow the footer upwards from 300 to 240.
    h.footer.getBoundingClientRect = () => {
      const message = h.dialog.querySelector('.shapes-message').textContent;
      const top = message ? 240 : h.layout.footerTop;
      return { top, bottom: 460, height: 460 - top };
    };
    await pickWide(h);
    expect(h.scrolled(), 'the warnings start clear of the short footer').toBe(40);
    h.dialog.querySelector('.shapes-copy-page').click();
    await vi.waitFor(() => {
      expect(h.dialog.querySelector('.shapes-message').textContent).toContain('in My comics');
    });
    await settle();
    expect(h.scrolled(), 'the warnings were scrolled clear again when the copy was made').toBe(100);
  });

  it('shows their first line when they are taller than the room above the footer', () => {
    const h = start();
    // Six warning lines: taller than the 200 px between the dialog's top (100)
    // and the footer (300). Aligning the bottom would push the first line off
    // the top, so their top is lined up with the dialog's visible top instead.
    h.area.getBoundingClientRect = () => ({
      top: 280 - h.scrolled(),
      bottom: 580 - h.scrolled(),
      height: 300,
    });
    h.dialog.querySelector('.shape-card[data-shape="wide"]').click();
    expect(h.dialog.querySelectorAll('.shapes-warning').length).toBeGreaterThan(0);
    expect(h.scrolled(), 'the first line sits at the top of the dialog').toBe(180);
    expect(h.area.getBoundingClientRect().top).toBe(100);
  });
});
