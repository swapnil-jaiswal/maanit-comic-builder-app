/**
 * "🧑‍🎨 My characters" (plan B1, B3, B11): a child makes a character in ANY
 * AI tool, draws one on paper, or draws one in the app, and reuses it with
 * several poses.
 *
 * A picture character is `{ id, name, style: 'picture', parts: {}, colors: {},
 * poses: [{ name, hash }] }` (docs/FORMAT.md): each pose is a picture in
 * `comic.assets`, and the characters package's renderer draws the pose named by
 * the object's `expression`.
 *
 * Everything that changes the comic goes through editor.stack, so undo works.
 * The rules live in ./poses.js and ./background.js (unit-tested in node); this
 * file only wires them to HTML.
 */
import * as fabric from 'fabric';
import { registry } from '../../core/registry.js';
import { addObject, updateObject } from '../../core/edits.js';
import { assetInUse } from '../../core/assetEdits.js';
import { createObject, MAX_POSES } from '../../format/comic.js';
import { buildObject, renderContext } from '../../canvas/page.js';
import { checkPictureFile, pictureSize, sizeAllowed } from '../images/files.js';
import { fitInside } from '../images/resize.js';
import { removeBackground, trimTransparent, backgroundProblem } from './background.js';
import {
  DEFAULT_POSE, MAX_NAME, MAX_POSE_NAME, PICTURE_STYLE, characterNameProblem, freePoseName, placeSize, poseNameProblem,
} from './poses.js';
import { addCharacterPose, addPictureCharacter, removeCharacterPose } from './save.js';
import {
  POSES, STYLES, MAX_PROMPT_FIELD, CHATGPT_URL, COPY_MESSAGE, STEPS, buildPrompt, buildPosePrompt, buildPoseNotice,
} from './prompt.js';

/** The tip line that makes background removal work well. */
const TIP = 'Tip: in any AI tool, ask for \'full body, plain white background\' so the background comes off cleanly.';
const SAFETY = 'Use made-up characters, not photos of real children.';
const MAKE_UP = 'Make up your own character, not a real person or a friend\'s name.';
const GROWN_UP = 'Ask a grown-up to sign in to ChatGPT first.';

// ------------------------------------------------------------- pictures ---

/**
 * An <img> with the picture decoded, for browsers without createImageBitmap.
 * The object URL is revoked as soon as the bitmap is in memory: the decoded
 * image stays usable.
 * @param {Blob} blob
 * @returns {Promise<HTMLImageElement>}
 */
async function decodeElement(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = document.createElement('img');
    img.src = url;
    if (typeof img.decode === 'function') await img.decode();
    else await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Decode a PNG or JPEG into pixels, already shrunk to at most 1600 px on the
 * long side (the format's cap). The temporary canvas is freed at once, so a
 * big photo never keeps its pixels twice on the old laptop.
 * @param {Blob} blob
 * @returns {Promise<ImageData>}
 */
async function pixelsFromBlob(blob) {
  /** @type {ImageBitmap | HTMLImageElement} */
  let source;
  if (typeof createImageBitmap === 'function') {
    try {
      source = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (e) {
      // An older browser may not know the option (or the browser may not
      // understand the file): try again plainly, then with an <img>.
      console.warn('Could not decode the picture with its orientation:', e);
      try {
        source = await createImageBitmap(blob);
      } catch {
        source = await decodeElement(blob);
      }
    }
  } else {
    source = await decodeElement(blob);
  }
  try {
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    if (!(width > 0) || !(height > 0)) throw new Error('That picture is empty.');
    const size = fitInside(width, height);
    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser cannot show pictures.');
    context.drawImage(source, 0, 0, size.width, size.height);
    const image = context.getImageData(0, 0, size.width, size.height);
    canvas.width = 0;
    canvas.height = 0;
    return image;
  } finally {
    if (source && typeof source.close === 'function') source.close();
  }
}

/** @param {ImageData} image @returns {ImageData} a copy that can be changed */
function copyOf(image) {
  return new ImageData(new Uint8ClampedArray(image.data), image.width, image.height);
}

/**
 * Cut the background away (when asked) and crop to the character itself.
 * A picture whose every pixel is background is left alone rather than going
 * blank, which would look broken to a child.
 *
 * The wand's report is turned into words for the child here, because this is
 * the only place that knows both what came off and what is left.
 * @param {ImageData} pristine
 * @param {boolean} cut
 * @param {{ alwaysTrim?: boolean }} [options] trim even with the wand off (a
 *   drawing arrives with a see-through background of its own)
 * @returns {{ image: ImageData, problem: string | null }} the picture to save,
 *   and what to tell the child about it (or null)
 */
function processPicture(pristine, cut, { alwaysTrim = false } = {}) {
  if (!cut && !alwaysTrim) return { image: copyOf(pristine), problem: null };
  const work = copyOf(pristine);
  let problem = null;
  if (cut) {
    const result = removeBackground(work.data, work.width, work.height);
    problem = backgroundProblem(result, trimTransparent(work.data, work.width, work.height));
  }
  const box = trimTransparent(work.data, work.width, work.height);
  if (!box) return { image: copyOf(pristine), problem };
  if (box.x === 0 && box.y === 0 && box.w === work.width && box.h === work.height) return { image: work, problem };
  return { image: cropImage(work, box), problem };
}

/**
 * @param {ImageData} image
 * @param {{ x: number, y: number, w: number, h: number }} box
 * @returns {ImageData}
 */
function cropImage(image, box) {
  const out = new ImageData(box.w, box.h);
  for (let y = 0; y < box.h; y++) {
    const from = ((box.y + y) * image.width + box.x) * 4;
    out.data.set(image.data.subarray(from, from + box.w * 4), y * box.w * 4);
  }
  return out;
}

/**
 * Re-encode pixels as a PNG, which is the only format that keeps transparency.
 * @param {ImageData} image
 * @returns {Promise<Blob>}
 */
function toPng(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  if (!context) return Promise.reject(new Error('This browser cannot make pictures.'));
  context.putImageData(image, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      if (blob) resolve(blob);
      else reject(new Error('The picture came out empty.'));
    }, 'image/png');
  });
}

