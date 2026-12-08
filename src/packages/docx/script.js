/**
 * The words of a comic, page by page, in the order a child reads them
 * (Word export, piece docx-a).
 *
 * The words are read from the comic data, never from a picture and never by
 * asking a screen: a bubble's own text, a caption's text, a sound word, the
 * title bar, the story text. The order is the reader's order — the title bar,
 * then the panels as the phone reader reads them (publish/panelOrder.js), then
 * the story block at the foot of the page — so the printed script reads the
 * same way the comic does.
 *
 * The one thing this file has to be careful about is saying a line twice. A
 * page may carry its words in both places at once: the sample comic's story
 * page has `dialogue` (JJ: Look, a map!) and a bubble that holds exactly those
 * words. The bubble wins, because it is where the child sees them, and the
 * dialogue line lends it the speaker's name and is not listed again.
 *
 * Pure: no DOM, no Fabric.js, no editor, so the order can be unit tested.
 *
 * @typedef {'title'|'story'|'bubble'|'caption'|'sound'} LineKind
 * @typedef {{ kind: LineKind, speaker?: string, text: string }} ScriptLine
 * @typedef {{ pageNumber: number, lines: ScriptLine[] }} PageScript
 */
import { effectivePanels, frameOf } from '../panels/effective.js';
import { readingOrder } from '../publish/panelOrder.js';

/** Every kind of line the script can hold, in the order they appear. */
export const LINE_KINDS = Object.freeze(['title', 'story', 'bubble', 'caption', 'sound']);

/** Longest name that may stand before a bubble's colon ("Zap: Hello!"). */
const MAX_SPEAKER = 24;

/** Most words a name may hold: a name is short, a sentence is not. */
const MAX_SPEAKER_WORDS = 3;

/**
 * A name a child could have typed, with no colon of its own: letters, digits,
 * spaces and the punctuation names use. "JJ", "Mr. Fox" and "Robot-7" pass; a
 * whole sentence with a colon in it does not.
 */
const SPEAKER_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .'’\-?!]*$/u;

