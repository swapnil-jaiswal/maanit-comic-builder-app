/**
 * The phone reader (page shapes piece 11, plan v2 section 7).
 *
 * On a phone held upright the reader shows one stop at a time — a crop box the
 * size of the title bar, one picture or the narration block — and a sideways
 * swipe or a Next button moves to the next one. Turned sideways, or on a
 * bigger screen, the whole page is shown, as it always was.
 *
 * These tests are about the reader page's text: what it embeds, what it must
 * never contain (touch events that an old browser handles badly), the one row
 * of phone buttons (design review 13) and the content security policy, which
 * may name only the page's own script, by its hash.
 */
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readerHtml, scriptJson } from '../../src/packages/publish/reader.js';

const PAGES = ['pages/page-01.jpg', 'pages/page-02.jpg', 'pages/page-03.jpg'];
const PAGE_SIZE = { width: 1760, height: 990 };

/** Three pictures of a Wide page, as piece 10 writes them. */
const STOPS = [
  [
    { x: 0.017, y: 0.0303, w: 0.3131, h: 0.7131, kind: 'panel' },
    { x: 0.3438, y: 0.0303, w: 0.3131, h: 0.7131, kind: 'panel' },
    { x: 0.6705, y: 0.0303, w: 0.3125, h: 0.7131, kind: 'panel' },
  ],
  [],
  [],
];

describe('readerHtml: reading stops', () => {
  it('embeds the stops through scriptJson', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    // Exactly the escaped JSON the helper makes: no other escaping would do.
    expect(html).toContain(scriptJson(STOPS));
    expect(html).toContain('"kind":"panel"');
    expect(html).toContain('0.3131');
  });

  it('embeds the page size, so a crop can be measured before the picture loads', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    expect(html).toContain('"width":1760');
    expect(html).toContain('"height":990');
  });

  it('cannot be broken out of by a hostile title or a hostile stop', () => {
    // A zip may be unpacked and edited by hand, so a title and a stop may hold
    // anything at all.
    const hostile = [[{ x: 0, y: 0, w: 1, h: 1, kind: '</script><b>alert(1)</b>' }]];
    const html = readerHtml({
      title: '</script><b>alert(1)</b>',
      credit: 'MJ',
      pageFiles: PAGES,
      pageSize: PAGE_SIZE,
      stops: hostile,
    });
    expect(html).not.toContain('</script><b>');
    expect(html).toContain('&lt;/script&gt;');
    // The page still ends with exactly one real closing script tag, and the
    // stop with an unknown kind is dropped instead of pasted in.
    expect(html.split('</script>').length - 1).toBe(1);
    expect(html).toContain(scriptJson([[], [], []]));
  });

  it('drops stops that are not usable numbers, so a broken file still reads', () => {
    const broken = [
      [
        { x: 0.1, y: 0.1, w: 0.2, h: 0.2, kind: 'panel' },
        { x: 'left', y: 0.1, w: 0.2, h: 0.2, kind: 'panel' },
        { x: 0.1, y: 0.1, w: 0, h: 0.2, kind: 'panel' },
        { x: 0.1, y: 0.1, w: 0.2, h: 0.2, kind: 'nonsense' },
      ],
    ];
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: broken });
    expect(html).toContain(scriptJson([[{ x: 0.1, y: 0.1, w: 0.2, h: 0.2, kind: 'panel' }], [], []]));
  });
});

describe('readerHtml: pointer events, not touch events', () => {
  it('uses pointerdown and pointercancel and no touch event', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    expect(html).toContain('pointerdown');
    expect(html).toContain('pointercancel');
    expect(html).not.toContain('touchstart');
    expect(html).not.toContain('touchend');
    expect(html).not.toContain('touchmove');
  });

  it('leaves scrolling and pinching to the browser', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    expect(html).toContain('touch-action: pan-y pinch-zoom');
  });

  it('offers the Whole page button', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    expect(html).toContain('🔍 Whole page');
  });
});

describe('readerHtml: the buttons on a phone', () => {
  it('puts the counter above one row, Back first and Next last', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    const count = html.indexOf('<p id="reader-count"');
    const row = html.indexOf('class="reader-turns"');
    const back = html.indexOf('<button id="reader-back"');
    const next = html.indexOf('<button id="reader-next"');
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(row);
    expect(row).toBeLessThan(back);
    expect(back).toBeLessThan(next);
  });

  it('makes Next the filled yellow button, as in the app’s own reader', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    expect(html).toContain('<button id="reader-next" class="reader-btn reader-next"');
    expect(html).toContain('.reader-next { background: #ffe066; border-color: #ffe066; color: #2f2a3f; }');
  });

  it('shows Whole page as a smaller link that keeps its name', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    expect(html).toContain('class="reader-link reader-whole"');
    expect(html).toContain('🔍 Whole page');
    // A link is small to look at, but a finger still gets 44 px.
    const rule = html.slice(html.indexOf('.reader-link {'), html.indexOf('.reader-link:hover'));
    expect(rule).toContain('min-height: 44px');
    expect(rule).toContain('font: 600 16px');
  });

  it('turns the page on a tap on a half of the picture, and never on a sound', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    // The tap rides on the swipe tracking: a finger that barely moved is a tap.
    expect(html).toContain('function tapAt(event)');
    expect(html).toContain('if (Math.abs(dx) <= 16 && Math.abs(dy) <= 16) tapAt(event);');
    // A swipe comes first and ends the handler, so it is never a tap too.
    expect(html).toContain("if (dx < 0) forward();\n      else backward();\n      return;");
    // A 🔊 button stops its own pointerdown, so its tap never reaches the stage.
    expect(html).not.toContain('reader-sound');
  });
});

describe('readerHtml: the content security policy names the script by hash', () => {
  /** The sha256 the browser will compute for the page's own script. */
  function hashOf(html) {
    const script = html.slice(html.indexOf('<script>') + '<script>'.length, html.lastIndexOf('</script>'));
    return `sha256-${createHash('sha256').update(Buffer.from(script, 'utf8')).digest('base64')}`;
  }

  it('allows that one script and no other inline script', () => {
    const html = readerHtml({ title: 'Wide', credit: 'MJ', pageFiles: PAGES, pageSize: PAGE_SIZE, stops: STOPS });
    // No 'unsafe-inline' any more: only the exact script the page wrote runs.
    expect(html).toContain(`content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src '${hashOf(html)}'"`);
    expect(html).not.toContain("script-src 'unsafe-inline'");
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
  });
});
