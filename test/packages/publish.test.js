/**
 * Unit tests for the publish package's pure helpers: folder names, file
 * names, publication.json and the reader page. Drawing pages as JPEGs needs
 * a browser canvas, so it is checked by hand in the app, not here
 * (docs/FORMAT.md §2a, plan B7).
 */
import { describe, it, expect } from 'vitest';
import { slugify, cleanCredit, publishTitle, pageFileName, pageFileNames, spriteFileName, zipEntryNames } from '../../src/packages/publish/names.js';
import { publicationJson, isoDate } from '../../src/packages/publish/publication.js';
import { readerHtml, escapeHtml, scriptJson } from '../../src/packages/publish/reader.js';

describe('slugify', () => {
  it('makes a lowercase folder name from a title', () => {
    expect(slugify('My Comic')).toBe('my-comic');
    expect(slugify('JJ & Mikey!')).toBe('jj-mikey');
    expect(slugify('  Spaces   and   gaps  ')).toBe('spaces-and-gaps');
  });

  it('never returns an empty name', () => {
    expect(slugify('!!!')).toBe('my-comic');
    expect(slugify('')).toBe('my-comic');
    expect(slugify(undefined)).toBe('my-comic');
    expect(slugify(null)).toBe('my-comic');
    expect(slugify('🎉🎉')).toBe('my-comic');
  });

  it('uses only a-z, 0-9 and single dashes', () => {
    const slug = slugify('Café déjà vu — 100% Awesome!!');
    expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(slug).toBe('caf-d-j-vu-100-awesome');
  });

  it('is at most 40 characters and never ends with a dash', () => {
    const long = slugify('A very long comic title that keeps going and going and going forever');
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith('-')).toBe(false);
    // A dash exactly at the cut must be trimmed, not left behind.
    expect(slugify('a'.repeat(39) + ' b')).toBe('a'.repeat(39));
    // 38 letters, a dash and one more letter fit in 40, so the word is kept.
    expect(slugify('a'.repeat(38) + ' bc')).toBe('a'.repeat(38) + '-b');
  });
});

describe('cleanCredit', () => {
  it('keeps letters, digits, spaces, dashes, underscores and dots', () => {
    expect(cleanCredit('MJ')).toBe('MJ');
    expect(cleanCredit('  MJ  ')).toBe('MJ');
    expect(cleanCredit('MJ-2_the.best')).toBe('MJ-2_the.best');
  });

  it('drops anything else', () => {
    expect(cleanCredit('MJ! <3')).toBe('MJ 3');
    expect(cleanCredit('<script>')).toBe('script');
    expect(cleanCredit('Zoë')).toBe('Zo');
  });

  it('is at most 30 characters and never blank-padded', () => {
    const credit = cleanCredit('a'.repeat(40));
    expect(credit.length).toBe(30);
    expect(cleanCredit('a'.repeat(28) + ' bc')).toBe('a'.repeat(28) + ' b');
    expect(cleanCredit('')).toBe('');
    expect(cleanCredit(undefined)).toBe('');
    expect(cleanCredit('!!!')).toBe('');
  });
});

describe('publishTitle', () => {
  it('trims the name and never returns an empty title', () => {
    expect(publishTitle('  My Comic  ')).toBe('My Comic');
    expect(publishTitle('')).toBe('My comic');
    expect(publishTitle('   ')).toBe('My comic');
    expect(publishTitle(undefined)).toBe('My comic');
    expect(publishTitle(null)).toBe('My comic');
  });

  it('keeps at most the 80 characters the gallery accepts', () => {
    expect(publishTitle('x'.repeat(120))).toBe('x'.repeat(80));
    expect(publishTitle(`  ${'y'.repeat(90)}  `)).toBe('y'.repeat(80));
    // Cutting at 80 must not leave a blank at the end.
    expect(publishTitle(`${'z'.repeat(79)} `)).toBe('z'.repeat(79));
  });
});

