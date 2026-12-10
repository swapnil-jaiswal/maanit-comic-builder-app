// @vitest-environment jsdom
/**
 * FIX-B1: the bars around "➡️ Next panel".
 *
 * - 📄 Add a page? — ✔️ Yes puts the page AND the hero in its first panel, in
 *   one 'next panel' undo step, and keeps it selected (B1-2);
 * - a comic at its page limit adds nothing and says why (B1-2);
 * - Esc answers the question with No and keeps the hero selected (B1-8);
 * - with no dock, the next-panel buttons live in the pose bar's own row: one
 *   floating `.mychars-bar` on the page, never two in the same spot (B1-9);
 * - the paste card's 'pastecard:opened' takes the bars away and its 'closed'
 *   brings them back (B1-12, the contract with images/index.js).
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { LIMITS, createComic, createObject, createPage } from '../../src/format/comic.js';
import { setup } from '../../src/packages/mychars/index.js';

const H = (c) => c.repeat(64);
const PANEL = { id: 'panel_1', x: 40, y: 40, w: 600, h: 500 };

/** One picture character, standing in the page's only panel. */
function comicWithHero() {
  const comic = createComic('next bar');
  const page = comic.pages[comic.pages.length - 1];
  page.panels = [{ ...PANEL }];
  comic.assets[H('a')] = { hash: H('a'), mime: 'image/png', width: 300, height: 600 };
  comic.characters.push({
    id: 'char_1', name: 'Robo', style: 'picture', parts: {}, colors: {}, poses: [{ name: 'standing', hash: H('a') }],
  });
  const object = createObject('character', {
    characterId: 'char_1', expression: 'standing', x: 100, y: 100, w: 120, h: 240, panelId: PANEL.id,
  });
  page.objects.push(object);
  return { comic, page, object };
}

/** The bars, ready, with the hero selected. */
function setUp() {
  const { comic, page, object } = comicWithHero();
  const editor = new Editor({ comic });
  editor.setCurrentPage(page.id);
  const off = setup(editor);
  editor.select([object.id]);
  return { comic, page, object, editor, off };
}

const bars = () => [...document.querySelectorAll('.mychars-bar')];
const inBar = (text) => [...document.querySelectorAll('button')].find((b) => b.textContent === text);

/** Press a key the way a child does, on the page. */
function press(key) {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

afterEach(() => {
  document.body.textContent = '';
});

describe('📄 Add a page?', () => {
  it('adds the page and the hero in its first panel, in one step, still selected', () => {
    const { comic, page, object, editor, off } = setUp();
    const pages = comic.pages.length;

    // The last (only) panel: ] asks, and nothing is added yet.
    press(']');
    expect(document.body.textContent).toContain('📄 Add a page?');
    expect(comic.pages).toHaveLength(pages);

    inBar('✔️ Yes').click();

    expect(comic.pages).toHaveLength(pages + 1);
    const made = comic.pages[comic.pages.findIndex((p) => p.id === page.id) + 1];
    expect(made.objects).toHaveLength(1);
    const copy = made.objects[0];
    expect(copy.characterId).toBe(object.characterId);
    expect(copy.h).toBe(object.h);
    expect(copy.w).toBe(object.w);
    // The editor is on the new page, with the copy selected, and the bar is
    // still there for it — one undo takes the page and the copy away.
    expect(editor.currentPageId).toBe(made.id);
    expect(editor.selection).toEqual([copy.id]);
    expect(bars()).toHaveLength(1);
    editor.stack.undo();
    expect(comic.pages).toHaveLength(pages);
    off();
  });

  it('says why and changes nothing when the comic is full of pages', () => {
    const { comic, page, editor, off } = setUp();
    while (comic.pages.length < LIMITS.maxPages) comic.pages.push(createPage('story', '1'));
    editor.setCurrentPage(page.id);
    const steps = editor.stack.done.length;

    press(']');
    inBar('✔️ Yes').click();

    expect(comic.pages).toHaveLength(LIMITS.maxPages);
    expect(page.objects).toHaveLength(1);
    expect(editor.stack.done).toHaveLength(steps);
    // The reason is said on the bar the child pressed, not lost.
    expect(document.body.textContent).toContain(`up to ${LIMITS.maxPages} pages`);
    // And the hero is still the selected one.
    expect(editor.selection).toHaveLength(1);
    off();
  });

  it('Esc answers No: the question goes, the hero stays selected', () => {
    const { comic, page, object, editor, off } = setUp();
    const pages = comic.pages.length;
    press(']');
    expect(document.body.textContent).toContain('📄 Add a page?');

    press('Escape');

    expect(document.body.textContent).not.toContain('📄 Add a page?');
    expect(document.body.textContent).toContain('➡️ Next panel');
    expect(editor.selection).toEqual([object.id]);
    expect(comic.pages).toHaveLength(pages);
    expect(page.objects).toHaveLength(1);
    off();
  });
});

describe('the bars on a page with no dock', () => {
  it('keeps one .mychars-bar and puts Next panel in its own row', () => {
    const { off } = setUp();

    expect(bars()).toHaveLength(1);
    const bar = bars()[0];
    expect(bar.textContent).toContain('standing');
    // The next-panel buttons stand in the pose bar's row, not in a second
    // floating bar over it.
    expect(bar.textContent).toContain('➡️ Next panel');
    expect(bar.textContent).toContain('🕘 Use again');
    expect(document.body.querySelectorAll('[role="toolbar"]')).toHaveLength(1);
    off();
  });
});

describe('the paste card (the contract with images/index.js)', () => {
  it('takes the bars away while the card is up and brings them back when it closes', () => {
    const { off } = setUp();
    expect(bars()).toHaveLength(1);

    document.dispatchEvent(new CustomEvent('pastecard:opened'));
    expect(bars()).toHaveLength(0);

    document.dispatchEvent(new CustomEvent('pastecard:closed'));
    expect(bars()).toHaveLength(1);

    off();
    // The listeners go with the setup.
    document.dispatchEvent(new CustomEvent('pastecard:opened'));
    expect(document.body.textContent).toBe('');
  });
});
