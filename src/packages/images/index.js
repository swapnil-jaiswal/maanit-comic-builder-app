/**
 * Images package (plan item B3, plan B2 point 3): import a picture from a
 * file or the webcam, clean the paper, and put it on the page.
 *
 * - Every picture is re-encoded through a canvas on the way in, which shrinks
 *   it to 1600 px on the long side and drops EXIF data such as where the
 *   photo was taken. The bytes go into the image store (editor.assets) and
 *   the comic only keeps the hash, as docs/FORMAT.md requires.
 * - A new picture is added in one undo step: the asset entry and the object.
 * - Plan B11 keeps photos of children out of published comics; that is the
 *   parent's rule, so this package only offers the tools, not face checks.
 */
import { addObject } from '../../core/edits.js';
import { registry } from '../../core/registry.js';
import { renderers } from '../../core/renderers.js';
import { createObject } from '../../format/comic.js';
import { addAssetCommand } from '../../core/assetEdits.js';
import { makePaperTransparent, paperToWhite } from './cleanup.js';
import { checkPictureBytes, checkPictureFile } from './files.js';
import { fitInside, placeOnPage } from './resize.js';
import { clipboardPicture, hasAppMarker, objectsFallbackPasted, pastePlace, rememberPanel, rememberedPanel } from './paste.js';
import { placement } from '../../core/placeInPanel.js';
import { guessKind, pictureStats, suggestName } from './smartImport.js';
import { cropToCover } from './cropCover.js';
import { backgroundProblem, removeBackground, trimTransparent } from '../mychars/background.js';
import { addPictureCharacter } from '../mychars/save.js';
import { saveToCast } from '../mychars/cast.js';
import { castStoreFor, openPictureStep } from '../mychars/index.js';
import { cardModel, renderPasteCard } from './pasteCard.js';
import { isTouchView } from '../../core/shareFile.js';

/** How much the "Clean paper" button whitens the paper. */
const CLEAN_STRENGTH = 0.8;
/** Brightness that counts as paper for "See-through paper". */
const TRANSPARENT_LEVEL = 236;
/** JPEG quality for pictures without transparency. */
const JPEG_QUALITY = 0.88;
/** Grey for a picture whose bytes went missing. */
const MISSING_FILL = '#eeeeee';
const MISSING_TEXT = '🖼️ missing picture';

// --------------------------------------------------------------- renderer ---

/**
 * Load a stored picture into an <img>, ready for Fabric to draw. The object
 * URL is revoked as soon as the bitmap is in memory: the decoded image stays
 * usable, and the old laptop does not keep the bytes twice.
 *
 * Every redraw, every copy of one pose and the picture character renderer all
 * come through here, so one hash is read from the store and decoded once.
 * @param {import('../../core/assets.js').AssetStore | null} assets
 * @param {string} hash
 * @returns {Promise<HTMLImageElement | null>}
 */
export function loadPicture(assets, hash) {
  if (!assets || typeof hash !== 'string' || !hash) return Promise.resolve(null);
  // Pictures are named by their bytes, so a decoded one can be reused by every
  // redraw. Keep only a few, newest last, to stay light on the old laptop.
  const cached = decoded.get(hash);
  if (cached) {
    decoded.delete(hash);
    decoded.set(hash, cached);
    return cached;
  }
  const p = decodePicture(assets, hash);
  decoded.set(hash, p);
  p.then((img) => { if (!img) decoded.delete(hash); }, () => decoded.delete(hash));
  while (decoded.size > DECODED_KEEP) decoded.delete(decoded.keys().next().value);
  return p;
}

/** How many decoded pictures to keep for redraws. */
const DECODED_KEEP = 6;
/** @type {Map<string, Promise<HTMLImageElement | null>>} */
const decoded = new Map();

