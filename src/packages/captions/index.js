/**
 * Package "captions" (plan item A3): captions, narration, dialogue lines and
 * sound effects.
 *
 * - A `caption` object is a coloured box with words in it (a narrator's note).
 * - An `sfx` object is one big outlined sound word, like "BANG!".
 * - The "story-text" page layer draws the page's narration and dialogue.
 * - The "Story text" panel types the narration and the dialogue list.
 * - The sfx popover changes the selected sound word and its colours.
 *
 * Everything that changes the comic goes through editor.stack.execute() with
 * commands from src/core/edits.js, so undo works. New objects come from
 * createObject() in src/format/comic.js.
 */
import { renderers, pageLayers } from '../../core/renderers.js';
import { registry } from '../../core/registry.js';
import { addObject, updateObject, updatePage } from '../../core/edits.js';
import { createObject, LIMITS } from '../../format/comic.js';
import { fitText, canvasMeasure, needsLetterWrap } from '../../core/textFit.js';
import { fontFamily as fontFamilyOf, registerFont } from '../../core/fonts.js';
import {
  textOptions, lookPatch, boxPath, SIZE_STEPS, FONT_CHOICES, registerLookFonts,
} from '../../core/textLook.js';
import {
  CAPTION_LINE_HEIGHT, captionTextBox, captionFontSize, sfxFontSize, sfxTextBox, sfxTextRule,
} from './words.js';
import { CAPTION_PRESETS, applyPreset } from './presets.js';
import { SOUND_WORDS, artPath, gradientFor } from './sfxArt.js';
import { storyLines, storyTextBox, STORY_MIN_FONT, STORY_MAX_FONT } from './story.js';
import {
  SNAP_PLACES, NO_BOX_LOOKS, drawsPaper, isNoBox, noBoxPatch, pickPatch, frameFor, snapPatch,
} from './noBox.js';
import { chooseInk } from './contrast.js';
import { effectivePanels, frameOf } from '../panels/effective.js';
import { readingOrder } from '../publish/panelOrder.js';
import { buildFancyParts, fancyFontReady } from './fancy/render.js';
import { mountFancyPanel } from './fancy/panel.js';
import { coverTitleObjects } from './fancy/cover.js';
import { currentDock } from '../../ui/dock.js';

/** The bundled body font, used for the narration and dialogue layer. */
const STORY_FONT = 'core/comic-body';
/** Box line of a caption that has never been given a `borderWidth`. */
const CAPTION_STROKE = 5;
/** Extra room a torn paper keeps between its jagged edge and the words. */
const TORN_TEXT_INSET = 12;
/** The five fonts of the style popover, known to drawing, measuring and export. */
registerLookFonts(registerFont);

/** Colour pairs (fill, stroke) in the sound effect popover. */
const SFX_COLOURS = [
  { fill: '#ffdd00', stroke: '#000000' },
  { fill: '#ff5a5f', stroke: '#ffffff' },
  { fill: '#7cc4ff', stroke: '#0a1c4a' },
  { fill: '#8bff7a', stroke: '#0b3d0b' },
];

// ---------------------------------------------------------------- drawing ---

/**
 * The words to draw for an object, with a placeholder so an empty text box
 * still has a sensible size.
 * @param {object} object
 * @param {string} fallback
 * @returns {string}
 */
function textOf(object, fallback) {
  return typeof object.text === 'string' && object.text.length > 0 ? object.text : fallback;
}

/**
 * The width of a caption's box line: the `borderWidth` the child picked, or
 * the thin line every caption had before format 4.
 * @param {object} object
 * @returns {number} 0 to 16 page units
 */
function borderWidthOf(object) {
  const width = Number(object.borderWidth);
  if (!Number.isFinite(width)) return CAPTION_STROKE;
  return Math.max(0, Math.min(16, width));
}

/**
 * The paper of a caption, drawn inside its w x h box.
 *
 * A square or rounded caption stays a fabric.Rect, so every caption drawn
 * before format 4 keeps exactly the same pixels (and a rounded one is a
 * rounded rectangle, no path needed). Only torn paper needs the jagged,
 * seeded path of boxPath(), which is the same on every render and in print.
 * @param {object} fabric
 * @param {object} object
 * @param {number} w @param {number} h
 * @param {number} strokeWidth
 * @returns {object} a Fabric object drawn in box coordinates
 */
function captionFrame(fabric, object, w, h, strokeWidth) {
  // Inset by half the line so the outline sits on the box's edge, not outside.
  const inset = strokeWidth / 2;
  const innerW = Math.max(1, w - strokeWidth);
  const innerH = Math.max(1, h - strokeWidth);
  const shape = boxPath(object.box, innerW, innerH, object.id);
  const common = {
    left: inset,
    top: inset,
    fill: object.fill,
    stroke: strokeWidth > 0 ? object.stroke : null,
    strokeWidth,
    originX: 'left',
    originY: 'top',
  };
  if (object.box === 'torn') return new fabric.Path(shape.d, common);
  return new fabric.Rect({
    ...common,
    width: innerW,
    height: innerH,
    rx: shape.radius,
    ry: shape.radius,
  });
}

/** The font load, once one is needed; null until the first fancy title. */
let fancyFontLoad = null;
/** True once the font needs no more waiting. */
let fancyFontLoaded = false;

/**
 * The fancy title's font, started by the first caption that actually carries a
 * fancy title and waited on by every draw from then on. A comic with no fancy
 * title never asks for it, so a plain page costs no font download at all (the
 * font is loaded from the app's own origin, see fancy/render.js).
 * @returns {Promise<void>}
 */
function loadFancyFont() {
  if (!fancyFontLoad) {
    try {
      fancyFontLoad = Promise.resolve(fancyFontReady());
    } catch {
      fancyFontLoad = Promise.resolve();
    }
    fancyFontLoad.then(() => { fancyFontLoaded = true; }, () => { fancyFontLoaded = true; });
  }
  return fancyFontLoad;
}

/**
 * Ready to draw the fancy titles: the bundled font, once it has loaded (or
 * failed and fallen back to a bold system font).
 *
 * Nothing in the app awaits this. Every draw waits for the font itself,
 * because the caption renderer's create() is asynchronous and buildObject()
 * awaits it (src/canvas/page.js, which src/packages/export/pages.js and
 * canvas/view.js both use), so the editor, PNG, PDF and print all draw with
 * the font ready. A call made before any fancy title exists starts nothing and
 * answers at once: a plain page has nothing to wait for.
 * @returns {Promise<void>}
 */
export function captionsReady() {
  return fancyFontLoad || Promise.resolve();
}

/**
 * The parts of a caption, in box coordinates (0, 0 is the box's top-left
 * corner). The frame keeps the group's bounds exactly w x h.
 * @param {object} object
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @returns {{ parts: object[], w: number, h: number }}
 */
