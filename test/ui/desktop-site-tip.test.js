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
  PHONE_LAYOUT_QUERY,
  initDesktopSiteTip,
  isDesktopSiteOnPhone,
} from '../../src/ui/desktopSiteTip.js';

/**
 * A stand-in window that answers media queries the way a browser does: the
 * screen is what the device is, and the layout is as wide as the page is being
 * drawn (980 px on a phone showing the desktop site).
 */
function stubWindow({ screen: [screenW, screenH], layout = [screenW, screenH], coarse = false, document: doc = null }) {
  const win = {
    screen: { width: screenW, height: screenH },
    innerWidth: layout[0],
    innerHeight: layout[1],
    document: doc,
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
  it('is said once, sticky, in the words that name the switch', () => {
    const say = vi.fn();
    const win = stubWindow(ANDROID_DESKTOP_SITE);

    expect(initDesktopSiteTip({ say, win, storage: localStorage })).toBe(true);

    expect(say).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith(DESKTOP_TIP_TEXT, { sticky: true });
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

  it('is still said when the page has no status line to watch', () => {
    const say = vi.fn();
    document.body.innerHTML = '';
    expect(initDesktopSiteTip({ say, win: stubWindow({ ...ANDROID_DESKTOP_SITE, document }), storage: localStorage })).toBe(true);
    expect(say).toHaveBeenCalledTimes(1);
  });
});
