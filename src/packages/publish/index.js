/**
 * Publish package (plan item D2 / B7-B8): the "publication zip".
 *
 * The zip holds only what a visitor may see: a small flip-through reader
 * (`index.html`), one JPEG per page, a small `cover.jpg` and a
 * `publication.json`. The `.comic` project, the picture bytes, the characters
 * and everything else in the editor stay out of it, so nothing private is
 * uploaded by mistake (plan B7).
 *
 * Publishing never changes the comic, so it uses no undo commands: it only
 * reads `editor.comic` and `editor.assets`, one page at a time.
 */
import { zipSync, strToU8 } from 'fflate';
import * as fabric from 'fabric';
import { registry } from '../../core/registry.js';
import { ensureFonts } from '../../core/fonts.js';
import { buildObject, renderContext } from '../../canvas/page.js';
import { actorSprite } from '../../format/flipbook.js';
import { cleanCredit, pageFileNames, publishTitle, slugify, zipEntryNames } from './names.js';
import { publicationJson, publicationStops } from './publication.js';
import { cleanSpots, soundSpots } from './soundSpots.js';
import {
  cleanFlipBooks,
  flipBooks,
  flipEntries,
  flipSpriteFiles,
  isPngStart,
  MAX_SPRITE_BYTES,
} from './flipData.js';
import { readerHtml } from './reader.js';
import { breathe, DEFAULT_SCALE, renderPageJpeg } from './render.js';

/** Pages are drawn at 1.5 x the page units and JPEG-encoded once. */
const PAGE_SCALE = DEFAULT_SCALE;
const PAGE_QUALITY = 0.85;

/** The cover is page 1 drawn again, small enough for a gallery tile. */
const COVER_WIDTH = 400;

/** An actor's picture is at most this many pixels on its longest side (plan P4). */
const SPRITE_MAX_SIDE = 256;

/** Where the nickname is remembered between visits. */
const NICKNAME_KEY = 'comic-studio:nickname';

const STYLE_ID = 'publish-style';

const CSS = `
.publish-dialog {
  border: 3px solid #2f2a3f; border-radius: 18px; padding: 22px;
  background: #fffdf4; color: #2f2a3f;
  max-width: min(430px, 92vw); width: min(430px, 92vw);
  font: 18px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.publish-dialog::backdrop { background: rgba(10, 8, 18, 0.7); }
.publish-title { margin: 0 0 8px; font-size: 26px; line-height: 1.2; }
.publish-text { margin: 0 0 16px; }
.publish-field { display: block; margin: 0 0 14px; }
.publish-label { display: block; margin: 0 0 6px; font-weight: 700; }
.publish-input {
  display: block; width: 100%; min-height: 48px; padding: 10px 12px;
  font: inherit; color: #2f2a3f; background: #ffffff;
  border: 3px solid #2f2a3f; border-radius: 12px;
}
.publish-input:focus { outline: 3px solid #ffd43b; outline-offset: 2px; }
.publish-hint { display: block; margin: 6px 0 0; font-size: 16px; color: #5a5470; }
.publish-hint[hidden] { display: none; }
.publish-need-name { color: #b3261e; font-weight: 700; }
.publish-gallery { margin: 8px 0 0; overflow-wrap: anywhere; }
.publish-gallery a { color: #1b4f9c; font-weight: 700; }
.publish-buttons { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 4px; }
.publish-go, .publish-close {
  font: inherit; cursor: pointer; border: 3px solid #2f2a3f; border-radius: 14px;
}
.publish-go {
  min-height: 54px; padding: 12px 18px; font-size: 20px; font-weight: 700;
  background: #ffe066; color: #2f2a3f;
}
.publish-close { min-height: 48px; padding: 10px 16px; background: #f0ecff; color: #2f2a3f; }
.publish-go:hover, .publish-close:hover { background: #ffd43b; }
.publish-go:disabled, .publish-close:disabled { opacity: 0.5; cursor: progress; }
.publish-status { min-height: 1.4em; margin: 12px 0 0; font-size: 17px; overflow-wrap: anywhere; }
.publish-status[data-kind="error"] { color: #b3261e; font-weight: 700; }
.publish-status[data-kind="done"] { color: #1b6b2f; font-weight: 700; }
`;