describe('zipEntryNames', () => {
  it('puts every entry inside one folder named after the slug', () => {
    expect(zipEntryNames('moon-rocket', pageFileNames(2))).toEqual([
      'moon-rocket/index.html',
      'moon-rocket/cover.jpg',
      'moon-rocket/publication.json',
      'moon-rocket/pages/page-01.jpg',
      'moon-rocket/pages/page-02.jpg',
    ]);
  });

  it('keeps the pages in reading order and copes with no pages', () => {
    const names = zipEntryNames('a-comic', pageFileNames(12));
    expect(names).toHaveLength(15);
    expect(names[names.length - 1]).toBe('a-comic/pages/page-12.jpg');
    expect(zipEntryNames('a-comic', [])).toEqual([
      'a-comic/index.html',
      'a-comic/cover.jpg',
      'a-comic/publication.json',
    ]);
  });

  it('falls back to a folder name when the slug is empty', () => {
    expect(zipEntryNames('', [])[0]).toBe('my-comic/index.html');
    expect(zipEntryNames(undefined, [])[1]).toBe('my-comic/cover.jpg');
  });
});

describe('pageFileName', () => {
  it('numbers pages with two digits', () => {
    expect(pageFileName(0, 12)).toBe('pages/page-01.jpg');
    expect(pageFileName(8, 12)).toBe('pages/page-09.jpg');
    expect(pageFileName(9, 12)).toBe('pages/page-10.jpg');
    expect(pageFileName(11, 12)).toBe('pages/page-12.jpg');
  });

  it('uses three digits once there are more than 99 pages', () => {
    expect(pageFileName(0, 100)).toBe('pages/page-001.jpg');
    expect(pageFileName(99, 100)).toBe('pages/page-100.jpg');
    expect(pageFileName(0, 60)).toBe('pages/page-01.jpg');
  });

  it('falls back to page 1 for a bad index', () => {
    expect(pageFileName(-1, 12)).toBe('pages/page-01.jpg');
    expect(pageFileName('nonsense', 12)).toBe('pages/page-01.jpg');
  });

  it('lists every page in reading order', () => {
    expect(pageFileNames(3)).toEqual(['pages/page-01.jpg', 'pages/page-02.jpg', 'pages/page-03.jpg']);
    expect(pageFileNames(0)).toEqual([]);
  });
});