/**
 * Draw one drawing object on its own, off-screen, and return a PNG with a
 * see-through background (the same renderers the page uses, on a StaticCanvas
 * the size of the drawing, freed straight afterwards).
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} drawing a format v1 drawing object
 * @returns {Promise<Blob>}
 */
async function drawingToPng(editor, drawing) {
  const w = Math.max(1, Math.round(drawing.w));
  const h = Math.max(1, Math.round(drawing.h));
  const el = document.createElement('canvas');
  const canvas = new fabric.StaticCanvas(el, {
    width: w, height: h, enableRetinaScaling: false, renderOnAddRemove: false,
  });
  try {
    const ctx = renderContext(editor.comic, editor.assets);
    // The drawing's own flips come along, so the PNG looks like the drawing.
    const picture = await buildObject({
      ...drawing, x: 0, y: 0, rotation: 0, flipX: Boolean(drawing.flipX), flipY: Boolean(drawing.flipY),
    }, ctx);
    canvas.add(picture);
    canvas.renderAll();
    const blob = await canvas.toBlob({ format: 'png', multiplier: 1 });
    if (!blob) throw new Error('The drawing came out empty.');
    return blob;
  } finally {
    await canvas.dispose().catch(() => false);
    el.width = 0;
    el.height = 0;
  }
}

// ------------------------------------------------------------------ CSS ---

