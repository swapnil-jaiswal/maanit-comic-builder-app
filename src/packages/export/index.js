/**
 * Export package (plan A5): save a page as a picture, or read the whole comic
 * in a big, calm reader.
 *
 * Nothing here edits the comic except "Make another episode", which starts a
 * brand new comic (so it goes through editor.loadComic(), not the undo stack:
 * a new episode is a new document, not an edit of the old one).
 *
 * Both tools are one-shot, so they open a panel and never stay pressed.
 */
import { registry } from '../../core/registry.js';
import { renderPageImage } from '../../canvas/view.js';
import { DEFAULT_SCALE, exportAllPngs, renderPagePng } from './pages.js';
import { pngFileName, zipFileName } from './names.js';
import { nextEpisodeComic, nextEpisodeNumber } from './episode.js';
import { printCss, printImageWidth } from './printLayout.js';
import { openViewer } from '../flipbook/viewer.js';
import { objectCentre } from '../flipbook/place.js';
import { offerFile, isPhoneView } from '../../core/shareFile.js';
import { mountMotion, pageHasMotion } from './motion/layer.js';
import { createReveal, motionGroups } from './motion/reveal.js';
import { prefersReducedMotion, watchHidden } from './motion/presets.js';

const STYLE_ID = 'export-style';

/**
 * A picture with nothing in it: the layers above the bottom one carry this and
 * their own moving things, so they never paint over the layer below.
 */
const CLEAR_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const CSS = `
.export-popover {
  position: fixed; top: 84px; left: 50%; transform: translateX(-50%);
  z-index: 9100; width: min(340px, 92vw);
  padding: 18px; border: 3px solid #2f2a3f; border-radius: 18px;
  background: #fffdf4; color: #2f2a3f;
  font: 18px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.35);
}
.export-popover-title { margin: 0 0 10px; font-size: 22px; }
.export-big, .export-pill {
  font: inherit; cursor: pointer;
  border: 3px solid #2f2a3f; border-radius: 14px;
}
.export-big { display: block; width: 100%; margin: 10px 0; padding: 14px 16px; font-size: 22px; background: #ffe066; color: #2f2a3f; }
.export-pill { padding: 10px 18px; font-size: 18px; background: #fff3b0; color: #2f2a3f; }
.export-big:hover, .export-pill:hover { background: #ffd43b; }
.export-big:disabled, .export-pill:disabled { opacity: 0.5; cursor: progress; }
.export-small {
  display: block; width: 100%; margin-top: 8px; padding: 8px;
  font: inherit; background: none; border: none; color: #5a5470; cursor: pointer;
  text-decoration: underline;
}
.export-popover-status { min-height: 1.4em; margin: 6px 0 0; font-size: 16px; }
.export-popover-status[data-kind="error"] { color: #b3261e; font-weight: 700; }

.export-reader {
  position: fixed; inset: 0; z-index: 9000; display: flex; flex-direction: column;
  background: #17151f; color: #f6f2ff; outline: none;
  font: 18px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.export-reader-top { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; }
.export-reader-count { font-size: 22px; font-weight: 700; letter-spacing: 0.04em; }
.export-reader-stage {
  position: relative; flex: 1 1 auto; min-height: 0;
  display: flex; align-items: center; justify-content: center; padding: 0 12px;
}
.export-reader-page {
  max-width: 100%; max-height: 100%; border-radius: 8px; background: #ffffff;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
}
.export-reader-page.export-loading { opacity: 0.25; }
.export-reader-note {
  position: absolute; left: 50%; bottom: 4px; transform: translateX(-50%);
  margin: 0; font-size: 16px; color: #ffd43b; text-align: center;
}
.export-reader-bar {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: center;
  gap: 10px; padding: 12px 16px 16px;
}
.export-reader-bar .export-big { width: auto; min-width: 150px; margin: 0; font-size: 24px; }
.export-reader .export-pill { background: #2c2740; color: #f6f2ff; border-color: #f6f2ff; }
.export-reader .export-pill:hover { background: #3d3658; }
.export-reader .export-pill:disabled { opacity: 0.4; }

.export-print-sheet { display: none; }
.export-dialog {
  border: 3px solid #2f2a3f; border-radius: 18px; padding: 22px;
  background: #fffdf4; color: #2f2a3f; max-width: min(420px, 92vw);
  font: 18px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.export-dialog::backdrop { background: rgba(10, 8, 18, 0.7); }
.export-dialog-text { margin: 0 0 16px; font-size: 22px; }
.export-dialog-buttons { display: flex; flex-wrap: wrap; gap: 10px; justify-content: flex-end; }
.export-dialog .export-big { width: auto; margin: 0; }
.export-dialog .export-pill { background: #fff3b0; }
`;

