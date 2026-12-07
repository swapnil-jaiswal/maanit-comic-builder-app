/**
 * Google sign-in for Drive, using the Google Identity Services (GIS) token
 * client (plan sections 1, 2 and 5; piece B).
 *
 * The token model gives an access token for about an hour and no refresh
 * token, so the token is kept in one closure variable: never in
 * localStorage, sessionStorage, IndexedDB, on `window`, or in a log or an
 * error message. Every renewal needs a click, which is what keeps a child
 * from reaching Drive on their own unless the grown-up allows it.
 *
 * Nothing here touches the network until `loadGis()` is called, and `connect()`
 * is the only caller: it begins the load as the PIN box opens, so showing My
 * comics never fetches Google's script. A shared `askPin(title)`
 * function (piece E, `src/ui/grownUpPin.js`) is injected, so this module has
 * no UI of its own and can be tested with a stub.
 */

import {
  DRIVE_SCOPE,
  GIS_URL,
  CHILD_MAY_SYNC_AFTER_CONNECT,
  DRIVE_ON_OLD_BROWSERS,
  TOKEN_MARGIN_MS,
  driveClientId,
} from './config.js';

/** Said while Google's script is still on its way after the PIN was accepted. */
export const STARTING_MESSAGE = 'One moment… press Connect again in a second.';

/** Said when Google's script could not load at all. */
export const SIGNIN_FAILED_MESSAGE = 'Google sign-in could not load. Check the internet.';

/** Said after a disconnect when there was no live token to revoke. */
export const NO_TOKEN_DISCONNECT = 'A grown-up can remove Comic Studio from the Google account at https://myaccount.google.com/connections.';

/** Said after a normal disconnect. */
export const DISCONNECTED_MESSAGE = 'Drive is disconnected. Your comics stay here and in Drive.';

/** How long a popup may stay unanswered before Connect can be tried again. */
const CONNECT_TIMEOUT_MS = 2 * 60 * 1000;

/** The two buttons that may need the grown-up PIN. */
export const CONNECT_TITLE = '☁️ Connect Google Drive';
export const ACTION_TITLE = '☁️ Google Drive';
export const DISCONNECT_TITLE = 'Disconnect Google Drive';

/** A token lasts about an hour; used only if Google forgets to say how long. */
const DEFAULT_EXPIRES_SECONDS = 3600;

/**
 * True for a browser older than the baseline the app supports for Drive:
 * Firefox below 116, or Chrome/Chromium below 113.
 * @param {string} userAgent
 * @returns {boolean}
 */
export function oldBrowser(userAgent) {
  const text = typeof userAgent === 'string' ? userAgent : '';
  const firefox = /Firefox\/(\d+)/.exec(text);
  if (firefox) return Number(firefox[1]) < 116;
  const chrome = /Chrome\/(\d+)/.exec(text);
  if (chrome) return Number(chrome[1]) < 113;
  return false;
}

/**
 * Plain words for a popup problem (plan section 3). A closed popup is a
 * cancel, so it gets no message at all.
 * @param {string} type
 * @returns {string}
 */
export function popupMessage(type) {
  if (type === 'popup_failed_to_open') return 'Allow pop-ups for this site, then press Connect again.';
  if (type === 'popup_closed') return '';
  if (type === 'timeout') return 'Google Drive did not answer. Press Connect again.';
  return 'Google Drive could not connect. Please try again.';
}

/**
 * The default way to load GIS: one `<script async>` in `<head>`, resolving on
 * load and rejecting on error. The element is left in place on error, because
 * a failed request may have been a floppy moment on the wifi; `loadGis()`
 * still forgets its promise so the next try adds a fresh script.
 * @param {string} url
 * @returns {Promise<void>}
 */
export function defaultLoadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Google sign-in could not load.'));
    document.head.appendChild(script);
  });
}

/**
 * @typedef {object} AuthOptions
 * @property {string} [clientId]            Public OAuth client ID; empty hides Drive.
 * @property {(title: string) => Promise<boolean>} [askPin] Grown-up PIN check.
 * @property {boolean} [childMaySync]       Child may press Drive buttons while the token lasts.
 * @property {boolean} [allowOldBrowsers]   Allow Firefox 115 / Chromium 112.
 * @property {string} [userAgent]           For the browser check.
 * @property {() => number} [now]           Clock, injected for tests.
 * @property {(url: string) => Promise<void>} [loadScript] Script loader, injected for tests.
 * @property {() => any} [getGoogle]        Where `google.accounts.oauth2` is looked up.
 */