let styled = false;
function injectStyle() {
  if (styled) return;
  styled = true;
  const style = document.createElement('style');
  style.textContent = `
.mychars-dialog { border: 3px solid #1d1d1d; border-radius: 16px; padding: 0; width: min(46rem, 94vw);
  background: #fffdf7; color: #1d1d1d; font-size: 18px; }
.mychars-dialog::backdrop { background: rgba(0, 0, 0, .45); }
/* A step that is not needed yet is marked hidden, and a class rule like
   .mychars-field would otherwise outrank the browser's own [hidden] rule. */
.mychars-dialog [hidden] { display: none !important; }
.mychars-head { display: flex; justify-content: space-between; align-items: center; gap: .5rem;
  padding: .5rem .8rem; border-bottom: 2px solid #e6e2d8; }
.mychars-title { margin: 0; font-size: 1.15rem; }
.mychars-body { display: flex; flex-direction: column; gap: .7rem; padding: .8rem; overflow: auto; max-height: 68vh; }
.mychars-message { margin: 0; padding: .35rem .8rem; font-size: 16px; color: #a31515; }
.mychars-message:empty { display: none; }
.mychars-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); gap: .6rem; }
.mychars-card { display: flex; flex-direction: column; gap: .35rem; border: 2px solid #e6e2d8;
  border-radius: 14px; padding: .4rem; background: #fff; }
.mychars-pick { display: flex; flex-direction: column; align-items: center; gap: .25rem; width: 100%; }
.mychars-thumb { width: 100%; height: 7rem; object-fit: contain; display: block; }
.mychars-name { font-size: 18px; }
.mychars-row { display: flex; flex-wrap: wrap; gap: .4rem; }
.mychars-empty { margin: 0; color: #555; }
.mychars-tip { margin: 0; font-size: 15px; color: #555; }
.mychars-stage { display: flex; align-items: center; justify-content: center; padding: .5rem;
  border: 2px dashed #bbb; border-radius: 12px; background-color: #fff;
  background-image: linear-gradient(45deg, #e2e2e2 25%, transparent 25%, transparent 75%, #e2e2e2 75%),
    linear-gradient(45deg, #e2e2e2 25%, transparent 25%, transparent 75%, #e2e2e2 75%);
  background-size: 24px 24px; background-position: 0 0, 12px 12px; }
.mychars-preview { display: block; max-width: 100%; max-height: 42vh; }
.mychars-field { display: flex; flex-direction: column; gap: .25rem; font-size: 18px; }
.mychars-text { min-height: 44px; font-size: 18px; padding: .2rem .5rem; border: 2px solid #1d1d1d;
  border-radius: 10px; font-family: inherit; }
.mychars-select { min-height: 44px; font-size: 18px; padding: .2rem .5rem; border: 2px solid #1d1d1d;
  border-radius: 10px; background: #fff; color: #1d1d1d; font-family: inherit; }
.mychars-preview-box { display: block; width: 100%; box-sizing: border-box; min-height: 7rem; font-size: 18px;
  line-height: 1.4; padding: .5rem; border: 2px solid #1d1d1d; border-radius: 10px; background: #f4f1e8;
  color: #1d1d1d; font-family: inherit; resize: vertical; }
.mychars-steps { margin: 0; padding-left: 1.4rem; font-size: 18px; }
.mychars-note { margin: 0; font-size: 18px; }
.mychars-pair { display: grid; grid-template-columns: 1fr 1fr; gap: .6rem; }
.mychars-pair > * { min-width: 0; }
.mychars-toggle { display: flex; align-items: center; gap: .5rem; min-height: 44px; font-size: 18px; }
.mychars-toggle input { width: 28px; height: 28px; }
.mychars-btn { min-height: 44px; font-size: 18px; padding: .3rem .8rem; border: 2px solid #1d1d1d;
  border-radius: 12px; background: #fff; color: #1d1d1d; cursor: pointer; font-family: inherit; }
.mychars-btn:focus-visible { outline: 3px solid #2f6fdf; }
.mychars-btn:disabled { opacity: .45; cursor: default; }
.mychars-btn[aria-pressed='true'] { background: #2f6fdf; color: #fff; }
.mychars-bar { position: fixed; right: 1rem; bottom: 15rem; z-index: 50; display: flex; flex-wrap: wrap;
  gap: .4rem; max-width: 15rem; background: #fff; border: 3px solid #1d1d1d; border-radius: 14px;
  padding: .4rem; box-shadow: 0 6px 20px rgba(0, 0, 0, .25); }
.mychars-bar .mychars-btn { flex: 1 1 auto; }
/* The ChatGPT button is a real link, drawn as a button. */
a.mychars-btn { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box;
  text-decoration: none; }`;
  document.head.append(style);
}

/** One of my buttons: at least 44 px tall and 18 px text, for a child's mouse. */
function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'mychars-btn';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function textField(labelText, value, maxLength) {
  const wrap = document.createElement('label');
  wrap.className = 'mychars-field';
  const caption = document.createElement('span');
  caption.textContent = labelText;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'mychars-text';
  input.value = value;
  input.maxLength = maxLength;
  wrap.append(caption, input);
  return { wrap, input };
}

function tipLine(text) {
  const p = document.createElement('p');
  p.className = 'mychars-tip';
  p.textContent = text;
  return p;
}