/** Inject the package's stylesheet once. */
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {string} label
 * @param {string} className
 * @returns {HTMLButtonElement}
 */
function makeButton(label, className) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  return b;
}

/** Let the browser paint before a long draw, so text and buttons update. */
function breathe() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * What the ✖ button says and does while a file is being made.
 *
 * A phone can stop a long job, and the button is the only thing on screen that
 * can: it stays live and reads "Stop". On the laptop nothing changed - the
 * close button is simply disabled until the file is made, as it always was.
 *
 * @param {boolean} phone
 * @param {boolean} busy
 * @returns {{ label: string, disabled: boolean, stops: boolean }}
 */
export function closeButtonPlan(phone, busy) {
  if (!phone) return { label: '✖ Close the box', disabled: busy, stops: false };
  return { label: busy ? '✖ Stop' : '✖ Close the box', disabled: false, stops: busy };
}

// ---------------------------------------------------------------------------
// "Picture" tool: a small panel with one page, or every page.
// ---------------------------------------------------------------------------

/** @type {null | (() => void)} */
let closePicturePanel = null;

/**
 * @param {import('../../core/editor.js').Editor} editor
 */
function openPicturePanel(editor) {
  ensureStyle();
  if (closePicturePanel) {
    closePicturePanel();
    return;
  }
  const pop = el('div', 'export-popover');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Save a picture');
  const heading = el('h2', 'export-popover-title', '🖼️ Save a picture');
  // On a phone the one page comes first and says "only": it is the quick,
  // safe thing to make there, and a whole comic can take a while (plan:
  // "this page only" first on phones).
  const oneBtn = makeButton(isPhoneView() ? '🖼️ This page only' : '🖼️ This page', 'export-big');
  const allBtn = makeButton('📦 All pages (zip)', 'export-big');
  const status = el('p', 'export-popover-status', '');
  status.setAttribute('aria-live', 'polite');
  const closeBtn = makeButton('✖ Close the box', 'export-small');
  pop.append(heading, oneBtn, allBtn, status, closeBtn);
  document.body.append(pop);

  /** Set while a file is being made: the job stops after the page it is on. */
  let busy = false;
  let cancelled = false;
  /** A phone can stop a long job; the laptop's box only waits, as before. */
  const onPhone = isPhoneView();
  /** Thrown from the progress callback to stop a run of pages (pages.js). */
  const STOPPED = { stopped: true };

  const setBusy = (value) => {
    busy = value;
    cancelled = false;
    oneBtn.disabled = value;
    allBtn.disabled = value;
    const plan = closeButtonPlan(onPhone, value);
    closeBtn.disabled = plan.disabled;
    closeBtn.textContent = plan.label;
  };
  /** @param {string} text @param {string} [kind] */
  const say = (text, kind = '') => {
    status.textContent = text;
    status.dataset.kind = kind;
  };

  const onOutside = (e) => {
    const target = e.target;
    if (!(target instanceof Node) || pop.contains(target)) return;
    // The tool's own button toggles the panel; everything else closes it.
    if (target instanceof Element && target.closest('[data-tool="export-png"]')) return;
    // The "Share or save" bar sits at the bottom of the screen, outside this
    // box: tapping it must not take the box (and its message) away.
    if (target instanceof Element && target.closest('.share-offer')) return;
    close();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  function close() {
    cancelled = true;
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    pop.remove();
    closePicturePanel = null;
  }
  closePicturePanel = close;
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);

  // On a phone a tap while a file is being made stops it, and nothing
  // half-made is handed over; a tap when nothing is running closes the box.
  // (On the laptop the button is disabled while it works, so it only closes.)
  closeBtn.addEventListener('click', () => {
    if (!busy) {
      close();
      return;
    }
    if (!onPhone) return;
    cancelled = true;
    say('Stopping…');
  });

  oneBtn.addEventListener('click', async () => {
    setBusy(true);
    say('Making your picture…');
    try {
      const comic = editor.comic;
      const page = editor.currentPage;
      const index = Math.max(0, comic.pages.indexOf(page));
      const blob = await renderPagePng(comic, page, { scale: DEFAULT_SCALE, assets: editor.assets });
      if (cancelled) {
        say('Stopped. Nothing was saved.');
        return;
      }
      // A phone gets a fresh "Share or save" tap; everywhere else the picture
      // lands in the downloads the moment it is made, as it always did.
      const offer = offerFile(blob, pngFileName(comic, index), { title: comic.title, say });
      say(offer
        ? 'Your picture is ready. Tap “Share or save”.'
        : `Saved ✓ Page ${index + 1} is in your downloads.`);
    } catch (e) {
      console.error(e);
      say('Sorry, that picture did not work. Try again?', 'error');
    } finally {
      setBusy(false);
    }
  });

  allBtn.addEventListener('click', async () => {
    setBusy(true);
    say('Getting your pages ready…');
    try {
      const comic = editor.comic;
      const total = comic.pages.length;
      // Stopping throws from the progress callback, which pages.js calls
      // before each page: the pages already drawn are dropped with the job.
      const onProgress = (done, count) => {
        if (cancelled) throw STOPPED;
        say(`Making page ${done} of ${count}…`);
      };
      const zip = await exportAllPngs(comic, editor.assets, onProgress);
      if (cancelled) throw STOPPED;
      const offer = offerFile(zip, zipFileName(comic), { title: comic.title, say });
      say(offer
        ? 'Your pages are ready. Tap “Share or save”.'
        : `Saved ✓ All ${total} pages are in your downloads.`);
    } catch (e) {
      if (e === STOPPED) {
        say('Stopped. Nothing was saved.');
      } else {
        console.error(e);
        say('Sorry, the zip did not work. Try one page at a time?', 'error');
      }
    } finally {
      setBusy(false);
    }
  });
}

