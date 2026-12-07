/**
 * "Save as GIF" (plan H4 and H11, section 8.2).
 *
 * The page draws each frame of the flipbook on ONE hidden canvas with white
 * paper, reads its pixels and hands the buffer to a worker, waiting for the
 * worker's reply before drawing the next frame, so only one frame's pixels
 * exist at a time on the old laptop. The worker builds the GIF; if it cannot
 * be made or fails before the first frame, the same encoder runs on the page
 * thread instead. Cancel ends the worker at once.
 *
 * The drawing of a frame is passed in as `paint(ctx, frame, fit)`, so this
 * module never needs the flipbook renderer. Nothing is uploaded: the file
 * goes straight to the browser's downloads.
 *
 * Playing and changing frames are not edits, and neither is this: nothing here
 * touches the command stack or the comic.
 */
import { FLIP_SIZES, STAGE, toPlaybook } from '../../format/flipbook.js';
import { usedColors, buildPalette } from './palette.js';
import { frameDelays, gifRepeat, gifFileName, samples } from './gifTiming.js';
import { encodeFlipbook, moves, spriteColors } from './gifEncode.js';
import { paintAt } from './draw.js';

const STYLE_ID = 'flipbook-gif-style';
const PAPER = '#ffffff';
/** How long the worker has to answer 'start' before the page takes over. */
const READY_TIMEOUT_MS = 5000;
/** How long the download link lives before its object URL is released. */
const LINK_LIFETIME_MS = 1000;
/** A unique answer that means "the child pressed Cancel". */
const CANCELLED = { cancelled: true };

const CSS = `
.flipbook-gif {
  border: 4px solid #222222;
  border-radius: 22px;
  padding: 18px;
  max-width: min(520px, 94vw);
  font-family: system-ui, sans-serif;
}
.flipbook-gif::backdrop { background: rgba(0, 0, 0, 0.5); }
.flipbook-gif-row { display: flex; flex-direction: column; gap: 12px; }
.flipbook-gif-note { margin: 0; font: 600 18px/1.3 system-ui, sans-serif; color: #111111; }
.flipbook-gif-bar { width: min(420px, 78vw); height: 28px; }
.flipbook-gif-cancel {
  min-height: 44px;
  padding: 0 18px;
  font: 600 18px/1.1 system-ui, sans-serif;
  border: 3px solid #222222;
  border-radius: 14px;
  background: #f7f7f7;
  color: #111111;
  cursor: pointer;
}
`;

/** Put the module's one <style> element in the page, once. */
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/**
 * @param {number} done
 * @param {number} total
 * @returns {string}
 */
function progressText(done, total) {
  return `Making your GIF… ${done} of ${total}`;
}

/**
 * The small dialog with a progress bar and Cancel.
 * @param {number} total frames to encode
 */
function createProgressDialog(total) {
  ensureStyle();
  const dialog = document.createElement('dialog');
  dialog.className = 'flipbook-gif';
  dialog.setAttribute('aria-label', `Making your ${GIF_LABEL}`);

  const row = document.createElement('div');
  row.className = 'flipbook-gif-row';
  const note = document.createElement('p');
  note.className = 'flipbook-gif-note';
  note.textContent = progressText(0, total);
  const bar = document.createElement('progress');
  bar.className = 'flipbook-gif-bar';
  bar.max = total;
  bar.value = 0;
  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.className = 'flipbook-gif-cancel';
  cancelButton.textContent = '✖ Cancel';
  row.append(note, bar, cancelButton);
  dialog.append(row);
  document.body.append(dialog);

  /** @type {Array<() => void>} */
  const cancelHandlers = [];
  /** Do exactly what the Cancel button does. */
  const cancel = () => {
    for (const handler of cancelHandlers.slice()) handler();
  };
  cancelButton.addEventListener('click', cancel);
  // Escape is Cancel too, and must not reach the studio's own Escape handler
  // (fix 5).
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    event.stopPropagation();
    cancel();
  });

  return {
    open() {
      if (dialog.open) return;
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.open = true;
    },
    /**
     * @param {number} done
     * @param {number} count
     */
    setProgress(done, count) {
      bar.max = count;
      bar.value = done;
      note.textContent = progressText(done, count);
    },
    /** @param {() => void} handler */
    onCancel(handler) {
      cancelHandlers.push(handler);
    },
    close() {
      if (!dialog.isConnected) return;
      if (typeof dialog.close === 'function' && dialog.open) dialog.close();
      dialog.removeAttribute('open');
      dialog.remove();
    },
  };
}

