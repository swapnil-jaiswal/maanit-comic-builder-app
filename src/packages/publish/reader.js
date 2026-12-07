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
 * Since design review 13 the bar is one row like the reader in the app: the
 * counter above, Back on the left and the filled yellow Next on the right, and
 * 🔍 Whole page a smaller link below. A tap on the right half of the picture
 * goes on and the left half back, on the same pointerdown tracking as the
 * swipe, so one finger is never counted twice (a tap that lands on a 🔊 button
 * is the sound's own).
 *
 * Everything a child typed is HTML-escaped, and the page list and the reading
 * stops inside the script are escaped so a name can never close the script tag.
 *
 * Since the sounds wave (piece 24, plan section 2.3) a page whose words have
 * sounds carries one 🔊 button over each of them, and a "🔇 Sounds off" toggle
 * in the bar. The recipes are inlined as SYNTH_SOURCE and nothing is made or
 * played until a button is tapped: a browser makes an AudioContext no other
 * way. A comic whose words have no sound gives exactly the page it gave before.
 */
import { cleanSpots } from './soundSpots.js';
import { SYNTH_SOURCE } from '../sounds/synth.js';
import { PAINT_SOURCE } from '../flipbook/paintEs5.js';
import { cleanFlipBooks, cleanFlipSprites, flipScriptData, missingSprites } from './flipData.js';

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
`;

/**
 * The sounds' own part of the stylesheet: the layer of 🔊 buttons and the
 * buttons themselves. Only a reader with at least one sound gets it, so the
 * page of a comic without sounds is unchanged, byte for byte.
 *
 * The layer is the same size and in the same place as the page picture, so a
 * button placed by a fraction of the page lands on its word, whole page or one
 * reading stop (a phone shows a stop by moving the picture, not by cropping it).
 */
const SOUND_STYLE = `
.reader-sounds { position: absolute; left: 0; top: 0; pointer-events: none; }
.reader-sound {
  position: absolute; transform: translate(-50%, -50%);
  min-width: 44px; min-height: 44px; padding: 0;
  display: flex; align-items: center; justify-content: center;
  font: 22px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #17151f; background: rgba(255, 255, 255, 0.78);
  border: 3px solid #17151f; border-radius: 16px;
  cursor: pointer; pointer-events: auto;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.25);
}
.reader-sound:hover, .reader-sound:focus { background: #ffe066; }
.reader-sound[hidden] { display: none; }
/* Sounds off: the button keeps its place on the word and stops looking as if
   it would speak. It stays a button a child can tap (a tap simply does
   nothing), and the toggle in the bar says how to bring the sounds back. */
.reader-sound-off {
  color: #6f6a80; background: rgba(233, 228, 247, 0.55);
  border-color: #6f6a80; border-style: dashed;
  box-shadow: none; opacity: 0.55; cursor: default;
}
.reader-sound-off:hover, .reader-sound-off:focus {
  background: rgba(233, 228, 247, 0.55);
}
`;

/** The reader's own script, with its page list and reading stops filled in.
 *
 * Its last line is SOUND_PLACEHOLDER: the exact place the sounds' part is
 * pasted when a word has a sound (see withSounds). A marker rather than a
 * guess at how the function ends, so a change to the lines above it can never
 * paste nothing and leave 🔊 buttons that do nothing.
 */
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
/*__SOUND_CODE__*/
/*__FLIP_CODE__*/
})();
`;

/**
 * The sounds' part of the reader's script, added just before the closing brace
 * of the reader's own function (so it can use `at`, `img`, `render` and
 * `pageAspect`), and only when a word has a sound.
 *
 * The buttons are already in the page: this sizes and moves their layer with
 * the picture, shows only the ones on the page being read, and makes the
 * AudioContext on the first tap. Nothing is made at load, on a page turn or on
 * a swipe, so nothing plays and an old laptop keeps its memory.
 */
const SOUND_SCRIPT = `
  // Sounds (next wave, pieces 7 and 24). One 🔊 is already in the page for
  // every spot; this keeps them on their words and plays one on a tap.
  var sounds = __SOUNDS__;
  var soundButtons = document.querySelectorAll('.reader-sound');
  var soundLayer = document.getElementById('reader-sounds');
  var muteButton = document.getElementById('reader-mute');
  var muted = false;
  var audio = null;

  function playSpot(spot) {
    if (!spot || muted) return;
    if (!audio) {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      audio = new Ctx();
    }
    if (audio.state === 'suspended' && audio.resume) audio.resume();
    if (typeof window.csPlaySound === 'function') window.csPlaySound(audio, spot.sound, { volume: 0.6 });
  }

  // The layer takes the picture's size and place, so a fraction of the page is
  // a fraction of the picture in every reading stop.
  function placeSounds() {
    if (!soundLayer) return;
    var width = parseFloat(img.style.width);
    if (width > 0) {
      soundLayer.style.width = width + 'px';
      soundLayer.style.height = (width / pageAspect()) + 'px';
      soundLayer.style.left = img.style.left;
      soundLayer.style.top = img.style.top;
    }
    for (var i = 0; i < soundButtons.length; i++) {
      var spot = sounds[i];
      soundButtons[i].hidden = !(spot && spot.page === at);
      // A muted reader looks muted (review finding 2): a greyed button, and a
      // screen reader is told it is off. Tapping it still does nothing; the
      // toggle in the bar says how to bring the sounds back.
      if (muted) {
        soundButtons[i].setAttribute('aria-disabled', 'true');
        soundButtons[i].classList.add('reader-sound-off');
      } else {
        soundButtons[i].removeAttribute('aria-disabled');
        soundButtons[i].classList.remove('reader-sound-off');
      }
    }
    if (muteButton) muteButton.textContent = muted ? '🔊 Sounds on' : '🔇 Sounds off';
  }

  function wire(i) {
    var button = soundButtons[i];
    button.addEventListener('click', function () { playSpot(sounds[i]); });
    button.addEventListener('pointerdown', function (event) { event.stopPropagation(); });
  }
  for (var i = 0; i < soundButtons.length; i++) wire(i);

  if (muteButton) {
    muteButton.addEventListener('click', function () {
      muted = !muted;
      placeSounds();
    });
  }

  // Every page turn and every resize ends in render(), so the buttons follow
  // it. resize and orientationchange run after the reader's own handlers.
  var drawPage = render;
  render = function () {
    drawPage();
    placeSounds();
  };
  window.addEventListener('resize', placeSounds);
  window.addEventListener('orientationchange', placeSounds);
  placeSounds();
`;

/**
 * The flipbooks' own part of the stylesheet: one layer the size of the page
 * picture, a canvas over each flipbook's box and one big ▶ Play button. Only a
 * comic with a flipbook gets it, so the page of every other comic is unchanged,
 * byte for byte.
 */
const FLIP_STYLE = `
.reader-flips { position: absolute; left: 0; top: 0; pointer-events: none; }
.reader-flip { position: absolute; display: block; }
.reader-flip-play {
  position: absolute; transform: translate(-50%, -50%);
  min-width: 56px; min-height: 56px; padding: 0 16px;
  display: flex; align-items: center; justify-content: center;
  font: 700 18px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #17151f; border-radius: 999px;
  cursor: pointer; pointer-events: auto;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
}
.reader-flip-play:hover, .reader-flip-play:focus { background: #ffd43b; }
.reader-flip-play[hidden] { display: none; }
`;

/**
 * The flipbooks' part of the reader's script, pasted at FLIP_PLACEHOLDER with
 * the painter (PAINT_SOURCE) and the flip data in place.
 *
 * It lays one canvas over each flipbook's box in the page picture, exactly the
 * way the 🔊 buttons follow the picture, and gives each one a ▶ Play button.
 * Play draws the cartoon with the reader's own painter; a page turn or a
 * hidden tab stops it and gives the still page picture back. One paper flick
 * sounds at Play and never on a frame; sound words fire on the clock's cue.
 * Everything is ES5: the published page has no build step.
 * @type {string}
 */
const FLIP_SCRIPT = `
  // Flipbooks (flipbook plan P10). A canvas over each flipbook's box, in the
  // same place as the page picture, and one ▶ Play button on each.
__FLIP_PAINT__
  window.csFlip = csFlip;
  var flipData = __FLIP_DATA__;
  var flipLayer = document.getElementById('reader-flips');
  var flipCanvases = document.querySelectorAll('.reader-flip');
  var flipButtons = document.querySelectorAll('.reader-flip-play');
  var flips = [];
  var flipPageShown = -1;
  var flipOwnAudio = null;
  var flipNoise = null;
  var flipImages = {};

  function flipFrameStarts(frames) {
    var list = frames instanceof Array && frames.length ? frames : [{ hold: 1 }];
    var starts = [];
    var walked = 0;
    for (var i = 0; i < list.length; i += 1) {
      starts.push(walked);
      walked += Math.max(1, Number(list[i] && list[i].hold) || 1);
    }
    return starts;
  }

  // The sound words in one book: one cue each time a word goes from hidden to
  // shown, at its key's moment in the film.
  function flipCuesOf(book) {
    var cues = [];
    var starts = flipFrameStarts(book && book.frames);
    var fps = book && Number(book.fps) > 0 ? Number(book.fps) : 12;
    var actors = book && book.actors instanceof Array ? book.actors : [];
    for (var a = 0; a < actors.length; a += 1) {
      var actor = actors[a];
      if (!actor || typeof actor.sound !== "string" || !actor.sound) continue;
      var hidden = true;
      var keys = actor.keys instanceof Array ? actor.keys : [];
      for (var k = 0; k < keys.length; k += 1) {
        var key = keys[k];
        var start = starts[Math.max(0, Math.min(starts.length - 1, Math.floor(Number(key.f) || 0)))];
        if (key.hide === true) { hidden = true; continue; }
        if (hidden) cues.push({ ms: (start * 1000) / fps, sound: actor.sound });
        hidden = false;
      }
    }
    cues.sort(function (x, y) { return x.ms - y.ms; });
    return cues;
  }

  // The sounds' mute switch, when this page has one. A flipbook's cues are
  // sounds, so they share the switch with the 🔊 buttons.
  function flipMuted() {
    return typeof muted !== "undefined" && muted === true;
  }

  function flipContext() {
    if (typeof audio !== "undefined" && audio) return audio;
    if (flipOwnAudio) return flipOwnAudio;
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try { flipOwnAudio = new Ctx(); } catch (e) { flipOwnAudio = null; return null; }
    if (typeof audio !== "undefined" && !audio) audio = flipOwnAudio;
    return flipOwnAudio;
  }

  function flipWake(ctx) {
    if (ctx && ctx.state === "suspended" && ctx.resume) {
      try { ctx.resume(); } catch (e) { /* the browser said no */ }
    }
  }

  // One quiet paper flick when Play starts, made by the browser itself: the
  // same short burst the app uses, and nothing on any frame after it.
  function flipFlick() {
    if (flipMuted()) return;
    var ctx = flipContext();
    if (!ctx) return;
    flipWake(ctx);
    try {
      if (!flipNoise) {
        var rate = Number(ctx.sampleRate) > 0 ? Number(ctx.sampleRate) : 44100;
        var length = Math.max(1, Math.round(rate * 0.03));
        var buffer = ctx.createBuffer(1, length, rate);
        var data = buffer.getChannelData(0);
        for (var i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
        flipNoise = buffer;
      }
      var at = Number(ctx.currentTime) || 0;
      var source = ctx.createBufferSource();
      source.buffer = flipNoise;
      var filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 2000;
      filter.Q.value = 0.7;
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0.15, at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.03);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      source.start();
    } catch (e) { /* silence is fine */ }
  }

  function flipCue(sound) {
    if (flipMuted()) return;
    var ctx = flipContext();
    if (!ctx) return;
    flipWake(ctx);
    if (typeof window.csPlaySound === "function") window.csPlaySound(ctx, sound, { volume: 0.6 });
  }

  // A picture from flip/sNNN.png beside this page: asked for once and kept.
  function flipSprite(name) {
    if (typeof name !== "string") return null;
    var file = flipData.sprites ? flipData.sprites[name] : null;
    if (!file) return null;
    var image = flipImages[name];
    if (!image) {
      image = new Image();
      image.src = file;
      flipImages[name] = image;
    }
    return image.complete && image.naturalWidth > 0 ? image : null;
  }

  function flipSize(state) {
    var layerW = parseFloat(flipLayer.style.width) || 0;
    var layerH = parseFloat(flipLayer.style.height) || 0;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var pixelW = Math.max(1, Math.round(layerW * state.book.w * dpr));
    var pixelH = Math.max(1, Math.round(layerH * state.book.h * dpr));
    if (state.canvas.width !== pixelW) state.canvas.width = pixelW;
    if (state.canvas.height !== pixelH) state.canvas.height = pixelH;
  }

  function flipPaint(state, filmMs) {
    state.filmMs = filmMs;
    var canvas = state.canvas;
    var ctx = state.context;
    if (!ctx || !window.csFlip) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    var fit = csFlip.fitStage(canvas.width, canvas.height);
    csFlip.paintAt(ctx, state.book.book, filmMs, fit, { sprites: flipSprite, paper: "#ffffff" });
  }

  function flipStop(state, clear) {
    if (state.raf) { window.cancelAnimationFrame(state.raf); }
    state.raf = 0;
    state.playing = false;
    state.startedAt = 0;
    state.lastFilmMs = -1;
    state.cueIndex = 0;
    state.button.textContent = "▶ Play";
    state.button.setAttribute("aria-label", "Play the cartoon");
    if (clear && state.context) state.context.clearRect(0, 0, state.canvas.width, state.canvas.height);
  }

  function flipStepCues(state, filmMs) {
    var cue;
    // A looping book starts again: the cues of the new pass are ahead of the
    // clock, not behind it, so the pass begins with nothing played yet and the
    // words at the very start of the film sound again.
    if (filmMs < state.lastFilmMs) { state.cueIndex = 0; state.lastFilmMs = -1; }
    while (state.cueIndex < state.cues.length) {
      cue = state.cues[state.cueIndex];
      if (cue.ms > filmMs) break;
      if (cue.ms > state.lastFilmMs && filmMs - cue.ms <= 250) flipCue(cue.sound);
      state.cueIndex += 1;
    }
    state.lastFilmMs = filmMs;
  }

  function flipTick(state) {
    state.raf = 0;
    if (!state.playing) return;
    var book = state.book.book;
    var now = window.performance && window.performance.now ? window.performance.now() : Date.now();
    var holds = [];
    for (var i = 0; i < book.frames.length; i += 1) holds.push(Math.max(1, Number(book.frames[i].hold) || 1));
    var at = csFlip.atTime(holds, book.fps, now - state.startedAt, { loop: book.loop, pingpong: book.pingpong === true });
    flipPaint(state, at.filmMs);
    flipStepCues(state, at.filmMs);
    if (at.done) { flipStop(state, false); return; }
    state.raf = window.requestAnimationFrame(function () { flipTick(state); });
  }

  function flipPlay(state) {
    if (state.playing) { flipStop(state, true); return; }
    if (!state.context || !window.csFlip) return;
    flipFlick();
    state.playing = true;
    state.startedAt = window.performance && window.performance.now ? window.performance.now() : Date.now();
    state.lastFilmMs = -1;
    state.cueIndex = 0;
    state.button.textContent = "⏸ Stop";
    state.button.setAttribute("aria-label", "Stop the cartoon");
    flipPaint(state, 0);
    flipTick(state);
  }

  function flipStopAll(clear) {
    // Every flipbook, playing or finished: a finished cartoon keeps its last
    // frame on the canvas, and a page turn must give the still page back.
    for (var i = 0; i < flips.length; i += 1) flipStop(flips[i], clear);
  }

  // The layer takes the picture's size and place, exactly like the 🔊 buttons,
  // so a fraction of the page is a fraction of the picture in every stop.
  function placeFlips() {
    if (!flipLayer) return;
    var width = parseFloat(img.style.width);
    if (width > 0) {
      flipLayer.style.width = width + "px";
      flipLayer.style.height = (width / pageAspect()) + "px";
      flipLayer.style.left = img.style.left;
      flipLayer.style.top = img.style.top;
    }
    if (flipPageShown !== at) {
      flipStopAll(true);
      flipPageShown = at;
    }
    for (var i = 0; i < flips.length; i += 1) {
      var state = flips[i];
      var here = state.book.page === at;
      state.button.hidden = !here;
      state.canvas.style.display = here ? "block" : "none";
      if (here) flipSize(state);
    }
  }

  // A flipbook's cues keep the shared mute switch's words right, also when the
  // page has no 🔊 buttons of its own.
  function flipMuteLabel() {
    if (typeof muteButton === "undefined" || !muteButton || typeof muted === "undefined") return;
    muteButton.textContent = muted ? "🔊 Sounds on" : "🔇 Sounds off";
  }

  for (var flipIndex = 0; flipIndex < flipData.books.length; flipIndex += 1) {
    if (!flipCanvases[flipIndex] || !flipButtons[flipIndex]) continue;
    flips.push({
      book: flipData.books[flipIndex],
      canvas: flipCanvases[flipIndex],
      button: flipButtons[flipIndex],
      context: flipCanvases[flipIndex].getContext ? flipCanvases[flipIndex].getContext("2d") : null,
      cues: flipCuesOf(flipData.books[flipIndex].book),
      playing: false,
      raf: 0,
      startedAt: 0,
      lastFilmMs: -1,
      cueIndex: 0,
      filmMs: 0
    });
  }

  (function () {
    function wire(state) {
      state.button.addEventListener("click", function () { flipPlay(state); });
      // A tap on Play is the button's own, never half of a swipe on the page.
      state.button.addEventListener("pointerdown", function (event) { event.stopPropagation(); });
    }
    for (var i = 0; i < flips.length; i += 1) wire(flips[i]);
  })();

  if (typeof muteButton !== "undefined" && muteButton) {
    muteButton.addEventListener("click", flipMuteLabel);
  }

  // A hidden tab stops the cartoon, so a child who walks away hears nothing.
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) flipStopAll(true);
  });

  // Every page turn ends in render(), and a resize moves the picture: both
  // take the layer with them.
  var drawFlipPage = render;
  render = function () {
    drawFlipPage();
    placeFlips();
  };
  window.addEventListener("resize", placeFlips);
  window.addEventListener("orientationchange", placeFlips);
  placeFlips();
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
 * The spots the reader may use: the ones cleanSpots() keeps (a whole page
 * number, four fractions inside the page, a sound it knows) on a page this
 * publication really has, and with something to put a button on.
 * @param {unknown} sounds
 * @param {number} count how many pages the publication has
 * @returns {{ page: number, x: number, y: number, w: number, h: number, sound: string }[]}
 */
function usableSounds(sounds, count) {
  return cleanSpots(sounds).filter((spot) => spot.page < count && spot.w > 0 && spot.h > 0);
}

/** A fraction of the page as a CSS percentage, without needless decimals. */
function percent(fraction) {
  return `${Math.round(fraction * 10000) / 100}%`;
}

/** A fraction of the page as a number a reader's script can use: 0.0001. */
function fraction(value) {
  const rounded = Math.round(value * 10000) / 10000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** One box, clamped into the page, as fractions of the page (0..1). */
function pageBox(entry, pageSize) {
  const clamp = (value) => Math.min(Math.max(value, 0), 1);
  const left = clamp(entry.x / pageSize.width);
  const top = clamp(entry.y / pageSize.height);
  const right = clamp((entry.x + entry.w) / pageSize.width);
  const bottom = clamp((entry.y + entry.h) / pageSize.height);
  const w = right - left;
  const h = bottom - top;
  if (!(w > 0) || !(h > 0)) return null;
  return { x: fraction(left), y: fraction(top), w: fraction(w), h: fraction(h) };
}

/**
 * The flipbooks a reader may play, as fractions of the page. A book is kept
 * whole or left out whole: one whose sprite pictures are not all in the zip
 * would draw a hole, so it leaves the page showing its still picture, which is
 * what a comic without a flipbook shows.
 *
 * A publication with no page size cannot place a canvas on the picture, and a
 * publication with no flipbook pays nothing here.
 * @param {unknown} flipbooks the books from publication.json (page, box, book)
 * @param {unknown} spriteFiles sprite key → `flip/sNNN.png`
 * @param {{ width: number, height: number } | null} pageSize
 * @param {number} pageCount
 * @returns {{ books: object[], sprites: Record<string, string> }}
 */
function readerFlips(flipbooks, spriteFiles, pageSize, pageCount) {
  const empty = { books: [], sprites: {} };
  if (!pageSize || !Array.isArray(flipbooks) || !flipbooks.length) return empty;
  const clean = cleanFlipBooks(flipbooks, pageCount);
  if (!clean.length) return empty;
  const sprites = cleanFlipSprites(spriteFiles);
  const missing = new Set(missingSprites(clean, sprites));
  const books = [];
  for (const entry of clean) {
    const box = pageBox(entry, pageSize);
    if (!box) continue;
    const actors = Array.isArray(entry.book.actors) ? entry.book.actors : [];
    let broken = false;
    for (const actor of actors) {
      const keys = Array.isArray(actor.keys) ? actor.keys : [];
      if (keys.some((key) => missing.has(key.sprite))) broken = true;
    }
    if (broken) continue;
    books.push({
      page: entry.page,
      x: box.x,
      y: box.y,
      w: box.w,
      h: box.h,
      ...(entry.angle ? { angle: entry.angle } : {}),
      ...(entry.flipX === true ? { flipX: true } : {}),
      ...(entry.flipY === true ? { flipY: true } : {}),
      book: entry.book,
    });
  }
  return { books, sprites };
}

/**
 * Does any book carry a sound-word cue? The page must then carry the sounds'
 * code, even when no 🔊 button is on it, and the shared mute switch.
 *
 * The reader's own script works the cues out again (flipCuesOf in
 * FLIP_SCRIPT), from the same rule: a word sounds when it goes from hidden to
 * shown, and a first key that is not hidden counts.
 * @param {object[]} books
 * @returns {boolean}
 */
function flipHasCues(books) {
  for (const entry of books) {
    const actors = Array.isArray(entry.book.actors) ? entry.book.actors : [];
    for (const actor of actors) {
      if (typeof actor.sound !== 'string' || !actor.sound) continue;
      let hidden = true;
      const keys = Array.isArray(actor.keys) ? actor.keys : [];
      for (const key of keys) {
        if (key.hide === true) {
          hidden = true;
          continue;
        }
        if (hidden) return true;
        hidden = false;
      }
    }
  }
  return false;
}

/**
 * A book's turn and mirror, as the CSS a canvas needs to sit on it, or '' when
 * the book is drawn straight (so a plain comic's page stays byte for byte).
 *
 * A page object is turned about its own top-left corner and mirrored about its
 * own middle (see applyGeometry), so the canvas that plays the book is turned
 * and mirrored the same way. Percentages in translate() are the canvas's own
 * width and height, which is exactly the book's box.
 * @param {{ angle?: unknown, flipX?: unknown, flipY?: unknown }} book
 * @returns {string}
 */
function flipTurn(book) {
  const angle = Number(book && book.angle) || 0;
  const flipX = !!book && book.flipX === true;
  const flipY = !!book && book.flipY === true;
  if (!angle && !flipX && !flipY) return '';
  const mirror = flipX && flipY
    ? 'translate(100%,100%) scale(-1,-1)'
    : flipX
      ? 'translate(100%,0) scaleX(-1)'
      : flipY ? 'translate(0,100%) scaleY(-1)' : '';
  const turn = angle ? `rotate(${angle}deg)` : '';
  return `transform-origin:0 0;transform:${[turn, mirror].filter(Boolean).join(' ')}`;
}

/**
 * One canvas over one flipbook's box: the layer it sits in is the size of the
 * page picture, so these percentages land on the flipbook's place on the page.
 * @param {{ x: number, y: number, w: number, h: number }} book
 * @returns {string}
 */
function flipCanvas(book) {
  const turn = flipTurn(book);
  const style = `left:${percent(book.x)};top:${percent(book.y)};` +
    `width:${percent(book.w)};height:${percent(book.h)}` + (turn ? `;${turn}` : '');
  return `\n        <canvas class="reader-flip" style="${style}"></canvas>`;
}

/**
 * Where the middle of a book lands once the book is turned about its corner:
 * the ▶ Play button goes there, because a turned book's middle is not the middle
 * of its un-turned box. A mirror leaves the middle where it was.
 * @param {{ x: number, y: number, w: number, h: number, angle?: unknown }} book
 * @returns {{ x: number, y: number }}
 */
function flipMiddle(book, pageSize) {
  // The turn is a turn of the real box on the page, so it is worked out in page
  // units: a fraction of a page is not a fraction of a square (a page is 4:3).
  const pageW = Number(pageSize && pageSize.width) || 1;
  const pageH = Number(pageSize && pageSize.height) || 1;
  const x = book.x * pageW;
  const y = book.y * pageH;
  const dx = (book.w * pageW) / 2;
  const dy = (book.h * pageH) / 2;
  const angle = ((Number(book && book.angle) || 0) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return { x: (x + dx * cos - dy * sin) / pageW, y: (y + dx * sin + dy * cos) / pageH };
}

/**
 * The big ▶ Play button on one flipbook, on the middle of its box.
 * @param {{ x: number, y: number, w: number, h: number }} book
 * @returns {string}
 */
function flipPlayButton(book, pageSize) {
  const middle = flipMiddle(book, pageSize);
  const style = `left:${percent(middle.x)};top:${percent(middle.y)}`;
  const label = 'Play the cartoon';
  return `\n        <button type="button" class="reader-flip-play" style="${style}"` +
    ` aria-label="${label}" title="${label}">▶ Play</button>`;
}

/**
 * One 🔊 button, centred on its spot and as big as it: the layer it sits in is
 * the size of the page picture, so these percentages land on the word.
 * @param {{ x: number, y: number, w: number, h: number, sound: string }} spot
 * @returns {string}
 */
function soundButton(spot) {
  const label = `Play the sound: ${spot.sound}`;
  const style = `left:${percent(spot.x + spot.w / 2)};top:${percent(spot.y + spot.h / 2)};` +
    `width:${percent(spot.w)};height:${percent(spot.h)}`;
  return `\n        <button type="button" class="reader-sound" style="${style}"` +
    ` aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">🔊</button>`;
}

