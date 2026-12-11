/**
 * The "☑️ Continue from the last scene" block inside the ✨ dialog (owner: C6).
 * DOM only, no state: the dialog (C7) re-renders it from its model.
 * Uses the dialog's existing classes; any new CSS is layout only (no new
 * colours, borders or shadows).
 *
 * Layout (top to bottom), root <section class="aipic-continue" data-continue>:
 *   [x] Continue from the last scene     <input type=checkbox name=aipic-continue> in a <label>
 *   thumbnail, 96 px wide                <img class=aipic-continue-thumb alt="The last scene">
 *   three radios                         <input type=radio name=aipic-continue-choice value=moment|newTime|newPlace>
 *                                        labelled with CHOICE_LABELS, in a <div class=aipic-continue-choice>
 *   reason line (photo)                  <p class=aipic-continue-why>
 *   steps                                <ol class=aipic-continue-steps>
 *     mode 'two': li button "📋 1. Copy the last scene"; li "2. Then copy the words with the button below"; li STAY_TIP
 *     mode 'one': li button "📋 Copy the picture and the words"; li STAY_TIP
 *     (the last li shows model.tip when that is a non-empty string, e.g. a saved chat)
 *   hero button (panel only)             <button> "📋 Copy <heroName>'s picture"
 *   status line                          <p class=aipic-continue-msg> (only when model.message)
 * Unticked: thumbnail, radios and steps carry the hidden attribute; the reason
 * line and hero button still show.
 */
import { CHOICE_LABELS, DEFAULT_CHOICE, STAY_TIP } from './words.js';

/** The thumbnail's width, in pixels (the box contract). */
const THUMB_PX = 96;

/**
 * @typedef {object} BoxModel
 * @property {boolean} ticked
 * @property {'moment'|'newTime'|'newPlace'} choice
 * @property {string | null} reason
 * @property {string | null} thumbUrl  object URL of the last scene, or null (no img)
 * @property {'one'|'two'} mode
 * @property {string | null} heroName  a name for the hero button, or null (no button)
 * @property {string | null} message  a short status line, or null
 * @property {string | null} [tip]    what the steps say instead of STAY_TIP, or absent/null/'' (STAY_TIP)
 */
/**
 * @typedef {object} BoxHandlers
 * @property {(ticked: boolean) => void} onTick
 * @property {(choice: string) => void} onChoice
 * @property {(event: MouseEvent) => void} onCopyPicture  mode 'two' step 1
 * @property {(event: MouseEvent) => void} onCopyBoth     mode 'one'
 * @property {(event: MouseEvent) => void} onCopyHero
 */

/**
 * A short way to make an element. No text ever goes through innerHTML.
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {string} label
 * @param {(event: MouseEvent) => void} onClick
 * @returns {HTMLButtonElement}
 */
function button(label, onClick) {
  const b = /** @type {HTMLButtonElement} */ (el('button', 'aipic-btn', label));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/**
 * Build the block, detached from the document.
 * @param {BoxModel} model
 * @param {BoxHandlers} handlers
 * @returns {HTMLElement}
 * @throws {TypeError} when model.choice is not one of the three
 */
export function renderContinueBox(model, handlers) {
  const choice = model.choice == null ? DEFAULT_CHOICE : model.choice;
  if (!Object.hasOwn(CHOICE_LABELS, choice)) {
    throw new TypeError(`renderContinueBox: unknown choice ${String(model.choice)}`);
  }

  const box = /** @type {HTMLElement} */ (el('section', 'aipic-continue'));
  box.dataset.continue = '';

  // 1. The tick. Clicking the words works too, because they are its label.
  const tickLabel = /** @type {HTMLLabelElement} */ (el('label', 'aipic-toggle'));
  const tick = /** @type {HTMLInputElement} */ (el('input'));
  tick.type = 'checkbox';
  tick.name = 'aipic-continue';
  tick.checked = Boolean(model.ticked);
  // A detached box (the dialog builds it before it goes in) gets no 'change'
  // event from the browser, so 'click' is listened to as well; the last value
  // told to the dialog is kept, so the two never report the same tick twice.
  let toldTicked = tick.checked;
  const tellTicked = () => {
    if (tick.checked === toldTicked) return;
    toldTicked = tick.checked;
    handlers.onTick(tick.checked);
  };
  tick.addEventListener('click', tellTicked);
  tick.addEventListener('change', tellTicked);
  tickLabel.append(tick, el('span', '', 'Continue from the last scene'));
  box.append(tickLabel);

  // 2. The last scene, small enough to sit above the words.
  if (model.thumbUrl) {
    const thumb = /** @type {HTMLImageElement} */ (el('img', 'aipic-continue-thumb'));
    thumb.src = model.thumbUrl;
    thumb.alt = 'The last scene';
    thumb.style.width = `${THUMB_PX}px`;
    thumb.style.height = 'auto';
    box.append(thumb);
  }

  // 3. The three choices, in the contract's order. Their own wrapper, so the
  // dialog's flex row (`.aipic-toggles`) cannot put them on one line, and so
  // the box can hide them with one attribute (review FY2 1).
  const choices = /** @type {HTMLElement} */ (el('div', 'aipic-continue-choice'));
  for (const [value, label] of Object.entries(CHOICE_LABELS)) {
    const wrap = /** @type {HTMLLabelElement} */ (el('label', 'aipic-toggle'));
    const radio = /** @type {HTMLInputElement} */ (el('input'));
    radio.type = 'radio';
    radio.name = 'aipic-continue-choice';
    radio.value = value;
    radio.checked = value === choice;
    let told = radio.checked;
    const tell = () => {
      if (!radio.checked || told) return;
      told = true;
      handlers.onChoice(value);
    };
    radio.addEventListener('click', tell);
    radio.addEventListener('change', tell);
    wrap.append(radio, el('span', '', label));
    choices.append(wrap);
  }
  box.append(choices);

  // 4. Why it is not ticked (a photo), in one plain line.
  if (model.reason) box.append(el('p', 'aipic-continue-why', model.reason));

  // 5. The steps: the picture first, then the words with the button below.
  // The tip is STAY_TIP unless the dialog gives a non-empty one (a saved chat).
  const tip = typeof model.tip === 'string' && model.tip.trim() !== '' ? model.tip : STAY_TIP;
  const steps = /** @type {HTMLOListElement} */ (el('ol', 'aipic-continue-steps aipic-steps'));
  if (model.mode === 'one') {
    const li = el('li');
    li.append(button('📋 Copy the picture and the words', (event) => handlers.onCopyBoth(event)));
    steps.append(li, el('li', '', tip));
  } else {
    const li = el('li');
    li.append(button('📋 1. Copy the last scene', (event) => handlers.onCopyPicture(event)));
    steps.append(li, el('li', '', '2. Then copy the words with the button below'), el('li', '', tip));
  }
  box.append(steps);

  // 6. The hero of the comic, so a whole panel matches My cast.
  if (model.heroName) {
    box.append(button(`📋 Copy ${model.heroName}'s picture`, (event) => handlers.onCopyHero(event)));
  }

  // 7. What just happened (a copy failed, a picture was copied).
  if (model.message) box.append(el('p', 'aipic-continue-msg', model.message));

  // Unticked keeps only the tick, the reason and the hero button.
  if (!model.ticked) {
    for (const node of /** @type {NodeListOf<HTMLElement>} */ (box.querySelectorAll('img'))) node.hidden = true;
    choices.hidden = true;
    steps.hidden = true;
  }

  return box;
}