/**
 * @typedef {object} AuthResult
 * @property {boolean} ok
 * @property {string} message  Plain words for the child, '' when there is nothing to say.
 */

/**
 * Build the sign-in object. The token it holds lives only inside this
 * closure; the token client is created once, on the first connect.
 * @param {AuthOptions} [options]
 */
export function createAuth(options = {}) {
  const {
    clientId = driveClientId(),
    askPin = async () => false,
    childMaySync = CHILD_MAY_SYNC_AFTER_CONNECT,
    allowOldBrowsers = DRIVE_ON_OLD_BROWSERS,
    userAgent = navigator.userAgent,
    now = Date.now,
    loadScript = defaultLoadScript,
    getGoogle = () => globalThis.google,
    connectTimeoutMs = CONNECT_TIMEOUT_MS,
    events = globalThis,
  } = options;

  /** @type {string | null} */
  let accessToken = null;
  /** @type {number} Epoch milliseconds at which Google says the token ends. */
  let expiresAt = 0;
  /** @type {Promise<void> | null} One script load shared by every caller. */
  let loadPromise = null;
  /** @type {boolean} The last script load failed (so the wifi really was down). */
  let loadFailed = false;
  /** @type {{ requestAccessToken: (options?: any) => void } | null} */
  let tokenClient = null;
  /** @type {((result: AuthResult) => void) | null} */
  let pending = null;
  /** @type {Promise<AuthResult> | null} One connect in flight, shared by every caller. */
  let connecting = null;
  /** @type {number} The timer that frees a popup that never answers. */
  let connectTimer = 0;

  /** Stop the "popup never answered" timer. */
  function clearConnectTimer() {
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = 0;
    }
  }

  /** @returns {any} the oauth2 namespace, or undefined before the script loads */
  function oauth2() {
    const google = getGoogle();
    return google && google.accounts ? google.accounts.oauth2 : undefined;
  }

  /** @returns {boolean} the GIS script has arrived */
  function ready() {
    return Boolean(oauth2());
  }

  /** Forget the token, without telling Google. */
  function dropToken() {
    accessToken = null;
    expiresAt = 0;
  }

  /**
   * The live token, or null when there is none or it is about to end.
   * @returns {string | null}
   */
  function token() {
    if (!accessToken) return null;
    if (now() >= expiresAt - TOKEN_MARGIN_MS) {
      dropToken();
      return null;
    }
    return accessToken;
  }

  /** @param {AuthResult} result */
  function settle(result) {
    clearConnectTimer();
    const done = pending;
    pending = null;
    if (done) done(result);
  }

  /**
   * GIS calls this when the grown-up finishes in the popup.
   * @param {any} response
   */
  function onToken(response) {
    if (!response) {
      settle({ ok: false, message: popupMessage('unknown') });
      return;
    }
    if (response.error) {
      settle({ ok: false, message: popupMessage(response.error) });
      return;
    }
    const granted = typeof response.scope === 'string' ? response.scope.split(/\s+/) : [];
    if (!response.access_token || granted.indexOf(DRIVE_SCOPE) < 0) {
      // A token without drive.file could not do the app's one job, so drop it.
      settle({ ok: false, message: popupMessage('scope') });
      return;
    }
    const seconds = Number(response.expires_in);
    const lived = Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_EXPIRES_SECONDS;
    accessToken = String(response.access_token);
    expiresAt = now() + lived * 1000;
    settle({ ok: true, message: '' });
  }

  /** @param {any} error */
  function onError(error) {
    const type = error && error.type ? String(error.type) : 'unknown';
    settle({ ok: false, message: popupMessage(type) });
  }

  /**
   * Load Google's script once. Concurrent callers share one promise, and a
   * failure clears it so the grown-up can simply try again.
   * @returns {Promise<void>}
   */
  function loadGis() {
    if (loadPromise) return loadPromise;
    const started = Promise.resolve().then(() => loadScript(GIS_URL));
    loadPromise = started.then(
      () => {
        loadFailed = false;
      },
      (error) => {
        loadPromise = null;
        loadFailed = true;
        throw error;
      },
    );
    return loadPromise;
  }

  /** Free Connect after a popup that never answered, so a retry is possible. */
  function armConnectTimer() {
    clearConnectTimer();
    connectTimer = setTimeout(() => {
      connectTimer = 0;
      if (!pending) return;
      if (connecting) connecting = null;
      settle({ ok: false, message: popupMessage('timeout') });
    }, connectTimeoutMs);
  }

  /**
   * Ask for a token for the Drive scope. The grown-up PIN comes first, and
   * the popup is opened straight after the PIN's OK click, with no other
   * await in between, because Firefox blocks a popup that is not tied to a
   * user gesture.
   *
   * Google's script is fetched here and nowhere else: the load begins as the
   * PIN box opens, so it is usually there by the time the PIN is typed. If it
   * is not, the grown-up is asked to press Connect again rather than a popup
   * being opened without a click behind it.
   *
   * While one connect is in flight a second call gets the same promise, so a
   * double tap opens one popup and both callers hear the one answer.
   * @returns {Promise<AuthResult>}
   */
  function connect() {
    if (connecting) return connecting;
    const started = (async () => {
      if (!ready()) loadGis().catch(() => {});
      const allowed = await askPin(CONNECT_TITLE);
      if (!allowed) return { ok: false, message: '' };
      const api = oauth2();
      if (!api) {
        // The script has not arrived. No popup without a click: one turn of the
        // event loop, so a load that has already failed says so plainly;
        // otherwise "One moment…" and Connect is pressed again.
        await new Promise((done) => setTimeout(done, 0));
        return { ok: false, message: loadFailed ? SIGNIN_FAILED_MESSAGE : STARTING_MESSAGE };
      }
      if (!tokenClient) {
        tokenClient = api.initTokenClient({
          client_id: clientId,
          scope: DRIVE_SCOPE,
          callback: onToken,
          error_callback: onError,
        });
      }
      return new Promise((resolve) => {
        clearConnectTimer();
        pending = resolve;
        // A thrown request (a browser that refuses the popup outright) must
        // settle rather than leave the caller waiting forever.
        try {
          tokenClient.requestAccessToken({ prompt: '' });
        } catch (error) {
          settle({ ok: false, message: popupMessage(error && error.type ? error.type : 'unknown') });
          return;
        }
        armConnectTimer();
      });
    })();
    connecting = started;
    const forget = () => {
      if (connecting === started) connecting = null;
    };
    started.then(forget, forget);
    return started;
  }

  /** @returns {boolean} a live token is held */
  function connected() {
    return token() !== null;
  }

  /**
   * Called before a Drive action: no token means no action, otherwise the
   * PIN is asked again only when the parent turned that rule off.
   * @returns {Promise<boolean>}
   */
  async function beforeAction() {
    if (!token()) return false;
    if (childMaySync) return true;
    return Boolean(await askPin(ACTION_TITLE));
  }

  /** Drop the token after a 401, without revoking the grant. */
  function forget() {
    dropToken();
  }

  /**
   * Ask the grown-up, then revoke the token at Google and forget it. Comics
   * in the browser and in Drive are left alone; piece C's `sync.forget()`,
   * which piece D calls, clears the stored folder id and records.
   * With no live token there is nothing to revoke, so the answer points the
   * grown-up at the Google account page instead.
   * @returns {Promise<{ ok: boolean, message: string }>}
   */
  async function disconnect() {
    const allowed = await askPin(DISCONNECT_TITLE);
    if (!allowed) return { ok: false, message: '' };
    const current = token();
    const api = oauth2();
    if (current && api && typeof api.revoke === 'function') api.revoke(current, () => {});
    dropToken();
    return { ok: true, message: current ? DISCONNECTED_MESSAGE : NO_TOKEN_DISCONNECT };
  }

  // When the window comes back into focus the popup is gone. Drop the stored
  // connect promise so Connect can be pressed again; a late GIS answer still
  // settles the pending request and keeps its token.
  if (events && typeof events.addEventListener === 'function') {
    events.addEventListener('focus', () => {
      if (connecting) connecting = null;
    });
  }

  return {
    /**
     * Drive is usable: there is a client ID and the browser is allowed.
     * @returns {boolean}
     */
    available() {
      return Boolean(clientId) && (allowOldBrowsers || !oldBrowser(userAgent));
    },
    loadGis,
    ready,
    connect,
    token,
    connected,
    beforeAction,
    forget,
    disconnect,
  };
}
