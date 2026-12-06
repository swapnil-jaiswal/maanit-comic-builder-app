/**
 * The reader page of a publication zip (plan B7): one self-contained
 * `index.html` with inline styles and one inline script. It opens from a
 * `file://` URL and from GitHub Pages, in Firefox 115 and Chromium 112, and
 * loads nothing but its own page pictures (no fonts, no network, no modules).
 *
 * Since page shapes v3 it also reads the phone (plan v2 section 7). Held
 * upright on a narrow screen it shows one *stop* at a time — a crop box the
 * size of the title bar, one picture or the narration block — instead of a
 * Wide page shrunk to the width of a hand; a sideways swipe, the arrow keys or
 * the Next button move on, Back crosses into the page before, and the
 * 🔍 Whole page button shows everything. Turned sideways, or on a bigger
 * screen, the whole page is shown as it always was.
 *
 * Everything a child typed is HTML-escaped, and the page list and the reading
 * stops inside the script are escaped so a name can never close the script tag.
 */

/** Kept short: an old laptop draws this page.
 * @param {string} text
 * @returns {string}
 */
export function escapeHtml(text) {
  return String(text === undefined || text === null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * A JSON value that is safe to paste inside an inline <script>.
 * @param {unknown} value
 * @returns {string}
 */
export function scriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** The kinds of stop a publication may carry (plan v2 section 7). */
const STOP_KINDS = ['title', 'panel', 'story', 'whole'];

/** The most stops one page may have; a broken file cannot flood the reader. */
const MAX_STOPS = 16;

const STYLE = `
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
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center;
  gap: 10px; padding: 10px 16px 16px;
}
.reader-btn {
  font: 600 18px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
  min-height: 52px; min-width: 150px; padding: 12px 18px;
  border: 3px solid #f6f2ff; border-radius: 14px;
  background: #2c2740; color: #f6f2ff; cursor: pointer;
}
.reader-btn:hover { background: #3d3658; }
.reader-btn:disabled { opacity: 0.45; cursor: default; }
.reader-whole[hidden] { display: none; }
.reader-whole { min-width: 0; }
.reader-count { margin: 0; min-width: 130px; text-align: center; font-weight: 700; }
@media (max-width: 380px) {
  .reader-btn { min-width: 120px; font-size: 18px; }
  .reader-title { font-size: 20px; }
}
`;

/** The reader's own script, with its page list and reading stops filled in. */
const SCRIPT = `
(function () {
  var pages = __PAGES__;
  var stops = __STOPS__;
  var pageSize = __PAGE_SIZE__;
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
    }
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
`;

/**
 * A page size the reader can measure with, or null when the publication does
 * not say (an old publication, before page shapes).
 * @param {{ width?: unknown, height?: unknown } | undefined} pageSize
 * @returns {{ width: number, height: number } | null}
 */
function usablePageSize(pageSize) {
  if (!pageSize || typeof pageSize !== 'object') return null;
  const width = Number(pageSize.width);
  const height = Number(pageSize.height);
  if (!(width > 0) || !(height > 0)) return null;
  return { width, height };
}

/**
 * One stop as the reader may use it, or null when it cannot be read: every
 * number finite and inside the page, a positive width and height, a known kind.
 * @param {unknown} stop
 * @returns {{x: number, y: number, w: number, h: number, kind: string} | null}
 */
function cleanStop(stop) {
  if (!stop || typeof stop !== 'object') return null;
  const kind = STOP_KINDS.indexOf(stop.kind) >= 0 ? stop.kind : null;
  if (!kind) return null;
  const numbers = ['x', 'y', 'w', 'h'].map((key) => Number(stop[key]));
  if (numbers.some((value) => !Number.isFinite(value))) return null;
  const clamp = (value) => Math.min(Math.max(value, 0), 1);
  const x = clamp(numbers[0]);
  const y = clamp(numbers[1]);
  const w = Math.min(clamp(numbers[2]), 1 - x);
  const h = Math.min(clamp(numbers[3]), 1 - y);
  if (!(w > 0) || !(h > 0)) return null;
  return { x, y, w, h, kind };
}

/**
 * One list of stops per page. A publication without stops, or a page whose
 * stops cannot be read, gets an empty list, which reads as whole pages.
 * @param {unknown} stops
 * @param {number} count  how many pages the publication has
 * @returns {{x: number, y: number, w: number, h: number, kind: string}[][]}
 */
function cleanStops(stops, count) {
  const source = Array.isArray(stops) ? stops : [];
  const lists = [];
  for (let page = 0; page < count; page++) {
    const list = Array.isArray(source[page]) ? source[page] : [];
    const cleaned = [];
    for (const stop of list) {
      const clean = cleanStop(stop);
      if (clean) cleaned.push(clean);
      if (cleaned.length >= MAX_STOPS) break;
    }
    lists.push(cleaned);
  }
  return lists;
}

/**
 * The text of the publication's index.html.
 * @param {{ title?: string, credit?: string, pageFiles?: string[],
 *   pageSize?: { width: number, height: number },
 *   stops?: unknown[][] }} info
 * @returns {string}
 */
export function readerHtml({ title, credit, pageFiles, pageSize, stops } = {}) {
  const safeTitle = escapeHtml(title).trim() || 'My comic';
  const safeCredit = escapeHtml(credit).trim();
  const files = (Array.isArray(pageFiles) ? pageFiles : []).filter((file) => typeof file === 'string');
  const size = usablePageSize(pageSize);
  const lists = cleanStops(stops, files.length);
  const by = safeCredit ? `\n      <p class="reader-by">by ${safeCredit}</p>` : '';
  const first = files.length ? ` src="${escapeHtml(files[0])}"` : '';
  // Function replacements, so "$" in a name is never read as a pattern.
  const script = SCRIPT
    .replace('__PAGES__', () => scriptJson(files))
    .replace('__STOPS__', () => scriptJson(lists))
    .replace('__PAGE_SIZE__', () => scriptJson(size));

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
  <title>${safeTitle}</title>
  <style>${STYLE}</style>
</head>
<body>
  <header class="reader-top">
      <a id="reader-home" class="reader-home" href="../../gallery/" hidden>🏠 All comics</a>
      <h1 class="reader-title">${safeTitle}</h1>${by}
  </header>
  <main id="reader-stage" class="reader-stage">
    <div id="reader-crop" class="reader-crop"><img id="reader-page" class="reader-page" alt="Page 1 of ${files.length}"${first}></div>
  </main>
  <nav class="reader-bar" aria-label="Turning the pages">
    <button id="reader-back" class="reader-btn" type="button">⬅️ Back</button>
    <p id="reader-count" class="reader-count" aria-live="polite">Page 1 of ${files.length}</p>
    <button id="reader-next" class="reader-btn" type="button">Next ➡️</button>
    <button id="reader-whole" class="reader-btn reader-whole" type="button" hidden>🔍 Whole page</button>
  </nav>
  <script>${script}</script>
</body>
</html>
`;
}
