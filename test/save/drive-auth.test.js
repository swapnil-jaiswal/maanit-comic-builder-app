/**
 * Google sign-in for Drive (src/save/drive/auth.js and config.js). Node
 * environment: a fake `google.accounts.oauth2` stands in for Google's script,
 * and nothing touches the network.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createAuth, popupMessage, oldBrowser } from '../../src/save/drive/auth.js';
import {
  DRIVE_SCOPE,
  GIS_URL,
  CONSENT_MODE,
  DRIVE_ON_OLD_BROWSERS,
  CHILD_MAY_SYNC_AFTER_CONNECT,
  TOKEN_MARGIN_MS,
  driveClientId,
  DRIVE_CLIENT_ID,
  FAMILY_CLIENT_ID,
} from '../../src/save/drive/config.js';

const FF115 = 'Mozilla/5.0 (X11; Ubuntu; Linux i686; rv:115.0) Gecko/20100101 Firefox/115.0';
const CR112 = 'Mozilla/5.0 (X11; Linux i686) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Safari/537.36';
const CR131 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** A fake Google Identity Services script. `reply` decides what the popup does. */
function fakeGis(reply) {
  const calls = { init: [], request: [], revoke: [] };
  const google = {
    accounts: {
      oauth2: {
        initTokenClient(config) {
          calls.init.push(config);
          return {
            requestAccessToken(options) {
              calls.request.push(options || {});
              reply(config);
            },
          };
        },
        revoke(token, done) {
          calls.revoke.push(token);
          if (done) done({ successful: true });
        },
      },
    },
  };
  return { calls, google };
}

const grant = (config) => config.callback({ access_token: 'tok-1', expires_in: 3600, scope: DRIVE_SCOPE, token_type: 'Bearer' });

/** Storage spies: any write is a failure. */
function spyStorage() {
  const writes = [];
  return {
    writes,
    getItem: () => null,
    setItem: (k, v) => writes.push([k, v]),
    removeItem: (k) => writes.push([k, null]),
    clear: () => writes.push(['*', null]),
  };
}

let saved;
beforeEach(() => {
  saved = { localStorage: globalThis.localStorage, sessionStorage: globalThis.sessionStorage, indexedDB: globalThis.indexedDB, google: globalThis.google };
  globalThis.localStorage = spyStorage();
  globalThis.sessionStorage = spyStorage();
  let opened = 0;
  globalThis.indexedDB = { open: () => { opened += 1; throw new Error('no IndexedDB here'); }, get opened() { return opened; } };
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete globalThis[k];
    else globalThis[k] = v;
  }
});

function setup({ reply = grant, pin = true, clock = { t: 1_000_000 }, ...rest } = {}) {
  const gis = fakeGis(reply);
  const loads = [];
  const pins = [];
  const auth = createAuth({
    clientId: 'test-client.apps.googleusercontent.com',
    askPin: async (title) => { pins.push(title); return pin; },
    now: () => clock.t,
    userAgent: CR131,
    loadScript: async (url) => { loads.push(url); },
    getGoogle: () => (loads.length ? gis.google : undefined),
    ...rest,
  });
  return { auth, gis, loads, pins, clock };
}

describe('config', () => {
  it('has the defaults the parent has not yet changed, each as one constant', () => {
    expect(DRIVE_SCOPE).toBe('https://www.googleapis.com/auth/drive.file');
    expect(GIS_URL).toBe('https://accounts.google.com/gsi/client');
    expect(CONSENT_MODE).toBe('testing');
    expect(DRIVE_ON_OLD_BROWSERS).toBe(true);
    expect(CHILD_MAY_SYNC_AFTER_CONNECT).toBe(true);
    expect(TOKEN_MARGIN_MS).toBe(60000);
  });

  it('a normal build uses its build id (the family id unless set), and a test page may set another one or none', () => {
    delete globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__;
    expect(FAMILY_CLIENT_ID).toBe('1082267864945-jl0jamj9leregn9uiqbod0jug14hsntn.apps.googleusercontent.com');
    const env = import.meta.env.VITE_DRIVE_CLIENT_ID;
    expect(DRIVE_CLIENT_ID).toBe(typeof env === 'string' ? (env === 'none' ? '' : env) : FAMILY_CLIENT_ID);
    vi.stubGlobal('navigator', { webdriver: false });
    expect(driveClientId()).toBe(DRIVE_CLIENT_ID);
    globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__ = 'e2e.apps.googleusercontent.com';
    expect(driveClientId()).toBe('e2e.apps.googleusercontent.com');
    globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__ = 'none';
    expect(driveClientId()).toBe('');
    delete globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__;
    vi.unstubAllGlobals();
  });

  it('an automated browser gets no id unless the test page asks for one', () => {
    delete globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__;
    vi.stubGlobal('navigator', { webdriver: true });
    expect(driveClientId()).toBe('');
    globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__ = 'e2e.apps.googleusercontent.com';
    expect(driveClientId()).toBe('e2e.apps.googleusercontent.com');
    delete globalThis.__COMIC_DRIVE_TEST_CLIENT_ID__;
    vi.unstubAllGlobals();
  });
});