/** @returns {Promise<HTMLImageElement | null>} */
async function decodePicture(assets, hash) {
  const blob = await assets.get(hash);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  try {
    const img = document.createElement('img');
    img.src = url;
    if (typeof img.decode === 'function') {
      try {
        await img.decode();
      } catch {
        await loaded(img);
      }
    } else {
      await loaded(img);
    }
    return img.naturalWidth > 0 ? img : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** @param {HTMLImageElement} img @returns {Promise<void>} */
function loaded(img) {
  return new Promise((resolve, reject) => {
    if (img.complete && img.naturalWidth > 0) return resolve();
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('The picture could not be read.'));
  });
}

/**
 * The stand-in for a picture whose bytes are not in the store any more
 * (a comic copied without its images).
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @param {number} w
 * @param {number} h
 */
function missingPicture(ctx, w, h) {
  const { fabric } = ctx;
  const box = new fabric.Rect({
    left: 0,
    top: 0,
    width: w,
    height: h,
    fill: MISSING_FILL,
    stroke: '#b4b4b4',
    strokeWidth: 3,
    strokeDashArray: [14, 10],
    selectable: false,
    evented: false,
  });
  const fontSize = Math.max(12, Math.min(30, Math.round(Math.min(w, h) / 7)));
  const words = new fabric.Textbox(MISSING_TEXT, {
    left: 10,
    top: Math.max(6, Math.round(h / 2 - fontSize)),
    width: Math.max(20, w - 20),
    fontFamily: 'system-ui, sans-serif',
    fontSize,
    fill: '#7a7a7a',
    textAlign: 'center',
    objectCaching: false,
    selectable: false,
    evented: false,
  });
  return ctx.fixedGroup([box, words], w, h);
}

/** Scale a picture so its pixels fill a w x h box. */
function fitImage(image, w, h) {
  const el = image.getElement();
  const naturalW = el.naturalWidth || el.width || w;
  const naturalH = el.naturalHeight || el.height || h;
  image.set({ width: naturalW, height: naturalH, cropX: 0, cropY: 0, scaleX: w / naturalW, scaleY: h / naturalH });
}

/** @type {import('../../core/renderers.js').ObjectRenderer} */
const imageRenderer = {
  type: 'image',

  /**
   * @param {object} object a format v1 image object
   * @param {import('../../core/renderers.js').RenderContext} ctx
   */
  async create(object, ctx) {
    const { fabric } = ctx;
    const w = Math.max(1, Math.round(object.w));
    const h = Math.max(1, Math.round(object.h));
    /** @type {HTMLImageElement | null} */
    let element = null;
    try {
      element = await loadPicture(ctx.assets, object.assetHash);
    } catch (e) {
      console.error(`Could not load picture ${object.assetHash}:`, e);
    }
    if (!element) return missingPicture(ctx, w, h);
    // Fabric's width and height on an image are a crop of its pixels, not a
    // size, so the picture keeps its own pixel size and is scaled to the box
    // inside a fixed group (the core resets the outer group's scale to 1).
    const image = new fabric.FabricImage(element, { left: 0, top: 0, objectCaching: false });
    fitImage(image, w, h);
    const group = ctx.fixedGroup([image], w, h);
    group.comicHash = object.assetHash;
    group.comicCtx = ctx;
    return group;
  },

  /**
   * A move or resize only changes the box; the bitmap is already in memory,
   * so there is no need to read and decode the picture again.
   * @param {object} view
   * @param {object} object
   */
  update(view, object) {
    if (!view || !view.comicHash || view.comicHash !== object.assetHash) return 'rebuild'; // incl. the missing-picture group
    const w = Math.max(1, Math.round(object.w));
    const h = Math.max(1, Math.round(object.h));
    const [image] = view.getObjects();
    if (!image) return 'rebuild';
    fitImage(image, w, h);
    image.set({ left: 0, top: 0, angle: 0, flipX: false, flipY: false });
    view.comicCtx.replaceGroupParts(view, [image], w, h);
    return undefined;
  },
};

renderers.register(imageRenderer);

// ---------------------------------------------------------------- adding ---

/**
 * Put a re-encoded picture on the current page in one undo step, then select
 * it. Inside a panel (`panelId`) it is fitted in that panel; otherwise it
 * lands where the picture tool puts a new picture.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {Blob} blob PNG or JPEG bytes, already sized to `width` x `height`
 * @param {number} width
 * @param {number} height
 * @param {() => boolean} [stillWanted] false to drop the picture (a paste that was cancelled)
 * @param {{ panelId?: string | null, label?: string }} [place] the panel to go
 *   into and the undo label; the defaults keep the picture tool unchanged
 */
export async function addPicture(editor, blob, width, height, stillWanted = () => true, { panelId = null, label = 'add picture' } = {}) {
  if (!editor.assets) throw new Error('Pictures cannot be saved yet. Please try again in a moment.');
  // Remember where the child asked for it: saving takes a moment, and the
  // picture must never land in another comic or on another page.
  const comic = editor.comic;
  const page = editor.currentPage;
  const entry = await editor.assets.put(blob, { width, height });
  if (!stillWanted() || editor.comic !== comic || !comic.pages.includes(page)) return null;
  // A panel can be removed while the bytes were being saved, so it is looked
  // up again here; a panel that is gone means the page, as before.
  const panel = panelId && Array.isArray(page.panels)
    ? page.panels.find((one) => one && one.id === panelId) || null
    : null;
  const size = panel
    ? pastePlace(width, height, comic.page, panel)
    : placeOnPage(width, height, comic.page.width, comic.page.height);
  const object = createObject('image', {
    assetHash: entry.hash,
    x: size.x,
    y: size.y,
    w: size.w,
    h: size.h,
    panelId: size.panelId || null,
  });
  editor.stack.transaction(label, () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(addObject(comic, page.id, object));
  });
  editor.select([object.id]);
  return object;
}

// ------------------------------------------------------------- the tool ----

let ui = null;

registry.register({
  id: 'image',
  label: 'Picture',
  icon: '🖼️',
  group: 'add',
  shortcut: 'i',
  order: 40,
  oneShot: true,
  activate() {
    if (ui) ui.openChooser();
  },
});

// ------------------------------------------------------------------ UI -----

const CSS = `
.images-pop {
  position: fixed;
  z-index: 60;
  left: 50%;
  top: 76px;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  background: #ffffff;
  border: 3px solid #222222;
  border-radius: 18px;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.28);
  font-family: system-ui, sans-serif;
}
.images-pop[hidden] { display: none; }
.images-btn {
  font: 600 18px/1.15 system-ui, sans-serif;
  min-height: 48px;
  padding: 0 18px;
  border: 3px solid #222222;
  border-radius: 14px;
  background: #f7f7f7;
  color: #111111;
  cursor: pointer;
}
.images-btn:hover { background: #e8f1ff; }
.images-btn[aria-pressed='true'] { background: #ffe680; }
.images-btn:disabled { opacity: 0.55; cursor: default; }
.images-msg {
  margin: 0;
  max-width: 290px;
  font: 600 16px/1.3 system-ui, sans-serif;
  color: #a41b1b;
}
.images-msg[hidden] { display: none; }
.images-dialog {
  border: 4px solid #222222;
  border-radius: 22px;
  padding: 16px;
  max-width: min(700px, 94vw);
  font-family: system-ui, sans-serif;
}
.images-dialog::backdrop { background: rgba(0, 0, 0, 0.5); }
.images-stage { display: flex; flex-direction: column; gap: 12px; }
.images-stage[hidden] { display: none; }
.images-title { margin: 0; font: 700 20px/1.2 system-ui, sans-serif; }
.images-note { margin: 0; font: 500 16px/1.3 system-ui, sans-serif; color: #333333; }
.images-video { width: 100%; max-height: 50vh; background: #000000; border-radius: 14px; }
.images-preview { max-width: 100%; max-height: 50vh; border-radius: 14px; background: #ffffff; border: 2px solid #dddddd; }
.images-row { display: flex; flex-wrap: wrap; gap: 10px; }
`;