/** A one-word label as a child reads it: "standing" → "Standing". */
function capitalise(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * A picker holding one of a fixed list. The value is the plain word ("waving",
 * "pixel art"), because that is what the prompt is built from.
 * @param {string} labelText
 * @param {string[]} options
 * @returns {{ wrap: HTMLLabelElement, select: HTMLSelectElement }}
 */
function selectField(labelText, options) {
  const wrap = document.createElement('label');
  wrap.className = 'mychars-field';
  const caption = document.createElement('span');
  caption.textContent = labelText;
  const select = document.createElement('select');
  select.className = 'mychars-select';
  for (const option of options) {
    const item = document.createElement('option');
    item.value = option;
    item.textContent = capitalise(option);
    select.append(item);
  }
  wrap.append(caption, select);
  return { wrap, select };
}

/**
 * A read-only box of words the child can still select by hand when the
 * browser will not copy for us.
 * @param {string} label
 * @returns {HTMLTextAreaElement}
 */
function wordsBox(label) {
  const box = document.createElement('textarea');
  box.className = 'mychars-preview-box';
  box.readOnly = true;
  box.rows = 5;
  box.setAttribute('aria-label', label);
  return box;
}

/**
 * Copy the words right now, inside the click that asked for it: the older
 * browser only copies while the click is still happening, and anything opened
 * before the copy takes the page's focus away from the box being copied.
 * @param {string} text
 * @param {HTMLTextAreaElement} box the visible box holding the same words
 * @returns {boolean} true when the browser copied the words
 */
function copyNow(text, box) {
  try {
    if (box.value !== text) box.value = text;
    // A hidden box cannot be selected, so it is shown before it is selected.
    box.hidden = false;
    box.focus();
    box.select();
    if (typeof box.setSelectionRange === 'function') box.setSelectionRange(0, text.length);
    return document.execCommand('copy') === true;
  } catch (e) {
    console.warn('Could not copy the words the old way:', e);
    return false;
  }
}

/**
 * Copy the words from a click, then show what to do next. The newer clipboard
 * API is only asked when the old way said no, and its answer is never waited
 * for: what the click does afterwards must not wait on a promise.
 * @param {string} text
 * @param {HTMLTextAreaElement} box
 * @param {() => void} onCopied what to show once the words are copied
 */
function copyFromClick(text, box, onCopied) {
  if (copyNow(text, box)) { onCopied(); return; }
  const clipboard = navigator.clipboard;
  if (!clipboard || typeof clipboard.writeText !== 'function') { say(COPY_MESSAGE); return; }
  // The box stays selected, so Ctrl+C still copies by hand if this is refused.
  clipboard.writeText(text).then(onCopied, (e) => {
    console.warn('Could not copy the words to the clipboard:', e);
    say(COPY_MESSAGE);
  });
}

/** A child's button drawn as a link: at least 44 px tall and 18 px text. */
function linkButton(label, href) {
  const a = document.createElement('a');
  a.className = 'mychars-btn';
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = label;
  return a;
}

// --------------------------------------------------------------- dialog ---

/** The one dialog on screen, or null. */
let current = null;

function closeDialog() {
  if (!current) return;
  const { dialog, release, editor, shown } = current;
  current = null;
  if (typeof release === 'function') release();
  // The thumbnails' object URLs are not shown any more: free them.
  if (editor.assets) for (const hash of shown) editor.assets.release(hash);
  if (typeof dialog.close === 'function' && dialog.open) dialog.close();
  dialog.remove();
}

/** The drawing to offer "Make this drawing a character" for, captured now. */
function pickedDrawing(editor) {
  const ids = editor.selection;
  if (ids.length !== 1) return null;
  const object = editor.currentPage.objects.find((o) => o.id === ids[0]);
  if (!object || object.type !== 'drawing') return null;
  return JSON.parse(JSON.stringify(object)); // the selection may change later
}

function openDialog(editor) {
  injectStyle();
  closeDialog();
  const dialog = document.createElement('dialog');
  dialog.className = 'mychars-dialog';
  dialog.setAttribute('aria-label', 'My characters');
  const head = document.createElement('div');
  head.className = 'mychars-head';
  const title = document.createElement('h2');
  title.className = 'mychars-title';
  const close = button('✖️ Close', () => closeDialog());
  head.append(title, close);
  const message = document.createElement('p');
  message.className = 'mychars-message';
  message.setAttribute('role', 'status');
  const body = document.createElement('div');
  body.className = 'mychars-body';
  dialog.append(head, message, body);
  document.body.append(dialog);
  current = {
    dialog,
    editor,
    title,
    message,
    body,
    drawing: pickedDrawing(editor),
    release: null,
    /** picture hashes whose object URLs this dialog is showing */
    shown: new Set(),
  };
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); closeDialog(); });
  showLibrary();
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function say(text) {
  if (!current) return;
  current.message.textContent = text || '';
}

