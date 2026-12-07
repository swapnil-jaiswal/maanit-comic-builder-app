// @vitest-environment jsdom
/**
 * Flipbooks in the published reader (flipbook plan piece P10).
 *
 * A comic with a flipbook is published as one HTML page: the flipbook's data
 * and the reader's own painter (paintEs5's PAINT_SOURCE) are inside the page's
 * one hashed script, and a canvas sits over each flipbook's box, in the same
 * place as the page picture, with one big ▶ Play button. These tests build the
 * page and run it in jsdom with a stand-in canvas and WebAudio, so the two
 * failures a text-only test cannot see are caught: a page that ships a Play
 * button over no code, and a page that plays on or after the wrong moment.
 *
 * A comic with no flipbook must be the page it always was, byte for byte.
 */
import { describe, it, expect } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  readerHtml, withFlipbooks, FLIP_PLACEHOLDER,
} from '../../src/packages/publish/reader.js';

const PAGE_SIZE = { width: 1000, height: 750 };
const PAGES = ['pages/page-01.jpg', 'pages/page-02.jpg'];

/** Two frames, and one actor whose first key is a sound word (BOOM). */
const BOOK = {
  fps: 12,
  loop: false,
  pingpong: false,
  frames: [
    { hold: 1, strokes: [{ color: '#e53935', width: 8, points: [100, 100, 900, 700] }] },
    { hold: 1, strokes: [{ color: '#1e88e5', width: 8, points: [900, 100, 100, 700] }] },
  ],
  actors: [
    {
      w: 120,
      h: 120,
      ease: 'even',
      sound: 'boom',
      keys: [
        { f: 0, x: 200, y: 200, scale: 1, rot: 0, flipX: false, sprite: 'actor_1:art' },
        { f: 1, x: 400, y: 200, scale: 1, rot: 0, flipX: false, sprite: 'actor_1:art' },
      ],
    },
  ],
};

/** The same book without a sound word: nothing to hear while it plays. */
const QUIET_BOOK = { ...BOOK, actors: [] };

const ENTRY = { page: 0, x: 100, y: 200, w: 500, h: 375, book: BOOK };
const QUIET_ENTRY = { page: 0, x: 100, y: 200, w: 500, h: 375, book: QUIET_BOOK };
const SPRITES = { 'actor_1:art': 'flip/s001.png' };

const BASE = {
  title: 'Flip',
  credit: 'MJ',
  pageFiles: PAGES,
  pageSize: PAGE_SIZE,
  stops: [],
  sounds: [],
};

const WITH_FLIP = { ...BASE, flipbooks: [ENTRY], spriteFiles: SPRITES };

/** A 2D context that records every call, so the canvas can be asked what it drew. */
function fakeCtx() {
  const calls = [];
  const state = { __calls: calls };
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      return (...args) => calls.push([String(key), ...args]);
    },
    set(target, key, value) {
      target[key] = value;
      calls.push([`set:${String(key)}`, value]);
      return true;
    },
  });
}

/**
 * The page, run: a stand-in canvas (every one records its calls), a stand-in
 * WebAudio that counts contexts and wraps `window.csPlaySound`, a clock the
 * test steps by hand, and a requestAnimationFrame the test drives. jsdom has
 * no matchMedia, so a wide window (whole pages) is put in its place.
 * @param {string} html
 */