/** Add the package's one <style> element, once. */
function injectStyle() {
  if (document.getElementById('images-style')) return;
  const style = document.createElement('style');
  style.id = 'images-style';
  style.textContent = CSS;
  document.head.append(style);
}

/**
 * @param {string} label
 * @param {string} [extraClass]
 * @returns {HTMLButtonElement}
 */
function button(label, extraClass) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = extraClass ? `images-btn ${extraClass}` : 'images-btn';
  el.textContent = label;
  return el;
}

/**
 * The picture chooser, the camera and the clean-up step.
 * @param {import('../../core/editor.js').Editor} editor
 */
function createUi(editor) {
  // --- the popover -------------------------------------------------------
  const pop = document.createElement('div');
  pop.className = 'images-pop';
  pop.hidden = true;
  pop.setAttribute('role', 'toolbar');
  pop.setAttribute('aria-label', 'Add a picture');
  const fileButton = button('📁 From file');
  const cameraButton = button('📷 Camera');
  // On a phone the camera app is the reliable way to take a photo: a second
  // file input with `capture` opens it straight away, and the bytes come back
  // through the same checks as any other picture.
  const photoButton = button('📷 Take a photo');
  const photoInput = document.createElement('input');
  photoInput.type = 'file';
  photoInput.accept = 'image/*';
  photoInput.setAttribute('capture', 'environment');
  photoInput.dataset.capturePhoto = '';
  photoInput.hidden = true;
  const popMessage = document.createElement('p');
  popMessage.className = 'images-msg';
  popMessage.hidden = true;
  popMessage.setAttribute('role', 'status');
  pop.append(fileButton, cameraButton, ...(isTouchView() ? [photoButton] : []), popMessage);

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg';
  input.hidden = true;

  // --- the dialog --------------------------------------------------------
  const dialog = document.createElement('dialog');
  dialog.className = 'images-dialog';
  dialog.setAttribute('aria-label', 'Your picture');

  const heading = document.createElement('h2');
  heading.className = 'images-title';
  heading.textContent = 'Your picture';
  const note = document.createElement('p');
  note.className = 'images-note';

  const cameraStage = document.createElement('div');
  cameraStage.className = 'images-stage';
  const video = document.createElement('video');
  video.className = 'images-video';
  video.muted = true;
  video.setAttribute('playsinline', '');
  video.setAttribute('autoplay', '');
  const cameraRow = document.createElement('div');
  cameraRow.className = 'images-row';
  const takeButton = button('📸 Take picture');
  const cameraCancel = button('✖️ Cancel');
  cameraRow.append(takeButton, cameraCancel);
  cameraStage.append(video, cameraRow);

  const previewStage = document.createElement('div');
  previewStage.className = 'images-stage';
  const pictureWrap = document.createElement('div');
  pictureWrap.className = 'images-row';
  const modesRow = document.createElement('div');
  modesRow.className = 'images-row';
  const cleanButton = button('📄 Clean paper');
  const seeThroughButton = button('✂️ See-through paper');
  const originalButton = button('↩️ Original');
  modesRow.append(cleanButton, seeThroughButton, originalButton);
  const addRow = document.createElement('div');
  addRow.className = 'images-row';
  const addButton = button('✅ Add to page');
  const previewCancel = button('✖️ Cancel');
  addRow.append(addButton, previewCancel);
  previewStage.append(pictureWrap, modesRow, addRow);

  dialog.append(heading, note, cameraStage, previewStage);

  document.body.append(pop, input, dialog);
  // A finger on the glass gets the camera app; a laptop with a mouse does not
  // see the extra button or input at all.
  if (photoButton.isConnected) document.body.append(photoInput);

  // --- state -------------------------------------------------------------
  /** @type {HTMLCanvasElement | null} the one full-size working canvas */
  let work = null;
  /** @type {ImageData | null} the picture as it came in, for switching modes */
  let pristine = null;
  /** @type {'original' | 'clean' | 'transparent'} */
  let mode = 'original';
  /** @type {MediaStream | null} */
  let stream = null;
  /** Bumped so a late camera answer for a closed dialog is thrown away. */
  let cameraTicket = 0;

  const MODE_BUTTONS = {
    original: originalButton,
    clean: cleanButton,
    transparent: seeThroughButton,
  };

  /** @param {string} text */
  function say(text) {
    note.textContent = text;
  }

  function clearMessage() {
    popMessage.textContent = '';
    popMessage.hidden = true;
  }

  /** @param {string} text */
  function warn(text) {
    popMessage.textContent = text;
    popMessage.hidden = false;
  }

  function closePopover() {
    pop.hidden = true;
  }

  function openChooser() {
    clearMessage();
    pop.hidden = false;
    fileButton.focus();
  }

  function stopCamera() {
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    video.srcObject = null;
  }

  /** Free the working canvas and the picture's pixels (old laptop memory). */
  function releaseWork() {
    if (work) {
      work.width = 0;
      work.height = 0;
      if (work.parentNode) work.parentNode.removeChild(work);
      work = null;
    }
    pristine = null;
  }

  /** @param {'camera' | 'preview'} stage */
  function showStage(stage) {
    cameraStage.hidden = stage !== 'camera';
    previewStage.hidden = stage !== 'preview';
    heading.textContent = stage === 'camera' ? 'Take a picture' : 'Your picture';
  }

  /**
   * Show a decoded picture (a file or a webcam frame) at its fitted size.
   * @param {CanvasImageSource & { width?: number, height?: number }} image
   * @param {number} width
   * @param {number} height
   */
  function beginPreview(image, width, height) {
    const size = fitInside(width, height);
    releaseWork();
    const canvas = document.createElement('canvas');
    canvas.className = 'images-preview';
    canvas.width = size.width;
    canvas.height = size.height;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Your picture, ready to clean up');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser cannot show the picture.');
    context.drawImage(image, 0, 0, size.width, size.height);
    work = canvas;
    pristine = null;
    mode = 'original';
    setMode('original');
    pictureWrap.replaceChildren(canvas);
    say(`${size.width} × ${size.height} pixels. Clean it up, then add it to the page.`);
    showStage('preview');
  }

  /** @param {'original' | 'clean' | 'transparent'} next */
  function setMode(next) {
    if (!work) return;
    const context = work.getContext('2d');
    if (!context) return;
    if (!pristine) pristine = context.getImageData(0, 0, work.width, work.height);
    context.putImageData(pristine, 0, 0); // back to the picture as it came in
    if (next !== 'original') {
      const frame = context.getImageData(0, 0, work.width, work.height);
      if (next === 'clean') paperToWhite(frame.data, { strength: CLEAN_STRENGTH });
      else {
        // Photos of paper are grey, not white: whiten first, then clear it.
        paperToWhite(frame.data, { strength: CLEAN_STRENGTH });
        makePaperTransparent(frame.data, TRANSPARENT_LEVEL);
      }
      context.putImageData(frame, 0, 0);
    }
    mode = next;
    for (const [name, el] of Object.entries(MODE_BUTTONS)) {
      el.setAttribute('aria-pressed', String(name === next));
    }
  }

  /** The pixel size of whatever we decoded: a bitmap, a video frame or an image. */
  function sizeOf(image) {
    if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
      return { width: image.width, height: image.height };
    }
    if (image instanceof HTMLVideoElement) return { width: image.videoWidth, height: image.videoHeight };
    return { width: image.naturalWidth || image.width || 0, height: image.naturalHeight || image.height || 0 };
  }

  /** @param {CanvasImageSource} image @returns {Promise<void>} */
  async function decodeToPreview(image) {
    const size = sizeOf(image);
    if (!size.width || !size.height) throw new Error('That picture is empty.');
    beginPreview(image, size.width, size.height);
  }

  /**
   * Read a picked file, already checked, and show it. Every picture goes
   * through a canvas here, which is what drops its EXIF data.
   * @param {File} file
   */
  async function openFile(file) {
    try {
      // Read the bytes, not the name: a text file called photo.png is refused
      // here, before anything tries to decode it.
      const checked = await checkPictureBytes(file);
      if (!checked.ok) {
        warn(checked.message);
        tell(checked.message);
        pop.hidden = false;
        return;
      }
      const drawn =
        typeof createImageBitmap === 'function'
          ? await createImageBitmap(file, { imageOrientation: 'from-image' })
          : await loadFileImage(file);
      try {
        await decodeToPreview(drawn);
      } finally {
        if (typeof ImageBitmap !== 'undefined' && drawn instanceof ImageBitmap) drawn.close();
      }
      if (!dialog.open) dialog.showModal();
    } catch (e) {
      console.error('Could not read the picture:', e);
      warn('That picture could not be read. Please try another one.');
      pop.hidden = false;
    }
  }

  /**
   * @param {File} file
   * @returns {Promise<HTMLImageElement>}
   */
  async function loadFileImage(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = document.createElement('img');
      img.src = url;
      if (typeof img.decode === 'function') {
        await img.decode();
        return img;
      }
      await loaded(img);
      return img;
    } finally {
      // The <img> keeps its decoded bitmap; only the URL goes away.
      setTimeout(() => URL.revokeObjectURL(url), 0);
    }
  }

  /** Open the dialog and start the webcam. */
  async function openCamera() {
    closePopover();
    showStage('camera');
    say('Starting the camera…');
    takeButton.disabled = true;
    if (!dialog.open) dialog.showModal();
    const ticket = cameraTicket + 1;
    cameraTicket = ticket;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      note.textContent = 'This computer has no camera we can use. You can use “📁 From file” instead.';
      return;
    }
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 } },
        audio: false,
      });
      if (ticket !== cameraTicket || !dialog.open) {
        for (const track of media.getTracks()) track.stop();
        return;
      }
      stream = media;
      video.srcObject = media;
      await video.play().catch(() => {});
      if (!video.videoWidth) await new Promise((resolve) => setTimeout(resolve, 300));
      takeButton.disabled = false;
      say('Hold your drawing up to the camera, then press “📸 Take picture”. Ask a grown-up before you add a photo of a person.');
    } catch (e) {
      console.error('The camera did not start:', e);
      note.textContent =
        e && e.name === 'NotAllowedError'
          ? 'The camera needs permission. Ask a grown-up to allow it, or use “📁 From file”.'
          : 'The camera did not start. You can use “📁 From file” instead.';
    }
  }

  async function takePicture() {
    if (!video.videoWidth || !video.videoHeight) {
      say('The camera is still starting. One moment…');
      return;
    }
    try {
      await decodeToPreview(video);
      stopCamera();
      cameraTicket += 1;
    } catch (e) {
      console.error('Could not take the picture:', e);
      say('That did not work. Please try again.');
    }
  }

  /** @param {HTMLCanvasElement} canvas @param {string} mime */
  function toBlob(canvas, mime) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('The picture could not be saved.'));
        },
        mime,
        mime === 'image/jpeg' ? JPEG_QUALITY : undefined,
      );
    });
  }

  /** Is any pixel of the canvas see-through? */
  function hasSeeThrough(canvas) {
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
    return false;
  }

  /** Goes up whenever an add is cancelled, so a slow save is dropped. */
  let addTicket = 0;

  async function addToPage() {
    if (!work) return;
    addButton.disabled = true;
    const ticket = ++addTicket;
    try {
      // Anything see-through needs PNG; a plain photo stays a small JPEG.
      const mime = mode === 'transparent' || hasSeeThrough(work) ? 'image/png' : 'image/jpeg';
      const blob = await toBlob(work, mime);
      // Cancelling (closing the dialog) while it saves means "do not add".
      if (ticket !== addTicket) return;
      await addPicture(editor, blob, work.width, work.height, () => ticket === addTicket);
      if (ticket === addTicket) dialog.close();
    } catch (e) {
      console.error('Could not add the picture:', e);
      say(e && e.message ? e.message : 'The picture could not be added. Please try again.');
    } finally {
      addButton.disabled = false;
    }
  }

  // --- wiring ------------------------------------------------------------
  fileButton.addEventListener('click', () => {
    clearMessage();
    input.value = '';
    input.click();
  });

  /**
   * One picked file — from the file picker or from the camera app — checked
   * before anything tries to read it.
   * @param {File | null | undefined} file
   * @param {HTMLInputElement} from the input it came from
   */
  function pickedFile(file, from) {
    from.value = '';
    if (!file) return;
    const result = checkPictureFile(file);
    if (!result.ok) {
      pop.hidden = false;
      warn(result.message);
      return;
    }
    closePopover();
    openFile(file);
  }

  input.addEventListener('change', () => pickedFile(input.files && input.files[0], input));

  // The phone's own camera app, through an input with `capture`.
  photoButton.addEventListener('click', () => {
    clearMessage();
    photoInput.value = '';
    photoInput.click();
  });
  photoInput.addEventListener('change', () => pickedFile(photoInput.files && photoInput.files[0], photoInput));

  cameraButton.addEventListener('click', () => {
    closePopover();
    openCamera();
  });

  cleanButton.addEventListener('click', () => setMode('clean'));
  seeThroughButton.addEventListener('click', () => setMode('transparent'));
  originalButton.addEventListener('click', () => setMode('original'));
  addButton.addEventListener('click', () => addToPage());
  takeButton.addEventListener('click', () => takePicture());
  cameraCancel.addEventListener('click', () => dialog.close());
  previewCancel.addEventListener('click', () => dialog.close());

  // However the dialog closes (button, Escape, a new comic), the camera stops
  // and the big canvas goes away.
  dialog.addEventListener('close', () => {
    cameraTicket += 1;
    addTicket += 1;
    stopCamera();
    releaseWork();
    pictureWrap.replaceChildren();
    showStage('camera');
    say('');
  });

  const onPointerDown = (event) => {
    if (pop.hidden) return;
    if (event.target instanceof Node && pop.contains(event.target)) return;
    closePopover();
  };
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && !pop.hidden) closePopover();
  };
  document.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('keydown', onKeyDown);

  return {
    openChooser,
    destroy() {
      cameraTicket += 1;
      stopCamera();
      releaseWork();
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      if (dialog.open) dialog.close();
      pop.remove();
      input.remove();
      photoInput.remove();
      dialog.remove();
    },
  };
}