/** Drop the working picture of a step that is being left. */
function releaseStep() {
  if (!current) return;
  if (typeof current.release === 'function') current.release();
  current.release = null;
}

function showLibrary() {
  if (!current) return;
  const { editor, body, title } = current;
  releaseStep();
  say('');
  title.textContent = '🧑‍🎨 My characters';
  body.textContent = '';
  const characters = (editor.comic.characters || []).filter((c) => c.style === PICTURE_STYLE);
  if (characters.length) {
    const grid = document.createElement('div');
    grid.className = 'mychars-grid';
    for (const character of characters) grid.append(characterCard(editor, character));
    body.append(grid);
  } else {
    const empty = document.createElement('p');
    empty.className = 'mychars-empty';
    empty.textContent = 'No characters of your own yet. Make one from a picture!';
    body.append(empty);
  }
  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.append(button('➕ New character from a picture', () => showPictureStep('new')));
  row.append(button('🤖 Make with ChatGPT', () => showChatGptStep()));
  if (current.drawing) row.append(button('✏️ Make this drawing a character', () => fromDrawing()));
  body.append(row);
  body.append(tipLine(TIP), tipLine(SAFETY));
}

/** @param {import('../../core/editor.js').Editor} editor @param {object} character */
function characterCard(editor, character) {
  const card = document.createElement('div');
  card.className = 'mychars-card';
  const pose = character.poses && character.poses[0];
  const pick = button('', () => placeCharacter(editor, character));
  pick.className = 'mychars-btn mychars-pick';
  pick.setAttribute('aria-label', `Add ${character.name}`);
  const img = document.createElement('img');
  img.className = 'mychars-thumb';
  img.alt = '';
  const name = document.createElement('span');
  name.className = 'mychars-name';
  name.textContent = character.name;
  pick.append(img, name);
  if (pose && editor.assets) {
    editor.assets.url(pose.hash).then((url) => {
      if (!url) return;
      if (current && current.dialog.contains(card)) {
        current.shown.add(pose.hash);
        img.src = url;
        return;
      }
      // The dialog closed while the picture was still loading: free it again,
      // so a closed dialog leaves no object URL behind.
      editor.assets.release(pose.hash);
    }).catch((e) => console.warn('Could not show a pose thumbnail:', e));
  }
  const poses = character.poses || [];
  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.append(button('➕ Add a pose', () => {
    if (poses.length >= MAX_POSES) {
      say(`${character.name} already has ${MAX_POSES} poses, the most allowed.`);
      return;
    }
    showPictureStep('pose', character);
  }));
  const remove = button('🗑️ Remove pose', () => showRemovePose(character));
  // A character needs one pose, so there is nothing to remove with only one.
  remove.disabled = poses.length <= 1;
  if (remove.disabled) remove.title = `${character.name} has only one pose, and a character needs one.`;
  row.append(remove);
  card.append(pick, row);
  return card;
}

/**
 * The "🤖 Make with ChatGPT" step (handoff task 2): the pickers build the
 * words, one button copies them and opens ChatGPT, and the child brings the
 * picture back through "New character from a picture".
 *
 * No key, no account and no request of our own: Swapnil's own ChatGPT
 * subscription does the drawing, and nothing is sent anywhere by the app.
 */
function showChatGptStep() {
  if (!current) return;
  const { body, title } = current;
  releaseStep();
  say('');
  title.textContent = '🤖 Make with ChatGPT';
  body.textContent = '';

  const who = textField('Who is it?', '', MAX_PROMPT_FIELD);
  who.input.placeholder = 'a made-up hero, animal or robot';
  const clothes = textField('Clothes', '', MAX_PROMPT_FIELD);
  const colours = textField('Colours', '', MAX_PROMPT_FIELD);
  const pose = selectField('Pose', POSES);
  const style = selectField('Style', STYLES);
  const words = wordsBox('The words to give ChatGPT');

  /** What the pickers say right now. */
  const chosen = () => ({
    who: who.input.value,
    clothes: clothes.input.value,
    colours: colours.input.value,
    pose: pose.select.value,
    style: style.select.value,
  });
  const refresh = () => { words.value = buildPrompt(chosen()); };

  const pair = document.createElement('div');
  pair.className = 'mychars-pair';
  pair.append(pose.wrap, style.wrap);

  // Only after the words are really on the clipboard does the child get told
  // what to do with them.
  const steps = document.createElement('ol');
  steps.className = 'mychars-steps';
  for (const line of STEPS) {
    const item = document.createElement('li');
    item.textContent = line;
    steps.append(item);
  }
  steps.setAttribute('role', 'status');
  steps.hidden = true;

  const openGpt = linkButton('📋 Copy and open ChatGPT', CHATGPT_URL);
  openGpt.addEventListener('click', () => {
    // The copy comes first and is synchronous; the link then opens itself, so
    // the browser never has a reason to block the new tab.
    copyFromClick(buildPrompt(chosen()), words, () => {
      say('');
      steps.hidden = false;
    });
  });

  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.append(openGpt, button('⬅️ Back', () => showLibrary()));

  for (const field of [who, clothes, colours]) field.input.addEventListener('input', refresh);
  pose.select.addEventListener('change', refresh);
  style.select.addEventListener('change', refresh);

  body.append(who.wrap, clothes.wrap, colours.wrap, pair, words, row, steps,
    tipLine(SAFETY), tipLine(MAKE_UP), tipLine(GROWN_UP));
  refresh();
}

