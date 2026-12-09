/**
 * The studio's own small actor bar: the characters in the comic's cast, the
 * stickers from this page, and sound words. Press one and it becomes an actor
 * in the flipbook, on the frame that is open — nothing is placed on the comic
 * page itself, and no other package changes (plan section 3, piece 6).
 *
 * For the actor the child has picked, the bar changes:
 * - whether it moves steadily or starts and stops gently (its ease),
 * - whether it has a soft landing (squash), which is off until it is asked for,
 * - or takes it out of the flipbook again.
 *
 * Every change goes through edits.js and the studio's api.run, so each one is
 * one Undo, and a refusal is said in plain words with the comic untouched.
 */

import { EASE_STEPS, FLIP_LIMITS, STAGE } from '../../format/flipbook.js';
import { createObject, STICKER_TURNS } from '../../format/comic.js';
import { SOUND_IDS } from '../../format/look.js';
import { addActor, removeActor, setActor } from './edits.js';
import { newActorId } from './model.js';

const STYLE_ID = 'flipbook-actorbar-style';

/** How big a new actor starts, in stage units. */
const CHARACTER_SIZE = Object.freeze({ w: 240, h: 360 });
const STICKER_LONG_SIDE = 300;
const WORD_SIZE = Object.freeze({ w: 360, h: 160 });

/** Plain names for the sounds a word can have, in SOUND_IDS order. */
const SOUND_NAMES = Object.freeze({
  boom: 'Boom', zap: 'Zap', crash: 'Crash', pow: 'Pow', whoosh: 'Whoosh',
  splat: 'Splat', ding: 'Ding', boing: 'Boing', zoom: 'Zoom', pop: 'Pop',
});

/** What the bar says when a flipbook already has as many actors as it may. */
export function actorLimitMessage() {
  return `A flipbook can have up to ${FLIP_LIMITS.maxActors} actors.`;
}

/**
 * The patch that turns the soft landing on or takes it off again. `false` is
 * the "not written at all" state, which is what edits.setActor is asked to
 * write (a field at its default is never written in this format).
 * @param {boolean} on
 * @returns {{ squash: boolean }}
 */
export function squashPatch(on) {
  return { squash: on === true };
}

const CSS = `
.flipbook-actorbar {
  display: flex; flex-direction: column; gap: 8px; padding: 8px;
  border: 3px solid #2f2a3f; border-radius: 14px; background: #f6f2ff;
  font: 18px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; color: #2f2a3f;
}
.flipbook-actorbar h3 { margin: 0; font-size: 19px; }
.flipbook-actorbar-section { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.flipbook-actorbar-name { font-weight: 700; }
.flipbook-actorbar-empty { font-size: 17px; color: #4a4458; }
.flipbook-actorbar button {
  min-height: 44px; padding: 0 12px;
  font: 17px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; background: #ffe066;
  border: 3px solid #2f2a3f; border-radius: 12px; cursor: pointer;
}
.flipbook-actorbar button:hover { background: #ffd43b; }
.flipbook-actorbar button:disabled { opacity: 0.45; cursor: default; }
.flipbook-actorbar button[aria-pressed="true"] { background: #d0bfff; }
.flipbook-actors-list { display: flex; flex-wrap: wrap; gap: 6px; }
.flipbook-actors-list button { background: #ffffff; }
.flipbook-actors-list button[aria-pressed="true"] { background: #b2f2bb; }
.flipbook-actorbar input, .flipbook-actorbar select {
  min-height: 44px; padding: 0 8px;
  font: 17px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #2f2a3f; border: 3px solid #2f2a3f; border-radius: 12px; background: #ffffff;
}
.flipbook-word-text { width: 9rem; }
.flipbook-actor-remove { background: #ffb4a2; }
`;

/** Inject this module's <style> once. */
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/**
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {string} label
 * @param {string} [className]
 * @returns {HTMLButtonElement}
 */
function button(label, className) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  if (className) b.className = className;
  return b;
}

/**
 * A key on one frame, with the actor in the middle of the stage. The box's
 * centre is (x, y); the actor keeps its own size and faces right.
 * @param {string} frameId
 * @returns {object}
 */
function firstKey(frameId) {
  return {
    frame: frameId,
    x: Math.round(STAGE.width / 2),
    y: Math.round(STAGE.height / 2),
    scale: 1,
    rot: 0,
    flipX: false,
  };
}

/**
 * The size a new actor's object starts at: the middle of the stage should be
 * able to hold it, whatever its shape.
 * @param {number} w
 * @param {number} h
 * @returns {{ w: number, h: number }}
 */