/**
 * Tell the child, in one short line (the message bar in src/main.js), that a
 * picture did not go in. Both callers are failures, so the line is sticky: it
 * waits for ✖ instead of hiding while the child is still reading it (review 20).
 * @param {string} text
 */
function tell(text) {
  document.dispatchEvent(new CustomEvent('app-message', { detail: { message: text, sticky: true } }));
}

/** The pixel size of a decoded picture: a bitmap or an <img>. */
function sideOf(image) {
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) {
    return { width: image.width, height: image.height };
  }
  return { width: image.naturalWidth || image.width || 0, height: image.naturalHeight || image.height || 0 };
}

/**
 * Decode a picture file, dropping the object URL as soon as the bitmap is in
 * memory (the old laptop keeps only one copy).
 * @param {Blob} file
 * @returns {Promise<HTMLImageElement>}
 */
async function fileImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = document.createElement('img');
    img.src = url;
    if (typeof img.decode === 'function') {
      await img.decode();
      return img;
    }
    await loaded(img);
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

/**
 * Turn a canvas into PNG or JPEG bytes, as the picture tool does.
 * @param {HTMLCanvasElement} canvas
 * @param {string} mime
 * @returns {Promise<Blob>}
 */
function canvasBlob(canvas, mime) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('The picture could not be saved.'));
      },
      mime,
      mime === 'image/jpeg' ? JPEG_QUALITY : undefined,
    );
  });
}

