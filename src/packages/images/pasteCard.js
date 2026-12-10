/**
 * The bar for a picture that was just pasted (plan piece A4, shortcut #1).
 *
 * A paste never asks first: it goes in at once with the guessed kind, and this
 * bar says what it came in as and how to change it — a "change it" bar, not an
 * "ask first" card (see the protected e2e/paste.spec.js). The model is pure and
 * unit-tested; the bar is built from the same button class the picture
 * character bar uses, so no colour, border or shadow is new.
 */
import { KINDS } from '../../core/placeInPanel.js';
import { KIND_LABELS } from './smartImport.js';
import { openRecentTray } from '../mychars/recentTray.js';

/** The words of the two buttons that act on the whole paste. */
export const UNDO_LABEL = '↩️ Not right';
export const FIX_LABEL = '🪄 Fix it';
export const KEEP_LABEL = '🎭 Keep for other comics';
/** The way back to a picture the comic has already taken in (piece B3-ui). */
export const RECENT_LABEL = '🕘 Use again';

/** @typedef {{ kind: string, label: string, pressed: boolean }} Chip */

/**
 * What the bar shows for a paste that came in as `kind`.
 * @param {'character' | 'object' | 'background'} kind what it is now, after any change
 * @param {'character' | 'object' | 'background'} guessed what the picture looked like
 * @returns {{ chips: Chip[], fix: true, keep: boolean }}
 * @throws {Error} for a kind that is not one of the three
 */
export function cardModel(kind, guessed) {
  if (!KINDS.includes(kind)) throw new Error(`A picture cannot be a ${kind}.`);
  void guessed; // the guess only decides what the paste did, never what the bar shows
  return {
    chips: KINDS.map((one) => ({ kind: one, label: KIND_LABELS[one], pressed: one === kind })),
    fix: true,
    keep: kind === 'character',
  };
}

/**
 * Draw the bar into `container`, replacing what was there, and hand every press
 * to `handlers`. A chip that is already pressed does nothing: pressing
 * "📦 Object" on an object must not undo and redo the same paste.
 * @param {HTMLElement} container
 * @param {{ chips: Chip[], fix: boolean, keep: boolean }} model
 * @param {{ onKind?: (kind: string) => void, onUndo?: () => void,
 *   onFix?: () => void, onKeep?: () => void }} [handlers]
 * @returns {{ buttons: HTMLButtonElement[] }} the buttons, in the order drawn
 */
export function renderPasteCard(container, model, handlers = {}) {
  container.textContent = '';
  /** @type {HTMLButtonElement[]} */
  const buttons = [];

  /** @param {string} label @param {() => void} [press] @returns {HTMLButtonElement} */
  function button(label, press) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mychars-btn';
    b.textContent = label;
    if (press) b.addEventListener('click', press);
    container.append(b);
    buttons.push(b);
    return b;
  }

  for (const chip of model.chips) {
    const b = button(chip.label, () => {
      if (!chip.pressed && handlers.onKind) handlers.onKind(chip.kind);
    });
    b.setAttribute('aria-pressed', chip.pressed ? 'true' : 'false');
  }
  button(UNDO_LABEL, () => { if (handlers.onUndo) handlers.onUndo(); });
  if (model.fix) button(FIX_LABEL, () => { if (handlers.onFix) handlers.onFix(); });
  if (model.keep) button(KEEP_LABEL, () => { if (handlers.onKeep) handlers.onKeep(); });
  // The last button of all: the way back to a picture this comic already has.
  // The card has done its job when this is pressed, so it CLOSES first (fix
  // B2-5) and the tray takes the room the bar had. The card's own host does
  // the closing (handlers.onRecent: closeCard, then the tray), because only it
  // knows which bar is the card; the fallback is for a bar drawn with no host
  // behind it.
  button(RECENT_LABEL, () => {
    if (handlers.onRecent) handlers.onRecent();
    else openRecentTray();
  });
  return { buttons };
}