// ---------------------------------------------------------------------------
// "Read my comic" tool: a full-screen reader.
// ---------------------------------------------------------------------------

/** @type {null | (() => void)} */
let closeReaderOverlay = null;

/**
 * @param {import('../../core/editor.js').Editor} editor
 */
function openReader(editor) {
  ensureStyle();
  if (closeReaderOverlay) return;

  const overlay = el('div', 'export-reader');
  overlay.tabIndex = -1;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Reading your comic');

  const top = el('div', 'export-reader-top');
  const counter = el('span', 'export-reader-count', '1 / 1');
  counter.setAttribute('aria-live', 'polite');
  const closeBtn = makeButton('✖ Close', 'export-pill');
  top.append(counter, closeBtn);

  const stage = el('div', 'export-reader-stage');
  const img = document.createElement('img');
  img.className = 'export-reader-page export-loading';
  img.alt = 'Comic page';
  const note = el('p', 'export-reader-note', '');
  stage.append(img, note);

  const bar = el('div', 'export-reader-bar');
  const backBtn = makeButton('◀ Back', 'export-big');
  const nextBtn = makeButton('Next ▶', 'export-big');
  // Only a page with something moving shows these two (the plan: Pause / Replay
  // in Read only). Hidden, they take no room, so a still page's bar is the same
  // as it always was.
  const pauseBtn = makeButton('Pause', 'export-pill');
  const replayBtn = makeButton('Replay', 'export-pill');
  pauseBtn.hidden = true;
  replayBtn.hidden = true;
  // Panel by panel is the reader's own setting: it is never written into the
  // comic, so a page is shown whole again the next time it is read.
  const wholeBtn = makeButton('Whole page', 'export-pill');
  wholeBtn.setAttribute('aria-pressed', 'true');
  const printBtn = makeButton('🖨️ Print', 'export-pill');
  const episodeBtn = makeButton('✨ Make another episode', 'export-pill');
  // A phone has no printer to send a comic to, so the button is left out
  // there rather than shown and unable to do anything.
  bar.append(
    backBtn, nextBtn, pauseBtn, replayBtn, wholeBtn,
    ...(isPhoneView() ? [] : [printBtn]), episodeBtn,
  );


  overlay.append(top, stage, bar);

  /** page index to JPEG data URL, for the page on screen and the next one */
  const cache = new Map();
  const start = editor.comic.pages.findIndex((p) => p.id === editor.currentPageId);
  let index = start < 0 ? 0 : start;
  let token = 0;
  let busy = false;
  let resizeTimer = 0;
  let closed = false;

  /** How wide to draw a page so it fills the reader's height. */
  function pictureWidth() {
    const { page } = editor.comic;
    const byHeight = Math.round((stage.clientHeight - 8) * (page.width / page.height));
    return Math.max(240, Math.min(byHeight, Math.max(240, stage.clientWidth - 24)));
  }

  /** Pages being drawn, so a page is never drawn twice at once. */
  const pending = new Map();
  /** Only one page is drawn at a time, to keep memory low (plan B7). */
  let queue = Promise.resolve();

  // --- ▶ Play cartoon: a button over each flipbook on the page ------------

  // --- Animations: one layer over the picture, and one for the panel covers --
  //
  // Both are sized and placed to sit exactly on the page picture, kept inline
  // so this file's stylesheet changes nothing outside openReader, and added
  // BEFORE the flipbook buttons so those stay on top and clickable.

  /** The moving things, drawn over the still page. */
  const motionHost = el('div');
  motionHost.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;';
  /** The panel-by-panel covers, over both the picture and the moving things. */
  const revealHost = el('div');
  revealHost.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;';
  stage.append(motionHost, revealHost);

  /**
   * The moving layers on screen: one per reading stop that has something
   * moving, so a covered panel's moves wait for it. `live` says whether that
   * layer is running now (a covered panel's is not).
   * @type {{ stop: number, layer: object, live: boolean }[]}
   */
  let motions = [];
  /** @type {null | { next(): boolean, showAll(): void, shown(): number, total(): number, destroy(): void }} */
  let reveal = null;
  /** Stop a half-made layer landing after its page has gone. */
  let motionToken = 0;
  /** The tab-hidden listener, while a moving page is on screen. */
  let hiddenWatch = null;
  /** True once the child presses Pause; the tab coming back must not restart it. */
  let userPaused = false;
  /** The reader's own choice, never written into the comic. */
  let whole = true;

  /** Put both layers exactly on the page picture, in the stage's own coordinates. */
  function placeLayers() {
    const stageBox = stage.getBoundingClientRect();
    const imgBox = img.getBoundingClientRect();
    for (const host of [motionHost, revealHost]) {
      host.style.left = `${Math.round(imgBox.left - stageBox.left)}px`;
      host.style.top = `${Math.round(imgBox.top - stageBox.top)}px`;
      host.style.width = `${Math.round(imgBox.width)}px`;
      host.style.height = `${Math.round(imgBox.height)}px`;
    }
  }

  /** Take the moving layers away: nothing left running, no nodes left behind. */
  function stopMotion() {
    motionToken += 1;
    if (hiddenWatch) {
      hiddenWatch();
      hiddenWatch = null;
    }
    const gone = motions;
    motions = [];
    for (const entry of gone) {
      try {
        entry.layer.destroy();
      } catch (e) {
        console.error(e);
      }
    }
    motionHost.textContent = '';
    pauseBtn.hidden = true;
    replayBtn.hidden = true;
    userPaused = false;
  }

  /** Take the panel covers away. */
  function stopReveal() {
    if (reveal) {
      const gone = reveal;
      reveal = null;
      try {
        gone.destroy();
      } catch (e) {
        console.error(e);
      }
    }
    revealHost.textContent = '';
  }

  /** Does Next still have a panel to uncover on this page? */
  function panelsLeft() {
    if (whole || !reveal) return false;
    return reveal.shown() < reveal.total();
  }

  /** The Next button waits for the last panel on the last page. */
  function updateNext() {
    const last = editor.comic.pages.length - 1;
    nextBtn.disabled = index === last && !panelsLeft();
  }

  /** Cover this page's panels again, from the top (or show it whole). */
  function buildReveal(page) {
    stopReveal();
    if (!page) {
      updateNext();
      return;
    }
    try {
      reveal = createReveal({
        host: revealHost,
        comic: editor.comic,
        page,
        whole,
        reducedMotion: prefersReducedMotion(window),
      });
    } catch (e) {
      console.error(e);
      reveal = null;
    }
    updateNext();
  }

  /** A page with nothing moving never gets a layer; a broken layer never breaks Read. */
  function hasMotion(page) {
    try {
      return pageHasMotion(page);
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  /**
   * One layer per reading stop, bottom first, each born held still. Only the
   * bottom layer paints the still page (what the page draws under the first
   * picture's lowest mover), because each layer's own still would otherwise sit
   * on top of the layer below and hide its moving things. The layers above it
   * carry a clear picture, their own movers and everything the page draws over
   * those movers, so a zooming background never paints over a character.
   *
   * The layers are always split by reading stop, whatever the reader is looking
   * at now: a page read whole simply plays them all, and switching to panel by
   * panel then holds the covered ones without building anything again. A page
   * with no stops to read is one group holding the whole page.
   * @param {object} page
   * @returns {Promise<{ stop: number, layer: object, live: boolean }[]>}
   */
  async function makeLayers(page) {
    const comic = editor.comic;
    const scale = motionHost.clientWidth / comic.page.width;
    const { groups, still } = motionGroups(comic, page, { whole: false });
    if (!groups.length) return [];
    let stillUrl = null;
    if (still) {
      try {
        stillUrl = await renderForLayer(comic, still, {
          width: Math.max(1, Math.round(comic.page.width * scale)),
          quality: 0.85,
        });
      } catch (e) {
        console.error(e);
        return [];
      }
    }
    const out = [];
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      const picture = i === 0
        ? (stillUrl ? async () => stillUrl : renderForLayer)
        : async () => CLEAR_PICTURE;
      let layer = null;
      try {
        layer = await mountMotion({
          host: motionHost,
          comic,
          page: group.page,
          assets: editor.assets,
          scale,
          reducedMotion: false,
          once: false,
          renderPageImage: picture,
        });
      } catch (e) {
        console.error(e);
      }
      if (!layer) continue;
      // A layer starts playing the moment it is mounted; hold it here, so a
      // panel that is still covered never shows a finished move when its turn
      // comes. play() resumes the moves it was holding, from where it stopped.
      try {
        layer.pause();
      } catch (e) {
        console.error(e);
      }
      out.push({ stop: group.stop, layer, live: false });
    }
    return out;
  }

  /** The last stop the reader can see; every stop when the page is read whole. */
  function shownStops() {
    if (whole || !reveal) return Infinity;
    return reveal.shown();
  }

  /** Run the layers of the stops on screen; hold the covered ones still. */
  function syncMotions() {
    const shown = shownStops();
    for (const entry of motions) {
      // Pause is the child's own switch: until Replay, nothing starts again.
      const awake = !userPaused && entry.stop < shown;
      if (awake === entry.live) continue;
      entry.live = awake;
      try {
        if (awake) entry.layer.play();
        else entry.layer.pause();
      } catch (e) {
        console.error(e);
      }
    }
  }

  /** Stop every layer, whether or not it is on screen. */
  function pauseMotions() {
    for (const entry of motions) {
      try {
        entry.layer.pause();
      } catch (e) {
        console.error(e);
      }
    }
  }

  /** Start again every layer that is on screen. */
  function playMotions() {
    for (const entry of motions) {
      if (!entry.live) continue;
      try {
        entry.layer.play();
      } catch (e) {
        console.error(e);
      }
    }
  }

  /**
   * Draw the finished still page, then the moving things over it, one layer per
   * reading stop. A page with nothing moving, and reduced motion, keep the
   * still page they have. Nothing runs on a panel that is still covered: its
   * layer is made, then held, and started when the reader uncovers it.
   * @param {object} page
   * @param {number} at
   */
  async function startMotion(page, at) {
    const mine = ++motionToken;
    placeLayers();
    if (prefersReducedMotion(window)) return;
    if (!hasMotion(page)) return;
    const made = await makeLayers(page);
    // The page was turned, resized or closed while the layers were being made.
    if (!made.length || closed || mine !== motionToken || at !== index) {
      for (const entry of made) {
        try {
          entry.layer.destroy();
        } catch (e) {
          console.error(e);
        }
      }
      return;
    }
    motions = made;
    pauseBtn.hidden = false;
    replayBtn.hidden = false;
    // Nothing runs while the tab is hidden; coming back does not overrule Pause.
    hiddenWatch = watchHidden(document, (hidden) => {
      if (!motions.length) return;
      if (hidden) pauseMotions();
      else if (!userPaused) playMotions();
    });
    if (!userPaused) syncMotions();
    placeLayers();
  }

  /**
   * The page as one picture, for the motion layer's own draws. The layer may
   * ask for a width; when it does not, the reader's picture width is used.
   * @param {object} comic
   * @param {object} page
   * @param {object} [opts]
   * @returns {Promise<string>}
   */
  function renderForLayer(comic, page, opts = {}) {
    return renderPageImage(comic, page, {
      width: opts.width || pictureWidth(),
      assets: editor.assets,
      quality: opts.quality || 0.8,
    });
  }

  /** A layer over the page picture that holds one ▶ button per flipbook. */
  const playLayer = el('div', 'flipbook-read-layer');
  playLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
  stage.append(playLayer);
  /** @type {Array<{ button: HTMLButtonElement, object: object }>} */
  let playButtons = [];

  /** Put every button over the real middle of its flipbook, on the picture's shown size. */
  function placePlayButtons() {
    if (!playButtons.length) return;
    const stageBox = stage.getBoundingClientRect();
    const imgBox = img.getBoundingClientRect();
    const pageSize = editor.comic.page;
    for (const { button, object } of playButtons) {
      // A turned box turns about its top-left corner, so its middle has moved.
      const centre = objectCentre(object);
      const cx = imgBox.left - stageBox.left + (centre.x / pageSize.width) * imgBox.width;
      const cy = imgBox.top - stageBox.top + (centre.y / pageSize.height) * imgBox.height;
      button.style.left = `${Math.round(cx)}px`;
      button.style.top = `${Math.round(cy)}px`;
    }
  }

  /** Forget the buttons: the page changed or the reader closed. */
  function clearPlayButtons() {
    playLayer.textContent = '';
    playButtons = [];
  }

  /** @param {object | undefined} page */
  function buildPlayButtons(page) {
    clearPlayButtons();
    if (!page || !Array.isArray(page.objects)) return;
    for (const object of page.objects) {
      if (!object || object.type !== 'flipbook') continue;
      const b = makeButton('▶ Play cartoon', 'flipbook-read-play');
      // Kept inline, so this file's stylesheet changes nothing outside openReader.
      b.style.cssText = [
        'position:absolute', 'left:0px', 'top:0px', 'transform:translate(-50%,-50%)',
        'min-height:44px', 'padding:8px 18px',
        'font:18px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif',
        'color:#2f2a3f', 'background:#ffe066', 'border:3px solid #2f2a3f',
        'border-radius:14px', 'cursor:pointer', 'pointer-events:auto',
        'box-shadow:0 4px 12px rgba(0,0,0,0.35)',
      ].join(';');
      b.addEventListener('click', () => {
        openViewer(object, { title: editor.comic.title, editor });
      });
      playLayer.append(b);
      playButtons.push({ button: b, object });
    }
    placePlayButtons();
  }

  /** @param {number} at @returns {Promise<string | null>} */
  function pictureFor(at) {
    if (cache.has(at)) return Promise.resolve(cache.get(at));
    if (pending.has(at)) return pending.get(at);
    const job = queue.then(async () => {
      // Skip pages the child has already clicked past while waiting.
      if (closed || (at !== index && at !== index + 1)) return null;
      const comic = editor.comic;
      const page = comic.pages[at];
      if (!page) return null;
      const url = await renderPageImage(comic, page, {
        width: pictureWidth(),
        assets: editor.assets,
        quality: 0.8,
      });
      cache.set(at, url);
      return url;
    });
    const settled = job.finally(() => pending.delete(at));
    pending.set(at, settled);
    queue = settled.catch(() => null);
    return settled;
  }

  /** Keep only the page on screen and the one after it in memory (plan B7). */
  function forgetOthers(keep) {
    for (const key of [...cache.keys()]) {
      if (key !== keep && key !== keep + 1) cache.delete(key);
    }
  }

  /** Resolves once the page picture has the size it will be shown at. */
  function pictureShown() {
    if (img.complete) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        img.removeEventListener('load', done);
        img.removeEventListener('error', done);
        resolve();
      };
      img.addEventListener('load', done);
      img.addEventListener('error', done);
    });
  }

  /**
   * Next uncovers one more panel, and only turns the page once this page has
   * nothing left to show. The whole page goes on to the next page at once.
   */
  function goNext() {
    if (!whole && reveal) {
      // `next()` uncovers one panel and says whether there was one to uncover.
      if (reveal.next()) {
        // The panel that has just appeared starts its moves now; the ones still
        // covered stay still.
        syncMotions();
        updateNext();
        return;
      }
    }
    showPage(index + 1);
  }

  /** @param {number} wanted */
  async function showPage(wanted, { quiet = false } = {}) {
    const comic = editor.comic;
    const last = comic.pages.length - 1;
    const at = Math.max(0, Math.min(last, wanted));
    index = at;
    const mine = ++token;
    // A new page: nothing from the old one keeps running.
    stopMotion();
    stopReveal();
    counter.textContent = `${at + 1} / ${comic.pages.length}`;
    backBtn.disabled = at === 0;
    nextBtn.disabled = at === last;
    buildPlayButtons(comic.pages[at]);
    if (!quiet) {
      note.textContent = '';
      // The switch starts as this page asks: panel by panel only when the page
      // was saved that way. It is the reader's setting, not the comic's.
      whole = comic.pages[at]?.reveal !== 'panels';
      wholeBtn.setAttribute('aria-pressed', String(whole));
    }
    img.classList.toggle('export-loading', !cache.has(at));
    try {
      const url = await pictureFor(at);
      if (closed || mine !== token) return;
      if (!url) return;
      img.src = url;
      img.classList.remove('export-loading');
      forgetOthers(at);
      pictureFor(at + 1).catch(() => {}); // have the next page ready
      // The finished still page first, then the moving things over it.
      await pictureShown();
      if (closed || mine !== token) return;
      placeLayers();
      buildReveal(comic.pages[at]);
      startMotion(comic.pages[at], at).catch((e) => console.error(e));
    } catch (e) {
      console.error(e);
      if (mine === token) {
        img.classList.remove('export-loading');
        note.textContent = 'Sorry, this page did not draw. Try the next one.';
      }
    }
  }

  // --- Print: every page on one sheet, portrait or landscape by its shape ---

  async function printAll() {
    if (busy) return;
    busy = true;
    printBtn.disabled = true;
    const sheet = el('div', 'export-print-sheet');
    sheet.setAttribute('aria-hidden', 'true');
    let done = false;
    const cleanUp = () => {
      if (done) return;
      done = true;
      window.removeEventListener('afterprint', cleanUp);
      sheet.remove();
      note.textContent = '';
    };
    try {
      const comic = editor.comic;
      const total = comic.pages.length;
      // The print CSS belongs to the page shape: landscape paper for Wide.
      const style = document.createElement('style');
      style.textContent = printCss(comic.page);
      sheet.append(style);
      for (let i = 0; i < total; i++) {
        note.textContent = `Making page ${i + 1} of ${total}…`;
        await breathe();
        const url = await renderPageImage(comic, comic.pages[i], {
          width: printImageWidth(comic.page),
          assets: editor.assets,
          quality: 0.9,
        });
        const pageImage = document.createElement('img');
        pageImage.className = 'export-print-page';
        pageImage.alt = `Page ${i + 1}`;
        pageImage.src = url;
        sheet.append(pageImage);
      }
      document.body.append(sheet);
      await Promise.all(
        [...sheet.querySelectorAll('img')].map((pageImage) => pageImage.decode().catch(() => {})),
      );
      note.textContent = 'The printer box should open.';
      window.addEventListener('afterprint', cleanUp);
      window.print();
      // Some browsers skip "afterprint" if the printer box is cancelled.
      setTimeout(cleanUp, 120000);
    } catch (e) {
      console.error(e);
      cleanUp();
      note.textContent = 'Sorry, printing did not work.';
    } finally {
      busy = false;
      printBtn.disabled = false;
    }
  }

  // --- Another episode: keep the cast, start fresh pages ------------------

  /** @param {number} number @returns {Promise<boolean>} */
  function askAboutEpisode(number) {
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.className = 'export-dialog';
      const text = el('p', 'export-dialog-text', `Start episode ${number}? Your characters come too.`);
      const buttons = el('div', 'export-dialog-buttons');
      const noBtn = makeButton('↩️ Keep reading', 'export-pill');
      const yesBtn = makeButton('✨ Yes, start it', 'export-big');
      buttons.append(noBtn, yesBtn);
      dialog.append(text, buttons);
      const finish = (answer) => {
        if (dialog.open) dialog.close();
        dialog.remove();
        resolve(answer);
      };
      noBtn.addEventListener('click', () => finish(false));
      yesBtn.addEventListener('click', () => finish(true));
      dialog.addEventListener('cancel', (e) => {
        e.preventDefault();
        finish(false);
      });
      document.body.append(dialog);
      dialog.showModal();
      yesBtn.focus();
    });
  }

  async function makeEpisode() {
    if (busy) return;
    const current = editor.comic;
    const number = nextEpisodeNumber(current.title);
    const yes = await askAboutEpisode(number);
    if (!yes) return;
    try {
      // Build it from the comic as it is right now, not from a saved copy.
      const nextComic = nextEpisodeComic(editor.comic);
      close();
      editor.loadComic(nextComic);
    } catch (e) {
      console.error(e);
      note.textContent = 'Sorry, the new episode did not start. Please try again.';
    }
  }

  // --- Wiring -------------------------------------------------------------

  function close() {
    if (closed) return;
    closed = true;
    token += 1;
    clearTimeout(resizeTimer);
    window.removeEventListener('resize', onResize);
    // Nothing keeps running, and nothing is left behind on the screen.
    stopMotion();
    stopReveal();
    motionHost.remove();
    revealHost.remove();
    overlay.remove();
    cache.clear();
    clearPlayButtons();
    playLayer.remove();
    img.removeAttribute('src');
    closeReaderOverlay = null;
    editor.requestRender();
  }
  closeReaderOverlay = close;

  closeBtn.addEventListener('click', close);
  backBtn.addEventListener('click', () => showPage(index - 1));
  nextBtn.addEventListener('click', goNext);
  pauseBtn.addEventListener('click', () => {
    if (!motions.length) return;
    userPaused = true;
    pauseMotions();
  });
  replayBtn.addEventListener('click', () => {
    if (!motions.length) return;
    userPaused = false;
    // Replay what the reader can see; a covered panel waits for its own turn.
    syncMotions();
    for (const entry of motions) {
      if (!entry.live) continue;
      try {
        entry.layer.replay();
      } catch (e) {
        console.error(e);
      }
    }
  });
  wholeBtn.addEventListener('click', () => {
    whole = !whole;
    wholeBtn.setAttribute('aria-pressed', String(whole));
    buildReveal(editor.comic.pages[index]);
    // Whole page: everything moves. Panel by panel: only the panels on screen.
    syncMotions();
  });
  printBtn.addEventListener('click', printAll);
  episodeBtn.addEventListener('click', makeEpisode);
  // The page picture changes size when it loads, so the ▶ buttons and the two
  // layers follow it.
  img.addEventListener('load', () => {
    placePlayButtons();
    placeLayers();
  });

  overlay.addEventListener('keydown', (e) => {
    // Keep every shortcut away from the editor while the reader is open.
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      showPage(index - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (nextBtn.disabled) return;
      goNext();
    }
  });

  function onResize() {
    clearTimeout(resizeTimer);
    placePlayButtons();
    placeLayers();
    resizeTimer = setTimeout(() => {
      cache.clear();
      showPage(index, { quiet: true });
    }, 250);
  }
  window.addEventListener('resize', onResize);

  document.body.append(overlay);
  overlay.focus();
  showPage(index);
}

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

registry.register({
  id: 'export-png',
  label: 'Save PNG',
  icon: '📤',
  group: 'page',
  order: 50,
  oneShot: true,
  activate: (editor) => openPicturePanel(editor),
});

registry.register({
  id: 'read',
  label: 'Read my comic',
  icon: '📖',
  group: 'page',
  order: 40,
  oneShot: true,
  shortcut: 'r',
  activate: (editor) => openReader(editor),
});