/**
 * The picture bytes of a paste, read into pixels once: shrunk to the picture
 * tool's 1600 px so the wand stays quick on a phone, then kept as an ImageData
 * the smart paste can cut up without touching the canvas again.
 * @param {File | Blob} file
 * @param {'image/png' | 'image/jpeg'} mime the bytes' own type: a photo stays a
 *   photo (a JPEG re-encoded as PNG is many times bigger), so only a cut-out
 *   picture becomes a PNG.
 * @returns {Promise<{ width: number, height: number, pixels: ImageData, blob: Blob }>}
 */
async function readPixels(file, mime) {
  const drawn =
    typeof createImageBitmap === 'function'
      ? await createImageBitmap(file, { imageOrientation: 'from-image' })
      : await fileImage(file);
  try {
    const side = sideOf(drawn);
    if (!side.width || !side.height) throw new Error('That picture is empty.');
    const size = fitInside(side.width, side.height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser cannot show the picture.');
    context.drawImage(drawn, 0, 0, size.width, size.height);
    const pixels = context.getImageData(0, 0, size.width, size.height);
    const blob = await canvasBlob(canvas, mime);
    canvas.width = 0; // let the pixels go now, not when the canvas is collected
    canvas.height = 0;
    return { width: size.width, height: size.height, pixels, blob };
  } finally {
    if (typeof ImageBitmap !== 'undefined' && drawn instanceof ImageBitmap) drawn.close();
  }
}

/**
 * PNG bytes of one box of a picture, as the wand left it (see-through
 * background kept). A whole-numbers crop, so the character is its own size.
 * @param {ImageData} pixels the pixels after the wand
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @returns {Promise<Blob>}
 */
async function boxBlob(pixels, box) {
  const full = document.createElement('canvas');
  full.width = pixels.width;
  full.height = pixels.height;
  const fullContext = full.getContext('2d');
  if (!fullContext) throw new Error('This browser cannot show the picture.');
  fullContext.putImageData(pixels, 0, 0);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(box.w));
  out.height = Math.max(1, Math.round(box.h));
  const context = out.getContext('2d');
  if (!context) throw new Error('This browser cannot show the picture.');
  context.drawImage(full, box.x, box.y, out.width, out.height, 0, 0, out.width, out.height);
  full.width = 0;
  full.height = 0;
  const blob = await canvasBlob(out, 'image/png');
  out.width = 0;
  out.height = 0;
  return blob;
}