describe('publicationJson', () => {
  it('writes the publication fields', () => {
    const text = publicationJson({
      title: 'JJ & Mikey',
      credit: 'MJ',
      pages: 12,
      date: new Date(2026, 11, 6),
    });
    expect(JSON.parse(text)).toEqual({
      format: 'comic-studio-publication',
      version: 1,
      title: 'JJ & Mikey',
      credit: 'MJ',
      pages: 12,
      published: '2026-12-06',
    });
  });

  it('keeps a title with quotes as data, not as broken JSON', () => {
    const text = publicationJson({ title: 'He said "hi"', credit: 'A.B', pages: 1, date: new Date(2026, 0, 2) });
    expect(JSON.parse(text).title).toBe('He said "hi"');
    expect(JSON.parse(text).published).toBe('2026-01-02');
  });

  it('writes dates with two-digit months and days', () => {
    expect(isoDate(new Date(2026, 2, 9))).toBe('2026-03-09');
    expect(isoDate(new Date('not a date'))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('never writes a negative page count', () => {
    expect(JSON.parse(publicationJson({ title: 'x', credit: '', pages: -3 })).pages).toBe(0);
  });

  it('writes the reader sound spots only when a word has a sound', () => {
    const spot = { page: 0, x: 0.25, y: 0.25, w: 0.2, h: 0.1, sound: 'boom' };
    const withSpot = publicationJson({ title: 'x', credit: '', pages: 1, date: new Date(2026, 0, 2), sounds: [spot] });
    expect(JSON.parse(withSpot).sounds).toEqual([spot]);
    // No spot: not one byte of sound in the file, so an old publication keeps its size.
    expect(publicationJson({ title: 'x', credit: '', pages: 1, sounds: [] })).not.toContain('sounds');
    expect(publicationJson({ title: 'x', credit: '', pages: 1 })).not.toContain('sounds');
  });
});

describe('readerHtml', () => {
  const pages = ['pages/page-01.jpg', 'pages/page-02.jpg', 'pages/page-03.jpg'];

  it('shows the title, the credit and the page count', () => {
    const html = readerHtml({ title: 'My Comic', credit: 'MJ', pageFiles: pages });
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<title>My Comic</title>');
    expect(html).toContain('by MJ');
    expect(html).toContain('Page 1 of 3');
    expect(html).toContain('⬅️ Back');
    expect(html).toContain('Next ➡️');
  });

  it('keeps the page list in the script', () => {
    const html = readerHtml({ title: 'My Comic', credit: 'MJ', pageFiles: pages });
    expect(html).toContain('"pages/page-01.jpg"');
    expect(html).toContain('"pages/page-03.jpg"');
  });

  it('has the strict content security policy', () => {
    const html = readerHtml({ title: 'x', credit: 'y', pageFiles: pages });
    // Any inline script is refused; the page's own script is named by its hash.
    expect(html).toMatch(/<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'sha256-[A-Za-z0-9+/=]+'">/);
    expect(html).not.toContain("script-src 'unsafe-inline'");
    // Nothing may be loaded from anywhere else: no external files or fonts.
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
    expect(html).not.toContain('type="module"');
  });

  it('escapes a title so a tag stays text', () => {
    const html = readerHtml({
      title: '<script>alert(1)</script>',
      credit: `MJ & "Co" 'x' <b>`,
      pageFiles: pages,
    });
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<b>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('MJ &amp; &quot;Co&quot; &#39;x&#39; &lt;b&gt;');
  });

  it('hides the by-line when there is no credit', () => {
    const html = readerHtml({ title: 'My Comic', credit: '', pageFiles: pages });
    expect(html).toContain('<h1 class="reader-title">My Comic</h1>');
    expect(html).not.toContain('<p class="reader-by">');
  });

  it('cannot be broken out of by a page name', () => {
    const html = readerHtml({ title: 'T', credit: 'C', pageFiles: ['</script><img src=x>'] });
    expect(html).not.toContain('</script><img');
    expect(html).toContain('\\u003c/script\\u003e');
  });

  it('works when the page list is empty or missing', () => {
    expect(readerHtml({ title: 'T', credit: 'C' })).toContain('Page 1 of 0');
    expect(readerHtml()).toContain('My comic');
  });

  it('says a page is missing when its picture will not load', () => {
    const html = readerHtml({ title: 'T', credit: 'C', pageFiles: pages });
    expect(html).toContain("counter.textContent = 'Page ' + (at + 1) + ' is missing'");
    expect(html).toContain("img.addEventListener('error'");
  });

  it('gives the page box a light background while a page loads', () => {
    const html = readerHtml({ title: 'T', credit: 'C', pageFiles: pages });
    expect(html).toContain('.reader-page[data-loading="true"]');
    expect(html).toContain("img.setAttribute('data-loading', 'true')");
    expect(html).toContain("img.removeAttribute('data-loading')");
  });

  it('offers the way back to the gallery only when served over http', () => {
    const html = readerHtml({ title: 'T', credit: 'C', pageFiles: pages });
    expect(html).toContain('<a id="reader-home" class="reader-home" href="../../gallery/" hidden>🏠 All comics</a>');
    // The link is revealed by the page's own script, from location.protocol:
    // under file:// it stays hidden, so nothing is ever fetched.
    expect(html).toContain("location.protocol.indexOf('http') === 0");
    expect(html).toContain('home.hidden = false');
  });
});

describe('escaping helpers', () => {
  it('escapes all five characters', () => {
    expect(escapeHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;');
    expect(escapeHtml(undefined)).toBe('');
  });

  it('makes JSON that cannot close a script tag', () => {
    expect(scriptJson(['</script>'])).toBe('["\\u003c/script\\u003e"]');
    expect(JSON.parse(scriptJson(['pages/page-01.jpg']))).toEqual(['pages/page-01.jpg']);
  });
});

// ---------------------------------------------------------------------------
// Sounds in the reader (next wave, piece 24; plan NEXT-WAVE-PLAN section 2.3)
// ---------------------------------------------------------------------------

/** The pages and stops the recorded reader page was made with. */
const SOUND_PAGES = ['pages/page-01.jpg', 'pages/page-02.jpg'];
const SOUND_PAGE_SIZE = { width: 1240, height: 1754 };
const SOUND_STOPS = [
  [{ x: 0, y: 0, w: 1, h: 0.2, kind: 'title' }, { x: 0, y: 0.2, w: 1, h: 0.8, kind: 'panel' }],
  [],
];
const SOUND_BASE = {
  title: 'Boom test',
  credit: 'MJ',
  pageFiles: SOUND_PAGES,
  pageSize: SOUND_PAGE_SIZE,
  stops: SOUND_STOPS,
};

/**
 * readerHtml's whole output, recorded from this code (design review 13). A
 * comic whose words have no sound must give exactly this, character for
 * character: not one byte of sound style, button or code may creep in.
 */
const READER_HTML_BEFORE_SOUNDS = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'sha256-g/GvVqjiG5pZhD8S+i291RZaFcw61+yAR3GAGPjVjyQ='">
  <title>Boom test</title>
  <style>
:root { color-scheme: dark; }
* { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
body {
  display: flex; flex-direction: column;
  background: #17151f; color: #f6f2ff;
  font: 18px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.reader-top { padding: 10px 16px 6px; text-align: center; }
.reader-title { margin: 0; font-size: 22px; line-height: 1.2; }
.reader-home {
  display: inline-block; margin: 0 0 6px; padding: 2px 6px;
  color: #cfc6e8; font-size: 16px; text-decoration: underline;
}
.reader-home[hidden] { display: none; }
.reader-home:hover, .reader-home:focus { color: #f6f2ff; }
.reader-by { margin: 2px 0 0; font-size: 16px; color: #cfc6e8; }
.reader-stage {
  flex: 1 1 auto; min-height: 0;
  display: flex; align-items: center; justify-content: center;
  padding: 6px 12px;
  /* A sideways drag on a picture belongs to the reader, not the browser;
     scrolling up and down and pinching still work as they should. */
  touch-action: pan-y pinch-zoom;
}
/* The box shows one stop at a time: the picture inside is drawn bigger than
   the box and the box hides the rest, so no stop is ever shrunk. */
.reader-crop {
  position: relative; overflow: hidden;
  border-radius: 8px; background: #ffffff;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
}
.reader-page {
  position: absolute; left: 0; top: 0; display: block;
  max-width: none; max-height: none;
  -webkit-user-drag: none; user-select: none;
}
/* While a page is on its way the box keeps its shape, in a light colour. */
.reader-page[data-loading="true"] { background: #e9e4f7; box-shadow: none; }
.reader-bar {
  display: grid; justify-items: center; gap: 8px;
  padding: 4px 16px 14px;
}
.reader-count { margin: 0; text-align: center; font-weight: 700; }
/* One row, as in the reader in the app: Back on the left, the way on at the
   right, and the counter above them (design review 13). */
.reader-turns {
  display: flex; align-items: stretch; gap: 12px;
  width: 100%; max-width: 420px;
}
.reader-btn {
  flex: 1 1 0; min-width: 0; min-height: 52px; padding: 12px 14px;
  font: 600 18px/1.1 system-ui, -apple-system, "Segoe UI", sans-serif;
  border: 3px solid #f6f2ff; border-radius: 14px;
  background: #2c2740; color: #f6f2ff; cursor: pointer;
}
.reader-btn:hover { background: #3d3658; }
.reader-btn:disabled { opacity: 0.45; cursor: default; }
/* The way on is the filled yellow button, the same look as the app's reader. */
.reader-next { background: #ffe066; border-color: #ffe066; color: #2f2a3f; }
.reader-next:hover { background: #ffd43b; }
/* Whole page and the sounds toggle: small links a finger can still tap. */
.reader-more {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center;
  gap: 0 18px;
}
.reader-link {
  min-height: 44px; padding: 10px 6px;
  font: 600 16px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  border: 0; background: none; color: #cfc6e8;
  text-decoration: underline; cursor: pointer;
}
.reader-link:hover, .reader-link:focus { color: #f6f2ff; }
.reader-link[hidden], .reader-whole[hidden] { display: none; }
@media (max-width: 380px) {
  .reader-title { font-size: 20px; }
  .reader-turns { gap: 8px; }
}
</style>
</head>
<body>
  <header class="reader-top">
      <a id="reader-home" class="reader-home" href="../../gallery/" hidden>🏠 All comics</a>
      <h1 class="reader-title">Boom test</h1>
      <p class="reader-by">by MJ</p>
  </header>
  <main id="reader-stage" class="reader-stage">
    <div id="reader-crop" class="reader-crop"><img id="reader-page" class="reader-page" alt="Page 1 of 2" src="pages/page-01.jpg"></div>
  </main>
  <nav class="reader-bar" aria-label="Turning the pages">
    <p id="reader-count" class="reader-count" aria-live="polite">Page 1 of 2</p>
    <div class="reader-turns">
      <button id="reader-back" class="reader-btn reader-back" type="button">⬅️ Back</button>
      <button id="reader-next" class="reader-btn reader-next" type="button">Next ➡️</button>
    </div>
    <div class="reader-more">
      <button id="reader-whole" class="reader-link reader-whole" type="button" hidden>🔍 Whole page</button>
    </div>
  </nav>
  <script>
(function () {
  var pages = ["pages/page-01.jpg","pages/page-02.jpg"];
  var stops = [[{"x":0,"y":0,"w":1,"h":0.2,"kind":"title"},{"x":0,"y":0.2,"w":1,"h":0.8,"kind":"panel"}],[]];
  var pageSize = {"width":1240,"height":1754};
  var total = pages.length;
  var at = 0;        // which page
  var vi = 0;        // which stop of that page
  var whole = false; // showing the whole page while the phone is upright
  var shown = -1;    // the page whose picture is in the box
  var img = document.getElementById('reader-page');
  var crop = document.getElementById('reader-crop');
  var stage = document.getElementById('reader-stage');
  var counter = document.getElementById('reader-count');
  var back = document.getElementById('reader-back');
  var next = document.getElementById('reader-next');
  var wholeBtn = document.getElementById('reader-whole');
  var home = document.getElementById('reader-home');
  var narrow = window.matchMedia('(orientation: portrait) and (max-width: 600px)');

  // Upright on a narrow screen: one stop at a time (plan v2 section 7).
  function panelMode() { return narrow.matches; }

  function listOf(index) {
    var list = stops && stops[index];
    return list && list.length ? list : [];
  }

  function pageAspect() {
    if (pageSize && pageSize.width > 0 && pageSize.height > 0) return pageSize.width / pageSize.height;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) return img.naturalWidth / img.naturalHeight;
    return 0.7079; // a Tall page, until the picture says otherwise
  }

  // Size the box to the stop and the picture to the page, so the stop fills
  // the box exactly; every number the stops carry is a fraction of the page.
  function fit(rect) {
    var style = window.getComputedStyle(stage);
    var padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    var padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
    var availW = Math.max(stage.clientWidth - padX, 1);
    var availH = Math.max(stage.clientHeight - padY, 1);
    var boxAspect = pageAspect() * (rect.w / rect.h);
    var w = availW;
    var h = w / boxAspect;
    if (h > availH) { h = availH; w = h * boxAspect; }
    w = Math.round(w);
    h = Math.round(h);
    crop.style.width = w + 'px';
    crop.style.height = h + 'px';
    var pageWidth = w / rect.w;
    img.style.width = pageWidth + 'px';
    img.style.height = 'auto';
    img.style.left = (-rect.x * pageWidth) + 'px';
    img.style.top = (-rect.y * (h / rect.h)) + 'px';
  }

  function label(rect, list, showWhole) {
    var page = 'Page ' + (at + 1);
    if (showWhole) return panelMode() && list.length ? page + ' · whole page' : page + ' of ' + total;
    if (rect.kind === 'title') return page + ' · the title';
    if (rect.kind === 'story') return page + ' · the words';
    if (rect.kind === 'whole') return page + ' · whole page';
    var count = 0;
    var index = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].kind !== 'panel') continue;
      count++;
      if (i <= vi) index++;
    }
    if (!count) return page + ' of ' + total;
    return page + ' · picture ' + Math.max(index, 1) + ' of ' + count;
  }

  function canBack() {
    if (whole) return true;
    if (at > 0) return true;
    return panelMode() && vi > 0;
  }

  function canNext() {
    if (total < 1) return false;
    if (whole || !panelMode()) return at < total - 1;
    var list = listOf(at);
    if (vi < list.length - 1) return true;
    return at < total - 1;
  }

  function render() {
    if (total < 1) return;
    var list = panelMode() ? listOf(at) : [];
    var showWhole = !panelMode() || whole || list.length === 0;
    var rect = { x: 0, y: 0, w: 1, h: 1, kind: 'whole' };
    if (!showWhole) {
      if (vi < 0) vi = 0;
      if (vi > list.length - 1) vi = list.length - 1;
      rect = list[vi];
    }
    fit(rect);
    // A light box while the picture is on its way, so the page never jumps.
    if (shown !== at) {
      shown = at;
      img.setAttribute('data-loading', 'true');
      img.src = pages[at];
    }
    img.alt = 'Page ' + (at + 1) + ' of ' + total;
    counter.textContent = label(rect, list, showWhole);
    back.disabled = !canBack();
    next.disabled = !canNext();
    if (wholeBtn) {
      wholeBtn.hidden = !(panelMode() && list.length > 0);
      wholeBtn.textContent = whole ? '🔍 Back to pictures' : '🔍 Whole page';
    }
  }

  function forward() {
    var list = panelMode() ? listOf(at) : [];
    if (!panelMode() || list.length === 0) {
      if (at < total - 1) { at++; vi = 0; whole = false; render(); }
      return;
    }
    if (whole) {
      whole = false;
      if (at < total - 1) { at++; vi = 0; }
      render();
      return;
    }
    if (vi < list.length - 1) { vi++; render(); return; }
    if (at < total - 1) { at++; vi = 0; render(); }
  }

  function backward() {
    if (whole) { whole = false; render(); return; }
    if (!panelMode()) {
      if (at > 0) { at--; render(); }
      return;
    }
    if (vi > 0) { vi--; render(); return; }
    if (at > 0) {
      var before = listOf(at - 1);
      at--;
      vi = before.length ? before.length - 1 : 0;
      whole = false;
      render();
    }
  }

  img.addEventListener('load', function () {
    img.removeAttribute('data-loading');
    render();
  });

  // A page file that is not there says so instead of showing a broken picture.
  img.addEventListener('error', function () {
    img.removeAttribute('data-loading');
    counter.textContent = 'Page ' + (at + 1) + ' is missing';
  });

  back.addEventListener('click', backward);
  next.addEventListener('click', forward);
  if (wholeBtn) {
    wholeBtn.addEventListener('click', function () {
      whole = !whole;
      render();
    });
  }

  document.addEventListener('keydown', function (event) {
    var key = event.key;
    if (key === 'ArrowLeft' || key === 'PageUp') {
      event.preventDefault();
      backward();
    } else if (key === 'ArrowRight' || key === 'PageDown') {
      event.preventDefault();
      forward();
    }
  });

  // One finger, sideways: pointer events, so a mouse drag turns the page too.
  // Up-and-down drags are left to the browser (the stage says so in its CSS).
  var swipe = null;

  // A tap on the picture turns the page the way it was tapped: the right half
  // on, the left half back, as on a phone in a comic app (design review 13).
  // Only a tap inside the picture's own box counts: the dark band above and
  // below it is the stage, and a thumb resting there must turn nothing
  // (review fix 5). A tap outside the picture is nobody's; a tap on a 🔊 button
  // never reaches here, because the button stops its own pointerdown (see the
  // sounds' code), so no swipe is started and the tap stays the sound's.
  function tapAt(event) {
    var box = crop.getBoundingClientRect();
    if (!box.width || !box.height) return;
    if (event.clientX < box.left || event.clientX > box.left + box.width) return;
    if (event.clientY < box.top || event.clientY > box.top + box.height) return;
    if (event.clientX < box.left + box.width / 2) {
      if (canBack()) backward();
    } else if (canNext()) {
      forward();
    }
  }

  stage.addEventListener('pointerdown', function (event) {
    if (event.button > 0) return;
    swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  stage.addEventListener('pointerup', function (event) {
    if (!swipe || event.pointerId !== swipe.id) return;
    var dx = event.clientX - swipe.x;
    var dy = event.clientY - swipe.y;
    swipe = null;
    // A sideways flick turns the page; a small or mostly vertical drag does not.
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) forward();
      else backward();
      return;
    }
    // A finger that stayed put is a tap, never also half of a swipe.
    if (Math.abs(dx) <= 16 && Math.abs(dy) <= 16) tapAt(event);
  });
  // A finger taken away, or turned into a scroll, is not a swipe.
  stage.addEventListener('pointercancel', function () { swipe = null; });
  stage.addEventListener('pointerleave', function () { swipe = null; });

  // Turning the phone about, or a window that changes size, keeps the place:
  // the page and the stop are kept and only the boxes are worked out again.
  window.addEventListener('resize', render);
  window.addEventListener('orientationchange', render);
  if (narrow.addEventListener) narrow.addEventListener('change', render);
  else if (narrow.addListener) narrow.addListener(render);

  render();

  // Served from the site (http or https): offer the way back to the gallery.
  // Opened from a file on the computer there is no gallery, so the link stays
  // hidden and nothing is ever fetched.
  if (home && location.protocol.indexOf('http') === 0) home.hidden = false;
})();
</script>
</body>
</html>
`;

const BOOM_SPOT = { page: 0, x: 0.1, y: 0.2, w: 0.3, h: 0.15, sound: 'boom' };
const ZAP_SPOT = { page: 1, x: 0.5, y: 0.6, w: 0.2, h: 0.1, sound: 'zap' };

describe('readerHtml: sound spots', () => {
  it('gives the old page, byte for byte, when no word has a sound', () => {
    expect(readerHtml(SOUND_BASE)).toBe(READER_HTML_BEFORE_SOUNDS);
    expect(readerHtml({ ...SOUND_BASE, sounds: [] })).toBe(READER_HTML_BEFORE_SOUNDS);
    // Not one byte of sound code, style or button.
    expect(readerHtml(SOUND_BASE)).not.toContain('csPlaySound');
    expect(readerHtml(SOUND_BASE)).not.toContain('reader-sound');
    expect(readerHtml(SOUND_BASE)).not.toContain('Sounds off');
  });

  it('inlines the synth once and puts one button over each spot', () => {
    const html = readerHtml({ ...SOUND_BASE, sounds: [BOOM_SPOT, ZAP_SPOT] });
    // One button per spot, and the recipes inlined exactly once.
    expect((html.match(/class="reader-sound"/g) || []).length).toBe(2);
    expect((html.match(/window\.csPlaySound=function/g) || []).length).toBe(1);
    // Each button is centred on its spot and as big as it, as fractions.
    expect(html).toContain('left:25%;top:27.5%;width:30%;height:15%');
    expect(html).toContain('left:60%;top:65%;width:20%;height:10%');
    // A small word still gets a button a finger can hit.
    expect(html).toContain('min-height: 44px');
    expect(html).toContain('min-width: 44px');
    // The spots travel inside the script as escaped JSON.
    expect(html).toContain(scriptJson([BOOM_SPOT, ZAP_SPOT]));
    // The toggle is in the bar and every button says what it does.
    expect(html).toContain('🔇 Sounds off');
    expect(html).toContain('aria-label="Play the sound: boom"');
    expect(html).toContain('aria-label="Play the sound: zap"');
    // Still nothing from the network, and still the same lock.
    expect(html).not.toContain('http://');
    expect(html).not.toContain('https://');
    expect(html).toMatch(
      /content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'sha256-[A-Za-z0-9+/=]+'"/,
    );
    expect(html).not.toContain("script-src 'unsafe-inline'");
  });

  it('drops a spot it cannot trust and one for a page that is not there', () => {
    const html = readerHtml({
      ...SOUND_BASE,
      sounds: [
        BOOM_SPOT,
        { ...ZAP_SPOT, sound: 'klaxon' },
        { ...ZAP_SPOT, page: 9 },
        { ...ZAP_SPOT, x: 2 },
        { ...ZAP_SPOT, page: 0.5 },
      ],
    });
    expect((html.match(/class="reader-sound"/g) || []).length).toBe(1);
    expect(html).toContain('aria-label="Play the sound: boom"');
    expect(html).not.toContain('klaxon');
  });
});

// ---------------------------------------------------------------------------
// Flipbooks in a publication (flipbook plan piece P9)
// ---------------------------------------------------------------------------

/** One book as publication.json carries it: where, and what to play. */
const FLIP_BOOK = {
  page: 0,
  x: 100,
  y: 200,
  w: 400,
  h: 300,
  book: {
    fps: 6,
    loop: false,
    pingpong: false,
    frames: [{ hold: 1, strokes: [{ color: '#000000', width: 4, points: [0, 0, 100, 100] }] }],
    actors: [],
  },
};
const FLIP_SPRITES = { 'actor_1:art': 'flip/s001.png' };

describe('publicationJson: flipbooks', () => {
  const base = { title: 'Bouncy', credit: 'MJ', pages: 1, date: new Date(2026, 11, 6) };

  it('writes the books and the sprite names, and stays version 1', () => {
    const doc = JSON.parse(publicationJson({ ...base, flipbooks: [FLIP_BOOK], flipSprites: FLIP_SPRITES }));
    expect(doc.version).toBe(1);
    expect(doc.format).toBe('comic-studio-publication');
    expect(doc.flipbooks).toEqual([FLIP_BOOK]);
    expect(doc.flipSprites).toEqual(FLIP_SPRITES);
  });

  it('writes not one byte of flip data when the comic has no flipbook', () => {
    const plain = publicationJson(base);
    expect(plain).toBe(publicationJson({ ...base, flipbooks: [], flipSprites: {} }));
    expect(plain).not.toContain('flip');
    // The same document the file had before flipbooks existed.
    expect(plain).toBe(`${JSON.stringify({
      format: 'comic-studio-publication',
      version: 1,
      title: 'Bouncy',
      credit: 'MJ',
      pages: 1,
      published: '2026-12-06',
    }, null, 2)}\n`);
  });

  it('carries the flip data next to the page size and the sounds', () => {
    const spot = { page: 0, x: 0.25, y: 0.25, w: 0.2, h: 0.1, sound: 'boom' };
    const doc = JSON.parse(publicationJson({
      ...base,
      pageSize: { width: 1240, height: 1754 },
      stops: [[{ x: 0, y: 0, w: 1, h: 0.2, kind: 'title' }]],
      sounds: [spot],
      flipbooks: [FLIP_BOOK],
      flipSprites: FLIP_SPRITES,
    }));
    expect(doc.sounds).toEqual([spot]);
    expect(doc.stops).toHaveLength(1);
    expect(doc.flipbooks).toEqual([FLIP_BOOK]);
    expect(doc.flipSprites).toEqual(FLIP_SPRITES);
  });

  it('leaves out an empty sprite map rather than write a dead key', () => {
    const doc = JSON.parse(publicationJson({ ...base, flipbooks: [FLIP_BOOK], flipSprites: {} }));
    expect(doc.flipbooks).toEqual([FLIP_BOOK]);
    expect(doc.flipSprites).toBeUndefined();
    expect(publicationJson({ ...base, flipbooks: [FLIP_BOOK] })).not.toContain('flipSprites');
  });

  it('never writes sprites without a book to play them', () => {
    expect(publicationJson({ ...base, flipSprites: FLIP_SPRITES })).not.toContain('flip');
  });

  it('refuses a sprite name that is not text', () => {
    const doc = JSON.parse(publicationJson({
      ...base,
      flipbooks: [FLIP_BOOK],
      flipSprites: { 'a:art': 'flip/s001.png', 'b:art': 42, 'c:art': '' },
    }));
    expect(doc.flipSprites).toEqual({ 'a:art': 'flip/s001.png' });
  });
});

describe('spriteFileName', () => {
  it('numbers the sprite files with three digits, inside a flip folder', () => {
    expect(spriteFileName(1)).toBe('flip/s001.png');
    expect(spriteFileName(42)).toBe('flip/s042.png');
    expect(spriteFileName(999)).toBe('flip/s999.png');
    expect(spriteFileName(0)).toBe('flip/s001.png');
    expect(spriteFileName('x')).toBe('flip/s001.png');
  });
});

describe('zipEntryNames: sprite pictures', () => {
  it('puts the sprites last, inside the comic folder', () => {
    const names = zipEntryNames('bouncy', pageFileNames(2), ['flip/s001.png', 'flip/s002.png']);
    expect(names).toEqual([
      'bouncy/index.html',
      'bouncy/cover.jpg',
      'bouncy/publication.json',
      'bouncy/pages/page-01.jpg',
      'bouncy/pages/page-02.jpg',
      'bouncy/flip/s001.png',
      'bouncy/flip/s002.png',
    ]);
  });

  it('is exactly the old list when a comic has no flipbook', () => {
    expect(zipEntryNames('bouncy', pageFileNames(2), []))
      .toEqual(zipEntryNames('bouncy', pageFileNames(2)));
    expect(zipEntryNames('bouncy', pageFileNames(2), undefined))
      .toEqual(zipEntryNames('bouncy', pageFileNames(2)));
  });
});