/**
 * The marker the sounds' code is pasted at: the last line of the reader's own
 * function, after the reader's own code and before the call that starts it.
 * The sounds use `at`, `img`, `render` and `pageAspect`, so they can only run
 * inside that function; and they must get there even when the lines above
 * change, so an exact marker is pasted and checked, never a guessed ending.
 * @type {string}
 */
export const SOUND_PLACEHOLDER = '/*__SOUND_CODE__*/';

/**
 * The reader's script with the sounds' part added at the placeholder, the
 * recipes first so running them defines window.csPlaySound.
 * @param {string} script
 * @param {{ page: number, x: number, y: number, w: number, h: number, sound: string }[]} spots
 * @returns {string}
 * @throws {Error} when the script no longer carries the placeholder: a page
 *   with 🔊 buttons over no code is worse than a failed publish.
 */
export function withSounds(script, spots) {
  requirePlaceholder(script);
  const code = SOUND_SCRIPT.replace('__SOUNDS__', () => scriptJson(spots));
  // Function replacements, so a "$" in a word is never read as a pattern.
  return script.replace(SOUND_PLACEHOLDER, () => `${SYNTH_SOURCE}${code}`);
}

/**
 * The marker the flipbooks' code is pasted at: beside SOUND_PLACEHOLDER, after
 * the reader's own code and the sounds' code, inside the reader's function.
 * The flipbooks use `at`, `img`, `render`, `pageAspect` and (when the page has
 * sounds) the shared `muted`, `audio` and `muteButton`.
 * @type {string}
 */