/** Inject the package's stylesheet once. @returns {HTMLStyleElement} */
function injectStyle() {
  const existing = document.getElementById(STYLE_ID);
  if (existing) return existing;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
  return style;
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
function button(label, className) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = label;
  return node;
}

/** @returns {string} the remembered nickname, or "" when storage is blocked */
function readNickname() {
  try {
    return cleanCredit(window.localStorage.getItem(NICKNAME_KEY));
  } catch {
    return '';
  }
}

/**
 * Keep the nickname for next time — or forget it, when the box was emptied.
 * Forgetting matters on a shared laptop: an empty box must not bring back
 * whoever published before.
 * @param {string} nickname the cleaned nickname, "" when the box is empty
 */
function rememberNickname(nickname) {
  try {
    if (nickname) window.localStorage.setItem(NICKNAME_KEY, nickname);
    else window.localStorage.removeItem(NICKNAME_KEY);
  } catch {
    // Private mode or a full disk: the nickname is simply not remembered.
  }
}

/** Hand a Blob to the browser as a download, then free its object URL. */
function download(blob, name) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Every sound spot of the comic, in page order, checked once more by
 * cleanSpots() so the reader and publication.json carry the same safe list.
 * @param {{ pages?: object[] }} comic
 * @param {number} total
 * @returns {{ page: number, x: number, y: number, w: number, h: number, sound: string }[]}
 */
function collectedSounds(comic, total) {
  /** @type {{ page: number, x: number, y: number, w: number, h: number, sound: string }[]} */
  const spots = [];
  for (let i = 0; i < total; i++) {
    for (const spot of soundSpots(comic, i)) spots.push(spot);
  }
  return cleanSpots(spots);
}

/**
 * Every actor picture the comic's flipbooks need, as sprite key → the object to
 * draw for it. The key is actorSprite()'s, the very name the reader looks up,
 * and the expression a key sets holds until the next key that sets one, exactly
 * as toPlaybook() reads it.
 * @param {{ pages?: object[] }} comic
 * @returns {Map<string, object>}
 */
function actorPictures(comic) {
  /** @type {Map<string, object>} */
  const pictures = new Map();
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  for (const page of pages) {
    const objects = page && Array.isArray(page.objects) ? page.objects : [];
    for (const object of objects) {
      if (!object || object.type !== 'flipbook') continue;
      const actors = Array.isArray(object.actors) ? object.actors : [];
      for (const actor of actors) {
        if (!actor || !actor.obj || typeof actor.obj !== 'object') continue;
        let expression = typeof actor.obj.expression === 'string' && actor.obj.expression
          ? actor.obj.expression
          : 'happy';
        const keys = Array.isArray(actor.keys) ? actor.keys : [];
        for (const key of keys) {
          if (key && typeof key.expression === 'string' && key.expression) expression = key.expression;
          const sprite = actorSprite(actor, expression);
          if (pictures.has(sprite)) continue;
          pictures.set(sprite, { ...actor.obj, expression });
        }
      }
    }
  }
  return pictures;
}

/**
 * Draw one actor picture on its own, off-screen, and return it as PNG bytes
 * with a see-through background. The page's own renderers draw it, so the
 * picture in the zip is the picture the app shows; it is at most 256 px on its
 * longest side, and the throwaway canvas is freed straight afterwards.
 * @param {{ comic: object, assets: object }} editor
 * @param {object} picture the actor's object, at the pose to draw
 * @returns {Promise<Uint8Array | null>}
 */
async function picturePng(editor, picture) {
  const w = Math.max(1, Number(picture.w) || 1);
  const h = Math.max(1, Number(picture.h) || 1);
  const scale = Math.min(1, SPRITE_MAX_SIDE / Math.max(w, h));
  const el = document.createElement('canvas');
  const canvas = new fabric.StaticCanvas(el, {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    enableRetinaScaling: false,
    renderOnAddRemove: false,
  });
  try {
    canvas.setZoom(scale);
    const ctx = renderContext(editor.comic, editor.assets);
    if (picture.font) await ensureFonts([picture.font]);
    // The reader turns and flips the picture itself, so it is drawn straight.
    const built = await buildObject({ ...picture, x: 0, y: 0, rotation: 0, flipX: false, flipY: false }, ctx);
    canvas.add(built);
    canvas.renderAll();
    const blob = await canvas.toBlob({ format: 'png', multiplier: 1 });
    if (!blob) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } catch (e) {
    console.error('Could not draw a moving picture:', e);
    return null;
  } finally {
    await canvas.dispose().catch(() => false);
    el.width = 0;
    el.height = 0;
  }
}