function captionParts(object, ctx) {
  const { fabric } = ctx;
  const w = Math.max(1, object.w);
  const h = Math.max(1, object.h);
  // A fancy title replaces the paper and the plain letters with its own art
  // (src/packages/captions/fancy/render.js, piece D2).
  if (object.fancy && typeof object.fancy === 'object') {
    const parts = buildFancyParts(fabric, object, { w, h });
    return { parts: Array.isArray(parts) ? parts : [], w, h };
  }
  const family = ctx.fontFamily(object.font);
  const text = textOf(object, ' ');
  const strokeWidth = borderWidthOf(object);
  // Torn paper has teeth 10 units deep, so its words keep 12 units more room.
  const inset = object.box === 'torn' ? TORN_TEXT_INSET : 0;
  const innerW = Math.max(1, w - inset * 2);
  const innerH = Math.max(1, h - inset * 2);
  const box = captionTextBox(innerW, innerH);
  const measure = canvasMeasure(family);
  const fontSize = captionFontSize(object, innerW, innerH, measure);
  const look = textOptions(object, fontSize);
  // A "No box" caption draws no paper at all, so it draws no box line either:
  // the frame part is left out rather than made see-through.
  const frame = drawsPaper(object) ? captionFrame(fabric, object, w, h, strokeWidth) : null;
  const words = new fabric.Textbox(text, {
    left: box.x + inset,
    top: box.y + inset,
    width: box.width,
    fontSize,
    splitByGrapheme: needsLetterWrap(text, box.width, fontSize, measure),
    fontFamily: family,
    fontWeight: look.fontWeight,
    fontStyle: look.fontStyle,
    fill: look.fill || object.color,
    textAlign: object.align,
    lineHeight: CAPTION_LINE_HEIGHT,
    originX: 'left',
    originY: 'top',
  });
  // The letter outline is drawn under the letters, so they stay readable.
  if (look.stroke) {
    words.set({ stroke: look.stroke, strokeWidth: look.strokeWidth, paintFirst: 'stroke' });
  }
  return { parts: frame ? [frame, words] : [words], w, h };
}

/**
 * Build the parts of a sound effect: the art shape behind the word (when the
 * child picked one), then one big outlined word, centred in the box. The
 * letters run from `fill` at the top to `fill2` at the bottom when a second
 * colour is set. An invisible frame pins the group's bounds to exactly w x h.
 * @param {object} object
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @returns {{ parts: object[], w: number, h: number }}
 */
function sfxParts(object, ctx) {
  const { fabric } = ctx;
  const w = Math.max(1, object.w);
  const h = Math.max(1, object.h);
  const family = ctx.fontFamily(object.font);
  const text = textOf(object, 'BANG!');
  const box = sfxTextBox(w, h);
  const bold = canvasMeasure(family, 'bold');
  const rule = sfxTextRule(w, h);
  const fontSize = sfxFontSize(object, w, h, bold);
  const look = textOptions(object, fontSize);
  const parts = [];
  const shape = artPath(object.art, w, h, object.id);
  if (shape) {
    parts.push(new fabric.Path(shape, {
      left: 0,
      top: 0,
      fill: object.fill,
      stroke: object.stroke,
      strokeWidth: Math.max(1, Math.round(Math.min(w, h) * 0.01)),
      strokeLineJoin: 'round',
      strokeLineCap: 'round',
    }));
  }
  const frame = new fabric.Rect({
    left: 0,
    top: 0,
    width: w,
    height: h,
    fill: 'transparent',
    strokeWidth: 0,
    originX: 'left',
    originY: 'top',
  });
  const word = new fabric.Textbox(text, {
    left: w / 2,
    top: h / 2,
    width: box.width,
    splitByGrapheme: needsLetterWrap(text, box.width, fontSize, bold),
    originX: 'center',
    originY: 'center',
    textAlign: 'center',
    fontSize,
    fontFamily: family,
    // A sound word is always shouted, so it stays bold; italic is optional.
    fontWeight: 'bold',
    fontStyle: look.fontStyle,
    fill: object.fill,
    stroke: look.stroke || object.stroke,
    strokeWidth: look.strokeWidth || Math.max(1, Math.round(fontSize * 0.08)),
    paintFirst: 'stroke',
    lineHeight: rule.lineHeight,
  });
  if (typeof object.fill2 === 'string' && /^#[0-9a-f]{6}$/i.test(object.fill2.trim())) {
    // The gradient runs over the letters' own height, so it scales with them.
    word.set({ fill: new fabric.Gradient(gradientFor(object.fill, object.fill2.trim().toLowerCase(), word.height)) });
  }
  parts.push(frame, word);
  return { parts, w, h };
}

/**
 * A group whose bounds are exactly w x h with its top-left at (0, 0), so
 * parts that stick out can never change the object's size (FORMAT.md, 2a).
 * @param {object} fabric
 * @param {object[]} parts
 * @param {number} w
 * @param {number} h
 * @returns {object} a fabric.Group
 */
function boxGroup(fabric, parts, w, h) {
  return new fabric.Group(parts, {
    width: w,
    height: h,
    layoutManager: new fabric.LayoutManager(new fabric.FixedLayout()),
  });
}

/**
 * Swap a group's children for freshly built parts. The children live in the
 * group's own plane, which is centred on the box's middle.
 * @param {object} view a fabric.Group
 * @param {object[]} parts
 * @param {number} w
 * @param {number} h
 */
function replaceParts(ctx, view, parts, w, h) {
  ctx.replaceGroupParts(view, parts, w, h);
}

renderers.register({
  type: 'caption',
  async create(object, ctx) {
    // buildObject() awaits create(), so the fancy title's font is loaded before
    // the first draw - in the editor, in a PNG, a PDF and in print alike.
    if (object.fancy) await loadFancyFont();
    const { parts, w, h } = captionParts(object, ctx);
    return boxGroup(ctx.fabric, parts, w, h);
  },
  update(view, object, ctx) {
    // update() is not awaited, so a fancy title whose font is still loading is
    // rebuilt instead: buildObject() then waits for the font itself.
    if (object.fancy && !fancyFontLoaded) return 'rebuild';
    const { parts, w, h } = captionParts(object, ctx);
    replaceParts(ctx, view, parts, w, h);
    return undefined;
  },
});

renderers.register({
  type: 'sfx',
  create(object, ctx) {
    const { parts, w, h } = sfxParts(object, ctx);
    return boxGroup(ctx.fabric, parts, w, h);
  },
  update(view, object, ctx) {
    const { parts, w, h } = sfxParts(object, ctx);
    replaceParts(ctx, view, parts, w, h);
  },
});

/**
 * The narration and dialogue of a page, drawn under the objects in the story
 * box at the foot of the page. Null on a splash page, which has no story box.
 */
/**
 * Fit a page's story text into its story box.
 * @returns {{ box: object, text: string, family: string, fontSize: number, fits: boolean } | null}
 */