export const FLIP_PLACEHOLDER = '/*__FLIP_CODE__*/';

/**
 * The reader's script with the flipbooks' part added at the placeholder: the
 * painter first, so running it defines the reader's `csFlip`, then the flip
 * data (books and sprite files) and the code that plays them.
 * @param {string} script
 * @param {{ paint?: string, data?: string }} flips  `paint` is PAINT_SOURCE,
 *   `data` the JSON flipScriptData() makes
 * @returns {string}
 * @throws {Error} when the script no longer carries the placeholder: a page
 *   with a ▶ Play button over no code is worse than a failed publish.
 */
export function withFlipbooks(script, { paint, data } = {}) {
  requireFlipPlaceholder(script);
  const code = FLIP_SCRIPT
    .replace('__FLIP_PAINT__', () => String(paint === undefined ? '' : paint))
    .replace('__FLIP_DATA__', () => String(data === undefined ? '{"books":[],"sprites":{}}' : data));
  return script.replace(FLIP_PLACEHOLDER, () => code);
}

/**
 * The reader's script with the flipbooks' marker taken out, for a comic with no
 * flipbook: removed with its line, so that page is the one it always was, byte
 * for byte.
 * @param {string} script
 * @returns {string}
 * @throws {Error} when the script no longer carries the placeholder
 */
