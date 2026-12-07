/**
 * The flipbook package's front door: its still-picture renderer, the 🎞️
 * Flipbook tool, and the two buttons that appear on a selected flipbook
 * (▶ Play cartoon and ✏️ Edit frames).
 *
 * A flipbook is placed where the child has a panel selected, otherwise in the
 * middle of the page, and the studio opens at once so they can draw frame 1
 * (plan section 3.2).
 */

import { registry } from '../../core/registry.js';
import { renderers } from '../../core/renderers.js';
import { addObject } from '../../core/edits.js';
import { createObject } from '../../format/comic.js';
import { flipbookRenderer } from './poster.js';
import { openStudio } from './studio.js';
import { openViewer } from './viewer.js';
import { canEdit, newFlipbookBox } from './place.js';

renderers.register(flipbookRenderer);

const STYLE_ID = 'flipbook-index-style';

const CSS = `
.flipbook-bar {
  position: fixed; right: 1rem; bottom: 8.5rem; z-index: 50;
  display: flex; flex-wrap: wrap; gap: 8px; max-width: 20rem;
  padding: 8px; background: #fffdf4;
  border: 3px solid #2f2a3f; border-radius: 16px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.flipbook-bar button {
  min-height: 44px; padding: 0 14px;
  font: 18px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #2f2a3f; border-radius: 14px; cursor: pointer;
}
.flipbook-bar button:hover { background: #ffd43b; }
`;

/** Inject this module's <style> once. */
function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/**
 * A short message in the app's own status bar. A failure (a flipbook that will
 * not go on the page) is sticky, so it waits for ✖ (review 20).
 * @param {string} text
 * @param {{ sticky?: boolean }} [options]
 */
function say(text, { sticky = false } = {}) {
  document.dispatchEvent(new CustomEvent('app-message', {
    detail: sticky ? { message: text, sticky: true } : text,
  }));
}

/**
 * @param {string} label
 * @returns {HTMLButtonElement}
 */
function button(label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  return b;
}

registry.register({
  id: 'flipbook',
  label: 'Flipbook',
  icon: '🎞️',
  group: 'add',
  order: 55,
  oneShot: true,
  activate(editor) {
    const page = editor.currentPage;
    const pageId = editor.currentPageId;
    const selectedId = editor.selection.length === 1 ? editor.selection[0] : null;
    const selected = selectedId ? page.objects.find((o) => o.id === selectedId) : null;
    const box = newFlipbookBox(page, selected && selected.panelId ? selected.panelId : null, editor.comic.page);
    const object = createObject('flipbook', box);
    editor.stack.sealLast();
    try {
      editor.stack.execute(addObject(editor.comic, pageId, object));
    } catch (e) {
      say(e && e.message ? e.message : 'A flipbook could not be added here.', { sticky: true });
      return;
    }
    editor.stack.sealLast();
    editor.select([object.id]);
    openStudio(editor, pageId, object.id);
  },
});

/**
 * The two buttons that follow a selected flipbook, like the expression bar
 * follows a selected character.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} clean-up
 */
export function setup(editor) {
  injectStyle();
  /** @type {HTMLElement | null} */
  let bar = null;

  const removeBar = () => {
    if (bar) bar.remove();
    bar = null;
  };

  /** The one selected flipbook on the current page, or null. */
  const selectedFlipbook = () => {
    const ids = editor.selection;
    if (ids.length !== 1) return null;
    const object = editor.currentPage.objects.find((o) => o.id === ids[0]);
    return object && object.type === 'flipbook' ? object : null;
  };

  const refresh = () => {
    const object = selectedFlipbook();
    if (!object) {
      removeBar();
      return;
    }
    const { id } = object;
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'flipbook-bar';
      bar.setAttribute('role', 'toolbar');
      bar.setAttribute('aria-label', 'Flipbook');
      document.body.append(bar);
    }
    bar.textContent = '';

    const play = button('▶ Play cartoon');
    play.addEventListener('click', () => {
      const now = editor.currentPage.objects.find((o) => o.id === id);
      if (!now || now.type !== 'flipbook') return;
      openViewer(now, { title: editor.comic.title, editor });
    });

    const edit = button('✏️ Edit frames');
    edit.className = 'flipbook-edit-frames';
    edit.addEventListener('click', () => {
      const now = editor.currentPage.objects.find((o) => o.id === id);
      if (!now || now.type !== 'flipbook') return;
      if (!canEdit(now)) {
        say('This flipbook is locked. Unlock it to change its frames.');
        return;
      }
      openStudio(editor, editor.currentPageId, id);
    });

    // A locked flipbook cannot be edited, so it offers no Edit button at all;
    // the check in the click handler above stays for older callers.
    if (canEdit(object)) bar.append(play, edit);
    else bar.append(play);
  };

  const offs = [
    editor.on('selection', refresh),
    editor.on('change', refresh),
    editor.on('page', refresh),
    editor.on('comic', refresh),
  ];
  refresh();

  return () => {
    for (const off of offs) if (typeof off === 'function') off();
    removeBar();
  };
}