/**
 * The stage fitted inside the GIF canvas, letterboxed like the page is.
 * @param {number} width
 * @param {number} height
 * @returns {{ x: number, y: number, scale: number, width: number, height: number }}
 */
function gifFit(width, height) {
  const scale = Math.min(width / STAGE.width, height / STAGE.height);
  const drawWidth = STAGE.width * scale;
  const drawHeight = STAGE.height * scale;
  return {
    x: (width - drawWidth) / 2,
    y: (height - drawHeight) / 2,
    scale,
    width: drawWidth,
    height: drawHeight,
  };
}

/**
 * One frame's hold as whole beats.
 * @param {object} frame
 * @returns {number}
 */
function holdOf(frame) {
  const hold = frame && frame.hold;
  return Number.isFinite(hold) && hold >= 1 ? Math.round(hold) : 1;
}

/**
 * A message port that answers one message at a time, in order. A worker that
 * dies (an 'error' or 'messageerror') answers null, so the caller can fall back
 * to the page thread at once instead of waiting for a reply that never comes
 * (fix 4).
 * @param {Worker} worker
 */
function createGifWorkerSession(worker) {
  const queue = [];
  /** @type {((value: object|null) => void)|null} */
  let waiter = null;
  /** @param {MessageEvent} event */
  const onMessage = (event) => {
    const data = (event && event.data) || {};
    if (waiter) {
      const next = waiter;
      waiter = null;
      next(data);
    } else queue.push(data);
  };
  /** The worker is gone: answer null rather than leave the wait hanging. */
  const onFailure = () => {
    if (waiter) {
      const next = waiter;
      waiter = null;
      next(null);
    } else queue.push(null);
  };
  worker.addEventListener('message', onMessage);
  worker.addEventListener('error', onFailure);
  worker.addEventListener('messageerror', onFailure);
  return {
    /**
     * @param {object} message
     * @param {Transferable[]} [transfer]
     */
    send(message, transfer) {
      worker.postMessage(message, transfer || []);
    },
    /** @returns {Promise<object|null>} the worker's next message, or null when it failed */
    next() {
      return new Promise((resolve) => {
        if (queue.length) resolve(queue.shift());
        else waiter = resolve;
      });
    },
    close() {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onFailure);
      worker.removeEventListener('messageerror', onFailure);
    },
  };
}

/**
 * Give up on a promise that never answers, so a dead worker cannot hang the
 * child's click.
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T|null>}
 */
