/**
 * The grown-up PIN (plan B6 and B11): the one small dialog that guards grown-up
 * actions, and the stored SHA-256 hash of the digits.
 *
 * The PIN is a speed bump, not real security: a child who can open the browser
 * developer tools can remove the stored hash. The real gate for Google Drive is
 * the Google password and account chooser.
 *
 * This file stands alone on purpose (no imports from src/packages/): the old AI
 * panel also used a PIN, and its logic is copied here so that removing the AI
 * service cannot break Drive.
 *
 * The pure parts (hashing, storage, lockout) run in Node. The dialog needs a
 * document and is built lazily on the first question.
 */

/** The one localStorage key this file owns. */
export const PIN_KEY = 'comic-studio:grown-up-pin';
/** Where the old AI panel kept its PIN, before this dialog replaced it. */
export const LEGACY_PIN_KEY = 'comic-studio:ai';
/**
 * Where the lockout count and end time live. It is in localStorage, not
 * sessionStorage, so a new tab does not hand a child a fresh set of tries.
 */
export const LOCK_KEY = 'comic-studio:grown-up-pin-lock';

/** A PIN is 4 to 6 digits. */
export const MIN_PIN = 4;
export const MAX_PIN = 6;

/** Told to the grown-up, word for word (plan B6). */
export const PIN_NOTE = 'The PIN only slows children down; it is not real security.';

/** Said when the page cannot hash a PIN (no https, so no SubtleCrypto). */
export const NO_SUBTLE = 'A grown-up PIN needs a secure page (https).';

/** Wrong tries allowed before the first lock. */
export const FREE_TRIES = 3;

/** The first lock lasts this long. */
export const FIRST_LOCK_MS = 30000;

/** A lock never grows past this, so a grown-up is never shut out for long. */
export const MAX_LOCK_MS = 30 * 60 * 1000;

/**
 * The most wrong tries the lockout remembers. The lock itself stops growing
 * well before this (see lockMillis), so a bigger count can only be a value put
 * in by hand: keep it small, so a planted number is never written back out.
 */
export const MAX_FAILURES = FREE_TRIES + 10;

/** A lowercase SHA-256 hex digest has 64 characters. */
const HASH_PATTERN = /^[0-9a-f]{64}$/;

const SET_TITLE = '🔒 Set a grown-up PIN';
const CHANGE_TITLE = '🔑 Change the grown-up PIN';
const NEW_TITLE = '🔑 Choose a new PIN';
const WRONG_PIN = 'That PIN is not right.';
const BAD_PIN = 'A PIN is 4 to 6 numbers.';
const NOT_SAME = 'The two PINs are not the same.';
const TRY_AGAIN = 'You can try the PIN again.';
const SAVE_FAILED = 'The PIN could not be stored in this browser.';

const STYLE_ID = 'grown-up-pin-style';
const SET_TEXT = 'Choose 4 to 6 numbers. A grown-up needs them to connect or disconnect Google Drive.';

const STYLE_TEXT = [
  '.grown-up-pin { border: 0; border-radius: 18px; padding: 24px; max-width: 440px; width: calc(100% - 32px); font-size: 18px; color: #1d2330; }',
  '.grown-up-pin::backdrop { background: rgba(0, 0, 0, 0.45); }',
  '.grown-up-pin [hidden] { display: none; }',
  '.grown-up-pin-title { margin: 0 0 16px; font-size: 24px; }',
  '.grown-up-pin-text { margin: 0 0 12px; font-size: 18px; line-height: 1.35; }',
  '.grown-up-pin-field { display: block; margin: 0 0 12px; font-size: 18px; }',
  '.grown-up-pin-field span { display: block; margin-bottom: 6px; }',
  '.grown-up-pin-input { width: 100%; min-height: 44px; box-sizing: border-box; padding: 8px 12px; font-size: 18px; }',
  '.grown-up-pin-message { margin: 12px 0 0; font-size: 18px; color: #a02a1f; }',
  '.grown-up-pin-buttons { display: flex; gap: 12px; margin-top: 16px; }',
  '.grown-up-pin-button { min-height: 44px; min-width: 120px; padding: 8px 18px; font-size: 18px; }',
].join('\n');

/** @returns {Storage | null} */
function browserStore() {
  try {
    return globalThis.localStorage || null;
  } catch {
    // Access to localStorage itself throws when cookies or storage are blocked.
    return null;
  }
}

/**
 * @param {Storage | null | undefined} storage
 * @returns {Storage | null} the caller's storage, or the browser's
 */
function storeOf(storage) {
  return storage === undefined ? browserStore() : storage;
}