function showRemovePose(character) {
  if (!current) return;
  const { body, title } = current;
  say('');
  title.textContent = `🗑️ Remove a pose from ${character.name}`;
  body.textContent = '';
  const poses = character.poses || [];
  if (poses.length <= 1) {
    const p = document.createElement('p');
    p.className = 'mychars-empty';
    p.textContent = `${character.name} has only one pose. A character needs at least one.`;
    body.append(p, button('↩️ Back', () => showLibrary()));
    return;
  }
  const row = document.createElement('div');
  row.className = 'mychars-row';
  for (const pose of poses) row.append(button(`🗑️ ${pose.name}`, () => removePose(character, pose.name)));
  body.append(tipLine('Pick the pose to remove'), row, button('↩️ Back', () => showLibrary()));
}

function removePose(character, poseName) {
  if (!current) return;
  const { editor } = current;
  try {
    removeCharacterPose(editor, character.id, poseName);
  } catch (e) {
    say(e.message);
    return;
  }
  showLibrary();
}

/**
 * Put a picture character on the current page, sized to its first pose.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} character
 */
function placeCharacter(editor, character) {
  const poses = character.poses || [];
  if (!poses.length) { say('This character has no picture yet.'); return; }
  const pose = poses[0];
  const entry = editor.comic.assets[pose.hash];
  const size = placeSize(entry ? entry.width : 0, entry ? entry.height : 0, editor.comic.page);
  const object = createObject('character', {
    characterId: character.id,
    expression: pose.name,
    x: size.x,
    y: size.y,
    w: size.w,
    h: size.h,
  });
  editor.stack.sealLast();
  editor.stack.execute(addObject(editor.comic, editor.currentPageId, object));
  editor.stack.sealLast();
  editor.select([object.id]);
  closeDialog();
}

/** Render the selected drawing and go straight to the name/pose step. */
async function fromDrawing() {
  if (!current) return;
  const { editor, drawing } = current;
  try {
    const blob = await drawingToPng(editor, drawing);
    if (!current) return; // the dialog was closed meanwhile
    showPictureStep('drawing', null, blob);
  } catch (e) {
    console.error('Could not turn the drawing into a character:', e);
    say('That drawing could not be turned into a character. Please try again.');
  }
}

/**
 * The picture step: choose a picture (or already have one), take its
 * background off, then name it.
 * @param {'new' | 'pose' | 'drawing'} mode
 * @param {object | null} character for mode 'pose'
 * @param {Blob} [startingBlob] for mode 'drawing'
 */
