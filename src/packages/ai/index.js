/**
 * AI package (plan E1 part 2, M5): the AI picture panel and the parent
 * controls around it.
 *
 * Plan B6 is the rule book for this file:
 * - AI is off until a parent turns it on, and the PIN is only a speed bump.
 * - The prompt is built from pickers plus 60 letters of free text, so names,
 *   school details and photos never leave the house.
 * - An adult sees every picture before the child does: the result arrives
 *   blurred and a grown-up has to type the PIN to look at it clearly.
 * - Every request goes through one Worker, which keeps the AI key secret.
 *
 * A picture that is kept goes onto the page through addPicture() from the
 * images package, so the bytes land in the image store and the comic only
 * holds the hash (docs/FORMAT.md).
 */
import { registry } from '../../core/registry.js';
import { LIMITS } from '../../format/comic.js';
import { addPicture } from '../images/index.js';
import { fitInside } from '../images/resize.js';
import { MAX_EXTRA, MOOD, PLACE, WHO, buildPrompt, characterNamesOf, checkExtra } from './prompt.js';
import {
  PIN_NOTE,
  aiReady,
  hashPin,
  pinMatches,
  readSettings,
  validPin,
  validWorkerUrl,
  workerImageUrl,
  writeSettings,
} from './settings.js';

/** A picture may take 10 to 30 seconds; 60 seconds is the end of the road. */
const REQUEST_TIMEOUT = 60000;
/** JPEG quality when a picture has to be shrunk for the old laptop. */
const SHRINK_QUALITY = 0.9;

const OFF_MESSAGE = '✨ AI pictures are off. A grown-up can turn them on.';
const UNREACHABLE = 'The picture maker could not be reached.';
const TOO_SLOW = 'The picture maker took too long. Please try again.';
const STRANGE_REPLY = 'The picture maker sent something odd. Please try again.';
const NOT_A_PICTURE = 'That is not a picture we can use. Please try again.';

/** One emoji per picker choice, so every button has its picture. */
const EMOJI = Object.freeze({
  'a robot': '🤖',
  'a dragon': '🐉',
  'a cat': '🐱',
  'a dog': '🐶',
  'a superhero': '🦸',
  'a wizard': '🧙',
  'an alien': '👽',
  'nobody (just the place)': '🚫',
  'a forest': '🌲',
  'a city street': '🏙️',
  space: '🚀',
  'a beach': '🏖️',
  'a castle': '🏰',
  'a jungle': '🌴',
  'under the sea': '🐠',
  'a mountain top': '⛰️',
  sunny: '☀️',
  spooky: '👻',
  snowy: '❄️',
  'at night': '🌙',
  rainy: '🌧️',
  magical: '✨',
});

// --------------------------------------------------------------- the tool ---

let ui = null;

registry.register({
  id: 'ai-art',
  label: 'AI picture',
  icon: '✨',
  // The picture tool is in "add" (src/packages/images/index.js); this one
  // belongs beside it, because it inserts a picture too.
  group: 'add',
  order: 80,
  oneShot: true,
  activate(editor) {
    if (ui) ui.open(editor);
  },
});

// ------------------------------------------------------------------ style ---