/**
 * The stored PIN hash, or '' when there is none (or it is broken). If the
 * grown-up set a PIN before the AI panel was removed, its hash under
 * `comic-studio:ai` is used and copied here, so an existing PIN keeps working.
 * @param {Storage | null} [storage] for tests; localStorage otherwise
 * @returns {string} 64 lowercase hex characters, or ''
 */
export function readPinHash(storage) {
  const store = storeOf(storage);
  if (!store) return '';
  let raw;
  try {
    raw = store.getItem(PIN_KEY);
  } catch {
    return '';
  }
  const own = parsePinHash(raw);
  if (own) return own;
  // Before the AI panel went away, the one grown-up PIN lived in its settings.
  let legacyRaw;
  try {
    legacyRaw = store.getItem(LEGACY_PIN_KEY);
  } catch {
    return '';
  }
  const legacy = parsePinHash(legacyRaw);
  if (!legacy) return '';
  try {
    store.setItem(PIN_KEY, JSON.stringify({ pinHash: legacy }));
  } catch {
    // A read-only store can still check the PIN; it just cannot copy it.
  }
  return legacy;
}

/**
 * The hash inside a stored JSON value, or '' when it is missing or broken.
 * @param {string | null} raw
 * @returns {string}
 */
function parsePinHash(raw) {
  if (!raw) return '';
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    // Someone edited the value by hand; treat it as no PIN.
    return '';
  }
  if (!data || typeof data !== 'object') return '';
  const hash = data.pinHash;
  return typeof hash === 'string' && HASH_PATTERN.test(hash) ? hash : '';
}

/**
 * Store a PIN hash. The digits themselves never reach this function.
 * @param {string} hash 64 lowercase hex characters
 * @param {Storage | null} [storage]
 * @returns {boolean} true only when the value was written
 */
export function savePinHash(hash, storage) {
  if (typeof hash !== 'string' || !HASH_PATTERN.test(hash)) return false;
  const store = storeOf(storage);
  if (!store) return false;
  try {
    store.setItem(PIN_KEY, JSON.stringify({ pinHash: hash }));
    return true;
  } catch {
    // Private mode or a full disk: the caller says so and stays open.
    return false;
  }
}

/**
 * @param {Storage | null} [storage]
 * @returns {boolean} true when a PIN has been set
 */
export function hasPin(storage) {
  return readPinHash(storage) !== '';
}

/**
 * @param {unknown} pin
 * @returns {boolean} true for 4 to 6 digits
 */
export function validPin(pin) {
  if (typeof pin !== 'string') return false;
  const digits = pin.trim();
  return digits.length >= MIN_PIN && digits.length <= MAX_PIN && /^[0-9]+$/.test(digits);
}

/**
 * Can this page hash a PIN? SubtleCrypto is only there on https (or localhost),
 * so a plain-http page cannot use the grown-up PIN at all.
 * @returns {boolean}
 */
export function hasSubtle() {
  const webCrypto = globalThis.crypto;
  return Boolean(webCrypto && webCrypto.subtle && typeof webCrypto.subtle.digest === 'function');
}

/**
 * SHA-256 of the trimmed digits, as lowercase hex. Async because SubtleCrypto is.
 * @param {string} pin
 * @returns {Promise<string>}
 */
