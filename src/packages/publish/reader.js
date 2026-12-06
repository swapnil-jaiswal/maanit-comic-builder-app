/**
 * The reader page of a publication zip (plan B7): one self-contained
 * `index.html` with inline styles and one inline script. It opens from a
 * `file://` URL and from GitHub Pages, in Firefox 115 and Chromium 112, and
 * loads nothing but its own page pictures (no fonts, no network, no modules).
 *
 * Everything a child typed is HTML-escaped, and the page list inside the
 * script is escaped so a name can never close the script tag.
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
}
.reader-page {
  max-width: 100%; max-height: 100%;
  width: auto; height: auto;
  border-radius: 8px; background: #ffffff;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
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
.reader-count { margin: 0; min-width: 130px; text-align: center; font-weight: 700; }
@media (max-width: 380px) {
  .reader-btn { min-width: 120px; font-size: 18px; }
  .reader-title { font-size: 20px; }
}
`;

/** The reader's own script, with its page list filled in. */
const SCRIPT = `
(function () {
  var pages = PAGES;
  var total = pages.length;
  var at = 0;
  var img = document.getElementById('reader-page');
  var counter = document.getElementById('reader-count');
  var back = document.getElementById('reader-back');
  var next = document.getElementById('reader-next');
  var home = document.getElementById('reader-home');

  function show(wanted) {
    if (total < 1) return;
    if (wanted < 0) wanted = 0;
    if (wanted > total - 1) wanted = total - 1;
    at = wanted;
    // A light box while the picture is on its way, so the page never jumps.
    img.setAttribute('data-loading', 'true');
    img.src = pages[at];
    img.alt = 'Page ' + (at + 1) + ' of ' + total;
    counter.textContent = 'Page ' + (at + 1) + ' of ' + total;
    back.disabled = at === 0;
    next.disabled = at === total - 1;
  }

  img.addEventListener('load', function () {
    img.removeAttribute('data-loading');
    counter.textContent = 'Page ' + (at + 1) + ' of ' + total;
  });

  // A page file that is not there says so instead of showing a broken picture.
  img.addEventListener('error', function () {
    img.removeAttribute('data-loading');
    counter.textContent = 'Page ' + (at + 1) + ' is missing';
  });

  back.addEventListener('click', function () { show(at - 1); });
  next.addEventListener('click', function () { show(at + 1); });

  document.addEventListener('keydown', function (event) {
    var key = event.key;
    if (key === 'ArrowLeft' || key === 'PageUp') {
      event.preventDefault();
      show(at - 1);
    } else if (key === 'ArrowRight' || key === 'PageDown') {
      event.preventDefault();
      show(at + 1);
    }
  });

  var startX = 0;
  var startY = 0;
  var tracking = false;
  document.addEventListener('touchstart', function (event) {
    if (event.touches.length !== 1) { tracking = false; return; }
    tracking = true;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
  }, { passive: true });
  document.addEventListener('touchend', function (event) {
    if (!tracking) return;
    tracking = false;
    var touch = event.changedTouches[0];
    if (!touch) return;
    var dx = touch.clientX - startX;
    var dy = touch.clientY - startY;
    // A sideways swipe turns the page; a small or mostly vertical drag does not.
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) show(dx > 0 ? at - 1 : at + 1);
  }, { passive: true });

  show(0);

  // Served from the site (http or https): offer the way back to the gallery.
  // Opened from a file on the computer there is no gallery, so the link stays
  // hidden and nothing is ever fetched.
  if (home && location.protocol.indexOf('http') === 0) home.hidden = false;
})();
`;

/**
 * The text of the publication's index.html.
 * @param {{ title?: string, credit?: string, pageFiles?: string[] }} info
 * @returns {string}
 */
export function readerHtml({ title, credit, pageFiles } = {}) {
  const safeTitle = escapeHtml(title).trim() || 'My comic';
  const safeCredit = escapeHtml(credit).trim();
  const files = (Array.isArray(pageFiles) ? pageFiles : []).filter((file) => typeof file === 'string');
  const by = safeCredit ? `\n      <p class="reader-by">by ${safeCredit}</p>` : '';
  const first = files.length ? ` src="${escapeHtml(files[0])}"` : '';
  // A function replacement, so "$" in a file name is never read as a pattern.
  const script = SCRIPT.replace('PAGES', () => scriptJson(files));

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
  <main class="reader-stage">
    <img id="reader-page" class="reader-page" alt="Page 1 of ${files.length}"${first}>
  </main>
  <nav class="reader-bar" aria-label="Turning the pages">
    <button id="reader-back" class="reader-btn" type="button">⬅️ Back</button>
    <p id="reader-count" class="reader-count" aria-live="polite">Page 1 of ${files.length}</p>
    <button id="reader-next" class="reader-btn" type="button">Next ➡️</button>
  </nav>
  <script>${script}</script>
</body>
</html>
`;
}
