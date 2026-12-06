// @vitest-environment jsdom
/**
 * The first-run help over the stage (src/ui/shellHint.js): three big buttons
 * on an empty page, and a one-time note on the sample comic. The editor and
 * localStorage are stubs, so only the wiring is exercised.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setupShellHint } from '../../src/ui/shellHint.js';

/** An editor stub that keeps listeners and can emit like the real one. */
function stubEditor({ id = 'comic-1', objects = [] } = {}) {
  const listeners = new Map();
  const page = { id: 'page-1', objects };
  return {
    comic: { id },
    currentPage: page,
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    },
    emit(name) {
      for (const fn of listeners.get(name) || []) fn();
    },
    page,
  };
}

function fakeStorage(value = null) {
  return { getItem: vi.fn(() => value), setItem: vi.fn() };
}

function build(options = {}) {
  const editor = options.editor || stubEditor();
  const openTool = options.openTool || vi.fn();
  const storage = options.storage || fakeStorage();
  const hint = setupShellHint(editor, {
    openTool,
    isDrawing: options.isDrawing || (() => false),
    sampleId: options.sampleId === undefined ? null : options.sampleId,
    storage,
  });
  return { editor, openTool, storage, hint, element: hint.element };
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.querySelectorAll('dialog').forEach((d) => d.remove());
});

describe('the three big buttons on an empty page', () => {
  it('shows Pick panels, Add a character and Add a bubble', () => {
    const { element } = build();
    const buttons = [...element.querySelectorAll('[data-hint-tool]')];
    expect(buttons.map((b) => b.dataset.hintTool)).toEqual(['layout', 'character', 'bubble']);
    expect(buttons.map((b) => b.textContent.trim())).toEqual([
      '🔲 Pick panels', '🧍 Add a character', '💬 Add a bubble',
    ]);
    expect(element.hidden).toBe(false);
  });

  it('opens the same tool the rail would', () => {
    const { element, openTool } = build();
    element.querySelector('[data-hint-tool="bubble"]').click();
    expect(openTool).toHaveBeenCalledWith('bubble');
  });

  it('goes away once the page has an object', () => {
    const { editor, element, hint } = build();
    editor.page.objects.push({ id: 'bubble-1', type: 'bubble' });
    editor.emit('change');
    hint.refresh();
    expect(element.hidden).toBe(true);
  });

  it('comes back on a page that is empty again', () => {
    const { editor, element, hint } = build();
    editor.page.objects.push({ id: 'bubble-1', type: 'bubble' });
    hint.refresh();
    editor.page.objects.length = 0;
    editor.emit('page');
    expect(element.hidden).toBe(false);
  });

  it('waits while the pen is down (drawing mode)', () => {
    let drawing = true;
    const { element, hint } = build({ isDrawing: () => drawing });
    expect(hint.refresh && element.hidden).toBe(true);
    drawing = false;
    hint.refresh();
    expect(element.hidden).toBe(false);
  });

  it('waits while a dialog is open', () => {
    const { element, hint } = build();
    const dialog = document.createElement('dialog');
    document.body.append(dialog);
    dialog.setAttribute('open', '');
    hint.refresh();
    expect(element.hidden).toBe(true);
    dialog.removeAttribute('open');
    hint.refresh();
    expect(element.hidden).toBe(false);
  });

  it('lets clicks through everywhere except the buttons', () => {
    const { element } = build();
    // The container is transparent to the mouse; only the buttons take a click.
    expect(element.classList.contains('shell-hint')).toBe(true);
    for (const button of element.querySelectorAll('[data-hint-tool]')) {
      expect(button.classList.contains('shell-big')).toBe(true);
    }
  });
});

describe('the one-time note on the sample comic', () => {
  const SAMPLE = 'sample-1';

  function note(element) {
    return element.querySelector('[data-shell-note]');
  }

  it('shows on the sample comic and remembers a dismissal', () => {
    const { element, storage, hint } = build({ sampleId: SAMPLE, editor: stubEditor({ id: SAMPLE }) });
    expect(note(element).hidden).toBe(false);
    expect(note(element).textContent).toContain('This is a sample comic. Change anything, or start your own.');
    note(element).querySelector('[data-shell-note-close]').click();
    expect(storage.setItem).toHaveBeenCalledWith('comic-studio.sample-note-seen', '1');
    expect(note(element).hidden).toBe(true);
    hint.refresh();
    expect(note(element).hidden).toBe(true);
  });

  it('stays away when it was dismissed before', () => {
    const { element } = build({ sampleId: SAMPLE, editor: stubEditor({ id: SAMPLE }), storage: fakeStorage('1') });
    expect(note(element).hidden).toBe(true);
  });

  it('does not show on a comic that is not the sample', () => {
    const { element } = build({ sampleId: SAMPLE, editor: stubEditor({ id: 'another-comic' }) });
    expect(note(element).hidden).toBe(true);
  });

  it('survives storage that refuses to remember (private browsing)', () => {
    const storage = {
      getItem: () => { throw new Error('no storage'); },
      setItem: () => { throw new Error('no storage'); },
    };
    const { element } = build({ sampleId: SAMPLE, editor: stubEditor({ id: SAMPLE }), storage });
    expect(note(element).hidden).toBe(false);
    expect(() => note(element).querySelector('[data-shell-note-close]').click()).not.toThrow();
    expect(note(element).hidden).toBe(true);
  });
});