function openReader(html) {
  const dom = new JSDOM(html, {
    url: 'https://example.com/my-comic/',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.__now = 0;
      window.__played = [];
      window.__started = 0;
      window.__wakeUps = 0;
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
      Object.defineProperty(window.performance, 'now', {
        configurable: true,
        value: () => window.__now,
      });
      const rafs = new Map();
      let nextRaf = 1;
      window.__rafs = rafs;
      window.requestAnimationFrame = (fn) => {
        const id = nextRaf;
        nextRaf += 1;
        rafs.set(id, fn);
        return id;
      };
      window.cancelAnimationFrame = (id) => { rafs.delete(id); };
      /** Step the clock and run every animation frame that was asked for. */
      window.__step = (ms) => {
        window.__now += ms;
        const waiting = Array.from(rafs.values());
        rafs.clear();
        for (const fn of waiting) fn(window.__now);
      };
      window.HTMLCanvasElement.prototype.getContext = function getContext() {
        if (!this.__ctx) this.__ctx = fakeCtx();
        return this.__ctx;
      };
      const param = () => ({
        value: 0,
        setValueAtTime() {},
        linearRampToValueAtTime() {},
        exponentialRampToValueAtTime() {},
      });
      const node = () => ({
        type: '',
        buffer: null,
        onended: null,
        frequency: param(),
        Q: param(),
        gain: param(),
        connect() { return this; },
        disconnect() {},
        start() {},
        stop() {},
      });
      window.AudioContext = class {
        constructor() {
          window.__started += 1;
          this.currentTime = 0;
          this.sampleRate = 44100;
          this.state = 'running';
          this.destination = node();
        }
        resume() { window.__wakeUps += 1; }
        createGain() { return node(); }
        createOscillator() { return node(); }
        createBufferSource() { return node(); }
        createBiquadFilter() { return node(); }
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

describe('a comic with no flipbook', () => {
  it('keeps the page it always had, byte for byte', () => {
    const page = readerHtml(BASE);
    // The marker never reaches the page, and none of the flipbooks' parts do.
    expect(page).not.toContain(FLIP_PLACEHOLDER);
    expect(page).not.toContain('csFlip');
    expect(page).not.toContain('reader-flips');
    expect(page).not.toContain('▶ Play');
    // An empty list, or a book that cannot be played, changes nothing at all.
    expect(readerHtml({ ...BASE, flipbooks: [], spriteFiles: {} })).toBe(page);
    expect(readerHtml({ ...BASE, flipbooks: [ENTRY], spriteFiles: {} })).toBe(page);
    // Without a page size a canvas cannot be placed on the picture, so the
    // page keeps the still flipbook picture it always showed.
    const noSize = { ...BASE, pageSize: undefined };
    expect(readerHtml({ ...noSize, flipbooks: [ENTRY], spriteFiles: SPRITES })).toBe(readerHtml(noSize));
  });

  it('throws instead of shipping a Play button over no code when the marker is gone', () => {
    expect(() => withFlipbooks('(function () {\n  })();\n', { paint: '', data: '{}' }))
      .toThrow(/__FLIP_CODE__/);
  });
});

describe('a comic with a flipbook', () => {
  it('lays one canvas over the book box and one big Play button on it', () => {
    const html = readerHtml(WITH_FLIP);
    expect(html).toContain('id="reader-flips"');
    expect(html.match(/class="reader-flip"/g)).toHaveLength(1);
    expect(html.match(/class="reader-flip-play"/g)).toHaveLength(1);
    // The box in page units (100, 200, 500 x 375 of a 1000 x 750 page) becomes
    // the same fraction of the picture the 🔊 buttons use.
    expect(html).toContain('left:10%;top:26.67%;width:50%;height:50%');
    expect(html).toContain('left:35%;top:51.67%');
    // Big enough for a child's finger.
    expect(html).toMatch(/\.reader-flip-play \{[^}]*min-height: 56px/);
    expect(html).toContain('>▶ Play</button>');
    // Nothing of the marker is left.
    expect(html).not.toContain(FLIP_PLACEHOLDER);
  });

  it('puts the painter and the flip data inside the page\'s one script', () => {
    const html = readerHtml(WITH_FLIP);
    expect(html).toContain('var csFlip = (function () {');
    expect(html).toContain('window.csFlip = csFlip;');
    expect(html).toContain('"page":0');
    expect(html).toContain('"actor_1:art":"flip/s001.png"');
    // One script, still named by hash (reader-csp proves the hash matches).
    expect(html.match(/<script>/g)).toHaveLength(1);
  });

  it('plays when Play is pressed, and draws both frames', () => {
    const { window, document } = openReader(readerHtml({ ...WITH_FLIP, flipbooks: [QUIET_ENTRY], spriteFiles: {} }));
    const button = document.querySelector('.reader-flip-play');
    const canvas = document.querySelector('.reader-flip');
    expect(button.textContent).toBe('▶ Play');
    // Nothing is drawn before Play: no ink on the canvas, the still page
    // picture (the poster) shows through.
    expect(canvas.__ctx.__calls.filter((call) => call[0] === 'set:strokeStyle')).toHaveLength(0);

    button.click();
    expect(button.textContent).toBe('⏸ Stop');
    expect(canvas.__ctx.__calls.length).toBeGreaterThan(0);

    window.__step(250);
    const styles = canvas.__ctx.__calls
      .filter((call) => call[0] === 'set:strokeStyle')
      .map((call) => call[1]);
    expect(styles).toContain('#e53935');
    expect(styles).toContain('#1e88e5');
  });

  it('stops by itself when the cartoon has played once', () => {
    const { window, document } = openReader(readerHtml({ ...WITH_FLIP, flipbooks: [QUIET_ENTRY], spriteFiles: {} }));
    const button = document.querySelector('.reader-flip-play');
    button.click();
    window.__step(250);
    expect(button.textContent).toBe('▶ Play');
    expect(window.__rafs.size).toBe(0);
  });

  it('stops on a page turn and gives the still picture back', () => {
    const { window, document } = openReader(readerHtml({ ...WITH_FLIP, flipbooks: [QUIET_ENTRY], spriteFiles: {} }));
    const button = document.querySelector('.reader-flip-play');
    const canvas = document.querySelector('.reader-flip');
    button.click();
    window.__step(10);
    const painted = canvas.__ctx.__calls.length;

    document.getElementById('reader-next').click();

    expect(button.textContent).toBe('▶ Play');
    expect(button.hidden).toBe(true);
    expect(window.__rafs.size).toBe(0);
    // The canvas is cleared, so the page picture (the poster) shows again.
    const cleared = canvas.__ctx.__calls.slice(painted).some((call) => call[0] === 'clearRect');
    expect(cleared).toBe(true);
  });

  it('stops when the tab is hidden', () => {
    const { window, document } = openReader(readerHtml({ ...WITH_FLIP, flipbooks: [QUIET_ENTRY], spriteFiles: {} }));
    const button = document.querySelector('.reader-flip-play');
    button.click();
    window.__step(10);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new window.Event('visibilitychange'));
    expect(button.textContent).toBe('▶ Play');
    expect(window.__rafs.size).toBe(0);
  });

  it('sounds a word on the clock\'s boundary, through the sounds code', () => {
    const html = readerHtml(WITH_FLIP);
    expect(html).toContain('window.csPlaySound=function');
    const { window, document } = openReader(html);
    document.querySelector('.reader-flip-play').click();
    window.__step(20);
    expect(window.__played).toEqual(['boom']);
  });

  it('sounds a word at the start of every pass of a looping book', () => {
    // One frame held for two beats at two frames a second: a one-second film.
    // The word is on frame 1, so it must sound on the first pass AND on every
    // pass after it, not only on the first.
    const loopBook = {
      fps: 2,
      loop: true,
      pingpong: false,
      frames: [{ hold: 2, strokes: [] }],
      actors: [{
        w: 120,
        h: 120,
        ease: 'even',
        sound: 'boom',
        keys: [{ f: 0, x: 200, y: 200, scale: 1, rot: 0, flipX: false, sprite: 'actor_1:art' }],
      }],
    };
    const entry = { page: 0, x: 100, y: 200, w: 500, h: 375, book: loopBook };
    const { window, document } = openReader(readerHtml({ ...BASE, flipbooks: [entry], spriteFiles: SPRITES }));
    document.querySelector('.reader-flip-play').click();
    expect(window.__played).toEqual(['boom']);

    for (let i = 0; i < 4; i += 1) window.__step(250); // one full second: wraps
    expect(window.__played).toEqual(['boom', 'boom']);
    for (let i = 0; i < 4; i += 1) window.__step(250); // a second pass
    expect(window.__played).toEqual(['boom', 'boom', 'boom']);
  });

  it('turns and mirrors a turned book’s canvas, and keeps Play on its middle', () => {
    // A flipbook the child turned or mirrored is drawn turned and mirrored in
    // the page's still picture, so the canvas that plays it must match.
    const turned = { ...QUIET_ENTRY, angle: -90, flipX: true };
    const html = readerHtml({ ...BASE, flipbooks: [turned], spriteFiles: {} });
    expect(html).toContain('transform-origin:0 0');
    // Turned about the book's own corner (the page's own origin for objects),
    // and mirrored about its middle, in that order.
    expect(html).toContain('transform:rotate(-90deg) translate(100%,0) scaleX(-1)');
    // The Play button goes where the turned middle lands: a quarter turn takes
    // the middle of the box (100 + 250, 200 + 187.5) to (287.5, -50) of the
    // 1000 x 750 page. The reader knows the box in rounded fractions, so the
    // top lands a hair off -6.67%.
    expect(html).toContain('left:28.75%;top:-6.66%');
    // A straight book gets no transform at all (the page stays as it was).
    expect(readerHtml(WITH_FLIP)).not.toContain('transform:rotate');
  });

  it('shares the mute switch with the page\'s sound words', () => {
    const html = readerHtml(WITH_FLIP);
    // The page has no 🔊 button at all, but it does have a sound: the toggle is
    // there, and pressing it silences the flipbook.
    expect(html).not.toContain('class="reader-sound"');
    const { window, document } = openReader(html);
    const mute = document.getElementById('reader-mute');
    expect(mute).not.toBeNull();
    mute.click();
    expect(mute.textContent).toBe('🔊 Sounds on');
    document.querySelector('.reader-flip-play').click();
    window.__step(20);
    expect(window.__played).toEqual([]);
    // Nothing was made either: a muted page makes no sound at all.
    expect(window.__started).toBe(0);
  });

  it('needs no sounds code for a book that says nothing', () => {
    const html = readerHtml({ ...WITH_FLIP, flipbooks: [QUIET_ENTRY], spriteFiles: {} });
    expect(html).not.toContain('window.csPlaySound=function');
    expect(html).not.toContain('reader-mute');
    expect(html).toContain('class="reader-flip-play"');
  });
});