const CSS = `
.ai-dialog, .ai-settings, .ai-pin {
  border: 4px solid #222222;
  border-radius: 22px;
  padding: 16px;
  max-width: min(680px, 94vw);
  font-family: system-ui, sans-serif;
}
.ai-dialog::backdrop, .ai-settings::backdrop, .ai-pin::backdrop { background: rgba(0, 0, 0, 0.5); }
.ai-stage { display: flex; flex-direction: column; gap: 12px; }
.ai-stage[hidden] { display: none; }
.ai-title { margin: 0; font: 700 22px/1.2 system-ui, sans-serif; }
.ai-note { margin: 0; font: 500 17px/1.35 system-ui, sans-serif; color: #333333; }
.ai-status { margin: 10px 0 0; min-height: 22px; font: 600 17px/1.35 system-ui, sans-serif; color: #a41b1b; }
.ai-status[hidden] { display: none; }
.ai-row { display: flex; flex-direction: column; gap: 8px; }
.ai-row-label { margin: 0; font: 700 18px/1.2 system-ui, sans-serif; }
.ai-choices { display: flex; flex-wrap: wrap; gap: 8px; }
.ai-btn {
  font: 600 18px/1.15 system-ui, sans-serif;
  min-height: 48px;
  padding: 0 16px;
  border: 3px solid #222222;
  border-radius: 14px;
  background: #f7f7f7;
  color: #111111;
  cursor: pointer;
}
.ai-btn:hover { background: #e8f1ff; }
.ai-btn[aria-pressed='true'] { background: #ffe680; }
.ai-btn:disabled { opacity: 0.55; cursor: default; }
.ai-btn-wide { align-self: flex-start; }
.ai-field { display: flex; flex-direction: column; gap: 6px; font: 600 17px/1.3 system-ui, sans-serif; }
.ai-input {
  font: 500 18px/1.2 system-ui, sans-serif;
  min-height: 46px;
  padding: 0 12px;
  border: 3px solid #222222;
  border-radius: 12px;
}
.ai-check { display: flex; gap: 10px; align-items: center; font: 600 18px/1.3 system-ui, sans-serif; min-height: 44px; }
.ai-check input { width: 26px; height: 26px; }
.ai-picture { max-width: 100%; max-height: 46vh; border-radius: 14px; background: #ffffff; border: 2px solid #dddddd; }
.ai-picture.ai-hidden { display: none; }
.ai-blur { filter: blur(24px); }
.ai-msg { margin: 0; font: 600 17px/1.3 system-ui, sans-serif; color: #a41b1b; }
.ai-msg[hidden] { display: none; }
`;

/** Add the package's one <style> element, once. */
function injectStyle() {
  if (document.getElementById('ai-style')) return;
  const style = document.createElement('style');
  style.id = 'ai-style';
  style.textContent = CSS;
  document.head.append(style);
}

/**
 * @param {string} tag
 * @param {string} className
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
 * @param {string} text
 * @param {string} [extra]
 * @returns {HTMLButtonElement}
 */
function button(text, extra) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = extra ? `ai-btn ${extra}` : 'ai-btn';
  node.textContent = text;
  return node;
}

/** Show a <dialog> as a modal, and cope with a browser (or test page) that
 * only has the older `open` attribute. */
function openDialog(node) {
  if (node.open) return;
  if (typeof node.showModal === 'function') node.showModal();
  else node.open = true;
}

/** @param {HTMLDialogElement} node */
function closeDialog(node) {
  if (typeof node.close === 'function') node.close();
  else node.removeAttribute('open');
}

/** @param {Blob} blob @returns {Promise<{ width: number, height: number }>} */
async function blobSize(blob) {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      return { width: bitmap.width, height: bitmap.height };
    } finally {
      bitmap.close(); // frees the pixels straight away, for the old laptop
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    if (typeof img.decode === 'function') await img.decode();
    else await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('The picture could not be read.'));
    });
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** @param {HTMLCanvasElement} canvas @returns {Promise<Blob>} */
function canvasBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be saved.'))),
      'image/jpeg',
      SHRINK_QUALITY,
    );
  });
}

/**
 * Turn a data URL from the Worker into bytes.
 * @param {string} dataUrl
 * @returns {Blob}
 */