describe('availability', () => {
  it('is off without a client id', () => {
    const { auth } = setup({ clientId: '' });
    expect(auth.available()).toBe(false);
  });

  it('is on for every browser by default, and old browsers can be switched off in one place', () => {
    expect(oldBrowser(FF115)).toBe(true);
    expect(oldBrowser(CR112)).toBe(true);
    expect(oldBrowser(CR131)).toBe(false);
    expect(setup({ userAgent: FF115 }).auth.available()).toBe(true);
    expect(setup({ userAgent: CR112, allowOldBrowsers: false }).auth.available()).toBe(false);
    expect(setup({ userAgent: CR131, allowOldBrowsers: false }).auth.available()).toBe(true);
  });
});

describe('loading Google sign-in', () => {
  it('loads the script only when asked, and only once', async () => {
    const { auth, loads } = setup();
    expect(loads).toEqual([]);
    expect(auth.ready()).toBe(false);
    await Promise.all([auth.loadGis(), auth.loadGis()]);
    await auth.loadGis();
    expect(loads).toEqual([GIS_URL]);
    expect(auth.ready()).toBe(true);
  });

  it('a failed load can be tried again', async () => {
    let fail = true;
    const loads = [];
    const gis = fakeGis(grant);
    const auth = createAuth({
      clientId: 'x',
      askPin: async () => true,
      userAgent: CR131,
      loadScript: async (url) => { loads.push(url); if (fail) throw new Error('offline'); },
      getGoogle: () => (fail ? undefined : gis.google),
    });
    await expect(auth.loadGis()).rejects.toThrow();
    fail = false;
    await auth.loadGis();
    expect(loads.length).toBe(2);
    expect(auth.ready()).toBe(true);
  });
});

