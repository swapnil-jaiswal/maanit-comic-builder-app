// @vitest-environment jsdom
/**
 * The sounds in the published reader: where their code goes, and how a reader
 * that has been muted looks (review of the sounds wave, findings 1 and 2).
 *
 * The reader is one HTML page with one inline script, so these tests build the
 * page and run it in jsdom with a stand-in WebAudio. That catches the two
 * failures a text-only test cannot see: sound code pasted somewhere that is
 * not inside the reader's own function (the buttons are there and do nothing,
 * and nothing errors), and a muted reader whose buttons still look as if they
 * would speak.
 */
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import { readerHtml, withSounds, SOUND_PLACEHOLDER } from '../../src/packages/publish/reader.js';

const PAGE_SIZE = { width: 1760, height: 990 };
const PAGES = ['pages/page-01.jpg'];
const TWO_PAGES = ['pages/page-01.jpg', 'pages/page-02.jpg'];
const BOOM_SPOT = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.15, sound: 'boom' };
const ZAP_SPOT = { page: 1, x: 0.5, y: 0.6, w: 0.2, h: 0.1, sound: 'zap' };

/** One WebAudio node, as the recipes use it: parameters, connect, start/stop. */
function fakeNode() {
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  });
  return {
    type: '',
    buffer: null,
    onended: null,
    frequency: param(),
    Q: param(),
    gain: param(),
    connect() {},
    disconnect() {},
    start() {},
    stop() {},
  };
}

/**
 * The page, run: a stand-in WebAudio that counts the contexts made and wraps
 * the reader's own `window.csPlaySound`, so every sound asked for is written
 * down. jsdom has no matchMedia, so a wide window (whole pages) is put in its
 * place.
 * @param {string} html
 * @returns {{ window: object, document: object }}
 */
function openReader(html) {
  const dom = new JSDOM(html, {
    url: 'https://example.com/my-comic/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.__started = 0;
      window.__played = [];
      window.matchMedia = (query) => ({
        media: query,
        matches: false,
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent() { return false; },
      });
      window.AudioContext = class {
        constructor() {
          window.__started += 1;
          this.currentTime = 0;
          this.sampleRate = 44100;
          this.destination = fakeNode();
        }
        resume() {}
        createGain() { return fakeNode(); }
        createOscillator() { return fakeNode(); }
        createBufferSource() { return fakeNode(); }
        createBiquadFilter() { return fakeNode(); }
        createBuffer(channels, length) { return { getChannelData: () => new Float32Array(length) }; }
      };
      let real;
      Object.defineProperty(window, 'csPlaySound', {
        configurable: true,
        get: () => real,
        set: (fn) => {
          real = (ctx, id, options) => {
            window.__played.push(id);
            return fn(ctx, id, options);
          };
        },
      });
    },
  });
  return { window: dom.window, document: dom.window.document };
}

describe('the sounds\' code goes in at a placeholder', () => {
  it('puts the recipes and the sound code inside the reader\'s own function', () => {
    const html = readerHtml({ title: 'Boom', pageFiles: PAGES, pageSize: PAGE_SIZE, sounds: [BOOM_SPOT] });
    // The marker itself never reaches the page.
    expect(html).not.toContain(SOUND_PLACEHOLDER);
    // Inside the function that owns `at`, `img`, `render` and `pageAspect`:
    // after the reader's last line, before the call that starts it.
    const code = html.indexOf('window.csPlaySound=function');
    expect(code).toBeGreaterThan(0);
    expect(code).toBeLessThan(html.lastIndexOf('})();'));
  });

  it('runs: the page defines csPlaySound and plays a word when it is tapped', () => {
    const html = readerHtml({ title: 'Boom', pageFiles: PAGES, pageSize: PAGE_SIZE, sounds: [BOOM_SPOT] });
    const { window, document } = openReader(html);
    expect(typeof window.csPlaySound).toBe('function');
    document.querySelector('.reader-sound').click();
    expect(window.__played).toEqual(['boom']);
  });

  it('throws when the script it is given has no placeholder, instead of pasting nothing', () => {
    // The old code hunted for '\\n})();\\n' and a function replacement that
    // finds nothing pastes nothing and says nothing: the page shipped 🔇
    // buttons that did nothing at all. A reindented closing line is enough.
    expect(() => withSounds('(function () {\n  })();\n', [BOOM_SPOT])).toThrow(/__SOUND_CODE__/);
  });

  it('leaves no marker in a page whose words have no sound', () => {
    const html = readerHtml({ title: 'Quiet', pageFiles: PAGES, pageSize: PAGE_SIZE });
    expect(html).not.toContain(SOUND_PLACEHOLDER);
    expect(html).not.toContain('csPlaySound');
  });
});

describe('a muted reader', () => {
  it('marks every 🔊 button as muted, and the toggle says how to undo it', () => {
    const html = readerHtml({ title: 'Boom', pageFiles: PAGES, pageSize: PAGE_SIZE, sounds: [BOOM_SPOT] });
    const { document } = openReader(html);
    const button = document.querySelector('.reader-sound');
    // Before: a button that looks and behaves as it always did.
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(button.classList.contains('reader-sound-off')).toBe(false);

    document.getElementById('reader-mute').click();

    // After: a greyed button, and a screen reader is told it is off.
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.classList.contains('reader-sound-off')).toBe(true);
    expect(document.getElementById('reader-mute').textContent).toBe('🔊 Sounds on');
  });

  it('gives the buttons back when the sounds come on again', () => {
    const html = readerHtml({ title: 'Boom', pageFiles: PAGES, pageSize: PAGE_SIZE, sounds: [BOOM_SPOT] });
    const { document } = openReader(html);
    const mute = document.getElementById('reader-mute');
    const button = document.querySelector('.reader-sound');
    mute.click();
    mute.click();
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(button.classList.contains('reader-sound-off')).toBe(false);
    expect(mute.textContent).toBe('🔇 Sounds off');
  });

  it('keeps the muted look through a page turn and a resize', () => {
    const html = readerHtml({
      title: 'Boom', pageFiles: TWO_PAGES, pageSize: PAGE_SIZE, sounds: [BOOM_SPOT, ZAP_SPOT],
    });
    const { window, document } = openReader(html);
    const buttons = document.querySelectorAll('.reader-sound');
    document.getElementById('reader-mute').click();

    window.dispatchEvent(new window.Event('resize'));
    document.getElementById('reader-next').click();

    // Both pages' buttons, whichever is on screen: every one of them is off.
    for (const button of buttons) {
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.classList.contains('reader-sound-off')).toBe(true);
    }
  });

  it('makes no sound and no context while it is muted', () => {
    const html = readerHtml({ title: 'Boom', pageFiles: PAGES, pageSize: PAGE_SIZE, sounds: [BOOM_SPOT] });
    const { window, document } = openReader(html);
    document.getElementById('reader-mute').click();
    // aria-disabled is a sign, not a lock: the tap still reaches the button and
    // playSpot is what stops it, which is why the button must look muted too.
    document.querySelector('.reader-sound').click();
    expect(window.__played).toEqual([]);
    expect(window.__started).toBe(0);
  });
});