function showPictureStep(mode, character = null, startingBlob = null) {
  if (!current) return;
  const { editor, body, title } = current;
  releaseStep();
  say('');
  const step = {
    pristine: null,
    image: null,
    blob: null,
    cut: mode !== 'drawing',
    alwaysTrim: mode === 'drawing',
    name: '',
    poseName: mode === 'pose' ? freePoseName(character) : DEFAULT_POSE,
    busy: false,
    /** true when a refresh was asked for while one was already running */
    pending: false,
  };
  title.textContent = mode === 'new' ? '➕ New character from a picture'
    : mode === 'pose' ? `➕ Add a pose to ${character.name}` : '✏️ Your drawing';
  body.textContent = '';

  const stage = document.createElement('div');
  stage.className = 'mychars-stage';
  const preview = document.createElement('canvas');
  preview.className = 'mychars-preview';
  preview.setAttribute('role', 'img');
  preview.setAttribute('aria-label', 'Your character, as it will look on the page');
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg';
  input.hidden = true;
  const chooseButton = button('📁 Choose a picture', () => input.click());
  const changeButton = button('🔁 Another picture', () => input.click());
  stage.append(chooseButton);
  /** The picture on the checkerboard, with a way to pick a different one. */
  function showPreview() {
    stage.replaceChildren(preview, changeButton);
  }

  const cutLabel = document.createElement('label');
  cutLabel.className = 'mychars-toggle';
  const cutBox = document.createElement('input');
  cutBox.type = 'checkbox';
  cutBox.checked = step.cut;
  cutLabel.append(cutBox, document.createTextNode('🪄 Remove background'));
  cutLabel.hidden = mode === 'drawing';

  const makingNew = mode !== 'pose';
  const nameField = textField('Name', step.name, MAX_NAME);
  nameField.wrap.hidden = !makingNew;
  const poseField = textField('Pose name', step.poseName, MAX_POSE_NAME);
  const saveButton = button(makingNew ? '✅ Save character' : '✅ Add pose', () => savePicture());
  saveButton.disabled = true;

  // For an existing character, ChatGPT can draw the next pose in the same
  // look: one click copies the words for the chat the character was made in.
  const poseWords = wordsBox('The words to give ChatGPT for this pose');
  poseWords.hidden = true;
  const poseNote = document.createElement('p');
  poseNote.className = 'mychars-note';
  poseNote.textContent = buildPoseNotice(character ? character.name : '');
  poseNote.setAttribute('role', 'status');
  poseNote.hidden = true;
  const askForPose = button('🤖 Ask ChatGPT for this pose', () => {
    // Only a copy: the words belong in the chat the child already has open.
    copyFromClick(buildPosePrompt(poseField.input.value), poseWords, () => {
      say('');
      poseNote.hidden = false;
    });
  });

  const row = document.createElement('div');
  row.className = 'mychars-row';
  row.append(saveButton, button('↩️ Back', () => showLibrary()));

  body.append(stage, cutLabel, nameField.wrap, poseField.wrap);
  if (!makingNew) body.append(askForPose, poseWords, poseNote);
  body.append(row, tipLine(SAFETY));
  if (!makingNew) body.append(tipLine(TIP));

  /** Show the picture the child is about to save, on a checkerboard. */
  function drawPreview(image) {
    preview.width = image.width;
    preview.height = image.height;
    const context = preview.getContext('2d');
    if (context) context.putImageData(image, 0, 0);
  }

  /** Cut the background (or not) and re-encode, ready to be saved. */
  async function refreshPicture() {
    if (!step.pristine) return;
    // A run is already working: ask it to go round once more at the end, so
    // the picture that is saved matches the checkbox the child can see.
    if (step.busy) { step.pending = true; return; }
    step.busy = true;
    saveButton.disabled = true;
    try {
      do {
        step.pending = false;
        const cut = step.cut;
        const { image, problem } = processPicture(step.pristine, cut, { alwaysTrim: step.alwaysTrim });
        drawPreview(image);
        const blob = await toPng(image);
        if (step.pending || cut !== step.cut) {
          // The child changed the checkbox while this one was being made.
          step.pending = true;
          continue;
        }
        step.blob = blob;
        step.image = { width: image.width, height: image.height };
        say(problem || '');
      } while (step.pending);
      // Save stays disabled until the picture has settled on the last setting.
      if (current && current.dialog.contains(body)) saveButton.disabled = false;
    } catch (e) {
      console.error('Could not prepare the picture:', e);
      say('That picture could not be prepared. Please try another one.');
    } finally {
      step.busy = false;
    }
  }

  /** Decode a picked file, then show it. */
  async function openFile(file) {
    const checked = checkPictureFile(file);
    if (!checked.ok) { say(checked.message); return; }
    try {
      const head = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
      if (!sizeAllowed(pictureSize(head))) {
        say('That picture has too many pixels for this laptop. Try a smaller picture.');
        return;
      }
      step.pristine = await pixelsFromBlob(file);
      if (!current) return;
      showPreview();
      await refreshPicture();
    } catch (e) {
      console.error('Could not read the picture:', e);
      say('That picture could not be read. Please try another one.');
    }
  }

  async function savePicture() {
    if (!current || !step.blob || step.busy) return;
    const comic = editor.comic;
    const pageId = editor.currentPageId;
    if (makingNew) {
      const problem = characterNameProblem(step.name, comic.characters);
      if (problem) { say(problem); nameField.input.focus(); return; }
    }
    if (mode === 'pose') {
      const problem = poseNameProblem(step.poseName, comic.characters.find((c) => c.id === character.id));
      if (problem) { say(problem); poseField.input.focus(); return; }
    }
    if (!editor.assets) { say('Pictures cannot be saved yet. Please try again in a moment.'); return; }
    step.busy = true;
    saveButton.disabled = true;
    let entry = null;
    try {
      entry = await editor.assets.put(step.blob, { width: step.image.width, height: step.image.height });
      // The child may have changed page or opened another comic while saving.
      if (!current || editor.comic !== comic || !comic.pages.some((p) => p.id === pageId)) {
        // Nothing will show this picture: do not leave its bytes behind.
        if (!assetInUse(comic, entry.hash)) editor.assets.delete(entry.hash).catch(() => false);
        return;
      }
      if (makingNew) {
        // The picture entry, the character and the object are ONE undo step.
        addPictureCharacter(editor, { name: step.name, poseName: step.poseName, entry });
        closeDialog();
        return;
      }
      addCharacterPose(editor, character.id, { poseName: step.poseName, entry });
      showLibrary();
    } catch (e) {
      console.error('Could not save the character:', e);
      // The transaction did not go through: take the stored bytes back out
      // when the comic does not hold the picture after all.
      if (entry && !assetInUse(comic, entry.hash) && !(editor.comic && assetInUse(editor.comic, entry.hash))) {
        editor.assets.delete(entry.hash).catch(() => false);
      }
      say(e.message || 'The character could not be saved. Please try again.');
      saveButton.disabled = false;
    } finally {
      step.busy = false;
    }
  }

  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    input.value = ''; // the same picture may be picked again
    if (file) openFile(file);
  });
  cutBox.addEventListener('change', () => {
    step.cut = cutBox.checked;
    refreshPicture();
  });
  nameField.input.addEventListener('input', () => { step.name = nameField.input.value; });
  poseField.input.addEventListener('input', () => { step.poseName = poseField.input.value; });

  // Free the working pixels when this step is left or the dialog closes.
  current.release = () => {
    step.pristine = null;
    step.image = null;
    step.blob = null;
    preview.width = 0;
    preview.height = 0;
  };

  if (startingBlob) {
    pixelsFromBlob(startingBlob).then((image) => {
      if (!current) return;
      step.pristine = image;
      showPreview();
      return refreshPicture();
    }).catch((e) => {
      console.error('Could not read the drawing:', e);
      say('That drawing could not be read. Please try again.');
    });
  }
}

