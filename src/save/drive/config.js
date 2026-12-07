/**
 * Google Drive configuration (piece B). Every parent decision that is still
 * open lives here as one named constant, so changing the behaviour is one
 * edit in one file instead of a hunt through the UI.
 *
 * Nothing secret belongs here: the OAuth client ID is public config, like a
 * site address. The app never uses a client secret, an API key or a refresh
 * token, so there is nothing else to keep out of the repository.
 */

/**
 * The family's public OAuth client ID (no secret: Testing mode, drive.file
 * scope). Its allowed origins are https://swapnil-jaiswal.github.io and
 * http://localhost:4173. A fork sets VITE_DRIVE_CLIENT_ID at build time to
 * its own id, or to 'none' (or empty) to hide the Drive block.
 * @type {string}
 */
export const FAMILY_CLIENT_ID = '1082267864945-jl0jamj9leregn9uiqbod0jug14hsntn.apps.googleusercontent.com';

const BUILD_CLIENT_ID = import.meta.env ? import.meta.env.VITE_DRIVE_CLIENT_ID : undefined;

/** The id this build uses: the build setting when there is one, else the family's. @type {string} */
export const DRIVE_CLIENT_ID = typeof BUILD_CLIENT_ID === 'string'
  ? (BUILD_CLIENT_ID === 'none' ? '' : BUILD_CLIENT_ID)
  : FAMILY_CLIENT_ID;

/**
 * The one Drive scope the app asks for: it lets the app create and edit only
 * the files it created itself. It is non-sensitive, asks for no `openid`,
 * `email` or `profile`, so the app never learns who signed in.
 * @type {string}
 */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

/**
 * Google Identity Services' own script. Google says not to self-host it, so
 * it is loaded lazily from here, by `loadGis()` in auth.js, on the first
 * `connect()` — not when My comics opens.
 * @type {string}
 */
export const GIS_URL = 'https://accounts.google.com/gsi/client';

/**
 * Open question 1: 'testing' (External + Testing, default) or 'personal'.
 * Piece D shows the "Google may say this app is not verified; press
 * Continue" hint only in 'testing'.
 * @type {'testing' | 'personal'}
 */
export const CONSENT_MODE = 'testing';

/**
 * Open question 2: Drive works on every browser, including Firefox 115 /
 * Chromium 112. Set false to hide Drive there.
 * @type {boolean}
 */
export const DRIVE_ON_OLD_BROWSERS = true;

/**
 * Open question 3: after a grown-up connects with the PIN, the child may
 * press the Drive buttons for the token's hour. Set false to ask for the PIN
 * on every Drive action.
 * @type {boolean}
 */
export const CHILD_MAY_SYNC_AFTER_CONNECT = true;

/**
 * How long before Google's expiry the app treats the token as gone, so a
 * request never starts with a token that dies mid-flight.
 * @type {number}
 */
export const TOKEN_MARGIN_MS = 60000;

/**
 * The client ID the app should use. A Playwright test page may set
 * `globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__` through `addInitScript`: an id
 * to use instead, or 'none' for no client id at all. Nothing in the app ever
 * sets it.
 *
 * Any other page driven by test automation (navigator.webdriver is true, as
 * in Playwright) gets no client id, so browser tests never reach Google
 * unless they ask for Drive on purpose. A person's own browser is not
 * automated, so it keeps the constant above.
 * @returns {string}
 */
export function driveClientId() {
  const test = globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__;
  if (typeof test === 'string') return test === 'none' ? '' : test;
  if (globalThis.navigator && globalThis.navigator.webdriver === true) return '';
  return DRIVE_CLIENT_ID;
}