function withoutFlipbooks(script) {
  requireFlipPlaceholder(script);
  return script.replace(`${FLIP_PLACEHOLDER}\n`, '');
}

/**
 * Say so, loudly, when the flipbooks' marker is gone. A replacement that finds
 * nothing pastes nothing and says nothing: the page would ship a ▶ Play button
 * that does nothing at all.
 * @param {string} script
 * @returns {void}
 */
function requireFlipPlaceholder(script) {
  if (script.indexOf(FLIP_PLACEHOLDER) < 0) {
    throw new Error(`the reader script has no ${FLIP_PLACEHOLDER} to put the flipbooks at`);
  }
}

/**
 * The reader's script with the marker taken out, for a page whose words have
 * no sound: removed with its line, so that page is the one it always was,
 * byte for byte.
 * @param {string} script
 * @returns {string}
 * @throws {Error} when the script no longer carries the placeholder
 */
function withoutSounds(script) {
  requirePlaceholder(script);
  return script.replace(`${SOUND_PLACEHOLDER}\n`, '');
}

/**
 * Say so, loudly, when the marker is gone: the old code replaced a guessed
 * ending and a replacement that finds nothing pastes nothing and says nothing.
 * @param {string} script
 * @returns {void}
 */
function requirePlaceholder(script) {
  if (script.indexOf(SOUND_PLACEHOLDER) < 0) {
    throw new Error(`the reader script has no ${SOUND_PLACEHOLDER} to put the sounds at`);
  }
}

