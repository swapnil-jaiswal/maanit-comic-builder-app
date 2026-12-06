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
import { fontFamily as fontFamilyOf } from '../../core/fonts.js';
import { storyLines, storyTextBox, STORY_MIN_FONT, STORY_MAX_FONT } from './story.js';

/** Space between a caption's edge and its words, in page units. */
const CAPTION_PAD = 16;
/** Space between a sound effect's edge and its word, in page units. */
const SFX_PAD = 14;
/** The bundled body font, used for the narration and dialogue layer. */
const STORY_FONT = 'core/comic-body';
/** Thin box around a caption, drawn on top of the object's bounds. */
const CAPTION_STROKE = 5;

/** Word buttons in the sound effect popover. */
const SFX_WORDS = ['BANG!', 'POW!', 'BOOM!', 'ZAP!', 'WHOOSH!', 'CRASH!'];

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
 * Build the parts of a caption, in box coordinates (0, 0 is the box's
 * top-left corner). The frame keeps the group's bounds exactly w x h.
 * @param {object} object
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @returns {{ parts: object[], w: number, h: number }}
 */
function captionParts(object, ctx) {
  const { fabric } = ctx;
  const w = Math.max(1, object.w);
  const h = Math.max(1, object.h);
  const family = ctx.fontFamily(object.font);
  const text = textOf(object, ' ');
  let fontSize = object.fontSize;
  if (!Number.isFinite(fontSize)) {
    fontSize = fitText(text, {
      width: Math.max(1, w - CAPTION_PAD * 2),
      height: Math.max(1, h - CAPTION_PAD * 2),
      min: 14,
      max: 110,
      measure: canvasMeasure(family),
    }).fontSize;
  }
  // Inset by half the stroke so the frame's outline sits on the box's edge.
  const frame = new fabric.Rect({
    left: CAPTION_STROKE / 2,
    top: CAPTION_STROKE / 2,
    width: Math.max(1, w - CAPTION_STROKE),
    height: Math.max(1, h - CAPTION_STROKE),
    fill: object.fill,
    stroke: object.stroke,
    strokeWidth: CAPTION_STROKE,
    originX: 'left',
    originY: 'top',
  });
  const words = new fabric.Textbox(text, {
    left: CAPTION_PAD,
    top: CAPTION_PAD,
    width: Math.max(1, w - CAPTION_PAD * 2),
    fontSize,
    splitByGrapheme: needsLetterWrap(text, Math.max(1, w - CAPTION_PAD * 2), fontSize, canvasMeasure(family)),
    fontFamily: family,
    fill: object.color,
    textAlign: object.align,
    lineHeight: 1.16,
    originX: 'left',
    originY: 'top',
  });
  return { parts: [frame, words], w, h };
}

/**
 * Build the parts of a sound effect: one big bold outlined word, centred in
 * the box. An invisible frame pins the group's bounds to exactly w x h.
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
  const innerW = Math.max(1, w - SFX_PAD * 2);
  const innerH = Math.max(1, h - SFX_PAD * 2);
  let fontSize = object.fontSize;
  if (!Number.isFinite(fontSize)) {
    fontSize = fitText(text, { width: innerW, height: innerH, min: 24, max: 200, measure: canvasMeasure(family, 'bold') })
      .fontSize;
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
    width: innerW,
    splitByGrapheme: needsLetterWrap(text, innerW, fontSize, canvasMeasure(family, 'bold')),
    originX: 'center',
    originY: 'center',
    textAlign: 'center',
    fontSize,
    fontFamily: family,
    fontWeight: 'bold',
    fill: object.fill,
    stroke: object.stroke,
    strokeWidth: Math.max(1, Math.round(fontSize * 0.08)),
    paintFirst: 'stroke',
    lineHeight: 1.05,
  });
  return { parts: [frame, word], w, h };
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
  create(object, ctx) {
    const { parts, w, h } = captionParts(object, ctx);
    return boxGroup(ctx.fabric, parts, w, h);
  },
  update(view, object, ctx) {
    const { parts, w, h } = captionParts(object, ctx);
    replaceParts(ctx, view, parts, w, h);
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
  font: bold 17px system-ui, sans-serif; padding: 8px 12px;
  border: 2px solid #1b1b1b; border-radius: 12px; background: #ffffff; cursor: pointer;
}
.captions-word:hover, .captions-word:focus-visible { background: #ffe9a8; }
.captions-swatch { width: 46px; height: 34px; border: 2px solid #1b1b1b; border-radius: 10px; cursor: pointer; padding: 0; }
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

/**
 * The popover that changes the selected sound effect: six words and four
 * colour pairs.
 * @param {import('../../core/editor.js').Editor} editor
 * @returns {() => void} removes it and stops listening
 */
function setupSfxPopover(editor) {
  const popover = document.createElement('div');
  popover.className = 'captions-popover';
  popover.hidden = true;

  const hint = document.createElement('div');
  hint.className = 'captions-hint';
  hint.textContent = '💥 Change the sound';
  const wordRow = document.createElement('div');
  wordRow.className = 'captions-row';
  const colourRow = document.createElement('div');
  colourRow.className = 'captions-row';

  /** @param {object} object @param {object} patch */
  const change = (object, patch) => {
    const pageId = editor.currentPageId;
    editor.stack.sealLast();
    editor.stack.execute(updateObject(editor.comic, pageId, object.id, patch, 'change sound'));
    editor.stack.sealLast();
  };

  for (const word of SFX_WORDS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'captions-word';
    b.textContent = word;
    b.addEventListener('click', () => {
      const object = selectedSfx(editor);
      if (object && object.text !== word) change(object, { text: word });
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
  popover.append(hint, wordRow, colourRow);
  document.body.append(popover);

  const refresh = () => {
    popover.hidden = !selectedSfx(editor);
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

  closeBtn.addEventListener('click', () => {
    editor.stack.sealLast();
    panel.hidden = true;
  });

  const offs = [
    editor.on('page', () => sync(false)),
    editor.on('change', () => sync(false)),
    editor.on('comic', () => {
      panel.hidden = true;
    }),
  ];

  const api = {
    open() {
      panel.hidden = false;
      sync(true);
    },
    close() {
      panel.hidden = true;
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
  const stopPopover = setupSfxPopover(editor);
  storyPanel = setupStoryPanel(editor);

  return () => {
    stopPopover();
    for (const off of storyPanel.offs) off();
    storyPanel.close();
    storyPanel = null;
  };
}
