/**
 * Object tools (package "objects", plan item B4; plan B3 "Objects" row).
 *
 * A floating bar of big buttons appears while one or more objects are
 * selected: copy, flip, bring forward, send back, lock, snap to a panel and
 * delete. Copy and paste also answer Ctrl+C, Ctrl+V and Ctrl+D.
 *
 * Every change goes through editor.stack.execute() with commands from
 * src/core/edits.js, inside one stack.transaction() per press, so one Ctrl+Z
 * undoes one press. The comic is read from `editor.comic` each time (never
 * kept here), because opening a file replaces it.
 *
 * The pure parts (new ids, offsets, panel snapping) live in ops.js.
 */
import { addObject, removeObject, reorderObject, updateObject } from '../../core/edits.js';
import { registry } from '../../core/registry.js';
import { duplicateObject, pasteObjects, snapToPanel, flipPatch } from './ops.js';

/** Page units a copy is moved by when it is duplicated or pasted. */
const OFFSET = 30;

/**
 * Objects kept by Ctrl+C, as plain copies. A module variable, so a copy
 * survives a page change and can be pasted onto another page.
 * @type {object[]}
 */
let clipboard = [];

/** The bar and its buttons. Class names start with "objects-". */
const STYLES = `
.objects-bar {
  position: fixed;
  z-index: 30; /* below tool popovers and panels */
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  max-width: calc(100vw - 16px);
  padding: 8px;
  background: #ffffff;
  border: 3px solid #1d1d1d;
  border-radius: 16px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.25);
  font: 18px/1.2 system-ui, sans-serif;
  color: #1d1d1d;
}
.objects-bar[hidden] { display: none; }
.objects-button {
  min-height: 44px;
  padding: 0 12px;
  font: 18px/1 system-ui, sans-serif;
  border: 2px solid #1d1d1d;
  border-radius: 12px;
  background: #f4f4f4;
  color: #1d1d1d;
  cursor: pointer;
}
.objects-button:hover { background: #e6f0ff; }
.objects-button[hidden] { display: none; }
.objects-button[aria-pressed='true'] { background: #ffe680; }
`.trim();

/** The stylesheet goes in once, however often setup() runs. */
function injectStyles() {
  if (document.getElementById('objects-styles')) return;
  const style = document.createElement('style');
  style.id = 'objects-styles';
  style.textContent = STYLES;
  document.head.append(style);
}

/**
 * Tell the child that a button did not work, without stopping the app.
 * @param {string} message
 */
function say(message) {
  document.dispatchEvent(new CustomEvent('app-message', { detail: message }));
}

/**
 * Wire up the object bar and the copy, paste and duplicate keys.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} removes the bar and its listeners
 */