/**
 * One small PNG per sprite key, drawn once each through the page's own
 * renderers (the same pictures the app draws actors from, so the reader and the
 * app cannot disagree).
 *
 * A picture that cannot be drawn, or is not a real PNG of at most 256 KB, gives
 * null — the caller then leaves the flipbooks out rather than publish one the
 * gallery would refuse (its check would skip the whole comic).
 * @param {{ comic: object, assets: object }} editor
 * @param {string[]} keys the sprite keys to draw
 * @returns {Promise<Map<string, Uint8Array> | null>}
 */
async function spritePngs(editor, keys) {
  const pictures = actorPictures(editor.comic);
  const pngs = new Map();
  for (const key of keys) {
    const picture = pictures.get(key);
    if (!picture) return null;
    const bytes = await picturePng(editor, picture);
    if (!bytes || bytes.length > MAX_SPRITE_BYTES || !isPngStart(bytes)) return null;
    pngs.set(key, bytes);
  }
  return pngs;
}

/**
 * The flip data this comic publishes, or null when a publication must carry
 * none: no flipbook at all (which is every comic before this piece), more
 * sprites than three digits can name, or pictures that could not be drawn.
 *
 * A comic with no flipbook pays for nothing here and is written byte for byte
 * as it was before. When a flipbook cannot be published, the page keeps the
 * still picture of frame 1 as its fallback (flipbook plan, section 1).
 * @param {{ comic: object, assets: object }} editor
 * @param {object} comic
 * @param {number} total
 * @param {(text: string) => void} onProgress
 * @returns {Promise<null | {books: object[], spriteFiles: Record<string, string>,
 *   pngs: Map<string, Uint8Array>}>}
 */
async function flipDataFor(editor, comic, total, onProgress) {
  const entries = flipEntries(comic);
  if (!entries.length) return null;
  const books = cleanFlipBooks(flipBooks(entries), total);
  if (!books.length) return null;
  const spriteFiles = flipSpriteFiles(books);
  if (!spriteFiles) {
    console.warn('This comic has more moving pictures than a comic can hold.');
    return null;
  }
  onProgress('Making the moving pictures…');
  await breathe();
  const pngs = await spritePngs(editor, Object.keys(spriteFiles));
  if (!pngs) {
    console.warn('The moving pictures could not be drawn, so the pages are published as still pictures.');
    return null;
  }
  return { books, spriteFiles, pngs };
}

/**
 * Draw every page, the cover and the two text files, and zip them.
 *
 * Pages are drawn one at a time, and JPEGs are stored without deflating
 * (they are already compressed); the text files are deflated.
 *
 * Every entry sits inside one `<slug>/` folder, so unzipping gives a folder
 * that can be dragged straight onto `comics/` on GitHub.
 *
 * A page that carries a flipbook adds one small PNG per actor picture under
 * `flip/`, the books in publication.json and in the reader's script. A comic
 * with no flipbook adds nothing and its zip is the one it always was.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {{ title: string, credit: string, onProgress: (text: string) => void }} options
 * @returns {Promise<{ blob: Blob, slug: string }>}
 */