export async function hashPin(pin) {
  if (!validPin(pin)) throw new Error(`A PIN is ${MIN_PIN} to ${MAX_PIN} numbers.`);
  if (!hasSubtle()) throw new Error(NO_SUBTLE);
  const bytes = new TextEncoder().encode(pin.trim());
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  let hex = '';
  for (const byte of new Uint8Array(digest)) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/**
 * @param {string} pin
 * @param {string} pinHash
 * @returns {Promise<boolean>}
 */
export async function pinMatches(pin, pinHash) {
  if (!validPin(pin) || typeof pinHash !== 'string' || !HASH_PATTERN.test(pinHash)) return false;
  if (!hasSubtle()) return false;
  try {
    return (await hashPin(pin)) === pinHash;
  } catch {
    return false;
  }
}

/**
 * How long the lock lasts after a given number of wrong tries altogether.
 * @param {number} failures total wrong tries so far (3 or more)
 * @returns {number} milliseconds, 0 when there is no lock yet
 */
export function lockMillis(failures) {
  const count = Math.floor(Number(failures));
  if (!Number.isFinite(count) || count < FREE_TRIES) return 0;
  const doublings = Math.min(count - FREE_TRIES, 10);
  return Math.min(FIRST_LOCK_MS * Math.pow(2, doublings), MAX_LOCK_MS);
}

/**
 * Create a lockout that the caller drives with a clock. The count and the end
 * time are kept in localStorage, so a reload, a new tab or a second window all
 * see the same lock. The store is read again before every question and before
 * every attempt: two tabs cannot hand out two sets of free tries.
 * @param {() => number} [now] milliseconds since the epoch
 * @param {Storage | null} [store] localStorage in the app; null in tests
 * @param {string} [key]
 * @returns {{ attempts: () => number, blocked: () => boolean, remaining: () => number, fail: () => number, reset: () => void }}
 */
export function createLockout(now, store = null, key = LOCK_KEY) {
  const clock = typeof now === 'function' ? now : () => Date.now();
  let failures = 0;
  let until = 0;

  /**
   * Read the lock another tab, or a reload, left behind. The highest count and
   * the latest end time win, so a tab that has just started cannot shorten a
   * lock its neighbour made.
   */
  function mergeLock() {
    try {
      const raw = store ? store.getItem(key) : null;
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        if (typeof saved.failures === 'number' && Number.isFinite(saved.failures) && saved.failures > failures) {
          failures = Math.min(saved.failures, MAX_FAILURES);
        }
        // A lock that ends later than the longest real one lets a child who can
        // write localStorage shut the PIN (and Drive Connect) out for ever, so
        // such a value is ignored as if there were no lock at all.
        const latest = clock() + MAX_LOCK_MS;
        if (typeof saved.until === 'number' && Number.isFinite(saved.until) &&
            saved.until > until && saved.until <= latest) {
          until = saved.until;
        }
      }
    } catch {
      // A broken or blocked store just means no remembered lock.
    }
  }

  /** Keep the lock where every tab and the next visit will read it. */
  function saveLock() {
    try {
      if (!store) return;
      if (!until && !failures) store.removeItem(key);
      else store.setItem(key, JSON.stringify({ until, failures }));
    } catch {
      // The in-memory lock still holds for this page.
    }
  }

  mergeLock();

  return {
    /** How many wrong tries so far. */
    attempts() {
      mergeLock();
      return failures;
    },
    /** Is the PIN still locked? */
    blocked() {
      mergeLock();
      return clock() < until;
    },
    /** Milliseconds left on the lock, 0 when free to try. */
    remaining() {
      mergeLock();
      const left = until - clock();
      return left > 0 ? left : 0;
    },
    /**
     * Record a wrong try: the tries counted in any other tab come first.
     * Returns the length of the lock it starts, 0 if none.
     * @returns {number}
     */
    fail() {
      mergeLock();
      failures = Math.min(failures + 1, MAX_FAILURES);
      const wait = lockMillis(failures);
      if (wait > 0) until = clock() + wait;
      saveLock();
      return wait;
    },
    /** Forget every wrong try (after a correct PIN). */
    reset() {
      failures = 0;
      until = 0;
      saveLock();
    },
  };
}

/**
 * A sentence for the lock, for the PIN dialog.
 * @param {number} millis
 * @returns {string}
 */
export function lockMessage(millis) {
  const seconds = Math.max(1, Math.ceil(Number(millis) / 1000));
  return `Too many tried PINs. Please wait ${seconds} seconds.`;
}

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {Document} doc
 * @param {string} labelText
 * @param {string} dataName 'pin', 'new-pin' or 'again-pin'
 * @returns {{ field: HTMLElement, input: HTMLInputElement }}
 */
function pinField(doc, labelText, dataName) {
  const field = el(doc, 'label', 'grown-up-pin-field');
  field.append(el(doc, 'span', '', labelText));
  const input = /** @type {HTMLInputElement} */ (doc.createElement('input'));
  input.type = 'password';
  input.className = 'grown-up-pin-input';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.maxLength = MAX_PIN;
  input.setAttribute('data-' + dataName, '');
  field.append(input);
  return { field, input };
}

/**
 * Build the one grown-up PIN dialog, on demand.
 * @param {object} options
 * @param {Document} [options.doc]
 * @param {Storage | null} [options.storage]
 * @param {Storage | null} [options.lockStore] localStorage, for the lockout
 * @param {() => number} [options.now]
 * @returns {{ askPin: (title: string) => Promise<boolean>, changePin: () => Promise<boolean>, hasPin: () => boolean }}
 */
