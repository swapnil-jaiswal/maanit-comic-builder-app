/**
 * Object tools (package "objects", plan item B4; plan B3 "Objects" row).
 *
 * A floating bar of big buttons appears while one or more objects are
 * selected: copy, flip (left to right, and upside-down), turn a sticker or a
 * character (with a hint, Lie down and Add a pose for a character), make a
 * sticker bigger or smaller, 🎬 Move, bring forward, send back, lock, snap to a
 * panel and delete. Copy and paste also answer Ctrl+C, Ctrl+V and Ctrl+D.
 *
 * Every change goes through editor.stack.execute() with commands from
 * src/core/edits.js, inside one stack.transaction() per press, so one Ctrl+Z
 * undoes one press. The comic is read from `editor.comic` each time (never
 * kept here), because opening a file replaces it.
 *
 * The pure parts (new ids, offsets, panel snapping) live in ops.js.
 */
import { addObject, removeObject, reorderObject, updateObject, putCharacter } from '../../core/edits.js';
import { addAssetCommand } from '../../core/assetEdits.js';
import { registry } from '../../core/registry.js';
import { duplicateObjects, pasteObjects, snapToPanel, flipPatch, flipVPatch, turnPatch, sizePatch, clipboardNeeds, pasteable, pastedUses, pastedCharacterIds } from './ops.js';
// F1: the same Turn pad serves stickers and characters; a character turns in
// 15° steps to ±45, lies down with one button and can ask for a side pose.
import { canTurn, flatPatch, lieDownPatch, CHARACTER_TURN_HINT, LIE_DOWN_LABEL } from './turns.js';
// F3: 🎬 Move opens the picture tiles; ▶ Try it plays the page's moves once.
import { buildMoveTiles, tryIt as tryMoveTiles } from './moveBar.js';
// The "Add a pose" line asks the character request to open with a pose set, so
// this package never imports the aipicture dialog itself.
import { ADD_POSE_LINE, SIDE_POSE, askForPose } from '../aipicture/poseRequest.js';
import { APP_MARKER_PREFIX, clipboardPicture, hasAppMarker, noteObjectsFallbackPasted } from '../images/paste.js';
// A panel colour is a locked drawing that belongs to its panel, not to the
// child's selection: Select all leaves it alone so the bar's buttons never
// offer to move, copy or delete it, and Backward never sends anything under it.
import { isPanelColour } from '../panels/isColour.js';
// A page with no saved panels draws its layout's own frames; a sticker placed
// into one of them saves `panelId: null`, so the frames say where it lives.
import { effectivePanels } from '../panels/effective.js';
import { currentDock } from '../../ui/dock.js';

/** Page units a copy is moved by when it is duplicated or pasted. */
const OFFSET = 30;
/** How long Ctrl+V waits for the browser's own 'paste' event. */
const PASTE_WAIT = 100;
/** How long after that fallback a late 'paste' event still counts as its own. */
const FALLBACK_SETTLE = 500;

/**
 * How a character's turn arrows are read out. A sticker's arrows say "Turn it
 * to the right"; a character's say the same thing in the child's words ("Turn
 * right", "Tip forward"), because the pad now serves both.
 */
const CHARACTER_TURN_TITLES = Object.freeze({
  'turnY:-1': 'Turn left',
  'turnY:1': 'Turn right',
  'tipX:-1': 'Tip back',
  'tipX:1': 'Tip forward',
});

/**
 * The kinds of thing the bar offers 🎬 Move for: F3's own list (a character
 * breathes, a sticker or a picture floats, a sound word shakes). A caption or a
 * bubble is a word in its panel, and its dock stays exactly as it was.
 */
const MOVABLE_TYPES = Object.freeze(['character', 'sticker', 'image', 'sfx']);

/**
 * Objects kept by Ctrl+C, as plain copies. A module variable, so a copy
 * survives a page change and can be pasted onto another page.
 * @type {object[]}
 */