/** SHA-256's first 32 bits of the fractional parts of the cube roots of the first 64 primes. */
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/** The 256-bit starting state: the square roots of the first 8 primes. */
const SHA256_H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

/**
 * What the browser does for a sha256 source: the digest's bytes in base64.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function base64Of(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

/**
 * SHA-256 of a string's UTF-8 bytes, in base64, without waiting: the reader's
 * CSP meta tag is written by the same synchronous function that writes the
 * script it names, and crypto.subtle would hand the answer back too late.
 * @param {string} text
 * @returns {string}
 */
export function scriptHash(text) {
  const bytes = new TextEncoder().encode(String(text));
  const length = bytes.length;
  // One 1 bit, then zeros, then the 64-bit bit length: a whole number of blocks.
  const padded = new Uint8Array((length + 9 + 63) & ~63);
  padded.set(bytes);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = length * 8;
  view.setUint32(padded.length - 8, Math.floor(bits / 4294967296));
  view.setUint32(padded.length - 4, bits >>> 0);

  const h = SHA256_H.slice();
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0]; let b = h[1]; let c = h[2]; let d = h[3];
    let e = h[4]; let f = h[5]; let g = h[6]; let k = h[7];
    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (k + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      k = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + k) >>> 0;
  }
  const digest = new Uint8Array(32);
  const out = new DataView(digest.buffer);
  for (let i = 0; i < 8; i++) out.setUint32(i * 4, h[i]);
  return base64Of(digest);
}

