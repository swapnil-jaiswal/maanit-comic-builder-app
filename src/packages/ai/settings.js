/**
 * AI settings (plan B6 and B11): the parent's switch, the picture service
 * address and the PIN hash, kept in localStorage.
 *
 * The PIN only slows a child down; it is not real security (plan B6 says so
 * plainly and the panel repeats it). It is stored as a SHA-256 hash so it is
 * not sitting in plain text, but anyone who can open the developer tools can
 * still turn the AI off or on.
 *
 * Storage errors are ignored on purpose: a browser in private mode or with a
 * full disk must still let the parent use the panel for this visit.
 */

/** The one localStorage key this package owns. */
export const STORAGE_KEY = 'comic-studio:ai';

/** What a fresh browser starts with: AI is off (plan B6). */
export const DEFAULT_SETTINGS = Object.freeze({
  enabled: false,
  workerUrl: '',
  pinHash: '',
  appToken: '',
});

/** The longest shared key worth storing (the Worker compares it exactly). */
export const MAX_TOKEN = 200;

/** Said when the page is not secure enough for a PIN hash. */
export const NO_SUBTLE = 'A grown-up PIN needs a secure page (https).';

/** A PIN is 4 to 6 digits. */
export const MIN_PIN = 4;
export const MAX_PIN = 6;

/** Told to the parent, word for word (plan B6). */
export const PIN_NOTE = 'The PIN only slows children down; it is not real security.';

/** A lowercase SHA-256 hex digest has 64 characters. */
const HASH_PATTERN = /^[0-9a-f]{64}$/;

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
 * Only a real service on https may be used, so the picture service can never
 * be a plain-http page that anyone on the wifi could tamper with. http is
 * allowed for localhost so the Worker can be tried on the same laptop.
 * @param {unknown} url
 * @returns {boolean}
 */
export function validWorkerUrl(url) {
  if (typeof url !== 'string') return false;
  const text = url.trim();
  if (!text) return false;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return false;
  }
  if (parsed.protocol === 'https:') return parsed.hostname.length > 0;
  if (parsed.protocol === 'http:') return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  return false;
}

/**
 * The full address of the Worker's image route.
 * @param {string} workerUrl
 * @returns {string}
 */
export function workerImageUrl(workerUrl) {
  return `${String(workerUrl || '').trim().replace(/\/+$/, '')}/image`;
}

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
 * Fill in every field with a safe default, dropping anything malformed.
 * A settings object read from storage is not trusted: a child can type in it.
 * @param {unknown} data
 * @returns {{ enabled: boolean, workerUrl: string, pinHash: string, appToken: string }}
 */
export function normalizeSettings(data) {
  const out = { ...DEFAULT_SETTINGS };
  if (!data || typeof data !== 'object') return out;
  out.enabled = data.enabled === true;
  if (typeof data.workerUrl === 'string' && validWorkerUrl(data.workerUrl)) out.workerUrl = data.workerUrl.trim();
  if (typeof data.pinHash === 'string' && HASH_PATTERN.test(data.pinHash)) out.pinHash = data.pinHash;
  if (typeof data.appToken === 'string') {
    const token = data.appToken.trim();
    // A shared key is one line of plain printable characters, nothing else
    // (the Worker compares it byte for byte).
    let plain = token.length > 0 && token.length <= MAX_TOKEN;
    for (let i = 0; i < token.length && plain; i += 1) {
      const code = token.charCodeAt(i);
      if (code < 33 || code > 126) plain = false;
    }
    if (plain) out.appToken = token;
  }
  return out;
}

/**
 * @param {Storage | null} [storage] for tests; the browser's localStorage otherwise
 * @returns {{ enabled: boolean, workerUrl: string, pinHash: string, appToken: string }}
 */
export function readSettings(storage) {
  const store = storage === undefined ? browserStore() : storage;
  if (!store) return { ...DEFAULT_SETTINGS };
  let raw;
  try {
    raw = store.getItem(STORAGE_KEY);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    return normalizeSettings(JSON.parse(raw));
  } catch {
    // Someone edited the value by hand; fall back to "off" rather than crash.
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * @param {object} settings
 * @param {Storage | null} [storage]
 * @returns {{ enabled: boolean, workerUrl: string, pinHash: string }} what was saved
 */
export function writeSettings(settings, storage) {
  const next = normalizeSettings(settings);
  const store = storage === undefined ? browserStore() : storage;
  if (store) {
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Private mode or a full disk: the panel still works for this visit.
    }
  }
  return next;
}

/**
 * Can this page hash a PIN? SubtleCrypto is only there on https (or
 * localhost), so a plain-http page cannot use the grown-up PIN at all.
 * @returns {boolean}
 */
export function hasSubtle() {
  const webCrypto = globalThis.crypto;
  return Boolean(webCrypto && webCrypto.subtle && typeof webCrypto.subtle.digest === 'function');
}

/**
 * SHA-256 of the digits, as lowercase hex. Async because SubtleCrypto is.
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
 * Is the AI ready to use? The switch, an address, and a real PIN hash are all
 * needed: without a PIN the grown-up check could be skipped, so it is never
 * "ready".
 * @param {{ enabled: boolean, workerUrl: string, pinHash: string }} settings
 * @returns {boolean}
 */
export function aiReady(settings) {
  return Boolean(
    settings &&
      settings.enabled === true &&
      validWorkerUrl(settings.workerUrl) &&
      typeof settings.pinHash === 'string' &&
      HASH_PATTERN.test(settings.pinHash),
  );
}
