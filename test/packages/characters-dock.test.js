// @vitest-environment jsdom
/**
 * The characters package joins the one contextual dock (round 2 follow-up).
 *
 * The "Expression"/"Sticker colour" bar and the Add a character picker used to
 * place themselves at the right-hand edge of the window, over the dock that a
 * Tall page puts there. Both panels now join the dock the same way the bubble,
 * caption and sound panels did: the dock moves the element into a section and
 * owns where it sits, while every class name, button and accessible name stays
 * exactly as it was. Without a dock (these unit tests aside) the bar still
 * floats in the corner, so nothing that runs before setupDock() changes.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { registry } from '../../src/core/registry.js';
import { setup as setupCharacters } from '../../src/packages/characters/index.js';
import { setupDock } from '../../src/ui/dock.js';

/** A comic with one placed character and the character it is drawn from. */
function harness() {
  const comic = createComic('Test', 'tall');
  const page = comic.pages[0];
  page.layout = '4';
  page.objects.push({
    id: 'char-1', type: 'character', characterId: 'char_jj', x: 100, y: 300, w: 300, h: 600, expression: 'happy',
  });
  comic.characters.push({ id: 'char_jj', name: 'JJ', style: 'blocky' });
  return new Editor({ comic });
}

describe('the character bar in the dock', () => {
  /** @type {(() => void)[]} */
  const stops = [];

  afterEach(() => {
    while (stops.length) stops.pop()();
    document.body.innerHTML = '';
  });

  it('moves the expression bar into a dock section, buttons and labels untouched', () => {
    const editor = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    stops.push(setupCharacters(editor));

    editor.select(['char-1']);
    const bar = document.querySelector('.characters-pop');
    expect(bar, 'the expression bar is up for a character').not.toBeNull();
    expect(bar.closest('#contextual-dock')).toBe(dock.element);

    const head = dock.element.querySelector('.dock-section[data-section="character"] .dock-section-head');
    expect(head).not.toBeNull();
    expect(head.textContent).toContain('Expression');

    // Every control keeps its words and pressed state.
    const labels = [...bar.querySelectorAll('button')].map((button) => button.textContent);
    expect(labels).toEqual(['😀 Happy', '😢 Sad', '😠 Angry', '😮 Surprised', '✏️ Change look']);
    expect(bar.querySelector('button').getAttribute('aria-pressed')).toBe('true');

    // The dock owns where it sits: no floating corner of its own.
    expect(bar.style.right).toBe('');
    expect(bar.style.bottom).toBe('');
    expect(bar.classList.contains('dock-panel')).toBe(true);
  });

  it('takes the section away when the selection leaves the character', () => {
    const editor = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    stops.push(setupCharacters(editor));

    editor.select(['char-1']);
    expect(document.querySelector('.characters-pop')).not.toBeNull();

    editor.select([]);
    expect(document.querySelector('.characters-pop')).toBeNull();
    expect(dock.element.querySelector('.dock-section[data-section="character"]')).toBeNull();
  });

  it('still floats in the corner when no dock was made', () => {
    const editor = harness();
    stops.push(setupCharacters(editor));

    editor.select(['char-1']);
    const bar = document.querySelector('.characters-pop');
    expect(bar).not.toBeNull();
    expect(bar.style.right).toBe('1rem');
    expect(bar.style.bottom).toBe('8.5rem');
  });
});

describe('the character picker in the dock', () => {
  /** @type {(() => void)[]} */
  const stops = [];

  afterEach(() => {
    while (stops.length) stops.pop()();
    document.body.innerHTML = '';
  });

  it('puts Add a character in a dock section, names and cards untouched', () => {
    const editor = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    stops.push(setupCharacters(editor));

    registry.get('character').activate(editor);
    const picker = document.querySelector('.characters-pop[role="dialog"]');
    expect(picker).not.toBeNull();
    expect(picker.closest('#contextual-dock')).toBe(dock.element);
    expect(dock.element.querySelector('.dock-section[data-section="characters"] .dock-section-head').textContent)
      .toContain('Characters');

    // The card's accessible name is still exactly "🧍 <name>".
    const card = picker.querySelector('button[aria-label="🧍 JJ"]');
    expect(card).not.toBeNull();
    expect(card.classList.contains('characters-card-pick')).toBe(true);
  });
});