describe('connecting', () => {
  it('asks for the grown-up PIN first, then requests a drive.file token with no email scopes', async () => {
    const { auth, gis, pins } = setup();
    await auth.loadGis();
    const result = await auth.connect();
    expect(result).toEqual({ ok: true, message: '' });
    expect(pins.length).toBe(1);
    expect(gis.calls.init.length).toBe(1);
    expect(gis.calls.init[0].client_id).toBe('test-client.apps.googleusercontent.com');
    expect(gis.calls.init[0].scope).toBe(DRIVE_SCOPE);
    expect(gis.calls.init[0].scope).not.toMatch(/email|profile|openid/);
    expect(gis.calls.request).toEqual([{ prompt: '' }]);
    expect(auth.token()).toBe('tok-1');
    expect(auth.connected()).toBe(true);
  });

  it('a wrong or cancelled PIN never opens the Google popup', async () => {
    const { auth, gis } = setup({ pin: false });
    await auth.loadGis();
    expect(await auth.connect()).toEqual({ ok: false, message: '' });
    expect(gis.calls.request.length).toBe(0);
    expect(auth.token()).toBe(null);
  });

  it('begins loading Google as the PIN box opens, so the popup is ready by the OK', async () => {
    let finishLoad;
    let loaded = false;
    let acceptPin;
    const gis = fakeGis(grant);
    const loads = [];
    const auth = createAuth({
      clientId: 'x.apps.googleusercontent.com',
      askPin: () => new Promise((resolve) => { acceptPin = resolve; }),
      userAgent: CR131,
      loadScript: (url) => {
        loads.push(url);
        return new Promise((resolve) => { finishLoad = () => { loaded = true; resolve(); }; });
      },
      getGoogle: () => (loaded ? gis.google : undefined),
    });
    expect(loads).toEqual([]);
    const answer = auth.connect();
    await new Promise((done) => setTimeout(done, 0));
    // The PIN box is open and Google's script is on its way: nothing was
    // fetched by merely showing My comics.
    expect(loads).toEqual([GIS_URL]);
    finishLoad();
    await new Promise((done) => setTimeout(done, 0));
    acceptPin(true);
    expect(await answer).toEqual({ ok: true, message: '' });
    expect(gis.calls.request.length).toBe(1);
  });

  it('with the script still on its way it says "One moment…" and opens no popup', async () => {
    let finishLoad;
    let loaded = false;
    const gis = fakeGis(grant);
    const auth = createAuth({
      clientId: 'x.apps.googleusercontent.com',
      askPin: async () => true,
      userAgent: CR131,
      loadScript: () => new Promise((resolve) => { finishLoad = () => { loaded = true; resolve(); }; }),
      getGoogle: () => (loaded ? gis.google : undefined),
    });
    const first = await auth.connect();
    expect(first.ok).toBe(false);
    expect(first.message).toMatch(/one moment/i);
    // Not a popup: the grown-up presses Connect again, from a real click.
    expect(gis.calls.request.length).toBe(0);
    finishLoad();
    await new Promise((done) => setTimeout(done, 0));
    expect(await auth.connect()).toEqual({ ok: true, message: '' });
    expect(gis.calls.request.length).toBe(1);
  });

  it("says plainly when Google's script could not load", async () => {
    const auth = createAuth({
      clientId: 'x.apps.googleusercontent.com',
      askPin: async () => true,
      userAgent: CR131,
      loadScript: async () => {
        throw new Error('offline');
      },
      getGoogle: () => undefined,
    });
    const result = await auth.connect();
    expect(result.ok).toBe(false);
    expect(result.message).toBe('Google sign-in could not load. Check the internet.');
  });

  it('keeps the token in memory only', async () => {
    const { auth } = setup();
    await auth.loadGis();
    await auth.connect();
    expect(globalThis.localStorage.writes).toEqual([]);
    expect(globalThis.sessionStorage.writes).toEqual([]);
    expect(globalThis.indexedDB.opened).toBe(0);
  });

  it('drops the token 60 seconds before Google says it ends', async () => {
    const clock = { t: 5_000_000 };
    const { auth } = setup({ clock });
    await auth.loadGis();
    await auth.connect();
    clock.t += 3600 * 1000 - TOKEN_MARGIN_MS - 1;
    expect(auth.token()).toBe('tok-1');
    clock.t += 1;
    expect(auth.token()).toBe(null);
    expect(auth.connected()).toBe(false);
  });

  it('maps popup problems to plain words', async () => {
    const blocked = setup({ reply: (c) => c.error_callback({ type: 'popup_failed_to_open' }) });
    await blocked.auth.loadGis();
    expect(await blocked.auth.connect()).toEqual({ ok: false, message: 'Allow pop-ups for this site, then press Connect again.' });
    const closed = setup({ reply: (c) => c.error_callback({ type: 'popup_closed' }) });
    await closed.auth.loadGis();
    expect(await closed.auth.connect()).toEqual({ ok: false, message: '' });
    const denied = setup({ reply: (c) => c.callback({ error: 'access_denied' }) });
    await denied.auth.loadGis();
    const result = await denied.auth.connect();
    expect(result.ok).toBe(false);
    expect(result.message).toBe(popupMessage('access_denied'));
    expect(popupMessage('popup_failed_to_open')).toBe('Allow pop-ups for this site, then press Connect again.');
    expect(popupMessage('popup_closed')).toBe('');
    expect(popupMessage('timeout')).toBe('Google Drive did not answer. Press Connect again.');
    expect(popupMessage('something_else')).toBe('Google Drive could not connect. Please try again.');
  });

  it('refuses a token without the drive.file scope', async () => {
    const { auth } = setup({ reply: (c) => c.callback({ access_token: 'tok-x', expires_in: 3600, scope: 'openid' }) });
    await auth.loadGis();
    const result = await auth.connect();
    expect(result.ok).toBe(false);
    expect(auth.token()).toBe(null);
  });

  it('a second connect while a popup is open shares the one promise', async () => {
    let release = null;
    const { auth, gis, pins } = setup({
      reply: (config) => {
        release = () => config.callback({ access_token: 'tok-9', expires_in: 3600, scope: DRIVE_SCOPE });
      },
    });
    await auth.loadGis();
    const first = auth.connect();
    const second = auth.connect();
    await new Promise((done) => setTimeout(done, 0));
    expect(pins.length).toBe(1);
    expect(gis.calls.request.length).toBe(1);
    release();
    expect(await first).toEqual({ ok: true, message: '' });
    expect(await second).toEqual({ ok: true, message: '' });
    expect(gis.calls.request.length).toBe(1);
    expect(auth.token()).toBe('tok-9');
    // Once that one has settled, the next connect opens a fresh popup.
    const third = auth.connect();
    await new Promise((done) => setTimeout(done, 0));
    expect(gis.calls.request.length).toBe(2);
    release();
    expect(await third).toEqual({ ok: true, message: '' });
  });

  it('a requestAccessToken that throws settles instead of hanging, and Connect works again', async () => {
    let throwNow = true;
    const gis = {
      accounts: {
        oauth2: {
          initTokenClient: (config) => ({
            requestAccessToken: () => {
              if (throwNow) throw new Error('the popup was refused');
              config.callback({ access_token: 'tok-3', expires_in: 3600, scope: DRIVE_SCOPE });
            },
          }),
          revoke: () => {},
        },
      },
    };
    const auth = createAuth({
      clientId: 'x.apps.googleusercontent.com',
      askPin: async () => true,
      userAgent: CR131,
      loadScript: async () => {},
      getGoogle: () => gis,
    });
    await auth.loadGis();
    const bad = await auth.connect();
    expect(bad.ok).toBe(false);
    throwNow = false;
    const good = await auth.connect();
    expect(good.ok).toBe(true);
    expect(auth.token()).toBe('tok-3');
  });

  it('a popup that never answers frees Connect after the timeout', async () => {
    let calls = 0;
    const { auth, gis } = setup({
      connectTimeoutMs: 20,
      reply: (config) => {
        calls += 1;
        if (calls >= 2) config.callback({ access_token: 'tok-4', expires_in: 3600, scope: DRIVE_SCOPE });
      },
    });
    await auth.loadGis();
    expect(await auth.connect()).toEqual({ ok: false, message: 'Google Drive did not answer. Press Connect again.' });
    expect(await auth.connect()).toEqual({ ok: true, message: '' });
    expect(gis.calls.request.length).toBe(2);
    expect(auth.token()).toBe('tok-4');
  });

  it('regaining focus drops a stuck connect, so Connect works again', async () => {
    const bus = new EventTarget();
    let calls = 0;
    const { auth, gis } = setup({
      events: bus,
      connectTimeoutMs: 100000,
      reply: (config) => {
        calls += 1;
        if (calls >= 2) config.callback({ access_token: 'tok-5', expires_in: 3600, scope: DRIVE_SCOPE });
      },
    });
    await auth.loadGis();
    auth.connect(); // never answered
    await new Promise((done) => setTimeout(done, 0));
    expect(gis.calls.request.length).toBe(1);
    bus.dispatchEvent(new Event('focus'));
    const retry = auth.connect();
    await new Promise((done) => setTimeout(done, 0));
    expect(gis.calls.request.length).toBe(2);
    expect(await retry).toEqual({ ok: true, message: '' });
    expect(auth.token()).toBe('tok-5');
  });
});