export function createGrownUpPin({ doc = document, storage, lockStore, now = () => Date.now() } = {}) {
  const store = storeOf(storage);
  // The lockout belongs to the browser, not the tab: a new tab is not a fresh
  // set of tries.
  const lockout = createLockout(now, lockStore === undefined ? browserStore() : lockStore);

  /** @type {((value: boolean) => void) | null} */
  let waiter = null;
  /** 'change' while the old PIN is still being checked. */
  let afterCheck = null;
  let busy = false;
  let timer = 0;

  /** @type {HTMLDialogElement | null} */
  let dialog = null;
  /** @type {HTMLElement | null} */
  let heading = null;
  /** @type {HTMLElement | null} */
  let checkStage = null;
  /** @type {HTMLElement | null} */
  let setStage = null;
  /** @type {HTMLElement | null} */
  let messageNode = null;
  /** @type {HTMLButtonElement | null} */
  let okButton = null;
  /** @type {HTMLInputElement | null} */
  let pinInput = null;
  /** @type {HTMLInputElement | null} */
  let newPinInput = null;
  /** @type {HTMLInputElement | null} */
  let againPinInput = null;

  function ensureStyle() {
    if (doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLE_TEXT;
    const parent = doc.head || doc.documentElement;
    parent.append(style);
  }

  function setMessage(text) {
    if (!messageNode) return;
    messageNode.textContent = text;
    messageNode.hidden = !text;
  }

  function clearInputs() {
    if (pinInput) pinInput.value = '';
    if (newPinInput) newPinInput.value = '';
    if (againPinInput) againPinInput.value = '';
  }

  function show() {
    if (!dialog || dialog.open) return;
    if (typeof dialog.showModal === 'function') {
      try {
        dialog.showModal();
        return;
      } catch {
        // A browser that has the method but refuses it: fall back to open.
      }
    }
    dialog.setAttribute('open', '');
  }

  function hide() {
    if (!dialog) return;
    if (typeof dialog.close === 'function') {
      try {
        dialog.close();
        return;
      } catch {
        // Fall through to removing the attribute.
      }
    }
    dialog.removeAttribute('open');
  }

  function armLockTimer(millis) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = 0;
      if (!waiter || !okButton) return;
      okButton.disabled = false;
      setMessage(TRY_AGAIN);
      if (pinInput) pinInput.focus();
    }, millis);
  }

  /** Finish the current question and answer its promise. */
  function settle(answer) {
    const done = waiter;
    waiter = null;
    afterCheck = null;
    busy = false;
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
    hide();
    clearInputs();
    setMessage('');
    if (done) done(answer);
  }

  function showCheck(title) {
    if (!heading || !checkStage || !setStage || !okButton || !pinInput) return;
    heading.textContent = title;
    checkStage.hidden = false;
    setStage.hidden = true;
    clearInputs();
    setMessage('');
    okButton.disabled = false;
    if (!hasSubtle()) {
      setMessage(NO_SUBTLE);
      okButton.disabled = true;
    } else if (lockout.blocked()) {
      const left = lockout.remaining();
      okButton.disabled = true;
      setMessage(lockMessage(left));
      armLockTimer(left);
    }
    show();
    if (!okButton.disabled) pinInput.focus();
  }

  function showSet(title) {
    if (!heading || !checkStage || !setStage || !okButton) return;
    heading.textContent = title;
    setStage.hidden = false;
    checkStage.hidden = true;
    clearInputs();
    setMessage('');
    okButton.disabled = !hasSubtle();
    if (!hasSubtle()) setMessage(NO_SUBTLE);
    show();
    if (!okButton.disabled && newPinInput) newPinInput.focus();
  }

  async function checkOldPin() {
    if (busy || !pinInput) return;
    busy = true;
    let ok;
    try {
      ok = await pinMatches(pinInput.value, readPinHash(store));
    } catch {
      ok = false;
    }
    busy = false;
    if (!waiter || !okButton) return;
    if (ok) {
      lockout.reset();
      if (afterCheck === 'change') {
        afterCheck = null;
        showSet(NEW_TITLE);
        return;
      }
      settle(true);
      return;
    }
    const wait = lockout.fail();
    pinInput.value = '';
    if (wait > 0) {
      okButton.disabled = true;
      setMessage(lockMessage(wait));
      armLockTimer(wait);
    } else {
      setMessage(WRONG_PIN);
    }
    if (!okButton.disabled) pinInput.focus();
  }

  async function checkNewPin() {
    if (busy || !newPinInput || !againPinInput) return;
    const first = newPinInput.value.trim();
    if (!validPin(first)) {
      setMessage(BAD_PIN);
      return;
    }
    if (first !== againPinInput.value.trim()) {
      setMessage(NOT_SAME);
      return;
    }
    busy = true;
    let hash;
    try {
      hash = await hashPin(first);
    } catch {
      hash = '';
    }
    busy = false;
    if (!waiter || !okButton) return;
    if (!hash) {
      okButton.disabled = true;
      setMessage(NO_SUBTLE);
      return;
    }
    if (!savePinHash(hash, store)) {
      setMessage(SAVE_FAILED);
      return;
    }
    settle(true);
  }

  /** The OK button and Enter in any box. */
  function onOk() {
    if (!waiter || !okButton || okButton.disabled || busy) return;
    if (checkStage && !checkStage.hidden) checkOldPin();
    else checkNewPin();
  }

  function build() {
    if (dialog) return;
    ensureStyle();

    dialog = /** @type {HTMLDialogElement} */ (doc.createElement('dialog'));
    dialog.className = 'grown-up-pin';
    dialog.setAttribute('aria-label', 'Grown-up PIN');
    heading = el(doc, 'h2', 'grown-up-pin-title');

    checkStage = el(doc, 'div', 'grown-up-pin-stage');
    checkStage.setAttribute('data-stage', 'check');
    checkStage.hidden = true;
    const old = pinField(doc, 'Type the PIN', 'pin');
    pinInput = old.input;
    checkStage.append(old.field);

    setStage = el(doc, 'div', 'grown-up-pin-stage');
    setStage.setAttribute('data-stage', 'set');
    setStage.hidden = true;
    const newField = pinField(doc, 'New PIN', 'new-pin');
    const againField = pinField(doc, 'Type it again', 'again-pin');
    newPinInput = newField.input;
    againPinInput = againField.input;
    setStage.append(
      el(doc, 'p', 'grown-up-pin-text', SET_TEXT),
      el(doc, 'p', 'grown-up-pin-text', PIN_NOTE),
      newField.field,
      againField.field,
    );

    messageNode = el(doc, 'p', 'grown-up-pin-message');
    messageNode.setAttribute('data-msg', '');
    messageNode.setAttribute('role', 'status');
    messageNode.hidden = true;

    const row = el(doc, 'div', 'grown-up-pin-buttons');
    okButton = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
    okButton.type = 'button';
    okButton.className = 'grown-up-pin-button';
    okButton.setAttribute('data-ok', '');
    okButton.textContent = '✔️ OK';
    const cancelButton = /** @type {HTMLButtonElement} */ (doc.createElement('button'));
    cancelButton.type = 'button';
    cancelButton.className = 'grown-up-pin-button';
    cancelButton.setAttribute('data-cancel', '');
    cancelButton.textContent = '✖️ Cancel';
    row.append(okButton, cancelButton);

    okButton.addEventListener('click', onOk);
    cancelButton.addEventListener('click', () => settle(false));
    dialog.addEventListener('keydown', (event) => {
      // Enter is OK only from a PIN box: on a button it is the button's own
      // click, and on the dialog itself it must do nothing.
      const target = event.target;
      const fromInput = Boolean(target && target.tagName === 'INPUT');
      if (event.key === 'Enter' && fromInput) {
        event.preventDefault();
        onOk();
      }
    });
    dialog.addEventListener('cancel', (event) => {
      // Escape: answer false rather than let the dialog vanish and hang the caller.
      event.preventDefault();
      settle(false);
    });

    dialog.append(heading, checkStage, setStage, messageNode, row);
    (doc.body || doc.documentElement).append(dialog);
  }

  /**
   * Ask for the grown-up PIN. With no PIN set yet, this is the first-time
   * "Set a grown-up PIN" step, and whoever sets it counts as the grown-up.
   * @param {string} title shown above the PIN box (for example '☁️ Connect Google Drive')
   * @returns {Promise<boolean>} true when the PIN was set or matched
   */
  function askPin(title) {
    build();
    if (waiter) return Promise.resolve(false);
    return new Promise((resolve) => {
      waiter = resolve;
      afterCheck = null;
      if (readPinHash(store)) showCheck(title);
      else showSet(SET_TITLE);
    });
  }

  /**
   * Set a new PIN: the old one is asked for first, then the same dialog asks for
   * the new PIN twice. With no PIN set yet it is the same as askPin().
   * @returns {Promise<boolean>} true when a new PIN was saved
   */
  function changePin() {
    if (waiter) return Promise.resolve(false);
    if (!readPinHash(store)) return askPin(SET_TITLE);
    build();
    return new Promise((resolve) => {
      waiter = resolve;
      afterCheck = 'change';
      showCheck(CHANGE_TITLE);
    });
  }

  return {
    askPin,
    changePin,
    /** @returns {boolean} true when a PIN has been set */
    hasPin() {
      return readPinHash(store) !== '';
    },
  };
}