function fitStory(comic, page, fontFamily) {
  const box = storyTextBox(comic.page, page.layout);
  if (!box) return null;
  const { narration, dialogue } = storyLines(page);
  const text = [narration, ...dialogue].filter((line) => line.length > 0).join('\n');
  if (!text) return null;
  const family = fontFamily(STORY_FONT);
  const { fontSize, fits } = fitText(text, {
    width: box.w,
    height: box.h,
    min: STORY_MIN_FONT,
    max: STORY_MAX_FONT,
    measure: canvasMeasure(family),
  });
  return { box, text, family, fontSize, fits };
}

pageLayers.register({
  id: 'story-text',
  order: 20,
  build(page, ctx) {
    const story = fitStory(ctx.comic, page, ctx.fontFamily);
    if (!story) return [];
    const { box, text, family, fontSize } = story;
    const words = new ctx.fabric.Textbox(text, {
      left: box.x,
      top: box.y,
      width: box.w,
      fontSize,
      fontFamily: family,
      fill: '#000000',
      textAlign: 'left',
      lineHeight: 1.16,
      originX: 'left',
      originY: 'top',
      splitByGrapheme: needsLetterWrap(text, box.w, fontSize, canvasMeasure(family)),
      // Too many words are cut at the box edge instead of running off the
      // page; the Story text panel tells the child.
      clipPath: new ctx.fabric.Rect({
        left: box.x, top: box.y, width: box.w, height: box.h, originX: 'left', originY: 'top', absolutePositioned: true,
      }),
    });
    words.set({ selectable: false, evented: false });
    return [words];
  },
});

// ------------------------------------------------------------------ tools ---

/**
 * Add an object to the current page and select it, as one undo step.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object a complete format v1 object
 */
function addAndSelect(editor, object) {
  const pageId = editor.currentPageId;
  editor.stack.sealLast();
  editor.stack.execute(addObject(editor.comic, pageId, object));
  editor.stack.sealLast();
  editor.select([object.id]);
}

/** The single selected sound effect, or null. */
function selectedSfx(editor) {
  const ids = editor.selection;
  if (ids.length !== 1) return null;
  const object = editor.currentPage.objects.find((o) => o.id === ids[0]);
  return object && object.type === 'sfx' ? object : null;
}

registry.register({
  id: 'caption',
  label: 'Caption',
  icon: '📝',
  group: 'add',
  shortcut: 't',
  order: 20,
  oneShot: true,
  activate(editor) {
    addAndSelect(editor, createObject('caption', { text: 'Meanwhile...', w: 500, h: 130, x: 60, y: 60 }));
  },
});

registry.register({
  id: 'sfx',
  label: 'Sound',
  icon: '💥',
  group: 'add',
  shortcut: 's',
  order: 30,
  oneShot: true,
  activate(editor) {
    const w = 480;
    const h = 220;
    const size = editor.comic.page;
    addAndSelect(
      editor,
      createObject('sfx', {
        text: 'BANG!',
        w,
        h,
        x: Math.round((size.width - w) / 2),
        y: Math.round((size.height - h) / 2),
      }),
    );
  },
});

registry.register({
  id: 'story',
  label: 'Story text',
  icon: '✍️',
  group: 'page',
  order: 20,
  oneShot: true,
  activate() {
    // The panel is built in setup(); opening it before then does nothing.
    if (storyPanel) storyPanel.open();
  },
});

// --------------------------------------------------------------------- UI ---
const STYLE_ID = 'captions-style';

const CSS = `
.captions-popover {
  position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%);
  z-index: 40; display: flex; flex-direction: column; gap: 8px;
  background: #fffdf3; border: 3px solid #1b1b1b; border-radius: 16px;
  padding: 10px 12px; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
  font: 16px system-ui, sans-serif; color: #1b1b1b;
}
.captions-hint { font-size: 15px; font-weight: bold; }
.captions-row { display: flex; flex-wrap: wrap; gap: 6px; }
.captions-word {
  font: bold 18px system-ui, sans-serif; min-height: 44px; padding: 6px 14px;
  border: 2px solid #1b1b1b; border-radius: 12px; background: #ffffff; cursor: pointer;
}
.captions-word:hover, .captions-word:focus-visible { background: #ffe9a8; }
.captions-swatch { width: 46px; height: 44px; border: 2px solid #1b1b1b; border-radius: 10px; cursor: pointer; padding: 0; }
.captions-sound { font-size: 15px; color: #4a4a4a; }
.captions-style {
  position: fixed; left: 148px; right: 12px; bottom: 12px;
  z-index: 42; display: flex; flex-direction: column; gap: 8px;
  background: #fffdf3; border: 3px solid #1b1b1b; border-radius: 16px;
  padding: 8px 12px; box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25);
  font: 16px system-ui, sans-serif; color: #1b1b1b;
  max-height: 68vh; overflow: auto;
}
.captions-style[hidden] { display: none; }
.captions-style-title { font-size: 18px; }
.captions-style-grid {
  display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px 14px;
}
.captions-style-group { display: flex; flex-direction: column; gap: 4px; }
.captions-style-wide { grid-column: 1 / -1; }
.captions-style-label { font-size: 15px; font-weight: bold; }
.captions-style-row { display: flex; flex-wrap: wrap; gap: 6px; }
.captions-style-btn {
  font: bold 18px system-ui, sans-serif; min-height: 44px; min-width: 44px; padding: 4px 12px;
  border: 2px solid #1b1b1b; border-radius: 12px; background: #ffffff; color: #1b1b1b; cursor: pointer;
}
.captions-style-btn:hover, .captions-style-btn:focus-visible { background: #ffe9a8; }
.captions-style-btn[aria-pressed="true"] {
  background: #ffe9a8; box-shadow: inset 0 0 0 2px #1b1b1b;
}
.captions-style-swatch {
  width: 44px; height: 44px; min-height: 44px; padding: 0;
  border: 2px solid #1b1b1b; border-radius: 12px; cursor: pointer;
}
.captions-style-swatch[aria-pressed="true"] { outline: 3px solid #1b1b1b; outline-offset: 2px; }
.captions-style-preset { padding: 4px 8px; }
.captions-style-presets { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
.captions-any { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.captions-panel {
  position: fixed; right: 12px; top: 4.5rem; width: 360px; max-height: calc(100vh - 13rem);
  overflow: auto; z-index: 45; display: flex; flex-direction: column; gap: 8px;
  background: #fffdf3; border: 3px solid #1b1b1b; border-radius: 16px; padding: 12px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.25); font: 15px system-ui, sans-serif; color: #1b1b1b;
}
.captions-panel[hidden], .captions-popover[hidden] { display: none; }
.captions-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.captions-title { font-size: 18px; }
.captions-close {
  font: bold 16px system-ui, sans-serif; width: 34px; height: 34px;
  border: 2px solid #1b1b1b; border-radius: 10px; background: #ffffff; cursor: pointer;
}
.captions-label { font-weight: bold; }
.captions-input {
  width: 100%; box-sizing: border-box; font: 16px system-ui, sans-serif;
  border: 2px solid #1b1b1b; border-radius: 10px; padding: 6px; background: #ffffff; color: #1b1b1b;
}
.captions-line {
  display: grid; grid-template-columns: 1fr 34px; gap: 6px; align-items: center;
  border: 2px solid #e2dcc4; border-radius: 12px; padding: 6px;
}
.captions-name { grid-column: 1; grid-row: 1; }
.captions-remove { grid-column: 2; grid-row: 1; }
.captions-words { grid-column: 1 / 3; grid-row: 2; }
.captions-mini {
  font: bold 16px system-ui, sans-serif; height: 34px;
  border: 2px solid #1b1b1b; border-radius: 10px; background: #ffffff; cursor: pointer;
}
.captions-add {
  font: bold 16px system-ui, sans-serif; padding: 8px 12px;
  border: 2px solid #1b1b1b; border-radius: 12px; background: #ffe9a8; cursor: pointer;
}
.captions-add:disabled { opacity: 0.45; cursor: default; }
.captions-note { font-size: 14px; color: #5a5a5a; margin: 0; }
`;