export async function buildPublication(editor, { title, credit, onProgress = () => {} }) {
  const comic = editor.comic;
  const pages = comic.pages;
  const total = pages.length;
  if (total < 1) throw new Error('This comic has no pages yet.');
  const pageNames = pageFileNames(total);
  const slug = slugify(title);
  const names = zipEntryNames(slug, pageNames);
  const [htmlName, coverName, jsonName] = names;
  /** @type {Record<string, [Uint8Array, { level: number }]> | null} */
  let files = {};

  // One page at a time: "Making page 3 of 12…" appears before each draw.
  for (let i = 0; i < total; i++) {
    onProgress(`Making page ${i + 1} of ${total}…`);
    await breathe();
    const blob = await renderPageJpeg(comic, pages[i], {
      scale: PAGE_SCALE,
      assets: editor.assets,
      quality: PAGE_QUALITY,
    });
    files[names[3 + i]] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
  }

  onProgress('Making the cover…');
  await breathe();
  const cover = await renderPageJpeg(comic, pages[0], {
    scale: COVER_WIDTH / comic.page.width,
    assets: editor.assets,
    quality: PAGE_QUALITY,
  });
  files[coverName] = [new Uint8Array(await cover.arrayBuffer()), { level: 0 }];

  // The phone reader needs the page size and one list of reading stops per
  // page; the reader page gets them too, so an upright phone can show one
  // picture at a time (page shapes piece 10, plan v2 section 7).
  const { pageSize, stops } = publicationStops(comic);
  // Sound spots (piece 24, plan 2.3): where each sound word's 🔊 goes, as
  // fractions of its page, worked out page by page from the comic alone.
  const sounds = collectedSounds(comic, total);
  // Flipbooks (flipbook plan P9): null unless a page carries one, so a comic
  // without one writes exactly the file it wrote before.
  const flip = await flipDataFor(editor, comic, total, onProgress);
  onProgress('Writing the reader…');
  files[htmlName] = [
    strToU8(readerHtml({
      title,
      credit,
      pageFiles: pageNames,
      pageSize,
      stops,
      sounds,
      ...(flip ? { flipbooks: flip.books, spriteFiles: flip.spriteFiles } : {}),
    })),
    { level: 6 },
  ];
  files[jsonName] = [
    strToU8(publicationJson({
      title,
      credit,
      pages: total,
      date: new Date(),
      pageSize,
      stops,
      sounds,
      ...(flip ? { flipbooks: flip.books, flipSprites: flip.spriteFiles } : {}),
    })),
    { level: 6 },
  ];
  // The sprite pictures go last, under the very names publication.json gives
  // them: a PNG is already compressed, so it is stored as it is.
  if (flip) {
    for (const [key, bytes] of flip.pngs) {
      files[`${slug}/${flip.spriteFiles[key]}`] = [bytes, { level: 0 }];
    }
  }

  const zipped = zipSync(files);
  // The map holds a second copy of every page; let it go before the zip is
  // wrapped in a Blob, so an old laptop never keeps both at once (plan B7).
  // eslint-disable-next-line no-useless-assignment -- dropping the map is the point
  files = null;
  return { blob: new Blob([zipped], { type: 'application/zip' }), slug };
}

/**
 * The publish dialog. Built once, shown by the tool, removed by setup()'s
 * clean-up function.
 * @returns {{ dialog: HTMLDialogElement, open: (editor: any) => void, destroy: () => void }}
 */
function createDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'publish-dialog';
  dialog.setAttribute('aria-label', 'Publish this comic');

  const heading = el('h2', 'publish-title', '🌍 Anyone can view this');
  const text = el('p', 'publish-text', 'Ask a grown-up to check it and put it online.');

  const nameField = el('label', 'publish-field');
  nameField.append(el('span', 'publish-label', 'Comic name'));
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'publish-input';
  // The gallery accepts 1 to 80 characters, so the box stops there.
  nameInput.maxLength = 80;
  nameInput.autocomplete = 'off';
  const needName = el('span', 'publish-hint publish-need-name', 'Give your comic a name first.');
  nameField.append(nameInput, needName);

  const nickField = el('label', 'publish-field');
  nickField.append(el('span', 'publish-label', 'Your nickname'));
  const nickInput = document.createElement('input');
  nickInput.type = 'text';
  nickInput.className = 'publish-input';
  nickInput.maxLength = 30;
  nickInput.autocomplete = 'off';
  nickInput.placeholder = 'e.g. MJ';
  nickField.append(nickInput, el('span', 'publish-hint', 'Use a nickname, not your real name.'));

  const buttons = el('div', 'publish-buttons');
  const makeBtn = button('📦 Make the zip', 'publish-go');
  const closeBtn = button('Close', 'publish-close');
  buttons.append(makeBtn, closeBtn);

  const status = el('p', 'publish-status', '');
  status.setAttribute('aria-live', 'polite');

  // Where the comics go once they are online (plan B8): the gallery page.
  const galleryText = new URL('gallery/', location.origin + import.meta.env.BASE_URL).href;
  const galleryLine = el('p', 'publish-hint publish-gallery', '');
  const galleryLink = document.createElement('a');
  galleryLink.href = galleryText;
  galleryLink.textContent = galleryText;
  galleryLine.append('See all comics at ', galleryLink);
  galleryLine.hidden = true;

  dialog.append(heading, text, nameField, nickField, buttons, status, galleryLine);

  /** @type {any} */
  let editor = null;
  let busy = false;

  /** @param {string} message @param {string} [kind] */
  const say = (message, kind = '') => {
    status.textContent = message;
    status.dataset.kind = kind;
  };

  /** A comic without a name cannot be made: the box has to say something. */
  const refreshName = () => {
    const empty = nameInput.value.trim() === '';
    needName.hidden = !empty;
    makeBtn.disabled = empty || busy;
  };

  const setBusy = (value) => {
    busy = value;
    closeBtn.disabled = value;
    nameInput.disabled = value;
    nickInput.disabled = value;
    makeBtn.disabled = value || nameInput.value.trim() === '';
  };

  nameInput.addEventListener('input', refreshName);

  makeBtn.addEventListener('click', async () => {
    if (busy || !editor) return;
    // The gallery needs 1 to 80 characters, so the title is trimmed and cut.
    const title = publishTitle(nameInput.value);
    const credit = cleanCredit(nickInput.value);
    nickInput.value = credit;
    rememberNickname(credit);
    galleryLine.hidden = true;
    setBusy(true);
    say('Getting your pages ready…');
    try {
      const { blob, slug } = await buildPublication(editor, {
        title,
        credit,
        onProgress: (message) => say(message),
      });
      download(blob, `${slug}.zip`);
      say(`Done! Give ${slug}.zip to a grown-up. They upload it to the comics folder on GitHub.`, 'done');
      galleryLine.hidden = false;
    } catch (e) {
      console.error(e);
      say('Sorry, the zip did not work. Try again?', 'error');
    } finally {
      setBusy(false);
    }
  });

  closeBtn.addEventListener('click', () => {
    if (busy) return;
    if (dialog.open) dialog.close();
  });

  // Escape closes too; the browser sends "cancel" first.
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (!busy && dialog.open) dialog.close();
  });

  dialog.addEventListener('close', () => {
    if (!busy) say('');
  });

  return {
    dialog,
    open(activeEditor) {
      editor = activeEditor;
      const comic = activeEditor.comic;
      nameInput.value = publishTitle(comic.title);
      nickInput.value = readNickname();
      galleryLine.hidden = true;
      say('');
      refreshName();
      if (!dialog.open) dialog.showModal();
      nameInput.focus();
      nameInput.select();
    },
    destroy() {
      if (dialog.open) dialog.close();
      dialog.remove();
    },
  };
}

/** @type {ReturnType<typeof createDialog> | null} */
let controller = null;

/**
 * @param {import('../../core/editor.js').Editor} editor
 */
function openPublish(editor) {
  injectStyle();
  if (!controller) controller = createDialog();
  if (!controller.dialog.isConnected) document.body.append(controller.dialog);
  controller.open(editor);
}

registry.register({
  id: 'publish',
  label: 'Publish',
  icon: '🌍',
  group: 'page',
  order: 56,
  oneShot: true,
  activate: (editor) => openPublish(editor),
});

/**
 * Build the dialog once and inject the stylesheet.
 * The loader passes the editor, but this package needs it only when the child
 * presses the tool, so nothing of the editor is kept here.
 * @returns {() => void} removes the dialog and the stylesheet
 */
export function setup() {
  const style = injectStyle();
  if (!controller) controller = createDialog();
  if (!controller.dialog.isConnected) document.body.append(controller.dialog);
  const dialog = controller.dialog;
  return () => {
    if (controller && controller.dialog === dialog) {
      controller.destroy();
      controller = null;
    }
    if (style.isConnected) style.remove();
  };
}