// ----------------------------------------------------------------- tool ---

registry.register({
  id: 'mychars',
  label: 'My characters',
  icon: '🧑‍🎨',
  group: 'add',
  order: 45,
  oneShot: true,
  activate(editor) {
    try {
      openDialog(editor);
    } catch (e) {
      console.error('Could not open My characters:', e);
    }
  },
});

/** The pose bar: one button per pose while one picture character is selected. */
export function setup(editor) {
  let bar = null;
  const removeBar = () => {
    if (bar) bar.remove();
    bar = null;
  };
  const change = (object, expression) => {
    editor.stack.sealLast();
    editor.stack.execute(updateObject(editor.comic, editor.currentPageId, object.id, { expression }, 'pose'));
    editor.stack.sealLast();
  };

  const refresh = () => {
    const ids = editor.selection;
    const object = ids.length === 1 ? editor.currentPage.objects.find((o) => o.id === ids[0]) : null;
    const character = object && object.type === 'character'
      ? editor.comic.characters.find((c) => c.id === object.characterId)
      : null;
    if (!character || character.style !== PICTURE_STYLE) {
      removeBar();
      return;
    }
    if (!bar) {
      injectStyle();
      bar = document.createElement('div');
      bar.className = 'mychars-bar';
      bar.setAttribute('role', 'toolbar');
      document.body.append(bar);
    }
    bar.textContent = '';
    bar.setAttribute('aria-label', `${character.name} poses`);
    for (const pose of character.poses || []) {
      const b = button(pose.name, () => change(object, pose.name));
      b.setAttribute('aria-pressed', String(object.expression === pose.name));
      bar.append(b);
    }
  };

  const offs = [editor.on('selection', refresh), editor.on('change', refresh), editor.on('page', refresh)];
  return () => {
    for (const off of offs) if (typeof off === 'function') off();
    removeBar();
    closeDialog();
  };
}
