// @vitest-environment jsdom
/**
 * The phone that is being shown the desktop site (src/ui/desktopSiteTip.js).
 *
 * The phone layout follows the width alone — `(max-width: 700px),
 * (max-height: 500px)` in the phone stylesheets. Android Chrome's "Desktop
 * site" does not make the screen bigger: it lays the page out at about 980 px
 * and shows that, so a phone that asked for the desktop site gets the laptop's
 * layout and nothing in the app knows. The tip names the switch, once, and
 * stays until ✖.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DESKTOP_TIP_CLOSED_KEY,
  DESKTOP_TIP_TEXT,
  DESKTOP_TIP_TEXT_IOS_BROWSER,
  DESKTOP_TIP_TEXT_IOS_NEUTRAL,
  DESKTOP_TIP_TEXT_IPHONE,
  PHONE_LAYOUT_QUERY,
  initDesktopSiteTip,
  isDesktopSiteOnPhone,
  isIos,
} from '../../src/ui/desktopSiteTip.js';

/**
 * A stand-in window that answers media queries the way a browser does: the
 * screen is what the device is, and the layout is as wide as the page is being
 * drawn (980 px on a phone showing the desktop site).
 */
function stubWindow({ screen: [screenW, screenH], layout = [screenW, screenH], coarse = false, document: doc = null, navigator: nav = undefined }) {
  const win = {
    screen: { width: screenW, height: screenH },
    innerWidth: layout[0],
    innerHeight: layout[1],
    document: doc,
    navigator: nav,
    matchMedia(query) {
      if (query === '(pointer: coarse)') return { media: query, matches: coarse };
      if (query === PHONE_LAYOUT_QUERY) return { media: query, matches: layout[0] <= 700 || layout[1] <= 500 };
      return { media: query, matches: false };
    },
  };
  return win;
}

/** An Android phone held upright, with the desktop site on: 980 px wide. */
const ANDROID_DESKTOP_SITE = { screen: [412, 915], layout: [980, 1743], coarse: true };

/** Android Chrome, which spells the switch ⋮ → Desktop site. */
const ANDROID_CHROME = {
  platform: 'Linux armv8l',
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0 Mobile Safari/537.36',
  maxTouchPoints: 5,
};

/** An iPhone, where the switch lives behind aA in the address bar. */
const IPHONE_SAFARI = {
  platform: 'iPhone',
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  maxTouchPoints: 5,
};

/**
 * iPhone Chrome: the same engine as Safari, its own menu, and no aA button.
 * Chrome on iOS says CriOS; Firefox says FxiOS, and so on.
 */
const IPHONE_CHROME = {
  platform: 'iPhone',
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/121.0.6167.66 Mobile/15E148 Safari/604.1',
  maxTouchPoints: 5,
};

/** iPhone Firefox, which says FxiOS and has neither aA nor Android's ⋮. */
const IPHONE_FIREFOX = {
  platform: 'iPhone',
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/120.0 Mobile/15E148 Safari/605.1.15',
  maxTouchPoints: 5,
};

/** An iPad on iPadOS 13 or later: it says it is a Mac, with a finger on it. */
const IPAD_SAFARI = {
  platform: 'MacIntel',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  maxTouchPoints: 5,
};

/** A real Mac: the same words as the iPad, and no finger on the glass. */
const MAC_SAFARI = { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', maxTouchPoints: 0 };

/**
 * Desktop mode on iOS: the browser was asked for the laptop's version, and it
 * also tells the site it is the laptop — a Mac, with a finger still on the
 * glass. Safari's "Request Desktop Website" sends the very string of
 * IPAD_SAFARI; Firefox, which says FxiOS on a phone, sends a plain Mac Firefox
 * string with no FxiOS anywhere. Nothing in either is a browser token, so the
 * words must not promise Safari's aA on its own (review 35).
 */
const IOS_DESKTOP_MODE_FIREFOX = {
  platform: 'MacIntel',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:121.0) Gecko/20100101 Firefox/121.0',
  maxTouchPoints: 5,
};