/** Add this package's stylesheet to the page once. */
function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/** The single selected caption, or null. */
function selectedCaption(editor) {
  const ids = editor.selection;
  if (ids.length !== 1) return null;
  const object = editor.currentPage.objects.find((o) => o.id === ids[0]);
  return object && object.type === 'caption' ? object : null;
}

/**
 * Run one editor command for a change to a caption, so each tap is exactly one
 * undo step. Fields that would keep their value are dropped first.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object the caption as it is now
 * @param {object} patch the fields to write
 * @param {string} label what Undo will say
 */
function applyFields(editor, object, patch, label) {
  const keys = Object.keys(patch).filter((key) => patch[key] !== object[key]);
  if (keys.length === 0) return;
  /** @type {Record<string, unknown>} */
  const small = {};
  for (const key of keys) small[key] = patch[key];
  editor.stack.sealLast();
  editor.stack.execute(updateObject(editor.comic, editor.currentPageId, object.id, small, label));
  editor.stack.sealLast();
}

/**
 * Change one or more look fields of a caption. lookPatch() drops the fields
 * that keep their default, so a tap that changes nothing writes nothing.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object
 * @param {object} change only the fields the child touched
 * @param {string} [label]
 */
function applyLook(editor, object, change, label = 'change style') {
  applyFields(editor, object, lookPatch(object, change), label);
}

/**
 * Put one ready-made look on a caption, in one command. The preset's words
 * are written only when the box has none (applyPreset decides that), and the
 * box line colour is kept as a plain field because it is not part of a look
 * patch (it is the caption's own `stroke`, which every caption has).
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object
 * @param {object} preset one of CAPTION_PRESETS
 */
function applyCaptionPreset(editor, object, preset) {
  const wanted = applyPreset(object, preset);
  const patch = lookPatch(object, wanted);
  if (typeof wanted.text === 'string' && wanted.text !== object.text) patch.text = wanted.text;
  if (typeof wanted.stroke === 'string') patch.stroke = wanted.stroke.toLowerCase();
  applyFields(editor, object, patch, 'ready-made style');
}

/**
 * The page colours under a caption, read from the canvas the page is drawn on.
 *
 * The caption itself is hidden for the moment of the reading, so its own paper
 * and letters are never counted: what is measured is the picture beneath. A
 * page that cannot be read (a picture from another site makes the canvas
 * unreadable) gives no samples, and contrast.js then answers for a light page.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object the caption about to change colour
 * @returns {number[][]} `[r, g, b, a]` pixels
 */
function sampleUnder(editor, object) {
  const canvas = editor.view && editor.view.canvas;
  const el = canvas && canvas.lowerCanvasEl;
  const context = el && typeof el.getContext === 'function' ? el.getContext('2d') : null;
  if (!context) return [];
  const view = typeof canvas.getObjects === 'function'
    ? canvas.getObjects().find((fo) => fo.comicId === object.id)
    : null;
  const wasVisible = view ? view.visible : undefined;
  if (view) view.visible = false;
  try {
    if (typeof canvas.renderAll === 'function') canvas.renderAll();
    const retina = typeof canvas.getRetinaScaling === 'function' ? canvas.getRetinaScaling() || 1 : 1;
    const vt = canvas.viewportTransform || [1, 0, 0, 1, 0, 0];
    /** @type {number[][]} */
    const samples = [];
    const cols = 5;
    const rows = 3;
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const px = Number(object.x) + (Number(object.w) * (i + 1)) / (cols + 1);
        const py = Number(object.y) + (Number(object.h) * (j + 1)) / (rows + 1);
        const x = Math.round((vt[0] * px + vt[2] * py + vt[4]) * retina);
        const y = Math.round((vt[1] * px + vt[3] * py + vt[5]) * retina);
        if (!(x >= 0 && y >= 0 && x < el.width && y < el.height)) continue;
        try {
          const d = context.getImageData(x, y, 1, 1).data;
          samples.push([d[0], d[1], d[2], d[3]]);
        } catch {
          return [];
        }
      }
    }
    return samples;
  } finally {
    if (view) view.visible = wasVisible;
    if (typeof canvas.renderAll === 'function') canvas.renderAll();
  }
}

/**
 * The ink that reads on the picture under a caption.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object
 * @returns {{ color: string, outlineColor: string, dark: boolean }}
 */
function inkUnder(editor, object) {
  return chooseInk(sampleUnder(editor, object));
}

/**
 * The frames of the page on screen: the panels the child saved, or - on a page
 * whose panels are still empty - the frames its layout lays out. This is the
 * helper the editor places objects with and the reader draws with
 * (src/packages/panels/effective.js), so a caption snaps into the panel the
 * child can see, not into a page that pretends to have no panels.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ id: string | null, x: number, y: number, w: number, h: number }[]}
 */
function snapFrames(editor) {
  return effectivePanels(editor.comic, editor.currentPage);
}