describe('after connecting', () => {
  it('the child may press Drive buttons while the token lasts (default)', async () => {
    const { auth, pins } = setup();
    await auth.loadGis();
    await auth.connect();
    expect(await auth.beforeAction()).toBe(true);
    expect(pins.length).toBe(1);
  });

  it('with the rule switched off, every Drive action asks for the PIN', async () => {
    const { auth, pins } = setup({ childMaySync: false });
    await auth.loadGis();
    await auth.connect();
    expect(await auth.beforeAction()).toBe(true);
    expect(pins.length).toBe(2);
  });

  it('no token means no action', async () => {
    const { auth } = setup();
    expect(await auth.beforeAction()).toBe(false);
  });

  it('forget() drops the token without revoking it (after a 401)', async () => {
    const { auth, gis } = setup();
    await auth.loadGis();
    await auth.connect();
    auth.forget();
    expect(auth.token()).toBe(null);
    expect(gis.calls.revoke).toEqual([]);
  });

  it('disconnect asks for the PIN, revokes the token and forgets it', async () => {
    const { auth, gis, pins } = setup();
    await auth.loadGis();
    await auth.connect();
    const result = await auth.disconnect();
    expect(result.ok).toBe(true);
    expect(result.message).toMatch(/disconnected/i);
    expect(pins.length).toBe(2);
    expect(gis.calls.revoke).toEqual(['tok-1']);
    expect(auth.token()).toBe(null);
  });

  it('disconnect with no live token points a grown-up at the Google account page', async () => {
    const { auth, gis } = setup();
    await auth.loadGis();
    // Never connected, so there is no token to revoke.
    const result = await auth.disconnect();
    expect(result.ok).toBe(true);
    expect(result.message).toContain('https://myaccount.google.com/connections');
    expect(gis.calls.revoke).toEqual([]);
  });

  it('a cancelled PIN keeps the connection', async () => {
    let answer = true;
    const { auth, gis } = setup({ askPin: async () => answer });
    await auth.loadGis();
    await auth.connect();
    answer = false;
    expect((await auth.disconnect()).ok).toBe(false);
    expect(gis.calls.revoke).toEqual([]);
    expect(auth.token()).toBe('tok-1');
  });
});