function withTimeout(promise, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

/**
 * Encode the flipbook in the worker: one frame in flight, one buffer at a time.
 * @param {Worker} worker
 * @param {{
 *   width: number, height: number, palette: number[][], repeat: number,
 *   moments: object[], delayOf: (i: number) => number,
 *   render: (moment: object) => Uint8ClampedArray,
 *   onProgress: (done: number, total: number) => void,
 *   isCancelled: () => boolean,
 * }} job
 * @param {Promise<typeof CANCELLED>} cancelPromise
 * @returns {Promise<Uint8Array|typeof CANCELLED|null>} null when the worker failed
 */
async function encodeWithWorker(worker, job, cancelPromise) {
  const session = createGifWorkerSession(worker);
  /** @template T @param {Promise<T>} promise @returns {Promise<T|typeof CANCELLED>} */
  const wait = (promise) => Promise.race([promise, cancelPromise]);
  try {
    session.send({ type: 'start', width: job.width, height: job.height, palette: job.palette, repeat: job.repeat });
    const opened = await wait(withTimeout(session.next(), READY_TIMEOUT_MS));
    if (opened === CANCELLED) return CANCELLED;
    if (!opened || opened.type !== 'ready') return null;

    for (let i = 0; i < job.moments.length; i += 1) {
      const rgba = job.render(job.moments[i]);
      if (job.isCancelled()) return CANCELLED;
      // Hand the pixels over rather than copying them.
      const pixels = rgba.buffer;
      session.send({ type: 'frame', pixels, delay: job.delayOf(i) }, [pixels]);
      const reply = await wait(session.next());
      if (reply === CANCELLED) return CANCELLED;
      if (!reply || reply.type !== 'frame-done') return null;
      job.onProgress(i + 1, job.moments.length);
    }

    session.send({ type: 'finish' });
    const done = await wait(session.next());
    if (done === CANCELLED) return CANCELLED;
    if (!done || done.type !== 'done' || !done.bytes) return null;
    return new Uint8Array(done.bytes);
  } finally {
    session.close();
  }
}

/**
 * Hand a Blob to the browser's downloads and release the URL afterwards.
 * @param {Blob} blob
 * @param {string} name
 */
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), LINK_LIFETIME_MS);
}

/**
 * Give a canvas's memory back straight away, for the old laptop.
 * @param {HTMLCanvasElement} canvas
 */
function freeCanvas(canvas) {
  canvas.width = 0;
  canvas.height = 0;
  canvas.remove();
}

/**
 * The words on the export: the file is silent, and says so.
 */
export const GIF_LABEL = 'Animated GIF · silent';

/**
 * Every distinct sprite picture a book draws with, as RGBA pixels, for the
 * palette. Each is drawn at most 256 px on a throwaway canvas, so a big
 * picture costs little; a sprite that cannot be read is skipped.
 * @param {{ actors?: object[] }} book a playbook
 * @param {((key: string) => CanvasImageSource | null) | null} sprites
 * @returns {Uint8ClampedArray[]}
 */
function spritePixels(book, sprites) {
  if (typeof sprites !== 'function') return [];
  const out = [];
  const seen = new Set();
  for (const actor of book.actors || []) {
    for (const key of (actor && actor.keys) || []) {
      if (!key || typeof key.sprite !== 'string' || seen.has(key.sprite)) continue;
      seen.add(key.sprite);
      const image = sprites(key.sprite);
      if (!image) continue;
      const w = Math.min(256, image.naturalWidth || image.width || 0);
      const h = Math.min(256, image.naturalHeight || image.height || 0);
      if (!w || !h) continue;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0, w, h);
      out.push(ctx.getImageData(0, 0, w, h).data);
      freeCanvas(canvas);
    }
  }
  return out;
}

/**
 * Make the flipbook's GIF and download it.
 * @param {object} flipbook the flipbook body ({ fps, loop, pingpong, frames, actors })
 * @param {{
 *   title?: string,
 *   paint: (ctx: CanvasRenderingContext2D, frame: object, fit: object) => void,
 *   makeWorker?: () => Worker,
 *   sprites?: ((key: string) => CanvasImageSource | null) | null,
 * }} options
 * @returns {Promise<boolean|null>} true when the file was handed over, null when cancelled, false when it failed
 */