/**
 * The wand, for a paste that guessed a character or an object: take the plain
 * background off and crop to what is left. Null when it does not work — a
 * photo or a plain block — and then the caller keeps the picture as it is.
 * @param {ImageData} pixels changed in place
 * @returns {{ box: { x: number, y: number, w: number, h: number } } | null}
 */
function wandCrop(pixels) {
  try {
    const result = removeBackground(pixels.data, pixels.width, pixels.height);
    const box = trimTransparent(pixels.data, pixels.width, pixels.height);
    if (!box || backgroundProblem(result, box)) return null;
    return { box };
  } catch (e) {
    console.warn('The wand could not help this picture:', e);
    return null;
  }
}

/**
 * Put one image object on the page: its bytes, then the object, in the paste's
 * single undo step. `index` puts a background at the back of the page.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} comic
 * @param {object} page
 * @param {{ hash: string, mime: string, width: number, height: number }} entry
 * @param {{ x: number, y: number, w: number, h: number, panelId: string | null }} box
 * @param {number | undefined} index
 * @returns {object} the new object
 */
function addImageObject(editor, comic, page, entry, box, index) {
  const object = createObject('image', {
    assetHash: entry.hash,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    panelId: box.panelId || null,
  });
  editor.stack.transaction('paste picture', () => {
    editor.stack.execute(addAssetCommand(comic, entry));
    editor.stack.execute(addObject(comic, page.id, object, index));
  });
  editor.select([object.id]);
  return object;
}

/**
 * Smart paste and drop (shortcut #1): a picture from the clipboard or a file
 * dropped on the stage goes in straight away, in the panel it belongs in, as
 * one 'paste picture' undo step (protected e2e/paste.spec.js and
 * e2e/ai-picture.spec.js depend on exactly that: no card, no dialog, one step).
 *
 * The kind is guessed from the pixels: a tall subject on a plain border is a
 * character (wand, then a picture character), a plain block or a busy upright
 * picture is an object, a busy wide one is a background cropped to the panel.
 * The bar that lets the child change its mind appears afterwards.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {File} file
 * @param {{ x: number, y: number } | null} [point] where it was dropped, in page units
 * @param {'character' | 'object' | 'background' | null} [wanted] the kind a chip
 *   asked for, instead of the guess (the bar's own "it came in as ..." change)
 * @returns {Promise<object | null>} the new object, or null when it did not go in
 */