/** One frame, copied so a caller can never change the page. */
function frameAt(frame) {
  return { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
}

/** The page inside its margin: the frame of a page with no panels at all. */
function marginFrame(editor) {
  const size = editor.comic.page;
  const margin = 40;
  return {
    x: margin, y: margin, w: Math.max(1, size.width - margin * 2), h: Math.max(1, size.height - margin * 2),
  };
}

/**
 * The frame a caption snaps to: the panel it sits in (its own `panelId`, else
 * the frame that holds it, else the nearest one), or - on a page with no
 * panels at all - the page inside its margin.
 *
 * With no object it is the page's first panel in reading order (readingOrder,
 * src/packages/publish/panelOrder.js): the cover frame the hero title is
 * written across.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object | null} object
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
function snapFrame(editor, object) {
  const frames = snapFrames(editor);
  if (frames.length > 0) {
    if (!object) {
      const first = readingOrder(frames)[0];
      return frameAt(frames[first >= 0 ? first : 0]);
    }
    const own = object.panelId ? frames.find((frame) => frame.id === object.panelId) : null;
    if (own) return frameAt(own);
    const at = frameOf(object, frames);
    if (at >= 0) return frameAt(frames[at]);
    const nearest = frameFor({ panels: frames }, object);
    if (nearest) return nearest;
  }
  return marginFrame(editor);
}

/** Is the page on screen the comic's first page (the only one with a cover)? */
function onCoverPage(editor) {
  const first = editor.comic.pages[0];
  return Boolean(first) && first.id === editor.currentPageId;
}

/**
 * "No box": one tap takes the paper away, switches the thin letter outline on
 * and gives the letters the ink that reads on the picture, all in one command.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object
 */
function applyNoBox(editor, object) {
  applyFields(editor, object, noBoxPatch(object, inkUnder(editor, object)), 'no box');
}

/**
 * "Pick for me": the letters' colour and outline chosen from the picture, for
 * any caption. The child can still change the colour afterwards.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object
 */
function applyPick(editor, object) {
  applyFields(editor, object, pickPatch(object, inkUnder(editor, object)), 'letters that read');
}

/**
 * One snap button: the caption moves to that edge or corner of its panel, one
 * command, one Undo step. Its size never changes.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object
 * @param {'top' | 'bottom' | 'corner'} place
 */
function applySnap(editor, object, place) {
  applyFields(editor, object, snapPatch(object, snapFrame(editor, object), place), 'snap caption');
}

/**
 * One tap on a "No box" ready-made look: no paper, the thin outline, the ink
 * that reads, the size and the place, all in one command. Its words are never
 * written - the example is a placeholder in the panel, not text in the caption.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object
 * @param {object} look one of NO_BOX_LOOKS
 */
function applyNoBoxLook(editor, object, look) {
  const ink = inkUnder(editor, object);
  const patch = { ...look.patch, ...noBoxPatch(object, ink) };
  Object.assign(patch, snapPatch(object, snapFrame(editor, object), look.place));
  applyFields(editor, object, patch, 'ready-made style');
}

/**
 * "📖 Make my cover title": the hero title and the ribbon subtitle of page 1,
 * added as one undo step (src/format/cover.js, piece D3, decides what they are).
 * @param {import('../../core/editor.js').Editor} editor
 */
function makeCoverTitle(editor) {
  const page = editor.currentPage;
  if (!onCoverPage(editor)) return;
  // The frame is page 1's first panel in reading order (effectivePanels), so a
  // new page whose panels are still empty gets its title across the panel the
  // child sees, and a page with saved panels gets the same panel, not the one
  // that happens to sit nearest the page's corner.
  const made = coverTitleObjects(editor.comic, page, snapFrame(editor, null));
  if (!Array.isArray(made) || made.length === 0) return;
  const objects = made.filter((o) => o && typeof o === 'object')
    .map((o) => (typeof o.id === 'string' && o.id ? o : createObject('caption', o)));
  if (objects.length === 0) return;
  const pageId = editor.currentPageId;
  editor.stack.sealLast();
  editor.stack.transaction('cover title', () => {
    for (const object of objects) editor.stack.execute(addObject(editor.comic, pageId, object));
  });
  editor.stack.sealLast();
  editor.select(objects.map((o) => o.id));
}

/**
 * One tap on a ready-made sound word: the word, its art, its two colours, its
 * outline and its sound, all in one command.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {object} object the selected sound word
 * @param {object} word one of SOUND_WORDS
 */
function applySoundWord(editor, object, word) {
  /** @type {Record<string, string>} */
  const patch = {};
  for (const key of ['text', 'art', 'fill', 'fill2', 'stroke', 'sound']) {
    if (object[key] !== word[key]) patch[key] = word[key];
  }
  applyFields(editor, object, patch, 'sound word');
}

/** Same colour, ignoring case and spaces. */
function sameColour(value, hex) {
  return typeof value === 'string' && value.trim().toLowerCase() === hex;
}

/** Colours the style popover offers for the letters. */
const WORD_COLOURS = Object.freeze([
  { hex: '#000000', name: 'black' },
  { hex: '#ffffff', name: 'white' },
  { hex: '#e01b2b', name: 'red' },
  { hex: '#1d4ed8', name: 'blue' },
  { hex: '#0b6b2f', name: 'green' },
  { hex: '#7a2f8f', name: 'purple' },
]);

/** Colours the style popover offers for the paper of a caption. */
const BOX_COLOURS = Object.freeze([
  { hex: '#fff6c8', name: 'cream' },
  { hex: '#ffe14d', name: 'yellow' },
  { hex: '#cfe8ff', name: 'sky' },
  { hex: '#e6f6c8', name: 'mint' },
  { hex: '#ffffff', name: 'white' },
  { hex: '#ffd9a0', name: 'sand' },
]);

/** Colours the style popover offers for the box line. */
const LINE_COLOURS = Object.freeze([
  { hex: '#000000', name: 'black' },
  { hex: '#ffffff', name: 'white' },
  { hex: '#3d6ea8', name: 'blue' },
  { hex: '#8a5a1a', name: 'brown' },
  { hex: '#7a2f8f', name: 'purple' },
  { hex: '#e01b2b', name: 'red' },
]);

/** Line thickness buttons: 0 draws no line at all. */
const LINE_WIDTHS = Object.freeze([
  { value: 0, label: 'None' },
  { value: 3, label: 'Thin' },
  { value: 8, label: 'Thick' },
]);

/** Letter outlines: none, or white or black under the letters. */
const OUTLINES = Object.freeze([
  { label: 'None', width: 0, colour: null },
  { label: 'White', width: 3, colour: '#ffffff' },
  { label: 'Black', width: 3, colour: '#000000' },
]);

/** The paper buttons of the style popover. */
const BOX_SHAPES = Object.freeze([
  { value: 'square', label: '⬜ Square' },
  { value: 'rounded', label: '🔲 Rounded' },
  { value: 'torn', label: '📃 Torn' },
]);

/**
 * The popover that changes the selected sound effect: the 12 ready-made words
 * (each one sets the words, the art, the colours and the sound) and four
 * colour pairs to recolour a word by hand.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} removes it and stops listening
 */
function setupSfxPopover(editor) {
  const popover = document.createElement('div');
  popover.className = 'captions-popover';
  popover.hidden = true;

  const hint = document.createElement('div');
  hint.className = 'captions-hint';
  hint.textContent = '💥 Sound words';
  const wordRow = document.createElement('div');
  wordRow.className = 'captions-row';
  const colourRow = document.createElement('div');
  colourRow.className = 'captions-row';
  const soundNote = document.createElement('div');
  soundNote.className = 'captions-sound';

  /** @param {object} object @param {object} patch */
  const change = (object, patch) => {
    const pageId = editor.currentPageId;
    editor.stack.sealLast();
    editor.stack.execute(updateObject(editor.comic, pageId, object.id, patch, 'change sound'));
    editor.stack.sealLast();
  };

  for (const word of SOUND_WORDS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'captions-word';
    b.textContent = word.text;
    b.title = `Write ${word.text} with its shape, colours and sound`;
    b.addEventListener('click', () => {
      const object = selectedSfx(editor);
      if (object) applySoundWord(editor, object, word);
    });
    wordRow.append(b);
  }
  for (const colour of SFX_COLOURS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'captions-swatch';
    b.style.background = `linear-gradient(135deg, ${colour.fill} 0 62%, ${colour.stroke} 62% 100%)`;
    b.title = `${colour.fill} and ${colour.stroke}`;
    b.setAttribute('aria-label', `Colours ${colour.fill} and ${colour.stroke}`);
    b.addEventListener('click', () => {
      const object = selectedSfx(editor);
      if (object && (object.fill !== colour.fill || object.stroke !== colour.stroke)) {
        change(object, { fill: colour.fill, stroke: colour.stroke });
      }
    });
    colourRow.append(b);
  }
  popover.append(hint, wordRow, colourRow, soundNote);
  document.body.append(popover);

  // The shared dock holds the sound words picker (round 2, Fable #6), so a
  // tap on a word never lands on the word it is changing.
  const dock = currentDock();
  if (dock) dock.add({ id: 'sound-word', title: '💥 Sound words', order: 30, element: popover });

  const refresh = () => {
    const object = selectedSfx(editor);
    popover.hidden = !object;
    if (!object) return;
    soundNote.textContent = typeof object.sound === 'string'
      ? `🔊 Sound: ${object.sound}`
      : '🔇 No sound yet';
  };
  const offs = [
    editor.on('selection', refresh),
    editor.on('page', refresh),
    editor.on('change', refresh),
    editor.on('comic', refresh),
  ];
  refresh();

  return () => {
    for (const off of offs) off();
    popover.remove();
  };
}

/**
 * The "🎨 Style" popover of a caption: the words' colour, the paper's colour,
 * the box line, the font, the size, bold and italic, an outline, the paper
 * shape, and the 8 ready-made looks. It is shown while one caption is
 * selected, and every button reads the caption at the moment it is tapped.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} removes it and stops listening
 */
function setupStylePopover(editor) {
  const popover = document.createElement('div');
  popover.className = 'captions-style';
  popover.hidden = true;
  popover.setAttribute('role', 'group');
  popover.setAttribute('aria-label', 'Caption style');

  const title = document.createElement('strong');
  title.className = 'captions-style-title';
  title.textContent = '🎨 Caption style';

  const grid = document.createElement('div');
  grid.className = 'captions-style-grid';
  popover.append(title, grid);

  /** @type {{ el: HTMLButtonElement, on: (object: object) => boolean }[]} */
  const marks = [];

  /**
   * One labelled row of buttons inside the popover.
   * @param {string} label
   * @param {boolean} [wide] spans every column
   * @returns {HTMLElement} the row to put buttons in
   */
  const group = (label, wide = false) => {
    const cell = document.createElement('div');
    cell.className = wide ? 'captions-style-group captions-style-wide' : 'captions-style-group';
    const name = document.createElement('span');
    name.className = 'captions-style-label';
    name.textContent = label;
    const row = document.createElement('div');
    row.className = 'captions-style-row';
    cell.append(name, row);
    grid.append(cell);
    return row;
  };

  /**
   * A text button. `on` marks it as the current choice.
   * @param {HTMLElement} row
   * @param {string} text
   * @param {string} aria its spoken name
   * @param {(object: object) => void} act
   * @param {(object: object) => boolean} on
   * @returns {HTMLButtonElement}
   */
  const button = (row, text, aria, act, on) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'captions-style-btn';
    b.textContent = text;
    b.setAttribute('aria-label', aria);
    b.title = aria;
    b.addEventListener('click', () => {
      const object = selectedCaption(editor);
      if (object) act(object);
    });
    row.append(b);
    marks.push({ el: b, on });
    return b;
  };

  /**
   * A colour button. `on` marks it as the current colour.
   * @param {HTMLElement} row
   * @param {string} hex
   * @param {string} aria
   * @param {(object: object) => void} act
   * @param {(object: object) => boolean} on
   */
  const swatch = (row, hex, aria, act, on) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'captions-style-swatch';
    b.style.background = hex;
    b.setAttribute('aria-label', aria);
    b.title = aria;
    b.addEventListener('click', () => {
      const object = selectedCaption(editor);
      if (object) act(object);
    });
    row.append(b);
    marks.push({ el: b, on });
  };

  /**
   * "🎨 Any" opens the browser's own colour picker for one field.
   * @param {HTMLElement} row
   * @param {string} aria
   * @param {(object: object, hex: string) => void} act
   */
  const anyColour = (row, aria, act) => {
    const input = document.createElement('input');
    input.type = 'color';
    input.className = 'captions-any';
    input.value = '#ff8a1e';
    input.tabIndex = -1;
    input.setAttribute('aria-hidden', 'true');
    input.addEventListener('change', () => {
      const object = selectedCaption(editor);
      if (object) act(object, input.value);
    });
    row.append(input);
    button(row, '🎨 Any', aria, () => input.click(), () => false);
  };

  const wordsRow = group('Words');
  for (const colour of WORD_COLOURS) {
    swatch(wordsRow, colour.hex, `Word colour ${colour.name}`,
      (object) => applyLook(editor, object, { color: colour.hex }, 'word colour'),
      (object) => sameColour(object.color, colour.hex));
  }
  anyColour(wordsRow, 'Words: any colour',
    (object, hex) => applyLook(editor, object, { color: hex }, 'word colour'));

  const boxRow = group('Box');
  for (const colour of BOX_COLOURS) {
    swatch(boxRow, colour.hex, `Box colour ${colour.name}`,
      (object) => applyLook(editor, object, { fill: colour.hex }, 'box colour'),
      (object) => sameColour(object.fill, colour.hex));
  }
  anyColour(boxRow, 'Box: any colour',
    (object, hex) => applyLook(editor, object, { fill: hex }, 'box colour'));

  const lineRow = group('Line');
  for (const colour of LINE_COLOURS) {
    swatch(lineRow, colour.hex, `Line colour ${colour.name}`,
      (object) => applyFields(editor, object, { stroke: colour.hex }, 'line colour'),
      (object) => sameColour(object.stroke, colour.hex));
  }
  for (const width of LINE_WIDTHS) {
    button(lineRow, width.label, `Line width ${width.label.toLowerCase()}`,
      (object) => applyLook(editor, object, { borderWidth: width.value }, 'line width'),
      (object) => borderWidthOf(object) === width.value);
  }
  anyColour(lineRow, 'Line: any colour',
    (object, hex) => applyFields(editor, object, { stroke: hex }, 'line colour'));

  const fontRow = group('Font');
  for (const choice of FONT_CHOICES) {
    button(fontRow, choice.label, `Font ${choice.label}`,
      (object) => applyLook(editor, object, { font: choice.ref }, 'font'),
      (object) => (object.font || 'core/comic-body') === choice.ref);
  }

  const sizeRow = group('Size');
  for (const name of Object.keys(SIZE_STEPS)) {
    button(sizeRow, name, `Font size ${name}`,
      (object) => applyLook(editor, object, { fontSize: SIZE_STEPS[name] }, 'font size'),
      (object) => (object.fontSize === undefined ? null : object.fontSize) === SIZE_STEPS[name]);
  }

  const lettersRow = group('Letters');
  button(lettersRow, 'B', 'Bold',
    (object) => applyLook(editor, object, { bold: object.bold !== true }, 'bold'),
    (object) => object.bold === true);
  button(lettersRow, 'I', 'Italic',
    (object) => applyLook(editor, object, { italic: object.italic !== true }, 'italic'),
    (object) => object.italic === true);
  for (const outline of OUTLINES) {
    const on = outline.width > 0
      ? (object) => Number(object.outlineWidth) > 0 && sameColour(object.outlineColor || '#ffffff', outline.colour)
      : (object) => !(Number(object.outlineWidth) > 0);
    button(lettersRow, outline.label, `Outline ${outline.label.toLowerCase()}`,
      (object) => applyLook(editor, object, outline.width > 0
        ? { outlineColor: outline.colour, outlineWidth: outline.width }
        : { outlineColor: null, outlineWidth: 0 }, 'outline'),
      on);
  }

  const shapeRow = group('Box shape');
  for (const shape of BOX_SHAPES) {
    button(shapeRow, shape.label, `Box shape ${shape.value}`,
      (object) => applyLook(editor, object, { box: shape.value }, 'box shape'),
      (object) => (object.box || 'square') === shape.value);
  }

  const presetRow = group('⭐ Ready-made', true);
  presetRow.classList.add('captions-style-presets');
  for (const preset of CAPTION_PRESETS) {
    button(presetRow, `${preset.emoji} ${preset.label}`, `Ready-made ${preset.label}`,
      (object) => applyCaptionPreset(editor, object, preset),
      () => false).classList.add('captions-style-preset');
  }

  // Everything the F4 and F5 round added comes AFTER every group the panel
  // already had, in this order: No box, Pick for me, the two story words, the
  // snap buttons, the fancy title. The dock scrolls, so a new control sits
  // below the ones a child already knows, and each existing button keeps the
  // place main gives it - which is what makes the laptop's caption-dock picture
  // pixel-identical to main (e2e-mobile/laptop-same.spec.js).
  const noBoxRow = group('No box');
  // "No box" is written straight onto the caption, because a caption without
  // paper also takes the thin letter outline and the ink that reads on the
  // picture - one tap, one Undo step (src/packages/captions/noBox.js).
  button(noBoxRow, '🚫 No box', 'Box shape none', (object) => applyNoBox(editor, object),
    (object) => isNoBox(object));
  // The spoken name avoids the word "letter": a spec (and a screen reader)
  // looking for the PDF's "Letter" paper must not land on this button.
  button(noBoxRow, '🎯 Pick for me', 'Colours that read on the picture',
    (object) => applyPick(editor, object),
    () => false);

  const looksRow = group('💥 Story words', true);
  looksRow.classList.add('captions-style-presets');
  for (const look of NO_BOX_LOOKS) {
    const b = button(looksRow, `${look.emoji} ${look.label}`, `Ready-made ${look.label}`,
      (object) => applyNoBoxLook(editor, object, look),
      () => false);
    b.title = look.hint;
    b.classList.add('captions-style-preset');
  }

  const snapRow = group('📌 Snap');
  for (const place of SNAP_PLACES) {
    button(snapRow, place.label, `Snap to the ${place.text.toLowerCase()}`,
      (object) => applySnap(editor, object, place.id),
      () => false);
  }

  // 🌟 Fancy title: the panel of src/packages/captions/fancy/panel.js (piece
  // D3) is mounted inside this popover, and every change it makes is one
  // command (onChange -> applyFields), so one Undo step per change.
  const fancyRow = group('🌟 Fancy title', true);
  /** @type {HTMLElement | null} */
  const fancyHost = fancyRow.parentElement;
  /** @type {{ update: (object: object) => void, destroy: () => void } | null} */
  let fancyPanel = null;
  /** @type {string | null} */
  let fancyFor = null;
  const closeFancy = () => {
    if (fancyPanel) {
      try {
        fancyPanel.destroy();
      } catch {
        // A panel that is already gone needs no second good-bye.
      }
    }
    fancyPanel = null;
    fancyFor = null;
  };
  /** Mount the fancy panel for one caption, once. */
  const openFancy = (object) => {
    if (fancyPanel && fancyFor === object.id) return;
    closeFancy();
    if (!fancyHost) return;
    try {
      fancyPanel = mountFancyPanel(fancyHost, {
        object,
        onChange: (patch) => {
          const live = selectedCaption(editor);
          if (live && patch && typeof patch === 'object') applyFields(editor, live, patch, 'fancy title');
        },
        // "📖 Make my cover title" is a page-1 button only: without onCover the
        // panel draws no cover section at all (fancy/panel.js).
        onCover: onCoverPage(editor) ? () => makeCoverTitle(editor) : undefined,
      });
      fancyFor = object.id;
    } catch {
      fancyPanel = null;
      fancyFor = null;
    }
  };
  button(fancyRow, '🌟 Fancy title', 'Fancy title', (object) => openFancy(object),
    (object) => Boolean(object.fancy));

  document.body.append(popover);

  // The shared dock holds this popover (round 2, Fable #6): it was 60% of the
  // window, over the page and the page strip. In the dock it is one folded
  // section beside the page, clear of the caption it changes.
  const dock = currentDock();
  if (dock) dock.add({ id: 'caption', title: '📝 Caption style', order: 25, element: popover });

  const refresh = () => {
    const object = selectedCaption(editor);
    popover.hidden = !object;
    if (!object) {
      closeFancy();
      return;
    }
    for (const mark of marks) mark.el.setAttribute('aria-pressed', String(mark.on(object)));
    // A caption that carries a fancy title opens the fancy panel by itself, so
    // a child who reloads the comic finds the controls where they left them.
    if (object.fancy) openFancy(object);
    if (fancyPanel && fancyFor === object.id) {
      try {
        fancyPanel.update(object);
      } catch {
        // A panel that cannot update is still the panel it was; the next
        // selection or reload mounts a fresh one.
      }
    }
  };
  const offs = [
    editor.on('selection', refresh),
    editor.on('page', refresh),
    editor.on('change', refresh),
    editor.on('comic', refresh),
  ];
  refresh();

  return () => {
    for (const off of offs) off();
    closeFancy();
    popover.remove();
  };
}