function actorSize(w, h) {
  const width = Math.max(1, Number(w) || 0);
  const height = Math.max(1, Number(h) || 0);
  const longest = Math.max(width, height);
  const k = longest > STICKER_LONG_SIDE ? STICKER_LONG_SIDE / longest : 1;
  return { w: Math.max(1, Math.round(width * k)), h: Math.max(1, Math.round(height * k)) };
}

/**
 * Build the actor bar into `host`.
 * @param {object} options
 * @param {HTMLElement} options.host
 * @param {object} options.api the studio's little interface (see studio.js)
 * @returns {{ refresh: () => void, retire: () => void }}
 */
export function createActorBar({ host, api }) {
  ensureStyle();

  const bar = el('div', 'flipbook-actorbar');
  const title = el('h3', '', '🎭 Actors');
  const actorSection = el('div', 'flipbook-actorbar-section flipbook-actors');
  const actorList = el('div', 'flipbook-actors-list');
  const castSection = el('div', 'flipbook-actorbar-section flipbook-cast');
  const pageSection = el('div', 'flipbook-actorbar-section flipbook-page-picks');
  const wordSection = el('div', 'flipbook-actorbar-section flipbook-word');
  const tools = el('div', 'flipbook-actorbar-section flipbook-actor-tools');
  actorSection.append(actorList);
  bar.append(title, actorSection, castSection, pageSection, wordSection, tools);
  host.append(bar);

  // The sound word controls stay put between refreshes so a child half way
  // through typing a word does not lose it.
  const wordText = document.createElement('input');
  wordText.type = 'text';
  wordText.className = 'flipbook-word-text';
  wordText.value = 'BOOM!';
  wordText.maxLength = 24;
  wordText.setAttribute('aria-label', 'Sound word');
  const wordSound = document.createElement('select');
  wordSound.className = 'flipbook-word-sound';
  wordSound.setAttribute('aria-label', 'Which sound it plays');
  for (const id of SOUND_IDS) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = SOUND_NAMES[id] || id;
    wordSound.append(option);
  }
  wordSound.value = 'boom';
  const wordAdd = button('Add', 'flipbook-word-add');
  wordAdd.setAttribute('aria-label', 'Add the sound word');
  wordSection.append(el('span', 'flipbook-actorbar-name', 'Sound word'), wordText, wordSound, wordAdd);

  /** The actor the child is changing, by id. */
  let pickedId = null;
  /** Whether the flipbook was already full of actors, to say it once. */
  let lastFull = null;

  /** @returns {object | null} the flipbook */
  function object() {
    return typeof api.getObject === 'function' ? api.getObject() : null;
  }

  /** @returns {object[]} the flipbook's actors */
  function actors() {
    if (typeof api.getActors === 'function') return api.getActors() || [];
    const book = object();
    return book && Array.isArray(book.actors) ? book.actors : [];
  }

  /** @returns {object | null} the page the flipbook is on */
  function page() {
    const comic = api.editor && api.editor.comic;
    if (!comic || !Array.isArray(comic.pages)) return null;
    return comic.pages.find((entry) => entry && entry.id === api.pageId) || null;
  }

  /** Run a command; a refusal is said in plain words and changes nothing. */
  function run(command) {
    return api.run(command);
  }

  /**
   * Give an actor to the flipbook, on the frame that is open.
   * @param {object} obj the character, sticker or sound-word object
   * @param {{ w?: number, h?: number }} [size]
   */
  function addAsActor(obj, size) {
    const book = object();
    const frame = typeof api.getFrame === 'function' ? api.getFrame() : null;
    if (!book || !frame) return;
    if (actors().length >= FLIP_LIMITS.maxActors) {
      api.say(actorLimitMessage());
      return;
    }
    const big = actorSize(size && size.w, size && size.h);
    obj.w = big.w;
    obj.h = big.h;
    const actor = {
      id: newActorId(book),
      ease: EASE_STEPS[0],
      obj,
      keys: [firstKey(frame.id)],
    };
    let command;
    try {
      command = addActor(api.editor.comic, api.pageId, api.objectId, actor);
    } catch (e) {
      api.say(e && e.message ? e.message : 'That actor cannot go in this flipbook.');
      return;
    }
    if (run(command)) {
      pickedId = actor.id;
      refresh();
    }
  }

  /** The characters in the comic's cast, as buttons that make an actor. */
  function buildCast() {
    castSection.textContent = '';
    castSection.append(el('span', 'flipbook-actorbar-name', 'Cast'));
    const comic = api.editor && api.editor.comic;
    const cast = comic && Array.isArray(comic.characters) ? comic.characters : [];
    if (!cast.length) {
      castSection.append(el('span', 'flipbook-actorbar-empty', 'No characters yet.'));
      return;
    }
    for (const character of cast) {
      if (!character || typeof character.id !== 'string') continue;
      const b = button(character.name || 'Character');
      b.setAttribute('aria-label', `Add ${character.name || 'this character'} as an actor`);
      b.addEventListener('click', () => addAsActor(createObject('character', {
        characterId: character.id,
        expression: 'happy',
      }), CHARACTER_SIZE));
      castSection.append(b);
    }
  }

  /**
   * What a sticker actor keeps of the sticker on the page: its colour, its
   * mirrors and its two turns. An actor used to drop the colour and draw the
   * sticker flat, so a red sticker turned on the page came out in its own
   * colours and straight.
   * @param {object} sticker the page's sticker object
   * @returns {object} fields for createObject('sticker', ...)
   */
  function stickerArt(sticker) {
    const art = {
      assetRef: sticker.assetRef,
      // A picture sticker carries its picture, so the actor shows the child's
      // own art and not the pack's (the comic keeps the bytes, as for an image).
      tint: typeof sticker.tint === 'string' ? sticker.tint : null,
      flipX: sticker.flipX === true,
      flipY: sticker.flipY === true,
    };
    if (typeof sticker.assetHash === 'string' && sticker.assetHash) art.assetHash = sticker.assetHash;
    for (const key of STICKER_TURNS) {
      if (typeof sticker[key] === 'number' && Number.isFinite(sticker[key])) art[key] = sticker[key];
    }
    return art;
  }

  /** The stickers already on this page, as buttons. */
  function buildPagePicks() {
    pageSection.textContent = '';
    pageSection.append(el('span', 'flipbook-actorbar-name', 'From this page'));
    const current = page();
    const stickers = current && Array.isArray(current.objects)
      ? current.objects.filter((entry) => entry && entry.type === 'sticker'
        && (typeof entry.assetRef === 'string' || (typeof entry.assetHash === 'string' && entry.assetHash)))
      : [];
    if (!stickers.length) {
      pageSection.append(el('span', 'flipbook-actorbar-empty', 'No stickers on this page yet.'));
      return;
    }
    for (const sticker of stickers) {
      const name = sticker.assetRef
        ? sticker.assetRef.split('/').pop().replace(/-/g, ' ')
        : 'My sticker';
      const b = button(name);
      b.setAttribute('aria-label', `Add the ${name} sticker as an actor`);
      b.addEventListener('click', () => addAsActor(
        createObject('sticker', stickerArt(sticker)),
        { w: sticker.w, h: sticker.h },
      ));
      pageSection.append(b);
    }
  }

  /** One plain name for an actor, from what it is. */
  function actorName(actor) {
    const obj = actor && actor.obj ? actor.obj : {};
    if (obj.type === 'character') {
      const comic = api.editor && api.editor.comic;
      const character = comic && Array.isArray(comic.characters)
        ? comic.characters.find((entry) => entry && entry.id === obj.characterId)
        : null;
      return character && character.name ? character.name : 'Character';
    }
    if (obj.type === 'sfx') return obj.text || 'Sound word';
    if (obj.type === 'sticker') return obj.assetRef
      ? obj.assetRef.split('/').pop().replace(/-/g, ' ')
      : 'My sticker';
    return 'Actor';
  }

  /** One button per actor in the flipbook; pressing one picks it. */
  function buildActors() {
    actorList.textContent = '';
    const list = actors();
    if (!list.length) {
      actorList.append(el('span', 'flipbook-actorbar-empty', 'No actors yet. Add one from below.'));
      pickedId = null;
      return;
    }
    if (!list.some((actor) => actor && actor.id === pickedId)) pickedId = list[0] && list[0].id;
    for (const actor of list) {
      if (!actor || typeof actor.id !== 'string') continue;
      const b = button(actorName(actor));
      b.setAttribute('aria-pressed', actor.id === pickedId ? 'true' : 'false');
      b.setAttribute('aria-label', `${actorName(actor)}${actor.id === pickedId ? ', chosen' : ''}`);
      b.addEventListener('click', () => {
        pickedId = actor.id;
        refresh();
      });
      actorList.append(b);
    }
  }

  /** The tools shown for the picked actor, so a change can update them in place. */
  let toolNodes = null;

  /**
   * Show the ease an actor now has without rebuilding the tools (a rebuilt
   * button would drop the child's place and their focus).
   * @param {string} actorId
   * @param {string} ease
   */
  function markEase(actorId, ease) {
    if (!toolNodes || toolNodes.actorId !== actorId) return;
    toolNodes.even.setAttribute('aria-pressed', ease === 'even' ? 'true' : 'false');
    toolNodes.gentle.setAttribute('aria-pressed', ease === 'gentle' ? 'true' : 'false');
  }

  /**
   * Show whether the soft landing is on, in place.
   * @param {string} actorId
   * @param {boolean} on
   */
  function markSquash(actorId, on) {
    if (!toolNodes || toolNodes.actorId !== actorId) return;
    toolNodes.bouncy.setAttribute('aria-pressed', on ? 'true' : 'false');
    toolNodes.bouncy.setAttribute('aria-label', `Bouncy landing, ${on ? 'on' : 'off'}`);
  }

  /** The tools for the actor that is picked: its ease, its landing, removing it. */
  function buildTools() {
    tools.textContent = '';
    const actor = actors().find((entry) => entry && entry.id === pickedId) || null;
    toolNodes = null;
    if (!actor) {
      tools.hidden = true;
      return;
    }
    tools.hidden = false;
    const ease = EASE_STEPS.includes(actor.ease) ? actor.ease : EASE_STEPS[0];
    const evenBtn = button('Steady', 'flipbook-ease-even');
    evenBtn.setAttribute('aria-pressed', ease === 'even' ? 'true' : 'false');
    evenBtn.title = 'Moves at the same speed all the way';
    const gentleBtn = button('Gentle', 'flipbook-ease-gentle');
    gentleBtn.setAttribute('aria-pressed', ease === 'gentle' ? 'true' : 'false');
    gentleBtn.title = 'Starts and stops softly';
    for (const [b, value] of [[evenBtn, 'even'], [gentleBtn, 'gentle']]) {
      b.addEventListener('click', () => {
        const on = actors().find((entry) => entry && entry.id === actor.id);
        if (on && (on.ease || 'even') === value) return;
        changeActor(actor.id, { ease: value }, () => markEase(actor.id, value));
      });
    }

    const bouncy = button('Bouncy landing', 'flipbook-squash');
    bouncy.setAttribute('aria-pressed', actor.squash === true ? 'true' : 'false');
    bouncy.title = 'A soft squash when it lands';
    bouncy.setAttribute('aria-label', `Bouncy landing, ${actor.squash === true ? 'on' : 'off'}`);
    bouncy.addEventListener('click', () => {
      setBouncy(actor.id, actor.squash !== true);
    });

    const remove = button('Remove', 'flipbook-actor-remove');
    remove.setAttribute('aria-label', `Remove ${actorName(actor)} from this flipbook`);
    remove.addEventListener('click', () => {
      let command;
      try {
        command = removeActor(api.editor.comic, api.pageId, api.objectId, actor.id);
      } catch (e) {
        api.say(e && e.message ? e.message : 'That actor could not be removed.');
        return;
      }
      if (run(command)) {
        pickedId = null;
        refresh();
      }
    });

    toolNodes = { actorId: actor.id, even: evenBtn, gentle: gentleBtn, bouncy };
    tools.append(el('span', 'flipbook-actorbar-name', 'How it moves'), evenBtn, gentleBtn, bouncy, remove);
  }

  /**
   * Change one actor: its ease, or the whole list of keys.
   * @param {string} actorId
   * @param {object} patch
   */
  function changeActor(actorId, patch, after) {
    let command;
    try {
      command = setActor(api.editor.comic, api.pageId, api.objectId, actorId, patch);
    } catch (e) {
      api.say(e && e.message ? e.message : 'That actor cannot change like that.');
      return;
    }
    if (run(command)) {
      if (after) after();
      else refresh();
    }
  }

  /**
   * Turn the soft landing on or off. It is off until it is asked for, and off
   * again means the field is not written at all.
   * @param {string} actorId
   * @param {boolean} on
   */
  function setBouncy(actorId, on) {
    let command;
    try {
      command = setActor(api.editor.comic, api.pageId, api.objectId, actorId, squashPatch(on));
    } catch (e) {
      // A refusal leaves the actor exactly as it was, and says why.
      console.warn(e);
      api.say(e && e.message ? e.message : 'That bouncy landing could not be saved.');
      return;
    }
    if (run(command)) markSquash(actorId, on);
  }

  /** Redraw the whole bar from the flipbook, keeping the chosen actor. */
  function refresh() {
    buildCast();
    buildPagePicks();
    buildActors();
    buildTools();

    const full = actors().length >= FLIP_LIMITS.maxActors;
    for (const b of [...castSection.querySelectorAll('button'), ...pageSection.querySelectorAll('button')]) {
      b.disabled = full;
      if (full) b.title = actorLimitMessage();
    }
    wordAdd.disabled = full;
    if (full && lastFull === false) api.say(actorLimitMessage());
    lastFull = full;
  }

  wordAdd.addEventListener('click', () => {
    const text = (wordText.value || '').trim();
    if (!text) {
      api.say('Type the word to shout first.');
      return;
    }
    addAsActor(createObject('sfx', {
      text,
      sound: SOUND_IDS.includes(wordSound.value) ? wordSound.value : undefined,
    }), WORD_SIZE);
  });

  refresh();

  return {
    refresh,
    retire() {
      bar.remove();
    },
  };
}