async function pasteFromClipboard(editor, file, point = null, wanted = null) {
  const comic = editor.comic;
  const page = editor.currentPage;
  if (!page) return null;
  const stillWanted = () => editor.comic === comic && comic.pages.includes(page);
  // Where it goes is decided before the slow part, from what the child can see
  // right now: the drop point, else one selected object, else the remembered panel.
  const where = {
    point,
    selected: page.objects.filter((object) => editor.selection.includes(object.id)),
    rememberedId: rememberedPanel(editor.currentPageId),
  };
  /** The checked reason the picture was refused, shown instead of a general line. */
  let reason = null;
  try {
    const checked = checkPictureFile(file);
    if (!checked.ok) {
      reason = checked.message;
      throw new Error(reason);
    }
    // The clipboard says what it likes; only the real PNG/JPEG bytes count.
    const bytes = await checkPictureBytes(file);
    if (!bytes.ok) {
      reason = bytes.message;
      throw new Error(reason);
    }
    // The bytes are safe to use from here: a comic still opening has no store.
    if (!editor.assets) throw new Error('Pictures cannot be saved yet. Please try again in a moment.');
    const read = await readPixels(file, bytes.mime);
    if (!stillWanted()) return null;
    const stats = pictureStats(read.pixels.data, read.width, read.height);
    const guessed = guessKind(stats, read.width, read.height);
    // A chip on the bar already knows what the child wants; the guess is what
    // the picture looks like, and only decides what a plain Ctrl+V does.
    let kind = wanted || guessed;

    if (kind === 'character') {
      const wand = wandCrop(read.pixels);
      if (!wand) kind = 'object'; // no plain border: it is not a character, silently
      else {
        const blob = await boxBlob(read.pixels, wand.box);
        if (!stillWanted()) return null;
        const entry = await editor.assets.put(blob, { width: wand.box.w, height: wand.box.h });
        if (!stillWanted()) return null;
        const name = suggestName(comic.characters);
        const object = addPictureCharacter(editor, {
          name,
          poseName: 'standing',
          entry,
          where,
          label: 'paste picture',
        });
        pasteBar(editor, { object, kind: 'character', guessed, file, point, name });
        tell(`✅ ${name} is in the panel.`);
        return object;
      }
    }

    if (kind === 'background') {
      const placed = placement(comic, page, 'background', read.width, read.height, where);
      const covered = await cropToCover(read.blob, read.width, read.height, placed.frame);
      if (!stillWanted()) return null;
      const entry = await editor.assets.put(covered.blob, { width: covered.width, height: covered.height });
      if (!stillWanted()) return null;
      const object = addImageObject(editor, comic, page, entry, placed.box, placed.index);
      pasteBar(editor, { object, kind: 'background', guessed, file, point });
      return object;
    }

    // An object: the wand helps when it can, and the raw picture is kept when
    // it cannot (a photo, or a solid block with nothing to cut out).
    const wand = wandCrop(read.pixels);
    const width = wand ? wand.box.w : read.width;
    const height = wand ? wand.box.h : read.height;
    const blob = wand ? await boxBlob(read.pixels, wand.box) : read.blob;
    if (!stillWanted()) return null;
    const placed = placement(comic, page, 'object', width, height, where);
    const entry = await editor.assets.put(blob, { width, height });
    if (!stillWanted()) return null;
    const object = addImageObject(editor, comic, page, entry, placed.box, undefined);
    pasteBar(editor, { object, kind: 'object', guessed, file, point });
    return object;
  } catch (e) {
    console.warn('That picture could not be pasted:', e);
    tell(reason || 'That picture could not be pasted.');
    return null;
  }
}

// ------------------------------------------------------------- the bar ----

/**
 * The picture that was just pasted, and the bar that offers to change it
 * (shortcut #1). One picture only: the bar is about the paste the child has
 * just been given, so it goes as soon as that picture is not the one selected.
 * @typedef {{ id: string, characterId: string, name: string, kind: string,
 *   guessed: string, file: File, point: { x: number, y: number } | null,
 *   panelId: string | null }} Pasted
 */
/** @type {Pasted | null} */
let pasted = null;
/** The bar while it shows: the pose bar's own class, so it docks the same way. */
let pastedBar = null;

/**
 * Note the picture that just went in, so the bar can offer the other two kinds.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ object: object, kind: string, guessed: string, file: File,
 *   point: { x: number, y: number } | null, name?: string }} input
 */
function pasteBar(editor, { object, kind, guessed, file, point, name = '' }) {
  pasted = {
    id: object.id,
    characterId: kind === 'character' ? object.characterId : '',
    name,
    kind,
    guessed,
    file,
    point,
    panelId: typeof object.panelId === 'string' && object.panelId ? object.panelId : null,
  };
  refreshCard(editor);
}

/** Take the bar away and forget the paste (Enter, Esc, or the picture gone). */
function closeCard() {
  pasted = null;
  if (pastedBar) pastedBar.remove();
  pastedBar = null;
}

/**
 * Show the bar for the just-pasted picture, or take it away when that picture
 * is not on the page or not the one selected any more.
 * @param {import('../../core/editor.js').Editor} editor
 */
function refreshCard(editor) {
  const record = pasted;
  const page = editor.currentPage;
  const ids = editor.selection;
  const here = record && page && ids.length === 1 && ids[0] === record.id
    ? page.objects.some((object) => object.id === record.id)
    : false;
  if (!here) {
    closeCard();
    return;
  }
  if (!pastedBar) {
    pastedBar = document.createElement('div');
    pastedBar.className = 'mychars-bar';
    pastedBar.setAttribute('role', 'toolbar');
    document.body.append(pastedBar);
  }
  pastedBar.setAttribute('aria-label', `${record.name || 'Picture'} — change what it is`);
  renderPasteCard(pastedBar, cardModel(record.kind, record.guessed), {
    onKind: (kind) => {
      changeKind(editor, record, kind).catch((e) => console.warn('The picture did not change:', e));
    },
    onUndo: () => editor.stack.undo(),
    onFix: () => {
      fixIt(editor, record).catch((e) => console.warn('Could not open My stuff:', e));
    },
    onKeep: () => {
      keepIt(editor, record).catch((e) => console.warn('The character was not kept:', e));
    },
  });
}

/**
 * A chip: take the paste out again and do it once more as the kind the child
 * chose, as one new 'paste picture' step. A character that came in as an
 * object gains the wand and a name this way; a background loses to the panel.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {Pasted} record
 * @param {string} kind
 */
