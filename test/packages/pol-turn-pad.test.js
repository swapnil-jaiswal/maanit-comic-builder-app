// @vitest-environment jsdom
/* global document -- the jsdom environment, with the pack fetch stubbed below */
/**
 * The Turn pad and the bar's words (polish piece "turnpad", decision 5, 6, 7,
 * 14): one labelled pad with a "Turn" row and a "Tip" row showing their angles
 * and "Flat again"; Tip's arrows are not Forward/Backward's ⬆️ ⬇️; the flips
 * say which way they flip; and a sticker's colour bar is paint (🎨), not a
 * character (🧍).
 *
 * The rows' real layout (one line each, whole) is a browser question and lives
 * in e2e-mobile/mob-sticker-turn.spec.js; here the rule that makes it so is
 * checked on the stylesheet the package injects.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createComic, createObject, createPage } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';
import { setup } from '../../src/packages/objects/index.js';
import { setup as setupCharacters } from '../../src/packages/characters/index.js';
import { setupDock } from '../../src/ui/dock.js';
import SHADED from '../../public/packs/shaded-stickers/pack.json';

/** The real shaded sticker pack, so findItem() sees a recolourable item. */

/** @type {(() => void)[]} */
const running = [];

afterEach(() => {
  while (running.length) running.pop()();
  document.body.innerHTML = '';
});

/**
 * The objects bar on a page holding `objects`.
 * @param {object[]} objects
 */
function make(objects) {
  const comic = createComic('Test');
  const page = createPage('story', '2');
  page.objects.push(...objects);
  comic.pages.push(page);
  const editor = new Editor({ comic });
  editor.setCurrentPage(page.id);
  running.push(setup(editor));
  return { editor, page };
}

/** A sticker on the page. */
function sticker(props = {}) {
  return createObject('sticker', { assetRef: 'blocky-basic/star', x: 100, y: 100, w: 200, h: 200, ...props });
}

/** The bar button whose words include `label`. */
function button(label) {
  return [...document.querySelectorAll('.objects-bar > .objects-button')]
    .find((el) => el.textContent.includes(label));
}

/** One button of the Turn pad. */
function turnButton(key, direction) {
  return document.querySelector(`#objects-turn [data-turn="${key}"][data-direction="${direction}"]`);
}

/** The pad's rows, top to bottom. */
function rows() {
  return [...document.querySelectorAll('#objects-turn .objects-turn-row')];
}

/** The angle a row shows: 'turnY' or 'tipX'. */
function angle(key) {
  return document.querySelector(`#objects-turn .objects-turn-angle[data-angle="${key}"]`).textContent;
}