let clipboard = [];
/** The characters and picture entries the clipboard's objects need. */
let clipboardExtras = { characters: [], assets: [] };
/** Goes up on every copy, so each marker on the clipboard is a new one. */
let copyCount = 0;
/**
 * True once this document has seen a real 'paste' event. The 100 ms objects
 * fallback exists only for a browser that never sends one; on a slow laptop
 * the event can arrive after 100 ms, and starting the fallback then would
 * paste the objects on top of the late picture. So it is only ever started
 * while no 'paste' event has been seen here yet (review fix 12).
 */
let pasteEventSeen = false;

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
.objects-button:disabled { opacity: 0.45; cursor: default; }
.objects-turn {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 6px;
  width: 100%;
}
.objects-turn[hidden] { display: none; }
.objects-turn .objects-button { min-width: 44px; }
/* One labelled line per axis (Turn, Tip), then Flat again. A row is its own
   whole line at 100% of the pad: the label, the two buttons and the angle can
   never be split across lines on a narrow dock or a phone's sheet. */
.objects-turn-row {
  display: flex;
  flex: 1 1 100%;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
}
.objects-turn-row .objects-button { padding: 0 8px; }
.objects-turn-label {
  flex: 0 1 auto;
  min-width: 2.4em;
  font: 600 16px/1.15 system-ui, sans-serif;
  text-align: right;
  white-space: nowrap;
}
.objects-turn-angle {
  flex: 0 0 auto;
  min-width: 2.6em;
  font: 16px/1.15 system-ui, sans-serif;
  font-variant-numeric: tabular-nums;
  text-align: left;
  white-space: nowrap;
}
/* The dock lays the bar out as a two-column grid (dock.css): the pad is one
   row of that grid, not a half-width cell. */
.dock-panel.objects-bar > .objects-turn { grid-column: 1 / -1; }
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
 * @param {{ sticky?: boolean }} [options] sticky keeps it on screen until ✖
 */