/** The same in Chrome, which keeps its own token even in desktop mode. */
const IOS_DESKTOP_MODE_CHROME = {
  platform: 'MacIntel',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_6) AppleWebKit/537.36 (KHTML, like Gecko) CriOS/121.0.6167.66 Mobile/15E148 Safari/537.36',
  maxTouchPoints: 5,
};

/**
 * Every iOS browser that has its own menu instead of Safari's aA, with the
 * token it says on an iPhone and in desktop mode alike.
 */
const IOS_BROWSER_TOKENS = [
  ['Chrome', 'CriOS/121.0.6167.66'],
  ['Firefox', 'FxiOS/121.0'],
  ['Edge', 'EdgiOS/121.0'],
  ['Opera', 'OPiOS/2.2.0'],
  ['Opera Touch', 'OPT/2.0.5'],
  ['the Google app', 'GSA/123.0.0'],
];

/** A Mac's user agent with this iOS browser token in it, as desktop mode sends it. */
function macAgentWith(token) {
  return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_6) AppleWebKit/605.1.15 (KHTML, like Gecko) ${token} Mobile/15E148 Safari/605.1.15`;
}

beforeEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
});

describe('isDesktopSiteOnPhone', () => {
  it('is true for a coarse pointer with a 412 x 915 screen and a 980 px page', () => {
    expect(isDesktopSiteOnPhone(stubWindow(ANDROID_DESKTOP_SITE))).toBe(true);
  });

  it('is false on a laptop (fine pointer, 1366 x 768)', () => {
    expect(isDesktopSiteOnPhone(stubWindow({ screen: [1366, 768], layout: [1366, 768], coarse: false }))).toBe(false);
  });

  it('is false on a phone in the phone layout', () => {
    expect(isDesktopSiteOnPhone(stubWindow({ screen: [412, 915], layout: [412, 915], coarse: true }))).toBe(false);
  });

  it('is false on a tablet (800 x 1280)', () => {
    expect(isDesktopSiteOnPhone(stubWindow({ screen: [800, 1280], layout: [800, 1280], coarse: true }))).toBe(false);
  });

  it('is false on a tablet that is also showing a wide page', () => {
    expect(isDesktopSiteOnPhone(stubWindow({ screen: [800, 1280], layout: [980, 1280], coarse: true }))).toBe(false);
  });

  it('is false for a finger on a laptop-sized touch screen', () => {
    expect(isDesktopSiteOnPhone(stubWindow({ screen: [1920, 1080], layout: [1920, 1080], coarse: true }))).toBe(false);
  });

  it('says nothing for a window that cannot be asked', () => {
    expect(isDesktopSiteOnPhone({})).toBe(false);
    expect(isDesktopSiteOnPhone({ screen: { width: 412, height: 915 } })).toBe(false);
    expect(isDesktopSiteOnPhone({ matchMedia: () => { throw new Error('no'); } })).toBe(false);
  });
});

describe('the tip', () => {
  it('is said once, sticky and soft, in the words that name the switch', () => {
    const say = vi.fn();
    const win = stubWindow({ ...ANDROID_DESKTOP_SITE, navigator: ANDROID_CHROME });

    expect(initDesktopSiteTip({ say, win, storage: localStorage })).toBe(true);

    expect(say).toHaveBeenCalledTimes(1);
    // Sticky, so it waits for ✖; soft, so a routine line may stand over it.
    expect(say).toHaveBeenCalledWith(DESKTOP_TIP_TEXT, { sticky: true, soft: true });
    expect(DESKTOP_TIP_TEXT).toContain('Desktop site');
  });

  it('is not said again on the same page load', () => {
    const say = vi.fn();
    const win = stubWindow(ANDROID_DESKTOP_SITE);

    initDesktopSiteTip({ say, win, storage: localStorage });
    expect(initDesktopSiteTip({ say, win, storage: localStorage })).toBe(false);
    expect(say).toHaveBeenCalledTimes(1);
  });

  it('is not said on a phone that already has the phone layout', () => {
    const say = vi.fn();
    initDesktopSiteTip({ say, win: stubWindow({ screen: [412, 915], layout: [412, 915], coarse: true }) });
    expect(say).not.toHaveBeenCalled();
  });

  it('is not said on a laptop', () => {
    const say = vi.fn();
    initDesktopSiteTip({ say, win: stubWindow({ screen: [1366, 768], layout: [1366, 768] }) });
    expect(say).not.toHaveBeenCalled();
  });

  it('answers false when the line could not take the words, and keeps quiet after', () => {
    // A sticky error is up: say() answers false, so nothing reached the screen.
    const say = vi.fn(() => false);
    const win = stubWindow({ ...ANDROID_DESKTOP_SITE, navigator: ANDROID_CHROME });

    expect(initDesktopSiteTip({ say, win, storage: localStorage })).toBe(false);
    // Still once a page load: it is not tried again on this page.
    expect(initDesktopSiteTip({ say, win, storage: localStorage })).toBe(false);
    expect(say).toHaveBeenCalledTimes(1);
  });

  it('answers true when the line took the words', () => {
    const say = vi.fn(() => true);
    const win = stubWindow({ ...ANDROID_DESKTOP_SITE, navigator: ANDROID_CHROME });
    expect(initDesktopSiteTip({ say, win, storage: localStorage })).toBe(true);
  });
});

describe('the words name the switch this browser has', () => {
  /** The tip as it would be said on this window, and nothing else. */
  function said(win) {
    const say = vi.fn();
    initDesktopSiteTip({ say, win: stubWindow({ ...ANDROID_DESKTOP_SITE, ...win }), storage: localStorage });
    return say.mock.calls[0][0];
  }

  it('names aA → Request Mobile Website on an iPhone', () => {
    const text = said({ navigator: IPHONE_SAFARI });
    expect(text).toBe(DESKTOP_TIP_TEXT_IPHONE);
    expect(text).toContain('aA');
    expect(text).toContain('Request Mobile Website');
    // Android's ⋮ is not on an iPhone.
    expect(text).not.toContain('⋮');
  });

  it('names both switches on an iPad, which says it is a Mac with a finger on it', () => {
    // This is the plain Mac Safari string, and the same one an iPhone set to
    // "Request Desktop Website" sends: iPadOS 13+ and desktop-mode Safari are
    // the laptop's user agent, with nothing saying Safari on an iPhone. One
    // string, so one answer for all three — the aA and the menu both.
    expect(IPAD_SAFARI.userAgent).not.toContain('iPhone');
    expect(isIos({ navigator: IPAD_SAFARI })).toBe(true);
    expect(said({ navigator: IPAD_SAFARI })).toBe(DESKTOP_TIP_TEXT_IOS_NEUTRAL);
  });

  it('names both switches on iOS Firefox in desktop mode, where the FxiOS is gone', () => {
    const text = said({ navigator: IOS_DESKTOP_MODE_FIREFOX });
    // A plain Mac string: no FxiOS, no iPhone, so it cannot be told from Safari.
    expect(text).toBe(DESKTOP_TIP_TEXT_IOS_NEUTRAL);
    expect(text).toContain('Tap aA or the browser menu');
    expect(text).toContain('Request Mobile Website');
    expect(text).not.toContain('⋮');
  });

  it('still names Chrome\u2019s menu in desktop mode, where CriOS is all that is left', () => {
    expect(said({ navigator: IOS_DESKTOP_MODE_CHROME })).toBe(DESKTOP_TIP_TEXT_IOS_BROWSER);
  });

  it.each(IOS_BROWSER_TOKENS)('names its own menu on %s, on an iPhone and in desktop mode alike', (name, token) => {
    // On the iPhone, where the token is the only thing telling it from Safari.
    const onPhone = said({ navigator: { platform: 'iPhone', userAgent: `Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${token} Mobile/15E148 Safari/604.1`, maxTouchPoints: 5 } });
    expect(onPhone, `${name} on an iPhone`).toBe(DESKTOP_TIP_TEXT_IOS_BROWSER);
    // And in desktop mode, where the phone has turned into a Mac but the token
    // is still there — so the neutral words are not needed.
    const onMac = said({ navigator: { platform: 'MacIntel', userAgent: macAgentWith(token), maxTouchPoints: 5 } });
    expect(onMac, `${name} in desktop mode`).toBe(DESKTOP_TIP_TEXT_IOS_BROWSER);
    expect(onMac).not.toContain('aA');
  });

  it('says "Tap the browser menu" on iPhone Chrome, which has no aA', () => {
    const text = said({ navigator: IPHONE_CHROME });
    expect(text).toBe(DESKTOP_TIP_TEXT_IOS_BROWSER);
    expect(text).toContain('browser menu');
    expect(text).toContain('Request Mobile Website');
    // Chrome's own menu is not Safari's aA, and not Android's ⋮ either.
    expect(text).not.toContain('aA');
    expect(text).not.toContain('⋮');
  });

  it('says "Tap the browser menu" on iPhone Firefox too', () => {
    expect(said({ navigator: IPHONE_FIREFOX })).toBe(DESKTOP_TIP_TEXT_IOS_BROWSER);
  });

  it('keeps the Android words on Android Chrome', () => {
    const text = said({ navigator: ANDROID_CHROME });
    expect(text).toBe(DESKTOP_TIP_TEXT);
    expect(text).toContain('⋮');
    expect(text).not.toContain('aA');
  });

  it('keeps the Android words on a Mac, which is not an iPad', () => {
    expect(said({ navigator: MAC_SAFARI })).toBe(DESKTOP_TIP_TEXT);
  });

  it('is not iOS for a window that says nothing about itself', () => {
    expect(isIos({})).toBe(false);
    expect(isIos({ navigator: { platform: 'Win32', userAgent: '' } })).toBe(false);
  });
});

describe('the ✖ is remembered', () => {
  /** The status line, as index.html has it. */
  function statusLine() {
    document.body.innerHTML = `
      <div class="status" id="status" role="status">
        <span class="status-text" data-status-text></span>
        <button type="button" class="status-close" data-status-close></button>
      </div>`;
    return {
      close: /** @type {HTMLButtonElement} */ (document.querySelector('[data-status-close]')),
      text: /** @type {HTMLElement} */ (document.querySelector('[data-status-text]')),
    };
  }

  it('closing the tip with ✖ is not shown again in this browser', () => {
    const { close, text } = statusLine();
    text.textContent = DESKTOP_TIP_TEXT;

    const say = vi.fn();
    initDesktopSiteTip({ say, win: stubWindow({ ...ANDROID_DESKTOP_SITE, document }), storage: localStorage });
    expect(say).toHaveBeenCalledTimes(1);

    close.click();
    expect(localStorage.getItem(DESKTOP_TIP_CLOSED_KEY)).toBeTruthy();

    // Next time the app is opened in this browser, even on the desktop site.
    const otherSay = vi.fn();
    expect(initDesktopSiteTip({ say: otherSay, win: stubWindow({ ...ANDROID_DESKTOP_SITE, document }), storage: localStorage })).toBe(false);
    expect(otherSay).not.toHaveBeenCalled();
  });

  it('✖ on a different sticky message does not count as closing it', () => {
    const { close, text } = statusLine();
    text.textContent = 'Something else went wrong.';

    const say = vi.fn();
    initDesktopSiteTip({ say, win: stubWindow({ ...ANDROID_DESKTOP_SITE, document }), storage: localStorage });

    close.click();
    expect(localStorage.getItem(DESKTOP_TIP_CLOSED_KEY)).toBeNull();
  });

  it('is remembered even when the line is cleared before a later listener runs', () => {
    const { close, text } = statusLine();
    text.textContent = DESKTOP_TIP_TEXT;
    // The app binds its own ✖ to the button first, and closing a soft tip takes
    // its words off the books: a listener bound after it, on the button, would
    // look at an empty line and never know our tip was the one that was up.
    close.addEventListener('click', () => { text.textContent = ''; });

    const say = vi.fn();
    initDesktopSiteTip({ say, win: stubWindow({ ...ANDROID_DESKTOP_SITE, document }), storage: localStorage });

    close.click();
    expect(localStorage.getItem(DESKTOP_TIP_CLOSED_KEY)).toBeTruthy();
  });

  it('is still said when the page has no status line to watch', () => {
    const say = vi.fn();
    document.body.innerHTML = '';
    expect(initDesktopSiteTip({ say, win: stubWindow({ ...ANDROID_DESKTOP_SITE, document }), storage: localStorage })).toBe(true);
    expect(say).toHaveBeenCalledTimes(1);
  });
});
