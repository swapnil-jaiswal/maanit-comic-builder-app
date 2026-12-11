/**
 * The "keep this ChatGPT chat" card inside the ✨ dialog (owner: K3).
 * DOM only, no state: the dialog (K4) re-renders it from its model.
 * Existing dialog classes only; no new colours, borders, shadows or CSS.
 * No text ever goes through innerHTML.
 *
 * Root <section class="aipic-chat" data-chat="asking"|"saved">.
 * saved (wins over asking):
 *   <p class="aipic-tip">SAVED_LINE</p>  <button class="aipic-btn">NEW_CHAT_LABEL</button>
 *   <p class="aipic-message" role="alert">model.message</p>   (only when model.message)
 * asking:
 *   <p class="aipic-question">ASK_TITLE</p>
 *   <ol class="aipic-steps"> one <li> per ASK_STEPS line </ol>
 *   <input type="text" class="aipic-text" name="aipic-chat-link" aria-label=PASTE_LABEL
 *          inputmode="url" autocomplete="off" spellcheck=false> (value = model.draft)
 *   <p class="aipic-message" role="alert">model.message</p>   (only when model.message)
 *   <div class="aipic-actions"> <button>KEEP_LABEL</button> <button>NOT_NOW_LABEL</button> </div>
 *   <p class="aipic-tip">PROJECT_HELP</p>
 *   Enter in the box = KEEP (onKeep with the box's current value).
 * neither: returns null.
 */

export const ASK_TITLE = 'Keep using this ChatGPT chat for this comic?';
// The <ol> already numbers these; a 1️⃣/2️⃣ in the text numbered them twice.
export const ASK_STEPS = Object.freeze([
  'In ChatGPT, after you send, copy the address at the top (click it, Ctrl+C).',
  'Come back and paste it here.',
]);
export const PASTE_LABEL = 'The ChatGPT chat link';
export const KEEP_LABEL = '📌 Keep this chat';
export const NOT_NOW_LABEL = 'Not now';
export const SAVED_LINE = '💬 This comic has its own ChatGPT chat ✓';
export const NEW_CHAT_LABEL = '🆕 New chat';
export const PROJECT_HELP = 'Grown-ups: a ChatGPT Project link works too.';
/** The continue box's tip when the comic has a chat (replaces STAY_TIP). */
export const SAVED_CHAT_TIP = "Your comic's ChatGPT chat opens by itself, so it remembers the last picture.";

/**
 * @typedef {object} ChatCardModel
 * @property {boolean} saved     the comic has its own chat
 * @property {boolean} asking    show the paste card
 * @property {string | null} message  WRONG_LINK after a wrong paste, else null
 * @property {string} draft      what is in the paste box
 */
/**
 * @typedef {object} ChatCardHandlers
 * @property {(text: string) => void} onKeep
 * @property {() => void} onNotNow
 * @property {() => void} onNewChat
 * @property {(text: string) => void} [onDraft]  every input event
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
 * @param {() => void} onClick
 * @returns {HTMLButtonElement}
 */
function button(label, onClick) {
  const b = /** @type {HTMLButtonElement} */ (el('button', 'aipic-btn', label));
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

/**
 * Build the card, detached from the document.
 * @param {ChatCardModel} model
 * @param {ChatCardHandlers} handlers
 * @returns {HTMLElement | null}
 */
export function renderChatCard(model, handlers) {
  if (model.saved) {
    const card = /** @type {HTMLElement} */ (el('section', 'aipic-chat'));
    card.dataset.chat = 'saved';
    card.append(el('p', 'aipic-tip', SAVED_LINE));
    card.append(button(NEW_CHAT_LABEL, () => handlers.onNewChat()));
    // A refused press (the comic is full) still gets its one sentence here.
    if (model.message) {
      const message = el('p', 'aipic-message', model.message);
      message.setAttribute('role', 'alert');
      card.append(message);
    }
    return card;
  }
  if (!model.asking) return null;

  const card = /** @type {HTMLElement} */ (el('section', 'aipic-chat'));
  card.dataset.chat = 'asking';
  card.append(el('p', 'aipic-question', ASK_TITLE));

  const steps = /** @type {HTMLOListElement} */ (el('ol', 'aipic-steps'));
  for (const line of ASK_STEPS) steps.append(el('li', '', line));
  card.append(steps);

  const box = /** @type {HTMLInputElement} */ (el('input', 'aipic-text'));
  box.type = 'text';
  box.name = 'aipic-chat-link';
  box.setAttribute('aria-label', PASTE_LABEL);
  box.inputMode = 'url';
  box.autocomplete = 'off';
  box.spellcheck = false;
  box.value = model.draft;
  box.addEventListener('input', () => {
    if (handlers.onDraft) handlers.onDraft(box.value);
  });
  box.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    handlers.onKeep(box.value);
  });
  card.append(box);

  if (model.message) {
    const message = el('p', 'aipic-message', model.message);
    message.setAttribute('role', 'alert');
    card.append(message);
  }

  const actions = /** @type {HTMLElement} */ (el('div', 'aipic-actions'));
  actions.append(
    button(KEEP_LABEL, () => handlers.onKeep(box.value)),
    button(NOT_NOW_LABEL, () => handlers.onNotNow()),
  );
  card.append(actions);

  card.append(el('p', 'aipic-tip', PROJECT_HELP));
  return card;
}