function say(message, { sticky = false } = {}) {
  document.dispatchEvent(new CustomEvent('app-message', { detail: { message, sticky } }));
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
  /** The Ctrl+V wait for the browser's 'paste' event (0 when none is running). */
  let pasteTimer = 0;
  /** True when that wait pasted, so a late 'paste' event does not paste twice. */
  let pastedByFallback = false;
  /** Clears pastedByFallback a moment after the fallback pasted (0 when none). */
  let fallbackSettleTimer = 0;
  /** The Turn pop-up's four turn buttons, so refresh() can close the ends. */
  const turnButtons = [];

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
      say('That did not work. Try again?', { sticky: true });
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
      // A joined group copied whole becomes a second group, not a bigger one.
      const made = duplicateObjects(chosen, OFFSET, size);
      editor.stack.transaction('duplicate', () => {
        for (const copy of made) {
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
    clipboardExtras = clipboardNeeds(chosen, editor.comic);
  }

  /**
   * Add the clipboard's objects to the current page and select them. A
   * character or picture the comic no longer has (after an undo, or in
   * another comic) is added back in the same step; an object that cannot be
   * repaired is left out, so the comic always stays valid.
   */
  async function pasteClipboard() {
    if (clipboard.length === 0) return;
    const comic = editor.comic;
    // Which pictures can come back: their bytes must still be in this browser.
    const restorable = [];
    for (const entry of clipboardExtras.assets) {
      if (comic.assets[entry.hash] || (editor.assets && await editor.assets.has(entry.hash))) restorable.push(entry);
    }
    if (editor.comic !== comic) return; // another comic was opened meanwhile
    const pageId = editor.currentPageId;
    const size = comic.page;
    const copies = [];
    act('paste', () => {
      const characterIds = new Set([...comic.characters, ...clipboardExtras.characters].map((c) => c.id));
      const hashes = new Set([...Object.keys(comic.assets), ...restorable.map((e) => e.hash)]);
      const pasted = pasteObjects(clipboard.filter((o) => pasteable(o, characterIds, hashes)), pageId, size);
      // The characters the pasted things need: the ones they show, and the ones
      // a pasted flipbook's actors move.
      const needed = pastedCharacterIds(pasted);
      if (pasted.length < clipboard.length) say('Some copied things could not be pasted here.');
      editor.stack.transaction('paste', () => {
        // Pictures first: a character's poses must be in the comic before the
        // character that names them is added.
        for (const entry of restorable) {
          if (pastedUses(pasted, clipboardExtras.characters, entry.hash)) editor.stack.execute(addAssetCommand(comic, entry));
        }
        for (const character of clipboardExtras.characters) {
          if (!comic.characters.some((c) => c.id === character.id) && needed.has(character.id)) {
            editor.stack.execute(putCharacter(comic, character, 'add character'));
          }
        }
        for (const object of pasted) {
          editor.stack.execute(addObject(comic, pageId, object));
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

  /**
   * Show or hide the Turn pop-up. Closing it puts the focus back on its
   * button, so the keyboard stays where the child left it.
   * @param {boolean} open
   */
  function setTurnOpen(open) {
    turnPop.hidden = !open;
    turnButton.setAttribute('aria-expanded', String(!!open));
    if (open) {
      refreshTurnButtons();
      // On a short dock sheet the pad opens below the fold: bring it into
      // view, so the child who just pressed 🔄 Turn can see it without
      // hunting for it. On the laptop the dock fits, so nothing moves.
      if (typeof turnPop.scrollIntoView === 'function') {
        turnPop.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    } else if (turnPop.contains(document.activeElement)) turnButton.focus();
    place();
  }

  /**
   * The chosen things 🔄 Turn, the pad and Flat again work on: stickers and
   * characters. Words (bubbles, captions, sound words) are never turned: they
   * would read sideways, and a picture is placed at its own angle.
   * @returns {object[]}
   */
  function turnables() {
    return selected().filter((object) => object.type === 'sticker' || object.type === 'character');
  }

  /**
   * The chosen stickers. ➕ Bigger and ➖ Smaller are for stickers only, as
   * before: a character is placed at its own size and a word at its font size.
   * @returns {object[]}
   */
  function chosenStickers() {
    return selected().filter((object) => object.type === 'sticker');
  }

  /**
   * Lay every chosen sticker or character flat again, as one undo step. The
   * patch comes from turns.js, so a locked thing and one that is already flat
   * are both left alone and no empty undo step is opened.
   */
  function flatAgain() {
    const page = editor.currentPage;
    const patches = [];
    for (const object of turnables()) {
      const patch = flatPatch(object);
      if (patch) patches.push([object, patch]);
    }
    if (patches.length === 0) return;
    act('flat again', () => {
      editor.stack.transaction('flat again', () => {
        for (const [object, patch] of patches) {
          editor.stack.execute(updateObject(editor.comic, page.id, object.id, patch, 'flat again'));
        }
      });
    });
    refresh();
  }

  /**
   * Lay each chosen character on its side (a quarter turn in the page plane),
   * as one undo step. The box is never changed, so it stays where it was put.
   */
  function lieDown() {
    const page = editor.currentPage;
    const patches = [];
    for (const object of selected()) {
      const patch = lieDownPatch(object);
      if (patch) patches.push([object, patch]);
    }
    if (patches.length === 0) return;
    act('lie down', () => {
      editor.stack.transaction('lie down', () => {
        for (const [object, patch] of patches) {
          editor.stack.execute(updateObject(editor.comic, page.id, object.id, patch, 'lie down'));
        }
      });
    });
    refresh();
  }

  /** Turn each chosen sticker or character by one step, or tip it, as one undo step. */
  function turnSelection(key, direction) {
    const page = editor.currentPage;
    act('turn', () => {
      editor.stack.transaction('turn', () => {
        for (const object of turnables().filter((o) => !o.locked)) { // locked things stay put
          const patch = turnPatch(object, key, direction);
          if (patch) editor.stack.execute(updateObject(editor.comic, page.id, object.id, patch, 'turn'));
        }
      });
    });
    refresh();
  }

  /**
   * Grow (+1) or shrink (-1) each selected sticker by one step, about its
   * centre, as one undo step. Bigger and Smaller are for stickers only, as
   * Turn is: a picture, a figure or a bubble is placed at its own size.
   *
   * The patches are worked out first: if nothing would change (every sticker
   * locked, or already as big or small as it goes) no undo step is opened, so
   * Undo never walks back through a press that did nothing.
   * @param {1 | -1} direction
   */
  function sizeSelection(direction) {
    const page = editor.currentPage;
    const panels = effectivePanels(editor.comic, page);
    const size = editor.comic.page;
    const label = direction > 0 ? 'bigger' : 'smaller';
    const patches = [];
    for (const object of selected()) {
      if (object.locked || object.type !== 'sticker') continue; // locked things stay as they are
      const patch = sizePatch(object, direction, panels, size);
      if (patch) patches.push([object, patch]);
    }
    if (patches.length === 0) return;
    act(label, () => {
      editor.stack.transaction(label, () => {
        for (const [object, patch] of patches) {
          editor.stack.execute(updateObject(editor.comic, page.id, object.id, patch, label));
        }
      });
    });
    refresh();
  }

  /** Turn each selected object upside-down (a sticker leans the other way). */
  function flipVertical() {
    const page = editor.currentPage;
    act('flip', () => {
      editor.stack.transaction('flip', () => {
        for (const object of selected().filter((o) => !o.locked)) { // locked things stay put
          const patch = flipVPatch(object);
          if (patch) editor.stack.execute(updateObject(editor.comic, page.id, object.id, patch, 'flip'));
        }
      });
    });
  }

  /** Mirror each selected object left to right. */
  function flipSelection() {
    const page = editor.currentPage;
    act('flip', () => {
      editor.stack.transaction('flip', () => {
        for (const object of selected().filter((o) => !o.locked)) { // locked things stay put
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
    // The panel colours keep the back of the page, whatever is pressed: an
    // object moved under one would vanish (the colour is opaque and full
    // panel). So the lowest index anything may reach is just above them.
    const back = page.objects.reduce((floor, object, index) => (
      isPanelColour(object) ? index + 1 : floor
    ), 0);
    if (selectedAt[0] + direction < back) return;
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
        for (const object of selected().filter((o) => !o.locked)) { // locked things stay put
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

  addButton('📄 Make a copy', duplicateSelection);
  const flipButton = addButton('↔️ Flip sideways', flipSelection);
  const flipUpButton = addButton('↕️ Flip upside-down', flipVertical);
  const turnButton = addButton('🔄 Turn', () => setTurnOpen(turnPop.hidden));
  // Bigger and Smaller sit beside Turn (round 2): a sticker grows or shrinks
  // a step at a time, never leaving its panel and never smaller than a thumb.
  const biggerButton = addButton('➕ Bigger', () => sizeSelection(1));
  biggerButton.title = 'Make the sticker bigger';
  biggerButton.setAttribute('aria-label', 'Make the sticker bigger');
  const smallerButton = addButton('➖ Smaller', () => sizeSelection(-1));
  smallerButton.title = 'Make the sticker smaller';
  smallerButton.setAttribute('aria-label', 'Make the sticker smaller');
  addButton('⬆️ Forward', () => stepOrder(1));
  addButton('⬇️ Backward', () => stepOrder(-1));
  lockButton = addButton('🔒 Lock', toggleLock);
  snapButton = addButton('🧲 Snap', snapSelection);
  addButton('🗑️ Delete', deleteSelection);

  /**
   * The Turn pad: one labelled row per axis with the angle it shows (Turn
   * ⬅️ ➡️ 30°, Tip 🔼 🔽 0°), then Flat again. It lives inside the bar, so it
   * is placed with it and on a phone it wraps rather than covering the page
   * strip's bar. Tip's arrows are deliberately not ⬆️ ⬇️, which already mean
   * Forward and Backward on this bar.
   */
  const turnPop = document.createElement('div');
  turnPop.className = 'objects-turn';
  turnPop.setAttribute('role', 'group');
  turnPop.setAttribute('aria-label', 'Turn and tip the sticker');
  turnPop.hidden = true;
  turnPop.id = 'objects-turn';
  turnButton.setAttribute('aria-controls', 'objects-turn');
  turnButton.setAttribute('aria-expanded', 'false');
  /** The angle shown in each row, by the field it reads: turnY and tipX. */
  const turnAngles = new Map();
  /** One labelled row of the pad: name, its two buttons, then the angle. */
  const turnRow = (key, name, buttons) => {
    const row = document.createElement('div');
    row.className = 'objects-turn-row';
    row.dataset.row = key;
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', name);
    const label = document.createElement('span');
    label.className = 'objects-turn-label';
    label.textContent = name;
    // The row's own accessible name says this; read twice would be noise.
    label.setAttribute('aria-hidden', 'true');
    row.append(label);
    for (const [glyph, title, direction] of buttons) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'objects-button objects-turn-button';
      button.textContent = glyph;
      button.title = title;
      button.setAttribute('aria-label', title);
      // A character's own words are swapped in by refreshTurnButtons().
      button.dataset.stickerTitle = title;
      button.dataset.turn = key;
      button.dataset.direction = String(direction);
      button.addEventListener('click', () => turnSelection(key, direction));
      row.append(button);
      turnButtons.push(button);
    }
    const angle = document.createElement('span');
    angle.className = 'objects-turn-angle';
    angle.dataset.angle = key;
    angle.textContent = '0°';
    row.append(angle);
    turnAngles.set(key, angle);
    turnPop.append(row);
    return row;
  };
  turnRow('turnY', 'Turn', [
    ['⬅️', 'Turn it to the left', -1],
    ['➡️', 'Turn it to the right', 1],
  ]);
  turnRow('tipX', 'Tip', [
    ['🔼', 'Tip it back', -1],
    ['🔽', 'Tip it forward', 1],
  ]);
  const flatButton = document.createElement('button');
  flatButton.type = 'button';
  flatButton.className = 'objects-button objects-turn-button';
  flatButton.textContent = 'Flat again';
  flatButton.title = 'Lay it flat again';
  flatButton.addEventListener('click', flatAgain);
  // Flat again has a line of its own, so it reads as the way out of the pad.
  const flatRow = document.createElement('div');
  flatRow.className = 'objects-turn-row';
  flatRow.append(flatButton);
  turnPop.append(flatRow);

  /**
   * The lines only a character gets: the hint that says what turning does, the
   * Lie down button and the way to ask for a side or back pose. It is added to
   * the pad only while a character is chosen, so a sticker's pad keeps its five
   * buttons and its three rows (the phone's specs count them).
   */
  const turnMore = document.createElement('div');
  turnMore.className = 'objects-turn';
  const turnHint = document.createElement('span');
  turnHint.textContent = CHARACTER_TURN_HINT;
  turnMore.append(turnHint);
  const lieButton = document.createElement('button');
  lieButton.type = 'button';
  lieButton.className = 'objects-button objects-turn-button';
  lieButton.textContent = LIE_DOWN_LABEL;
  lieButton.title = 'Lie the character on its side';
  lieButton.addEventListener('click', lieDown);
  turnMore.append(lieButton);
  const poseButton = document.createElement('button');
  poseButton.type = 'button';
  poseButton.className = 'objects-button objects-turn-button';
  poseButton.textContent = ADD_POSE_LINE;
  poseButton.title = 'Ask for the same character seen from the side or behind';
  poseButton.addEventListener('click', () => {
    setTurnOpen(false);
    askForPose(SIDE_POSE);
  });
  turnMore.append(poseButton);

  bar.append(turnPop);

  // 🎬 Move (F3): the picture tiles for what is chosen. One press is one undo
  // step over the whole selection; ▶ Try it plays the page's moves once in an
  // overlay and puts the editor back exactly as it was.
  const moveTiles = buildMoveTiles({
    doc: document,
    selected,
    apply: (patchFor, label) => {
      const page = editor.currentPage;
      const patches = [];
      for (const object of selected()) {
        const patch = patchFor(object);
        if (patch) patches.push([object, patch]);
      }
      if (patches.length === 0) return;
      act(label, () => {
        editor.stack.transaction(label, () => {
          for (const [object, patch] of patches) {
            editor.stack.execute(updateObject(editor.comic, page.id, object.id, patch, label));
          }
        });
      });
      refresh();
    },
    tryIt: () => {
      const host = document.getElementById('stage');
      if (!host) return;
      tryMoveTiles(editor, host).catch((e) => console.error('Try it did not work:', e));
    },
  });
  bar.append(moveTiles.element);

  document.body.append(bar);

  // The shared dock takes the bar when there is one (round 2, Fable #6): its
  // buttons sit beside the page or beside the selected object, never over it.
  // Built without a dock (the unit tests make the bar alone) it still finds its
  // own place below.
  const dock = currentDock();
  const docked = dock ? dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: bar }) : null;

  /**
   * Put the bar at the top centre of the stage: under the top bar, clear of
   * the page strip at the bottom. When the bubble style popover is in the way
   * (it follows the selected bubble, which may sit near the top of the page),
   * the bar drops just below it rather than covering it.
   */
  function place() {
    if (docked) return; // the dock owns where the bar sits
    const stage = document.getElementById('stage');
    const area = stage
      ? stage.getBoundingClientRect()
      : { left: 0, top: 0, right: window.innerWidth, width: window.innerWidth, bottom: window.innerHeight };
    const width = bar.offsetWidth || 460;
    const height = bar.offsetHeight || 56;
    const view = editor.view;
    const chosen = selected();
    // Sit just below the selection (bubble popovers sit above it), or above
    // it when there is no room below, so the bar never hides what is chosen.
    let left = area.left + (area.width - width) / 2;
    let top = area.bottom - height - 8;
    if (view && typeof view.pageToScreen === 'function' && chosen.length) {
      const x1 = Math.min(...chosen.map((o) => o.x));
      const y1 = Math.min(...chosen.map((o) => o.y));
      const x2 = Math.max(...chosen.map((o) => o.x + o.w));
      const y2 = Math.max(...chosen.map((o) => o.y + o.h));
      const a = view.pageToScreen({ x: x1, y: y1 });
      const b = view.pageToScreen({ x: x2, y: y2 });
      left = (a.x + b.x) / 2 - width / 2;
      const gap = 28; // room for the rotate handle and big corners
      if (b.y + gap + height <= area.bottom) top = b.y + gap;
      else if (a.y - gap - height >= area.top) top = a.y - gap - height;
    }
    left = Math.max(area.left + 8, Math.min(left, window.innerWidth - width - 8));
    top = Math.max(area.top + 8, Math.min(top, Math.min(window.innerHeight, area.bottom) - height - 8));
    bar.style.left = `${Math.round(left)}px`;
    bar.style.top = `${Math.round(top)}px`;
  }

  /**
   * Close the ends of the Turn buttons (a sticker at ±60, a character at ±45,
   * cannot go further) and Flat when every chosen thing is already flat, and
   * show the angle each row is at (one angle when they agree, "–" when not).
   * A character also brings the hint, Lie down and Add a pose lines.
   */
  function refreshTurnButtons() {
    const chosen = turnables();
    const characters = chosen.some((object) => object.type === 'character');
    for (const button of turnButtons) {
      const key = button.dataset.turn;
      const direction = Number(button.dataset.direction);
      button.disabled = !chosen.some((o) => canTurn(o) && turnPatch(o, key, direction));
      const title = characters ? CHARACTER_TURN_TITLES[`${key}:${direction}`] : button.dataset.stickerTitle;
      button.title = title;
      button.setAttribute('aria-label', title);
    }
    for (const [key, angle] of turnAngles) {
      const values = [...new Set(chosen.map((o) => Math.round(Number(o[key]) || 0)))];
      angle.textContent = values.length === 1 ? `${values[0]}°` : '–';
    }
    if (flatButton) flatButton.disabled = !chosen.some((o) => flatPatch(o));
    if (characters && !turnMore.isConnected) turnPop.append(turnMore);
    if (!characters) turnMore.remove();
    turnPop.setAttribute('aria-label', characters ? 'Turn and tip the character' : 'Turn and tip the sticker');
  }

  /**
   * Close ➕ Bigger at the edge of the panel and ➖ Smaller at the smallest
   * size, so a button that could only nudge or overshoot is never offered.
   */
  function refreshSizeButtons() {
    const size = editor.comic.page;
    const panels = effectivePanels(editor.comic, editor.currentPage);
    const chosen = chosenStickers();
    biggerButton.disabled = !chosen.some((o) => !o.locked && sizePatch(o, 1, panels, size));
    smallerButton.disabled = !chosen.some((o) => !o.locked && sizePatch(o, -1, panels, size));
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
    flipUpButton.hidden = !chosen.some((object) => flipVPatch(object));
    // Turn and Tip are for stickers and characters: a bubble's words would read
    // sideways. Bigger and Smaller are for stickers only, and sit beside Turn.
    const anySticker = chosenStickers().length > 0;
    const anyTurnable = chosen.some((object) => object.type === 'sticker' || object.type === 'character');
    turnButton.hidden = !anyTurnable;
    biggerButton.hidden = !anySticker;
    smallerButton.hidden = !anySticker;
    if (turnButton.hidden && !turnPop.hidden) setTurnOpen(false);
    refreshTurnButtons();
    refreshSizeButtons();
    // 🎬 Move only for a thing that can be seen moving, so a caption's dock and
    // every other bar look exactly as it did before F3.
    moveTiles.refresh();
    if (!chosen.some((object) => MOVABLE_TYPES.includes(object.type))) moveTiles.element.hidden = true;
    bar.hidden = false;
    place();
  }

  /** Ctrl+C, Ctrl+V and Ctrl+D, guarded like the shortcuts in src/main.js. */
  function onKeyDown(event) {
    if (keysBlocked(event.target)) return;
    // Escape closes the Turn pop-up, as every other small panel does.
    if (event.key === 'Escape' && !turnPop.hidden) {
      event.preventDefault();
      setTurnOpen(false);
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'c') {
      if (editor.selection.length === 0) return;
      // No preventDefault: the browser still sends its 'copy' event, which
      // is where the clipboard marker is written.
      copySelection();
      return;
    }
    if (key === 'v') {
      // No preventDefault either: the 'paste' event decides whether a
      // picture (the images package) or our objects go in. Only a browser
      // that has never sent a 'paste' event here gets the objects after a
      // short wait; once one is seen, the event is trusted to come, however
      // slow the laptop (review fix 12).
      if (clipboard.length === 0) return;
      clearTimeout(fallbackSettleTimer);
      fallbackSettleTimer = 0;
      pastedByFallback = false;
      noteObjectsFallbackPasted(false);
      if (pasteEventSeen) return;
      // A new keypress is its own paste: the last one's fallback must not
      // swallow it (the flag below is only for its own late 'paste' event).
      clearTimeout(pasteTimer);
      pasteTimer = setTimeout(() => {
        pasteTimer = 0;
        pastedByFallback = true;
        noteObjectsFallbackPasted(true);
        pasteClipboard().catch((e) => console.error(e));
        // No 'paste' event is coming for this keypress, so the flag is
        // cleared again shortly: an unrelated paste later still works.
        clearTimeout(fallbackSettleTimer);
        fallbackSettleTimer = setTimeout(() => {
          fallbackSettleTimer = 0;
          pastedByFallback = false;
          noteObjectsFallbackPasted(false);
        }, FALLBACK_SETTLE);
      }, PASTE_WAIT);
      return;
    }
    if (key === 'd') {
      // Without this the browser would bookmark the page instead.
      event.preventDefault();
      duplicateSelection();
    }
  }

  /**
   * A field being typed in, or an open dialog, keeps the keys and the
   * clipboard, as in src/main.js.
   * @param {EventTarget | null} target
   */
  function keysBlocked(target) {
    if (target instanceof Element &&
        target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return true;
    return !!document.querySelector('dialog[open]'); // keys belong to the open dialog
  }

  /**
   * Ctrl+C with a selection writes the app's marker on the clipboard, so a
   * later paste can tell our own objects from a picture copied elsewhere.
   * @param {ClipboardEvent} event
   */
  function onCopy(event) {
    if (keysBlocked(event.target)) return;
    if (editor.selection.length === 0) return;
    const data = event.clipboardData;
    if (!data) return;
    copySelection();
    copyCount += 1;
    data.setData('text/plain', `${APP_MARKER_PREFIX}${copyCount}`);
    event.preventDefault();
  }

  /**
   * The browser's 'paste' event, from Ctrl+V or the menu. A real picture is
   * left to the images package; our own objects (our marker, or a clipboard
   * with no picture in it) are pasted here.
   * @param {ClipboardEvent} event
   */
  function onPaste(event) {
    // Remembered even when this event is not ours: the browser does send
    // 'paste' events here, so the 100 ms fallback is never needed again.
    pasteEventSeen = true;
    clearTimeout(pasteTimer);
    pasteTimer = 0;
    if (keysBlocked(event.target)) return;
    // One Ctrl+V gets one paste: when the fallback already pasted for this
    // keypress, the event that arrives late does nothing here (and nothing
    // in the images package either: it asks objectsFallbackPasted()).
    if (pastedByFallback) return;
    if (clipboard.length === 0) return;
    const data = event.clipboardData;
    if (clipboardPicture(data) !== null && !hasAppMarker(data)) return; // a picture: the images package pastes it
    event.preventDefault();
    pasteClipboard().catch((e) => console.error(e));
  }

  const offs = [
    editor.on('selection', refresh),
    editor.on('page', refresh),
    editor.on('change', refresh),
    editor.on('comic', refresh),
  ];
  window.addEventListener('resize', place);
  // Follow the selection when the page is zoomed or scrolled.
  const stageEl = document.getElementById('stage');
  const follow = () => { if (!bar.hidden) place(); };
  if (stageEl) {
    stageEl.addEventListener('scroll', follow);
    stageEl.addEventListener('zoom-changed', follow);
  }
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('copy', onCopy);
  document.addEventListener('paste', onPaste);
  refresh();

  return () => {
    for (const off of offs) off();
    clearTimeout(pasteTimer);
    pasteTimer = 0;
    clearTimeout(fallbackSettleTimer);
    fallbackSettleTimer = 0;
    pastedByFallback = false;
    noteObjectsFallbackPasted(false);
    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('paste', onPaste);
    window.removeEventListener('resize', place);
    if (stageEl) {
      stageEl.removeEventListener('scroll', follow);
      stageEl.removeEventListener('zoom-changed', follow);
    }
    if (docked) docked.remove();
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
    const ids = editor.currentPage.objects.filter((object) => !isPanelColour(object)).map((object) => object.id);
    if (ids.length === 0) {
      say('There is nothing to move yet.');
      return;
    }
    editor.select(ids);
  },
});