export function setup(editor) {
  injectStyles();

  const bar = document.createElement('div');
  bar.className = 'objects-bar';
  bar.hidden = true;
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Object tools');
  // Keep the canvas selection while a button is pressed.
  bar.addEventListener('mousedown', (event) => event.preventDefault());

  /** @type {HTMLButtonElement | null} */
  let lockButton = null;
  /** @type {HTMLButtonElement | null} */
  let snapButton = null;

  /**
   * The selected objects of the current page, in stacking order, so the
   * reorder buttons move a group of objects together and keep their order.
   * @returns {object[]}
   */
  function selected() {
    const ids = editor.selection;
    if (ids.length === 0) return [];
    return editor.currentPage.objects.filter((object) => ids.includes(object.id));
  }

  /**
   * Run one action as a single undo step, labelled for the Undo button.
   * sealLast() on both sides keeps a press from merging with a drag that
   * ended a moment before it (two identical patches would otherwise join).
   * @param {string} label
   * @param {() => void} fn
   */
  function act(label, fn) {
    const { stack } = editor;
    stack.sealLast();
    try {
      fn();
    } catch (e) {
      console.error(`"${label}" did not work:`, e);
      say('That did not work. Try again?');
    } finally {
      stack.sealLast();
    }
  }

  /** Copy the selection by 30 page units and select the copies. */
  function duplicateSelection() {
    const chosen = selected();
    if (chosen.length === 0) return;
    const page = editor.currentPage;
    const size = editor.comic.page;
    const copies = [];
    act('duplicate', () => {
      editor.stack.transaction('duplicate', () => {
        for (const object of chosen) {
          const copy = duplicateObject(object, OFFSET, size);
          editor.stack.execute(addObject(editor.comic, page.id, copy));
          copies.push(copy.id);
        }
      });
      editor.select(copies);
    });
  }

  /** Keep a copy of the selection for Ctrl+V / paste. */
  function copySelection() {
    const chosen = selected();
    if (chosen.length === 0) return;
    clipboard = JSON.parse(JSON.stringify(chosen));
  }

  /** Add the clipboard's objects to the current page and select them. */
  function pasteClipboard() {
    if (clipboard.length === 0) return;
    const pageId = editor.currentPageId;
    const size = editor.comic.page;
    const copies = [];
    act('paste', () => {
      const pasted = pasteObjects(clipboard, pageId, size);
      editor.stack.transaction('paste', () => {
        for (const object of pasted) {
          editor.stack.execute(addObject(editor.comic, pageId, object));
          copies.push(object.id);
        }
      });
      editor.select(copies);
    });
    if (copies.length === 0) return;
    // The next paste copies what was just pasted, so pressing Ctrl+V again
    // drops the next copy 30 units further instead of exactly on top.
    const page = editor.currentPage;
    clipboard = JSON.parse(JSON.stringify(page.objects.filter((object) => copies.includes(object.id))));
  }

  /** Mirror each selected object left to right. */
  function flipSelection() {
    const page = editor.currentPage;
    act('flip', () => {
      editor.stack.transaction('flip', () => {
        for (const object of selected()) {
          const patch = flipPatch(object);
          if (patch) editor.stack.execute(updateObject(editor.comic, page.id, object.id, patch, 'flip'));
        }
      });
    });
  }

  /**
   * Move the selection one step towards the front (+1) or the back (-1).
   * A selection moves as a block, keeping its own order: one tap lifts the
   * whole group past the next object, and a group already at the front (or
   * the back) stays put instead of shuffling itself.
   * @param {1 | -1} direction
   */
  function stepOrder(direction) {
    const label = direction > 0 ? 'bring forward' : 'send back';
    const page = editor.currentPage;
    const chosen = selected();
    if (chosen.length === 0) return;
    const ids = page.objects.map((object) => object.id);
    const inSelection = new Set(chosen.map((object) => object.id));
    const selectedAt = ids.reduce((out, id, index) => {
      if (inSelection.has(id)) out.push(index);
      return out;
    }, []);
    const edge = direction > 0 ? selectedAt[selectedAt.length - 1] : selectedAt[0];
    if (direction > 0 ? edge === ids.length - 1 : edge === 0) return;
    // The wanted stacking order: the unselected objects, with the selected
    // ones put back one place further up or down.
    const wanted = ids.filter((id) => !inSelection.has(id));
    for (const from of selectedAt) wanted.splice(from + direction, 0, ids[from]);
    act(label, () => {
      editor.stack.transaction(label, () => {
        // From the front down, so every object lands on its final place.
        for (let target = wanted.length - 1; target >= 0; target -= 1) {
          const id = wanted[target];
          const from = page.objects.findIndex((object) => object.id === id);
          if (from === target) continue;
          editor.stack.execute(reorderObject(editor.comic, page.id, id, target));
        }
      });
    });
  }

  /** Lock every selected object, or unlock them when all are locked. */
  function toggleLock() {
    const chosen = selected();
    if (chosen.length === 0) return;
    const lock = !chosen.every((object) => object.locked);
    const label = lock ? 'lock' : 'unlock';
    const page = editor.currentPage;
    act(label, () => {
      editor.stack.transaction(label, () => {
        for (const object of selected()) {
          editor.stack.execute(updateObject(editor.comic, page.id, object.id, { locked: lock }, label));
        }
      });
    });
  }

  /** Tuck each selected object inside the panel it sits over most. */
  function snapSelection() {
    const page = editor.currentPage;
    if (!page.panels || page.panels.length === 0) return;
    act('snap to panel', () => {
      editor.stack.transaction('snap to panel', () => {
        for (const object of selected()) {
          const patch = snapToPanel(object, page.panels);
          if (!patch) continue;
          editor.stack.execute(updateObject(editor.comic, page.id, object.id, patch, 'snap to panel'));
        }
      });
    });
  }

  /** Delete the selection. No question: Ctrl+Z brings it back. */
  function deleteSelection() {
    const ids = editor.selection;
    if (ids.length === 0) return;
    const page = editor.currentPage;
    act('delete', () => {
      editor.stack.transaction('delete', () => {
        for (const id of ids) editor.stack.execute(removeObject(editor.comic, page.id, id));
      });
      editor.select([]);
    });
  }

  /**
   * Add one button to the bar.
   * @param {string} text a short label with one emoji
   * @param {() => void} onClick
   * @returns {HTMLButtonElement}
   */
  function addButton(text, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'objects-button';
    button.textContent = text;
    button.addEventListener('click', onClick);
    bar.append(button);
    return button;
  }

  addButton('📄 Copy', duplicateSelection);
  const flipButton = addButton('↔️ Flip', flipSelection);
  addButton('⬆️ Front', () => stepOrder(1));
  addButton('⬇️ Back', () => stepOrder(-1));
  lockButton = addButton('🔒 Lock', toggleLock);
  snapButton = addButton('🧲 Snap', snapSelection);
  addButton('🗑️ Delete', deleteSelection);

  document.body.append(bar);

  /**
   * Put the bar at the top centre of the stage: under the top bar, clear of
   * the page strip at the bottom. When the bubble style popover is in the way
   * (it follows the selected bubble, which may sit near the top of the page),
   * the bar drops just below it rather than covering it.
   */
  function place() {
    const stage = document.getElementById('stage');
    const area = stage
      ? stage.getBoundingClientRect()
      : { left: 0, top: 0, width: window.innerWidth, bottom: window.innerHeight };
    const width = bar.offsetWidth || 460;
    const height = bar.offsetHeight || 56;
    let left = area.left + (area.width - width) / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    let top = area.top + 8;
    const bubblePop = document.querySelector('.bubbles-pop');
    if (bubblePop && !bubblePop.hidden) {
      const r = bubblePop.getBoundingClientRect();
      const overlaps = left < r.right && r.left < left + width && top < r.bottom && r.top < top + height;
      if (overlaps) top = r.bottom + 8;
    }
    const lowest = Math.min(window.innerHeight, area.bottom) - height - 8;
    top = Math.max(area.top + 8, Math.min(top, lowest));
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(top)}px`;
  }

  /** Show, hide and label the bar from the current selection. */
  function refresh() {
    const chosen = selected();
    if (chosen.length === 0) {
      bar.hidden = true;
      return;
    }
    const allLocked = chosen.every((object) => object.locked);
    if (lockButton) {
      lockButton.textContent = allLocked ? '🔓 Unlock' : '🔒 Lock';
      lockButton.setAttribute('aria-pressed', String(allLocked));
      lockButton.title = allLocked ? 'Let this move again' : 'Keep this where it is';
    }
    const page = editor.currentPage;
    if (snapButton) snapButton.hidden = !(page.panels && page.panels.length > 0);
    // Words are never mirrored, so captions and sound effects cannot flip.
    flipButton.hidden = !chosen.some((object) => flipPatch(object));
    bar.hidden = false;
    place();
  }

  /** Ctrl+C, Ctrl+V and Ctrl+D, guarded like the shortcuts in src/main.js. */
  function onKeyDown(event) {
    const target = event.target;
    if (target instanceof Element &&
        target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'c') {
      if (editor.selection.length === 0) return;
      event.preventDefault();
      copySelection();
      return;
    }
    if (key === 'v') {
      if (clipboard.length === 0) return;
      event.preventDefault();
      pasteClipboard();
      return;
    }
    if (key === 'd') {
      // Without this the browser would bookmark the page instead.
      event.preventDefault();
      duplicateSelection();
    }
  }

  const offs = [
    editor.on('selection', refresh),
    editor.on('page', refresh),
    editor.on('change', refresh),
    editor.on('comic', refresh),
  ];
  window.addEventListener('resize', place);
  document.addEventListener('keydown', onKeyDown);
  refresh();

  return () => {
    for (const off of offs) off();
    document.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', place);
    bar.remove();
  };
}

registry.register({
  id: 'arrange',
  label: 'Select all',
  icon: '🧰',
  group: 'arrange',
  order: 10,
  oneShot: true,
  /**
   * The bar only shows while something is selected, so this tool is the way
   * to find it: it selects everything on the page (Escape clears it again).
   * @param {import('../../core/editor.js').Editor} editor
   */
  activate(editor) {
    const ids = editor.currentPage.objects.map((object) => object.id);
    if (ids.length === 0) {
      say('There is nothing to move yet.');
      return;
    }
    editor.select(ids);
  },
});