describe('the Turn pad', () => {
  it('is one labelled row per axis, then Flat again', () => {
    const obj = sticker();
    const { editor } = make([obj]);
    editor.select([obj.id]);
    button('🔄 Turn').click();

    const all = rows();
    expect(all).toHaveLength(3);
    expect(all.map((row) => row.dataset.row || row.textContent.trim())).toEqual(['turnY', 'tipX', 'Flat again']);
    // The words on the pad: a row says which way it moves the sticker.
    expect(all[0].querySelector('.objects-turn-label').textContent).toBe('Turn');
    expect(all[1].querySelector('.objects-turn-label').textContent).toBe('Tip');
    expect(all[2].textContent.trim()).toBe('Flat again');
  });

  it('shows the angle of each row, and moves it a step at a time', () => {
    const obj = sticker();
    const { editor, page } = make([obj]);
    editor.select([obj.id]);
    button('🔄 Turn').click();
    expect(angle('turnY')).toBe('0°');
    expect(angle('tipX')).toBe('0°');

    turnButton('turnY', 1).click();
    turnButton('turnY', 1).click();
    expect(page.objects[0].turnY).toBe(30);
    expect(angle('turnY')).toBe('30°');

    turnButton('tipX', -1).click();
    expect(page.objects[0].tipX).toBe(-15);
    expect(angle('tipX')).toBe('-15°');

    [...document.querySelectorAll('#objects-turn .objects-button')].find((b) => b.textContent === 'Flat again').click();
    expect(angle('turnY')).toBe('0°');
    expect(angle('tipX')).toBe('0°');
  });

  it('says "–" when the chosen stickers are turned differently', () => {
    const one = sticker({ turnY: 15 });
    const two = sticker({ turnY: 30, x: 400 });
    const { editor } = make([one, two]);
    editor.select([one.id, two.id]);
    button('🔄 Turn').click();
    expect(angle('turnY')).toBe('–');
    expect(angle('tipX')).toBe('0°');
  });

  it('tips with arrows that are not Forward and Backward', () => {
    const obj = sticker();
    const { editor } = make([obj]);
    editor.select([obj.id]);
    button('🔄 Turn').click();

    // ⬆️ and ⬇️ already mean "Forward" and "Backward" on this bar: a child who
    // learns them there must not get a tip instead.
    const bar = [...document.querySelectorAll('.objects-bar > .objects-button')].map((b) => b.textContent);
    expect(bar).toContain('⬆️ Forward');
    expect(bar).toContain('⬇️ Backward');
    for (const direction of [-1, 1]) {
      const tipped = turnButton('tipX', direction);
      expect(tipped.textContent).not.toBe('⬆️');
      expect(tipped.textContent).not.toBe('⬇️');
    }
    expect(turnButton('tipX', -1).getAttribute('aria-label')).toBe('Tip it back');
    expect(turnButton('tipX', 1).getAttribute('aria-label')).toBe('Tip it forward');
    // Turning keeps the plain left and right arrows.
    expect(turnButton('turnY', -1).textContent).toBe('⬅️');
    expect(turnButton('turnY', 1).textContent).toBe('➡️');
  });

  it('gives each row its own whole line, and the pad a full-width row in the dock grid', () => {
    const obj = sticker();
    const { editor } = make([obj]);
    editor.select([obj.id]);
    const style = document.getElementById('objects-styles').textContent;
    // A row is a flex line of its own at 100% of the pad, so the label, the two
    // buttons and the angle can never be split across two lines.
    expect(style).toContain('.objects-turn-row {\n  display: flex;\n  flex: 1 1 100%;');
    // The dock lays the bar out as a two-column grid: the pad takes the width.
    expect(style).toContain('.dock-panel.objects-bar > .objects-turn { grid-column: 1 / -1; }');
    // Every control is still a finger target.
    expect(style).toContain('.objects-turn .objects-button { min-width: 44px; }');
  });
});

describe('the bar’s flip buttons', () => {
  it('say which way they flip, and keep the old opening words', () => {
    const obj = sticker();
    const { editor } = make([obj]);
    editor.select([obj.id]);
    expect(button('↔️ Flip').textContent).toBe('↔️ Flip sideways');
    expect(button('↕️ Flip').textContent).toBe('↕️ Flip upside-down');
  });
});

describe('the colour bar’s heading', () => {
  /** Answer the pack fetch from the real pack on disk. */
  function stubPacks() {
    /** @type {typeof fetch} */
    const stub = async (url) => {
      if (String(url).endsWith('shaded-stickers/pack.json')) {
        return { ok: true, json: async () => SHADED };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const before = globalThis.fetch;
    globalThis.fetch = stub;
    return () => { globalThis.fetch = before; };
  }

  it('is paint for a recolourable sticker, and stays a character for expressions', async () => {
    const stopFetch = stubPacks();
    running.push(stopFetch);
    const comic = createComic('Test', 'tall');
    const page = comic.pages[0];
    page.layout = '4';
    const art = createObject('sticker', { assetRef: 'shaded-stickers/shaded-cat', x: 100, y: 100, w: 200, h: 200 });
    page.objects.push(art);
    page.objects.push({
      id: 'char-1', type: 'character', characterId: 'char_jj', x: 400, y: 300, w: 300, h: 600, expression: 'happy',
    });
    comic.characters.push({ id: 'char_jj', name: 'JJ', style: 'blocky' });
    const editor = new Editor({ comic });
    const dock = setupDock(editor);
    running.push(dock.destroy);
    running.push(setupCharacters(editor));

    editor.select([art.id]);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const head = () => dock.element.querySelector('.dock-section[data-section="character"] .dock-section-head');
    expect(head().textContent).toContain('🎨 Sticker colour');
    expect(head().textContent).not.toContain('🧍');
    // Its swatches are still there, one per colour, 44 px each.
    expect(document.querySelectorAll('.characters-pop .characters-tint')).toHaveLength(8);

    editor.select(['char-1']);
    expect(head().textContent).toContain('🧍 Expression');
  });
});