/**
 * The text of the publication's index.html.
 * @param {{ title?: string, credit?: string, pageFiles?: string[],
 *   pageSize?: { width: number, height: number },
 *   stops?: unknown[][], sounds?: unknown,
 *   flipbooks?: unknown, spriteFiles?: unknown }} info
 *   `flipbooks` are the books from publication.json (page, box in page units,
 *   playbook) and `spriteFiles` maps each sprite key to `flip/sNNN.png`.
 * @returns {string}
 */
export function readerHtml({
  title, credit, pageFiles, pageSize, stops, sounds, flipbooks, spriteFiles,
} = {}) {
  const safeTitle = escapeHtml(title).trim() || 'My comic';
  const safeCredit = escapeHtml(credit).trim();
  const files = (Array.isArray(pageFiles) ? pageFiles : []).filter((file) => typeof file === 'string');
  const size = usablePageSize(pageSize);
  const lists = cleanStops(stops, files.length);
  const spots = usableSounds(sounds, files.length);
  // The flipbooks (flipbook plan P10): whole books only, as fractions of the
  // page, and the sprite pictures they need. Nothing of them reaches a comic
  // with no flipbook.
  const flip = readerFlips(flipbooks, spriteFiles, size, files.length);
  const cues = flipHasCues(flip.books);
  const by = safeCredit ? `\n      <p class="reader-by">by ${safeCredit}</p>` : '';
  const first = files.length ? ` src="${escapeHtml(files[0])}"` : '';
  // Function replacements, so "$" in a name is never read as a pattern.
  let script = SCRIPT
    .replace('__PAGES__', () => scriptJson(files))
    .replace('__STOPS__', () => scriptJson(lists))
    .replace('__PAGE_SIZE__', () => scriptJson(size));
  // Either the sounds' code goes in at the marker or the marker comes out:
  // never a marker left in the page, and never a silent no-op. A flipbook with
  // sound words needs the recipes even when no 🔊 button is on the page.
  script = spots.length || cues ? withSounds(script, spots) : withoutSounds(script);
  // The flipbooks' painter and playback go in the same way, at their own
  // marker: a comic with no flipbook keeps the page it always had, byte for
  // byte (the whole line, marker included, comes out).
  script = flip.books.length
    ? withFlipbooks(script, { paint: PAINT_SOURCE, data: flipScriptData(flip.books, flip.sprites) })
    : withoutFlipbooks(script);
  // Nothing of the sounds is in the page when no word has one: no style, no
  // layer, no toggle, no code. Such a page is the one it always was.
  const soundStyle = spots.length ? SOUND_STYLE : '';
  const soundLayer = spots.length
    ? `\n      <div id="reader-sounds" class="reader-sounds" role="group" aria-label="Sounds on this page">` +
      `${spots.map(soundButton).join('')}\n      </div>`
    : '';
  // The mute switch is shared: a flipbook's sound words use it too, so it is
  // there whenever the page has anything to hear, 🔊 buttons or not.
  const muteButton = spots.length || cues
    ? `\n      <button id="reader-mute" class="reader-link reader-mute" type="button">🔇 Sounds off</button>`
    : '';
  // One canvas over each flipbook's box, then one ▶ Play button on each.
  const flipStyle = flip.books.length ? FLIP_STYLE : '';
  const flipLayer = flip.books.length
    ? `\n      <div id="reader-flips" class="reader-flips" role="group" aria-label="Moving pictures">` +
      `${flip.books.map((book) => flipCanvas(book)).join('')}` +
      `${flip.books.map((book) => flipPlayButton(book, size)).join('')}\n      </div>`
    : '';
  // The page's one script, named by its sha256 so the policy need not allow
  // any inline script at all: the sounds and flipbooks code is part of the
  // text hashed.
  const hash = `sha256-${scriptHash(script)}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src '${hash}'">
  <title>${safeTitle}</title>
  <style>${STYLE}${soundStyle}${flipStyle}</style>
</head>
<body>
  <header class="reader-top">
      <a id="reader-home" class="reader-home" href="../../gallery/" hidden>🏠 All comics</a>
      <h1 class="reader-title">${safeTitle}</h1>${by}
  </header>
  <main id="reader-stage" class="reader-stage">
    <div id="reader-crop" class="reader-crop"><img id="reader-page" class="reader-page" alt="Page 1 of ${files.length}"${first}>${flipLayer}${soundLayer}</div>
  </main>
  <nav class="reader-bar" aria-label="Turning the pages">
    <p id="reader-count" class="reader-count" aria-live="polite">Page 1 of ${files.length}</p>
    <div class="reader-turns">
      <button id="reader-back" class="reader-btn reader-back" type="button">⬅️ Back</button>
      <button id="reader-next" class="reader-btn reader-next" type="button">Next ➡️</button>
    </div>
    <div class="reader-more">
      <button id="reader-whole" class="reader-link reader-whole" type="button" hidden>🔍 Whole page</button>${muteButton}
    </div>
  </nav>
  <script>${script}</script>
</body>
</html>
`;
}