export async function saveGif(flipbook, options = {}) {
  const {
    title = '',
    paint,
    makeWorker = () => new Worker(new URL('./gifWorker.js', import.meta.url)),
    sprites = null,
  } = options;
  if (typeof paint !== 'function') throw new Error('saveGif needs a paint function.');
  const frames = flipbook && Array.isArray(flipbook.frames) ? flipbook.frames : [];
  if (!frames.length) return false;

  const book = toPlaybook(flipbook);
  const sampled = moves(book);
  // A book of drawings that only runs forwards keeps today's exact path and
  // bytes: one GIF frame per drawing, frameDelays. A book with an actor, or a
  // there-and-back book, is sampled so every change lands on a GIF frame.
  const moments = sampled ? samples(book) : frames;
  const delays = sampled ? null : frameDelays(frames.map(holdOf), flipbook && flipbook.fps);
  // Pen colours first and exact; a sprite's own shades after them, chosen by
  // gifenc's quantiser, so the palette fits a picture without spoiling a pen.
  const palette = buildPalette([...usedColors(book), ...spriteColors(spritePixels(book, sprites))]);
  const repeat = gifRepeat(Boolean(flipbook && flipbook.loop));

  const width = FLIP_SIZES.gifWidth;
  const height = FLIP_SIZES.gifHeight;

  // One hidden canvas for the whole run, white paper, plain 2D.
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.hidden = true;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const fit = gifFit(width, height);

  /**
   * Draw one moment and read its pixels. A drawing-only book hands the frame
   * to `paint`, exactly as before; an actor book paints the film at `ms`
   * through draw.paintAt, the same painter Play uses.
   * @param {object} moment a raw frame, or a sample { ms, f }
   * @returns {Uint8ClampedArray}
   */
  function render(moment) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    if (sampled && book.actors.length) {
      paintAt(ctx, book, moment.ms, fit, { sprites, paper: PAPER });
    } else if (sampled) {
      paint(ctx, frames[moment.f], fit);
    } else {
      paint(ctx, moment, fit);
    }
    return ctx.getImageData(0, 0, width, height).data;
  }

  const dialog = createProgressDialog(moments.length);
  dialog.open();

  /** @type {Worker|null} */
  let worker = null;
  let cancelled = false;
  /** @type {(value: typeof CANCELLED) => void} */
  let stopWaiting = () => {};
  const cancelPromise = new Promise((resolve) => {
    stopWaiting = resolve;
  });

  function stopWorker() {
    if (!worker) return;
    try {
      worker.terminate();
    } catch {
      // The worker was already gone; nothing to stop.
    }
    worker = null;
  }

  dialog.onCancel(() => {
    if (cancelled) return;
    cancelled = true;
    stopWorker();
    stopWaiting(CANCELLED);
  });

  try {
    try {
      worker = typeof makeWorker === 'function' ? makeWorker() : null;
    } catch (e) {
      console.warn(e);
      worker = null; // no worker here: the page thread does the work
    }

    let bytes = null;
    if (worker) {
      bytes = await encodeWithWorker(
        worker,
        {
          width,
          height,
          palette,
          repeat,
          moments,
          delayOf: (i) => (delays ? delays[i] : moments[i].delay),
          render,
          onProgress: (done, total) => dialog.setProgress(done, total),
          isCancelled: () => cancelled,
        },
        cancelPromise,
      );
      stopWorker();
      if (bytes === CANCELLED || cancelled) {
        dialog.close();
        freeCanvas(canvas);
        return null;
      }
    }

    if (!bytes) {
      // No worker, or it failed before the first frame: same encoder, here.
      // It gets the same palette the worker was given, sprites and all, or a
      // picture's colours would go missing only on the slow machine.
      bytes = await encodeFlipbook(flipbook, {
        width,
        height,
        palette,
        render,
        onProgress: (done, total) => dialog.setProgress(done, total),
        isCancelled: () => cancelled,
      });
    }

    if (cancelled || !bytes) {
      dialog.close();
      freeCanvas(canvas);
      return null;
    }

    download(new Blob([bytes], { type: 'image/gif' }), gifFileName(title));
    dialog.close();
    freeCanvas(canvas);
    return true;
  } catch (e) {
    console.warn(e);
    dialog.close();
    freeCanvas(canvas);
    return false;
  } finally {
    stopWorker();
  }
}