/** @param {unknown} value @returns {number} */
function num(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

/**
 * The words of one field, as typed: typed line breaks are kept, the ends are
 * tidied, and anything that is not a string is nothing at all.
 * @param {unknown} value
 * @returns {string}
 */
function words(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').replace(/^\s+/, '').replace(/\s+$/, '');
}

/**
 * The same words with their line breaks and spacing flattened, for asking
 * "is this the same sentence?".
 * @param {string} text
 * @returns {string}
 */
function same(text) {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Split a bubble's words into a speaker and what they say, when the child
 * typed a name and a colon themselves ("Zap: Hello!"), as the storyboard does
 * for a speaker who is not drawn in the panel.
 * @param {string} text
 * @returns {{ speaker: string, text: string } | null}
 */
export function splitSpeaker(text) {
  const at = text.indexOf(':');
  if (at < 1 || at > MAX_SPEAKER) return null;
  const speaker = text.slice(0, at).trim();
  if (!SPEAKER_NAME.test(speaker)) return null;
  if (speaker.split(/\s+/).length > MAX_SPEAKER_WORDS) return null;
  // A speaker is followed by a space and then their words; "10:30" is a time.
  if (!/^\s+\S/.test(text.slice(at + 1))) return null;
  const said = text.slice(at + 1).replace(/^\s+/, '');
  if (!said.trim()) return null;
  return { speaker, text: said };
}

/**
 * The objects on a page in reading order: the panels as the published reader
 * reads them, and inside a panel top-to-bottom then left-to-right (the row
 * maths of panelOrder.js, so a row of two bubbles reads left to right).
 * @param {object} comic
 * @param {object} page
 * @returns {object[]}
 */
function objectsInReadingOrder(comic, page) {
  const frames = effectivePanels(comic, page);
  /** @type {object[][]} */
  const buckets = frames.map(() => []);
  /** @type {{ object: object, index: number }[]} */
  const loose = [];
  const objects = Array.isArray(page && page.objects) ? page.objects : [];
  objects.forEach((object, index) => {
    if (!object || typeof object !== 'object') return;
    const panelId = typeof object.panelId === 'string' ? object.panelId : '';
    let slot = -1;
    if (panelId) slot = frames.findIndex((frame) => frame.id === panelId);
    if (slot < 0) slot = frameOf(object, frames);
    if (slot >= 0) buckets[slot].push({ object, index });
    else loose.push({ object, index });
  });
  const ordered = [];
  for (const slot of readingOrder(frames)) {
    const bucket = buckets[slot];
    if (bucket) ordered.push(...sortRows(bucket));
  }
  ordered.push(...sortRows(loose));
  return ordered.map((entry) => entry.object);
}

/**
 * Objects sorted the way rows of a page read: by row from the top, then left
 * to right inside a row. readingOrder() is reused on their boxes, so a pair
 * side by side is one row rather than "whichever is a few units higher first".
 * @param {{ object: object, index: number }[]} entries
 * @returns {{ object: object, index: number }[]}
 */
function sortRows(entries) {
  const boxes = entries.map((entry) => ({
    x: num(entry.object.x),
    y: num(entry.object.y),
    w: num(entry.object.w),
    h: num(entry.object.h),
  }));
  return readingOrder(boxes).map((index) => entries[index]);
}

/**
 * The words of one page, in reading order.
 * @param {object} comic
 * @param {object} page
 * @returns {ScriptLine[]}
 */
function pageScript(comic, page) {
  /** @type {ScriptLine[]} */
  const lines = [];

  const bar = page && page.titleBar;
  const title = words(bar && bar.text);
  if (title) lines.push({ kind: 'title', text: title });

  // The story block's lines. A line whose words a bubble already holds is
  // kept only to name that bubble's speaker, and is not listed again.
  const dialogue = (Array.isArray(page && page.dialogue) ? page.dialogue : [])
    .map((line) => (line && typeof line === 'object'
      ? { speaker: words(line.speaker), text: words(line.text), spoken: false }
      : null))
    .filter((line) => line && line.text);
  const unspoken = (line) => {
    if (!line) return;
    line.spoken = true;
  };

  for (const object of objectsInReadingOrder(comic, page)) {
    const kind = object.type;
    if (kind !== 'bubble' && kind !== 'caption' && kind !== 'sfx') continue;
    const typed = words(object.text);
    if (!typed) continue;

    if (kind === 'sfx') {
      lines.push({ kind: 'sound', text: typed });
      continue;
    }
    if (kind === 'caption') {
      lines.push({ kind: 'caption', text: typed });
      continue;
    }
    // A story box is narration, not someone speaking.
    if (object.style === 'narrator') {
      lines.push({ kind: 'story', text: typed });
      continue;
    }
    const shared = dialogue.find((line) => !line.spoken && same(line.text) === same(typed));
    if (shared) {
      unspoken(shared);
      lines.push(shared.speaker
        ? { kind: 'bubble', speaker: shared.speaker, text: typed }
        : { kind: 'bubble', text: typed });
      continue;
    }
    const split = splitSpeaker(typed);
    lines.push(split
      ? { kind: 'bubble', speaker: split.speaker, text: split.text }
      : { kind: 'bubble', text: typed });
  }

  // The story block is read last, as it is drawn at the foot of the page.
  const narration = words(page && page.narration);
  if (narration) lines.push({ kind: 'story', text: narration });
  for (const line of dialogue) {
    if (line.spoken) continue;
    lines.push(line.speaker
      ? { kind: 'bubble', speaker: line.speaker, text: line.text }
      : { kind: 'bubble', text: line.text });
  }

  return lines;
}

/**
 * Every page's words, page by page, numbered from 1.
 * Pages with nothing written on them are still returned, with no lines, so a
 * page number always means the same page.
 * @param {{ pages?: object[] }} comic
 * @returns {PageScript[]}
 */
export function wordsOfComic(comic) {
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  return pages.map((page, index) => ({
    pageNumber: index + 1,
    lines: pageScript(comic, page),
  }));
}

/**
 * One line of the script as the words script prints it: "Zap: Hello!" for a
 * bubble with a speaker, "Sound: BOOM!" for a sound word, plain otherwise.
 * @param {ScriptLine} line
 * @returns {string}
 */
export function scriptLine(line) {
  const text = line && typeof line.text === 'string' ? line.text : '';
  if (!line) return text;
  if (line.kind === 'sound') return `Sound: ${text}`;
  const speaker = typeof line.speaker === 'string' ? line.speaker.trim() : '';
  return speaker ? `${speaker}: ${text}` : text;
}