function dataUrlToBlob(dataUrl) {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('That is not a picture.');
  const head = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  const match = /^data:([^;]+)/.exec(head);
  const mime = match && /^image\//.test(match[1]) ? match[1] : 'image/jpeg';
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/**
 * The comic caps a picture at 1600 px on its long side (plan B5). The Worker
 * should already be inside that, but a strange reply must not be able to
 * fill the old laptop's memory.
 * @param {Blob} blob
 * @param {{ width: number, height: number }} size
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
async function shrinkToLimit(blob, size) {
  const fitted = fitInside(size.width, size.height, LIMITS.maxImageSide);
  if (fitted.width === size.width && fitted.height === size.height) {
    return { blob, width: size.width, height: size.height };
  }
  const bitmap =
    typeof createImageBitmap === 'function' ? await createImageBitmap(blob) : null;
  const canvas = document.createElement('canvas');
  try {
    canvas.width = fitted.width;
    canvas.height = fitted.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot shrink the picture.');
    if (bitmap) {
      context.drawImage(bitmap, 0, 0, fitted.width, fitted.height);
    } else {
      const url = URL.createObjectURL(blob);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        context.drawImage(img, 0, 0, fitted.width, fitted.height);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    return { blob: await canvasBlob(canvas), width: fitted.width, height: fitted.height };
  } finally {
    if (bitmap) bitmap.close();
    canvas.width = 0; // free the pixels rather than wait for the collector
    canvas.height = 0;
  }
}

// --------------------------------------------------------------------- UI ---

/**
 * @param {import('../../core/editor.js').Editor} editor
 */
function createUi(editor) {
  /** @type {{ enabled: boolean, workerUrl: string, pinHash: string }} */
  let settings = readSettings();
  /** The editor to add pictures to: setup() passes one, activate() may pass another. */
  let target = editor;

  // --- the panel ---------------------------------------------------------
  const dialog = el('dialog', 'ai-dialog');
  dialog.setAttribute('aria-label', 'AI picture');

  const offStage = el('div', 'ai-stage');
  const offNote = el('p', 'ai-note', OFF_MESSAGE);
  const offTitle = el('h2', 'ai-title', '✨ AI picture');
  const settingsButton = button('🔒 Grown-up settings', 'ai-btn-wide');
  offStage.append(offTitle, offNote, settingsButton);

  const makerStage = el('div', 'ai-stage');
  const makerTitle = el('h2', 'ai-title', '✨ Make a picture');
  const makerNote = el(
    'p',
    'ai-note',
    'Pick a who, a where and a mood. A grown-up stays close while you make it.',
  );

  /** @type {{ who: string, place: string, mood: string }} */
  const chosen = { who: WHO[0], place: PLACE[0], mood: MOOD[0] };
  /** @type {HTMLElement[]} every picker button, so one can be marked as chosen */
  const pickerButtons = [];

  /**
   * One row of big picker buttons.
   * @param {string} label
   * @param {readonly string[]} list
   * @param {'who' | 'place' | 'mood'} key
   * @returns {HTMLElement}
   */
  function pickerRow(label, list, key) {
    const row = el('div', 'ai-row');
    const heading = el('p', 'ai-row-label', label);
    const choices = el('div', 'ai-choices');
    for (const value of list) {
      const emoji = EMOJI[value] || '';
      const option = button(`${emoji} ${value}`.trim());
      option.setAttribute('aria-pressed', String(chosen[key] === value));
      option.addEventListener('click', () => {
        chosen[key] = value;
        for (const other of choices.children) other.setAttribute('aria-pressed', 'false');
        option.setAttribute('aria-pressed', 'true');
      });
      pickerButtons.push(option);
      choices.append(option);
    }
    row.append(heading, choices);
    return row;
  }

  const extraLabel = el('label', 'ai-field');
  extraLabel.append(el('span', '', '🗯️ Anything else? (optional)'));
  const extraInput = document.createElement('input');
  extraInput.type = 'text';
  extraInput.className = 'ai-input';
  extraInput.maxLength = MAX_EXTRA;
  extraInput.placeholder = 'a big hat, a rainbow…';
  extraLabel.append(extraInput);

  const makeButton = button('✨ Make picture', 'ai-btn-wide');

  makerStage.append(
    makerTitle,
    makerNote,
    pickerRow('🧍 Who', WHO, 'who'),
    pickerRow('🗺️ Where', PLACE, 'place'),
    pickerRow('🌤️ Mood', MOOD, 'mood'),
    extraLabel,
    makeButton,
  );

  // --- the result --------------------------------------------------------
  const resultStage = el('div', 'ai-stage');
  const resultTitle = el('h2', 'ai-title', '🔍 Grown-up check first');
  const resultNote = el(
    'p',
    'ai-note',
    'A grown-up has to look at the picture before you can use it.',
  );
  const picture = document.createElement('img');
  picture.className = 'ai-picture ai-blur ai-hidden';
  picture.alt = 'The new picture, waiting for a grown-up';
  const checkButton = button('👀 Grown-up check', 'ai-btn-wide');
  const resultRow = el('div', 'ai-choices');
  const useButton = button('✅ Use it');
  const throwButton = button('🗑️ Throw away');
  useButton.hidden = true;
  throwButton.hidden = true;
  resultRow.append(useButton, throwButton);
  resultStage.append(resultTitle, resultNote, picture, checkButton, resultRow);

  const status = el('p', 'ai-status');
  status.setAttribute('role', 'status');
  status.hidden = true;

  dialog.append(offStage, makerStage, resultStage, status);

  // --- the PIN question --------------------------------------------------
  const pinDialog = el('dialog', 'ai-pin');
  pinDialog.setAttribute('aria-label', 'Grown-up PIN');
  const pinTitle = el('h2', 'ai-title', 'Grown-up check');
  const pinLabel = el('label', 'ai-field');
  pinLabel.append(el('span', '', 'Type the PIN'));
  const pinInput = document.createElement('input');
  pinInput.type = 'password';
  pinInput.className = 'ai-input';
  pinInput.inputMode = 'numeric';
  pinInput.autocomplete = 'off';
  pinInput.maxLength = 6;
  pinLabel.append(pinInput);
  const pinMessage = el('p', 'ai-msg');
  pinMessage.hidden = true;
  const pinRow = el('div', 'ai-choices');
  const pinOk = button('✔️ OK');
  const pinCancel = button('✖️ Cancel');
  pinRow.append(pinOk, pinCancel);
  pinDialog.append(pinTitle, pinLabel, pinMessage, pinRow);

  /** @type {((value: string | null) => void) | null} */
  let pinWaiter = null;

  /**
   * @param {string} title
   * @returns {Promise<string | null>} the typed PIN, or null when cancelled
   */
  function askPin(title) {
    pinTitle.textContent = title;
    pinMessage.hidden = true;
    pinInput.value = '';
    openDialog(pinDialog);
    pinInput.focus();
    return new Promise((resolve) => {
      pinWaiter = resolve;
    });
  }

  /** @param {string | null} value */
  function settlePin(value) {
    const waiter = pinWaiter;
    pinWaiter = null;
    closeDialog(pinDialog);
    if (waiter) waiter(value);
  }

  // --- the grown-up settings --------------------------------------------
  const settingsDialog = el('dialog', 'ai-settings');
  settingsDialog.setAttribute('aria-label', 'Grown-up settings');

  const settingsTitle = el('h2', 'ai-title', '🔒 Grown-up settings');

  const gate = el('div', 'ai-stage');
  const gateLabel = el('label', 'ai-field');
  gateLabel.append(el('span', '', 'Type the PIN'));
  const gateInput = document.createElement('input');
  gateInput.type = 'password';
  gateInput.className = 'ai-input';
  gateInput.inputMode = 'numeric';
  gateInput.autocomplete = 'off';
  gateInput.maxLength = 6;
  gateLabel.append(gateInput);
  const gateButton = button('✔️ Unlock', 'ai-btn-wide');
  const gateMessage = el('p', 'ai-msg');
  gateMessage.hidden = true;
  gate.append(gateLabel, gateButton, gateMessage);

  const form = el('div', 'ai-stage');
  const firstTime = el('div', 'ai-stage');
  const firstLabel = el('label', 'ai-field');
  firstLabel.append(el('span', '', 'Make a PIN (4 to 6 numbers)'));
  const firstInput = document.createElement('input');
  firstInput.type = 'password';
  firstInput.className = 'ai-input';
  firstInput.inputMode = 'numeric';
  firstInput.autocomplete = 'off';
  firstInput.maxLength = 6;
  firstLabel.append(firstInput);
  const secondLabel = el('label', 'ai-field');
  secondLabel.append(el('span', '', 'Type the PIN again'));
  const secondInput = document.createElement('input');
  secondInput.type = 'password';
  secondInput.className = 'ai-input';
  secondInput.inputMode = 'numeric';
  secondInput.autocomplete = 'off';
  secondInput.maxLength = 6;
  secondLabel.append(secondInput);
  firstTime.append(firstLabel, secondLabel);

  const pinNote = el('p', 'ai-note', PIN_NOTE);

  const enableLabel = el('label', 'ai-check');
  const enableBox = document.createElement('input');
  enableBox.type = 'checkbox';
  enableLabel.append(enableBox, el('span', '', 'Turn AI pictures on'));

  const urlLabel = el('label', 'ai-field');
  urlLabel.append(el('span', '', 'Picture service address (https://…)'));
  const urlInput = document.createElement('input');
  urlInput.type = 'url';
  urlInput.className = 'ai-input';
  urlInput.placeholder = 'https://comic-ai.example.workers.dev';
  urlLabel.append(urlInput);

  const saveRow = el('div', 'ai-choices');
  const saveButton = button('💾 Save');
  const closeButton = button('✖️ Close');
  saveRow.append(saveButton, closeButton);
  const formMessage = el('p', 'ai-msg');
  formMessage.hidden = true;

  form.append(firstTime, pinNote, enableLabel, urlLabel, saveRow, formMessage);
  settingsDialog.append(settingsTitle, gate, form);

  document.body.append(dialog, pinDialog, settingsDialog);

  // --- helpers -----------------------------------------------------------
  /** @param {'off' | 'maker' | 'result' | 'none'} stage */
  function showStage(stage) {
    offStage.hidden = stage !== 'off';
    makerStage.hidden = stage !== 'maker';
    resultStage.hidden = stage !== 'result';
  }

  /** @param {string} text */
  function say(text) {
    status.textContent = text;
    status.hidden = !text;
  }

  /** @param {string} text */
  function gateWarn(text) {
    gateMessage.textContent = text;
    gateMessage.hidden = false;
  }

  /** @param {string} text */
  function formWarn(text) {
    formMessage.textContent = text;
    formMessage.hidden = false;
  }

  /** Drop the picture from memory: one result at a time (plan B5). */
  function clearResult() {
    picture.removeAttribute('src');
    picture.classList.add('ai-hidden', 'ai-blur');
    useButton.hidden = true;
    throwButton.hidden = true;
    checkButton.hidden = false;
  }

  /** Read the settings again: the parent may have changed them in another tab. */
  function refresh() {
    settings = readSettings();
    if (aiReady(settings)) showStage('maker');
    else showStage('off');
    say('');
    clearResult();
  }

  /** @param {import('../../core/editor.js').Editor} [next] */
  function open(next) {
    if (next) target = next;
    refresh();
    openDialog(dialog);
  }

  // --- the panel's buttons ----------------------------------------------
  settingsButton.addEventListener('click', () => openSettings());

  /** @param {string} dataUrl */
  function showResult(dataUrl) {
    say('');
    picture.src = dataUrl;
    picture.classList.remove('ai-hidden');
    picture.classList.add('ai-blur'); // blurred until a grown-up looks
    useButton.hidden = true;
    throwButton.hidden = true;
    checkButton.hidden = false;
    showStage('result');
    checkButton.focus();
  }

  function unlockResult() {
    picture.classList.remove('ai-blur');
    checkButton.hidden = true;
    useButton.hidden = false;
    throwButton.hidden = false;
    say('');
    useButton.focus();
  }

  async function grownupCheck() {
    const pin = await askPin('Grown-up check: type the PIN');
    if (pin === null) return;
    settings = readSettings();
    if (!(await pinMatches(pin, settings.pinHash))) {
      say('That PIN is not right. Ask the grown-up.');
      return;
    }
    unlockResult();
  }

  function throwAway() {
    clearResult();
    showStage('maker');
    say('Thrown away. You can make another one.');
  }

  async function useIt() {
    if (!picture.src) return;
    useButton.disabled = true;
    say('Putting it on the page…');
    try {
      const blob = dataUrlToBlob(picture.src);
      const size = await blobSize(blob);
      if (!size.width || !size.height) throw new Error(NOT_A_PICTURE);
      const ready = await shrinkToLimit(blob, size);
      clearResult(); // the data URL goes before the picture is decoded again
      await addPicture(target, ready.blob, ready.width, ready.height);
      closeDialog(dialog);
      showStage('maker');
      say('');
    } catch (e) {
      console.error('Could not put the AI picture on the page:', e);
      say('That picture could not go on the page. Please try again.');
    } finally {
      useButton.disabled = false;
    }
  }

  /** @type {AbortController | null} */
  let inFlight = null;

  async function makePicture() {
    settings = readSettings();
    if (!aiReady(settings)) {
      refresh();
      return;
    }
    const checked = checkExtra(extraInput.value, characterNamesOf(target.comic));
    if (!checked.ok) {
      say(checked.reason);
      extraInput.focus();
      return;
    }
    let prompt;
    try {
      prompt = buildPrompt({ who: chosen.who, place: chosen.place, mood: chosen.mood, extra: checked.text });
    } catch {
      say('Please pick a who, a where and a mood.');
      return;
    }
    clearResult();
    showStage('maker');
    makeButton.disabled = true;
    say('Making your picture…');
    const controller = new AbortController();
    inFlight = controller;
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
      const response = await fetch(workerImageUrl(settings.workerUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt }),
        signal: controller.signal,
      });
      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok) {
        const text = body && typeof body.error === 'string' ? body.error.trim() : '';
        say(text || 'The picture maker could not do that. Please try again.');
        return;
      }
      const image = body && typeof body.image === 'string' ? body.image : '';
      if (!/^data:image\/(jpeg|png);base64,/i.test(image)) {
        say(STRANGE_REPLY);
        return;
      }
      if (inFlight === controller) showResult(image);
    } catch (e) {
      if (e && e.name === 'AbortError') {
        say(TOO_SLOW);
      } else {
        console.error('The picture maker could not be reached:', e);
        say(UNREACHABLE);
      }
    } finally {
      clearTimeout(timer);
      if (inFlight === controller) inFlight = null;
      makeButton.disabled = false;
    }
  }

  // --- the grown-up settings --------------------------------------------
  function openSettings() {
    settings = readSettings();
    const locked = Boolean(settings.pinHash);
    gate.hidden = !locked;
    form.hidden = locked;
    firstTime.hidden = locked; // a PIN is only made the first time
    gateMessage.hidden = true;
    formMessage.hidden = true;
    gateInput.value = '';
    firstInput.value = '';
    secondInput.value = '';
    enableBox.checked = settings.enabled;
    urlInput.value = settings.workerUrl;
    openDialog(settingsDialog);
    if (locked) gateInput.focus();
    else firstInput.focus();
  }

  async function unlockSettings() {
    settings = readSettings();
    if (!(await pinMatches(gateInput.value, settings.pinHash))) {
      gateWarn('That PIN is not right. Please try again.');
      return;
    }
    gate.hidden = true;
    form.hidden = false;
    firstTime.hidden = true;
    enableBox.checked = settings.enabled;
    urlInput.value = settings.workerUrl;
    if (settingsDialog.open) enableBox.focus();
  }

  async function saveSettings() {
    const current = readSettings();
    let pinHash = current.pinHash;
    if (!pinHash) {
      const first = firstInput.value.trim();
      const second = secondInput.value.trim();
      if (!validPin(first)) {
        formWarn('A PIN is 4 to 6 numbers.');
        return;
      }
      if (first !== second) {
        formWarn('The two PINs are not the same. Please type it again.');
        return;
      }
      pinHash = await hashPin(first);
    }
    const url = urlInput.value.trim();
    if (url && !validWorkerUrl(url)) {
      formWarn('The picture service address must start with https://');
      return;
    }
    settings = writeSettings({ enabled: enableBox.checked, workerUrl: url, pinHash });
    closeDialog(settingsDialog);
    refresh();
  }

  gateButton.addEventListener('click', () => unlockSettings());
  gateInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      unlockSettings();
    }
  });
  saveButton.addEventListener('click', () => saveSettings());
  closeButton.addEventListener('click', () => closeDialog(settingsDialog));
  makeButton.addEventListener('click', () => makePicture());
  checkButton.addEventListener('click', () => grownupCheck());
  useButton.addEventListener('click', () => useIt());
  throwButton.addEventListener('click', () => throwAway());
  pinOk.addEventListener('click', () => settlePin(pinInput.value));
  pinCancel.addEventListener('click', () => settlePin(null));
  pinInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      settlePin(pinInput.value);
    }
  });
  pinDialog.addEventListener('close', () => settlePin(null));
  dialog.addEventListener('close', () => {
    if (inFlight) {
      inFlight.abort();
      inFlight = null;
    }
    makeButton.disabled = false;
    say('');
    clearResult();
  });

  return {
    open,
    destroy() {
      if (inFlight) inFlight.abort();
      inFlight = null;
      if (pinWaiter) settlePin(null);
      clearResult();
      dialog.remove();
      pinDialog.remove();
      settingsDialog.remove();
    },
  };
}

/**
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} call to undo the setup
 */
export function setup(editor) {
  injectStyle();
  ui = createUi(editor);
  return () => {
    if (ui) ui.destroy();
    ui = null;
  };
}