/**
 * The "Story text" panel: a narration box and an editable list of dialogue
 * lines. Typing goes through updatePage(), which merges a typed sentence into
 * one undo step; sealLast() on blur closes that step.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {{ open: () => void, close: () => void }}
 */
function setupStoryPanel(editor) {
  const panel = document.createElement('div');
  panel.className = 'captions-panel';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Story text');

  // The panel is 360 px of fields on the right of the window, the same strip a
  // Tall page's dock uses. The dock now measures this panel and takes the free
  // side of the page instead of hiding (dock.js OBSTACLES), so the child keeps
  // Delete, Lock and the style controls while writing the story: both stay on
  // screen and neither covers the other. Escape, from inside the panel, closes
  // it the way ✖ does.

  const head = document.createElement('div');
  head.className = 'captions-panel-head';
  const title = document.createElement('strong');
  title.className = 'captions-title';
  title.textContent = '📖 Story text';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'captions-close';
  closeBtn.textContent = '✖';
  closeBtn.setAttribute('aria-label', 'Close story text');
  head.append(title, closeBtn);

  const narrationLabel = document.createElement('label');
  narrationLabel.className = 'captions-label';
  narrationLabel.textContent = 'Narration';
  const narration = document.createElement('textarea');
  narration.className = 'captions-input';
  narration.rows = 4;
  narration.maxLength = LIMITS.maxTextLength;
  narration.placeholder = 'Once upon a time...';

  const dialogueLabel = document.createElement('div');
  dialogueLabel.className = 'captions-label';
  dialogueLabel.textContent = 'Dialogue';

  const rows = document.createElement('div');
  rows.className = 'captions-row';
  rows.style.flexDirection = 'column';

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'captions-add';
  addBtn.textContent = '➕ Add line';

  const note = document.createElement('p');
  note.className = 'captions-note';
  note.hidden = true;

  panel.append(head, narrationLabel, narration, dialogueLabel, rows, addBtn, note);
  document.body.append(panel);

  /** @type {string} */
  let lastDialogue = '';

  const currentDialogue = () => {
    const page = editor.currentPage;
    return Array.isArray(page.dialogue) ? page.dialogue.map((d) => ({ speaker: d.speaker, text: d.text })) : [];
  };

  /** @param {object[]} next @param {string} label */
  const writeDialogue = (next, label) => {
    editor.stack.execute(updatePage(editor.comic, editor.currentPageId, { dialogue: next }, label));
  };

  /** @param {object[]} list */
  const rebuildRows = (list) => {
    rows.textContent = '';
    list.forEach((line, index) => {
      const row = document.createElement('div');
      row.className = 'captions-line';

      const speaker = document.createElement('input');
      speaker.className = 'captions-input captions-name';
      speaker.type = 'text';
      speaker.value = typeof line.speaker === 'string' ? line.speaker : '';
      speaker.placeholder = 'Who?';
      speaker.maxLength = LIMITS.maxTextLength;
      speaker.setAttribute('aria-label', `Speaker of line ${index + 1}`);

      const text = document.createElement('input');
      text.className = 'captions-input captions-words';
      text.type = 'text';
      text.value = typeof line.text === 'string' ? line.text : '';
      text.placeholder = 'What they say';
      text.maxLength = LIMITS.maxTextLength;
      text.setAttribute('aria-label', `Words of line ${index + 1}`);

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'captions-mini captions-remove';
      remove.textContent = '🗑';
      remove.title = 'Remove this line';
      remove.setAttribute('aria-label', `Remove line ${index + 1}`);

      /** @param {'speaker' | 'text'} field @param {string} value */
      const onEdit = (field, value) => {
        const next = currentDialogue();
        if (!next[index]) return;
        next[index][field] = value;
        lastDialogue = JSON.stringify(next);
        writeDialogue(next, 'dialogue');
      };
      speaker.addEventListener('input', () => onEdit('speaker', speaker.value));
      text.addEventListener('input', () => onEdit('text', text.value));

      const seal = () => {
        editor.stack.sealLast();
        window.setTimeout(sync, 0);
      };
      speaker.addEventListener('blur', seal);
      text.addEventListener('blur', seal);

      remove.addEventListener('click', () => {
        editor.stack.sealLast();
        const next = currentDialogue();
        next.splice(index, 1);
        writeDialogue(next, 'remove line');
        editor.stack.sealLast();
        sync(true);
      });

      row.append(speaker, text, remove);
      rows.append(row);
    });
    lastDialogue = JSON.stringify(list);
    addBtn.disabled = list.length >= LIMITS.maxDialogueLines;
  };

  /** Bring the panel in line with the page, without stealing the cursor. */
  function sync(force = false) {
    if (panel.hidden) return;
    const page = editor.currentPage;
    const words = typeof page.narration === 'string' ? page.narration : '';
    if (document.activeElement !== narration && narration.value !== words) narration.value = words;
    const list = currentDialogue();
    const key = JSON.stringify(list);
    const typing = rows.contains(document.activeElement);
    if (!typing && (force || key !== lastDialogue)) rebuildRows(list);
    const box = storyTextBox(editor.comic.page, page.layout);
    const story = box ? fitStory(editor.comic, page, fontFamilyOf) : null;
    if (!box) note.textContent = 'A splash page has no story box, so these words are saved but not shown.';
    else if (story && !story.fits) note.textContent = '✂️ Too many words for the story box. The end will be cut off.';
    note.hidden = Boolean(box) && !(story && !story.fits);
    addBtn.disabled = list.length >= LIMITS.maxDialogueLines;
  }

  narration.addEventListener('input', () => {
    editor.stack.execute(updatePage(editor.comic, editor.currentPageId, { narration: narration.value }, 'narration'));
  });
  narration.addEventListener('blur', () => editor.stack.sealLast());

  addBtn.addEventListener('click', () => {
    const list = currentDialogue();
    if (list.length >= LIMITS.maxDialogueLines) return;
    editor.stack.sealLast();
    list.push({ speaker: '', text: '' });
    writeDialogue(list, 'add line');
    editor.stack.sealLast();
    sync(true);
    const first = rows.querySelector('input');
    if (first) first.focus();
  });

  /** Show or hide the panel. The dock measures it and moves aside by itself. */
  const setOpen = (open) => {
    panel.hidden = !open;
  };

  closeBtn.addEventListener('click', () => {
    editor.stack.sealLast();
    setOpen(false);
  });

  // Escape closes the panel, from any field in it: the child's hands are on the
  // keyboard while typing a story, and a stray Escape must do what ✖ does
  // rather than nothing at all.
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    closeBtn.click();
  });

  const offs = [
    editor.on('page', () => sync(false)),
    editor.on('change', () => sync(false)),
    editor.on('comic', () => setOpen(false)),
  ];

  const api = {
    open() {
      setOpen(true);
      sync(true);
    },
    close() {
      setOpen(false);
    },
    offs,
  };
  return api;
}

/** The open panel, once setup() has made it. */
let storyPanel = null;

/**
 * Wire this package's panels to the editor (plan B5: popovers that follow the
 * selection live here, not in a tool).
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} undoes the setup
 */
export function setup(editor) {
  injectStyle();
  const stopStyle = setupStylePopover(editor);
  const stopPopover = setupSfxPopover(editor);
  storyPanel = setupStoryPanel(editor);

  return () => {
    stopStyle();
    stopPopover();
    for (const off of storyPanel.offs) off();
    storyPanel.close();
    storyPanel = null;
  };
}