async function changeKind(editor, record, kind) {
  if (!record || record.kind === kind) return;
  const file = record.file;
  const point = record.point;
  closeCard();
  // The second paste has no drop point and no selected picture to read the
  // panel from, so the panel the first one landed in is remembered for it.
  rememberPanel(editor.currentPageId, record.panelId);
  editor.stack.undo(); // the paste itself, so the picture never doubles up
  await pasteFromClipboard(editor, file, point, kind);
}

/**
 * "🪄 Fix it": the guess was wrong in a way the chips cannot mend (the wizard
 * took the wrong part of the picture), so the paste comes out and My stuff
 * opens on the picture step with the same picture already loaded.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {Pasted} record
 */
async function fixIt(editor, record) {
  if (!record) return;
  const file = record.file;
  closeCard();
  editor.stack.undo();
  await openPictureStep(editor, { file, mode: 'new' });
}

/**
 * "🎭 Keep for other comics": the character the paste just made goes into My
 * cast, so it can be used in any comic (a character is the only kind My cast
 * keeps whole; a picture is kept from My stuff).
 * @param {import('../../core/editor.js').Editor} editor
 * @param {Pasted} record
 */
async function keepIt(editor, record) {
  if (!record || record.kind !== 'character' || !record.characterId) return;
  try {
    const castStore = await castStoreFor(editor);
    await saveToCast(editor, castStore, {
      kind: 'character',
      id: record.characterId,
      name: record.name,
    });
  } catch (e) {
    console.warn('The character was not kept:', e);
    tell(typeof e === 'object' && e && typeof e.message === 'string' && e.message
      ? e.message
      : 'That character could not be kept.');
  }
}

/**
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} call to undo the setup
 */
export function setup(editor) {
  injectStyle();
  ui = createUi(editor);

  /**
   * Keys belong to a field being typed in, and to an open dialog, as in
   * src/main.js.
   * @param {EventTarget | null} target
   */
  function isTyping(target) {
    return target instanceof Element &&
      !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
  }

  /**
   * Ctrl+V with a picture on the clipboard. The objects package leaves a
   * picture paste alone (paste.js says what is a picture and what is the
   * app's own copy), so this is the only handler that adds one.
   * @param {ClipboardEvent} event
   */
  function onPaste(event) {
    if (isTyping(event.target)) return;
    if (document.querySelector('dialog[open]')) return; // keys belong to the open dialog
    // The objects package's 100 ms fallback already answered this Ctrl+V:
    // no picture goes on top of the objects it just pasted.
    if (objectsFallbackPasted()) return;
    const data = event.clipboardData;
    const file = clipboardPicture(data);
    if (!file || hasAppMarker(data)) return; // not a picture: the objects package or a field has it
    event.preventDefault();
    pasteFromClipboard(editor, file).catch((e) => {
      console.warn('The pasted picture did not go in:', e);
      tell(typeof e === 'object' && e && typeof e.message === 'string' && e.message
        ? e.message
        : 'That picture could not be pasted.');
    });
  }

  document.addEventListener('paste', onPaste);

  /**
   * Did this event happen on the stage (the page the child can see)? A drop
   * anywhere else is left alone.
   * @param {Event} event
   * @returns {boolean}
   */
  function onStage(event) {
    const view = editor.view;
    const stage = view ? view.stage || (view.canvas && view.canvas.wrapperEl) : null;
    return !!(stage && event.target instanceof Node && stage.contains(event.target));
  }

  /**
   * A file dragged over the stage is ours to take: the browser must not open
   * it in the tab instead.
   * @param {DragEvent} event
   */
  function onDragOver(event) {
    if (!onStage(event)) return;
    event.preventDefault();
  }

  /**
   * A drop on the stage (shortcut #1): the first PNG or JPEG lands where it was
   * let go, in that panel, as one 'paste picture' undo step. Anything that is
   * not a picture does nothing — and never makes the browser navigate away.
   * @param {DragEvent} event
   */
  function onDrop(event) {
    if (!onStage(event)) return;
    event.preventDefault();
    if (document.querySelector('dialog[open]')) return; // keys belong to the open dialog
    const file = clipboardPicture(event.dataTransfer);
    if (!file) return;
    const view = editor.view;
    const point = view && typeof view.screenToPage === 'function'
      ? view.screenToPage({ x: event.clientX, y: event.clientY })
      : null;
    pasteFromClipboard(editor, file, point).catch((e) => {
      console.warn('The dropped picture did not go in:', e);
      tell('That picture could not be pasted.');
    });
  }

  document.addEventListener('dragover', onDragOver);
  document.addEventListener('drop', onDrop);

  /**
   * Enter accepts the bar (the picture is fine as it is) and Esc closes it; a
   * key belongs to a field being typed in, as everywhere else.
   * @param {KeyboardEvent} event
   */
  function onCardKey(event) {
    if (!pastedBar) return; // no bar on the screen: the keys are not ours
    if (isTyping(event.target)) return;
    if (document.querySelector('dialog[open]')) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      closeCard();
    } else if (event.key === 'Escape') {
      closeCard(); // the app's own Esc still deselects, as it always did
    }
  }

  document.addEventListener('keydown', onCardKey);

  // The bar follows the selection, the picture and the page: a change of any
  // of them either shows it again or puts it away.
  const offs = [
    editor.on('selection', () => refreshCard(editor)),
    editor.on('change', () => refreshCard(editor)),
    editor.on('page', () => refreshCard(editor)),
  ];

  return () => {
    document.removeEventListener('paste', onPaste);
    document.removeEventListener('dragover', onDragOver);
    document.removeEventListener('drop', onDrop);
    document.removeEventListener('keydown', onCardKey);
    for (const off of offs) if (typeof off === 'function') off();
    closeCard();
    if (ui) ui.destroy();
    ui = null;
  };
}

