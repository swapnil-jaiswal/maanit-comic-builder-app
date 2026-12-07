/**
 * Pure helpers for the pack characters: where each part goes and which art
 * an expression uses. Blocky and cartoon share item ids; the modern style
 * has its own 13-slot layout and its own defaults (modern.js).
 */

import { MODERN_STYLE, MODERN_PACK, MODERN_PLACE, blankModern, modernDefaultParts } from './modern.js';
import {
  BLOCKWORLD_STYLE, BLOCKWORLD_PACK, BLOCKWORLD_PLACE, blankBlockworld, blockworldDefaultParts,
} from './blockworld.js';
import { PLACE_W, PLACE_H } from '../mychars/poses.js';
import { PAGE_SIZES } from '../../format/shapes.js';

export const EXPRESSIONS = Object.freeze(['happy', 'sad', 'angry', 'surprised']);

/** Which colour each slot takes from character.colors. */
export const SLOT_COLOURS = Object.freeze({ head: 'skin', body: 'shirt', legs: 'pants', accessory: 'hat' });

/**
 * Boxes for each part, inside a character box of w x h (top-left at 0, 0).
 * Head, body and legs are stacked; arms sit beside the body; eyes, mouth and
 * the accessory cover the head.
 * @param {number} w
 * @param {number} h
 */
export function partBoxes(w, h) {
  const headH = h * 0.36;
  const bodyH = h * 0.36;
  const legsH = h - headH - bodyH;
  const coreW = Math.min(w * 0.64, headH * 1.25);
  const x = (w - coreW) / 2;
  const armW = Math.min(coreW * 0.28, x);
  const head = { x, y: 0, w: coreW, h: headH };
  return {
    head,
    eyes: head,
    mouth: head,
    accessory: head,
    body: { x, y: headH, w: coreW, h: bodyH },
    legs: { x, y: headH + bodyH, w: coreW, h: legsH },
    armLeft: { x: x - armW, y: headH, w: armW, h: bodyH * 0.92 },
    armRight: { x: x + coreW, y: headH, w: armW, h: bodyH * 0.92 },
  };
}

/**
 * The pack item to draw for a slot, taking the expression into account:
 * eyes and mouth use the item tagged with the expression, if the pack has one.
 * @param {object} pack pack index
 * @param {object} character format v1 character
 * @param {string} slot
 * @param {string} expression
 * @returns {string | null} "<pack>/<item>"
 */
export function partRef(pack, character, slot, expression) {
  if ((slot === 'eyes' || slot === 'mouth') && expression) {
    const match = pack.items.find((i) => i.kind === 'part' && i.slot === slot && i.tags.includes(expression));
    if (match) return `${pack.id}/${match.id}`;
  }
  const chosen = character.parts[slot];
  if (chosen) {
    // Both styles use the same item ids, so a choice carries over when the
    // style changes: look the item up in this style's pack.
    const itemId = chosen.split('/')[1];
    if (pack.items.some((i) => i.id === itemId && i.kind === 'part' && i.slot === slot)) return `${pack.id}/${itemId}`;
  }
  const fallback = pack.items.find((i) => i.kind === 'part' && i.slot === slot && i.tags.includes('default'));
  return fallback ? `${pack.id}/${fallback.id}` : null;
}

/** Ready-made characters for the blocky pack. */
export function starterCharacters() {
  return [
    {
      id: 'char_jj',
      name: 'JJ',
      style: 'blocky',
      parts: {
        head: 'blocky-basic/head-hair', eyes: 'blocky-basic/eyes-happy', mouth: 'blocky-basic/mouth-smile',
        body: 'blocky-basic/body-hoodie', legs: 'blocky-basic/legs-pants', accessory: 'blocky-basic/acc-none',
      },
      colors: { skin: '#f2c9a0', shirt: '#2f6fdf', pants: '#37474f', hat: '#e53935' },
    },
    {
      id: 'char_mikey',
      name: 'Mikey',
      style: 'blocky',
      parts: {
        head: 'blocky-basic/head-square', eyes: 'blocky-basic/eyes-happy', mouth: 'blocky-basic/mouth-smile',
        body: 'blocky-basic/body-shirt', legs: 'blocky-basic/legs-shorts', accessory: 'blocky-basic/acc-cap',
      },
      colors: { skin: '#c68a5a', shirt: '#43a047', pants: '#5d4037', hat: '#ff9800' },
    },
  ];
}

/** The art pack for each character style. */
export const STYLE_PACKS = Object.freeze({
  blocky: 'blocky-basic', cartoon: 'cartoon-basic', [MODERN_STYLE]: MODERN_PACK,
  [BLOCKWORLD_STYLE]: BLOCKWORLD_PACK,
});

/** @param {string} style @returns {string} pack id */
export function packFor(style) {
  return STYLE_PACKS[style] || STYLE_PACKS.blocky;
}

/** The slots the builder lets the child choose (eyes and mouth follow the expression). */
export const BUILDER_SLOTS = Object.freeze(['head', 'body', 'legs', 'accessory']);

/** Colour choices for each colour key, kid-friendly and easy to tell apart. */
export const SWATCHES = Object.freeze({
  skin: ['#ffe0c4', '#f2c9a0', '#d9a066', '#c68a5a', '#8d5524', '#5c3a1e', '#a5d6a7', '#b39ddb'],
  shirt: ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#2f6fdf', '#8e24aa', '#ffffff', '#212121'],
  pants: ['#37474f', '#1565c0', '#5d4037', '#2e7d32', '#6d4c41', '#9e9e9e', '#c62828', '#212121'],
  hat: ['#e53935', '#ff9800', '#fdd835', '#43a047', '#2f6fdf', '#8e24aa', '#ffffff', '#212121'],
});

/** Longest character name. */
export const MAX_NAME = 20;

/**
 * A fresh character to start the builder with.
 * @param {string} id
 * @param {string} [style]
 */
export function blankCharacter(id, style = 'blocky') {
  const pack = packFor(style);
  return {
    id,
    name: '',
    style,
    parts: {
      head: `${pack}/head-square`, eyes: `${pack}/eyes-happy`, mouth: `${pack}/mouth-smile`,
      body: `${pack}/body-shirt`, legs: `${pack}/legs-pants`, accessory: `${pack}/acc-none`,
    },
    colors: { skin: SWATCHES.skin[1], shirt: SWATCHES.shirt[4], pants: SWATCHES.pants[0], hat: SWATCHES.hat[0] },
  };
}

/**
 * The styles with their own layer layout (its own slot names and item ids).
 * They share the rule of "keep skin, shirt and pants", nothing else.
 */
const OWN_LAYOUT_STYLES = Object.freeze([MODERN_STYLE, BLOCKWORLD_STYLE]);
const OWN_LAYOUT_PARTS = Object.freeze({
  [MODERN_STYLE]: { blank: blankModern, parts: modernDefaultParts },
  [BLOCKWORLD_STYLE]: { blank: blankBlockworld, parts: blockworldDefaultParts },
});

/**
 * Change a character's style, keeping every choice (the packs share item ids).
 *
 * The modern and block-world styles have their own slots and item ids, so the
 * ids are not mapped across the boundary: going to one of them keeps skin,
 * shirt and pants colours and takes that style's defaults for the rest;
 * coming back to blocky or cartoon starts from the old pack's defaults and
 * keeps skin, shirt and pants (+ a hat colour).
 * @param {object} character
 * @param {string} style
 * @returns {object} a new character object
 */
export function withStyle(character, style) {
  if (OWN_LAYOUT_STYLES.includes(style) || OWN_LAYOUT_STYLES.includes(character.style)) {
    const colors = character.colors || {};
    if (OWN_LAYOUT_STYLES.includes(style)) {
      const fresh = OWN_LAYOUT_PARTS[style].blank(character.id);
      const kept = {};
      for (const key of ['skin', 'shirt', 'pants']) kept[key] = colors[key] || fresh.colors[key];
      return {
        ...character,
        style,
        parts: OWN_LAYOUT_PARTS[style].parts(),
        colors: { ...fresh.colors, ...kept },
      };
    }
    return {
      ...character,
      style,
      parts: blankCharacter('x', style).parts,
      colors: {
        skin: colors.skin || SWATCHES.skin[1],
        shirt: colors.shirt || SWATCHES.shirt[4],
        pants: colors.pants || SWATCHES.pants[0],
        hat: SWATCHES.hat[0],
      },
    };
  }
  const pack = packFor(style);
  const parts = {};
  for (const [slot, ref] of Object.entries(character.parts)) parts[slot] = `${pack}/${String(ref).split('/')[1]}`;
  return { ...character, style, parts };
}

/**
 * Switch a draft to a style, keeping what the child chose in every style.
 *
 * The builder remembers the draft it had in each style (memory), so coming
 * back to a style restores every part and colour exactly; a style the child
 * has not been in yet is reached with withStyle. Choosing the style that is
 * already selected changes nothing at all.
 * @param {object} memory drafts by style (never mutated)
 * @param {object} draft
 * @param {string} style
 * @returns {{ draft: object, memory: object }}
 */
export function chooseStyle(memory, draft, style) {
  if (!style || style === draft.style) return { draft, memory };
  const copy = (c) => JSON.parse(JSON.stringify(c));
  const next = { ...memory, [draft.style]: copy(draft) };
  return { draft: memory[style] ? copy(memory[style]) : withStyle(draft, style), memory: next };
}

/**
 * The box a character of this style is placed in, by default: a modern kid is
 * a 1 : 3 figure (MODERN_PLACE, 250 x 750) and a block-world figure is a
 * taller 1 : 3 box (BLOCKWORLD_PLACE, 326 x 978), so each *figure* is as tall
 * as a blocky kid's in its 300 x 600 box.
 * @param {string} style
 */
export function placedSize(style) {
  if (style === MODERN_STYLE) return { w: MODERN_PLACE.w, h: MODERN_PLACE.h };
  if (style === BLOCKWORLD_STYLE) return { w: BLOCKWORLD_PLACE.w, h: BLOCKWORLD_PLACE.h };
  return { w: PLACE_W, h: PLACE_H };
}

/**
 * Where a character of this style goes on a page: the style's default box
 * (placedSize), scaled to the comic's live page so the figure takes the same
 * share of the page height as it does on Tall, then centred.
 *
 * Every placed size above is a Tall-page size. A Wide page is 1760 x 990 and a
 * Square one 1240 x 1240 — 0.56 and 0.71 of Tall's 1754 rows — so a 978-high
 * block-world box would fill 99 % of a Wide page and 79 % of a Square one;
 * scaling by page height / Tall height leaves the same figure, just smaller on
 * the shorter page, and it stays inside the page.
 * @param {string} style
 * @param {{ width: number, height: number }} [page] the comic's page, in page units
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function placeCharacterOnPage(style, page = PAGE_SIZES.tall) {
  const base = placedSize(style);
  const size = isPage(page) ? page : PAGE_SIZES.tall;
  const scale = size.height / PAGE_SIZES.tall.height;
  const w = Math.max(1, Math.round(base.w * scale));
  const h = Math.max(1, Math.round(base.h * scale));
  return {
    x: Math.round((size.width - w) / 2),
    y: Math.round((size.height - h) / 2),
    w,
    h,
  };
}

/** How far above its box's floor a block-world figure's feet stand, as a
 * fraction of the box height (the same 2 % blockworld.js draws). */
const FLOOR_GAP = 0.02;

/** How much of its panel a new figure may use: most of the height, nearly all
 * the width. The review asked for "at most about 85 % of panel height". */
export const PANEL_FIT_H = 0.85;
export const PANEL_FIT_W = 0.9;

/**
 * How far above its box's floor this style's art stands, as a fraction of the
 * box height. The block-world pack leaves 2 % of empty frame below the feet;
 * the other styles draw their feet on the box's floor (modern.js's ink ends on
 * the frame's floor, a blocky kid's legs end at the box's bottom), so setting
 * that gap to 0 puts their feet exactly on the panel's floor.
 * @param {string} style
 * @returns {number}
 */
export function figureFloorGap(style) {
  return style === BLOCKWORLD_STYLE ? FLOOR_GAP : 0;
}

/**
 * The one scale a page's new characters are drawn at, from a kid's height and
 * not from each figure's own: a blocky kid's 300 x 600 box (the reference
 * every placed size is measured against) is compared with the panel the
 * figure lands in, and the smaller of the two panel caps wins. Every figure is
 * multiplied by the same number, so sizes keep their order and a dragon stays
 * bigger than a kid. Never more than 1: a roomy panel leaves the placed sizes
 * exactly as they were.
 * @param {{ w: number, h: number } | null} frame the panel the figure lands in
 * @returns {number}
 */
export function figureScale(frame) {
  if (!frame || !(frame.w > 0) || !(frame.h > 0)) return 1;
  return Math.min(
    1,
    (frame.h * PANEL_FIT_H) / PLACE_H,
    (frame.w * PANEL_FIT_W) / PLACE_W,
  );
}

/**
 * The panel a new figure stands in: the one holding `at`, or, when `at` falls
 * in a gutter between panels, the one whose middle is nearest.
 * @param {{ x: number, y: number, w: number, h: number }[]} frames a page's panels
 * @param {{ x: number, y: number }} at a point in page units
 * @returns {{ x: number, y: number, w: number, h: number } | null} null when the page has no panels
 */
export function nearestFrame(frames, at) {
  let best = null;
  let bestDistance = Infinity;
  for (const frame of Array.isArray(frames) ? frames : []) {
    const held = at.x >= frame.x && at.x <= frame.x + frame.w
      && at.y >= frame.y && at.y <= frame.y + frame.h;
    const distance = held ? 0 : Math.hypot(at.x - (frame.x + frame.w / 2), at.y - (frame.y + frame.h / 2));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = frame;
    }
  }
  return best;
}

/**
 * A figure standing in a panel: centred across the panel, with its feet on the
 * panel's floor (`floorGap` of its box above the bottom edge, the empty frame
 * the style's art leaves below the feet), and pulled back onto the page when
 * the panel reaches past it.
 * @param {{ w: number, h: number }} figure the placed box
 * @param {{ x: number, y: number, w: number, h: number }} frame
 * @param {{ width: number, height: number }} page
 * @param {number} [floorGap]
 * @returns {{ x: number, y: number }}
 */
export function standingInFrame(figure, frame, page, floorGap = FLOOR_GAP) {
  const w = Math.max(1, Math.round(figure.w));
  const h = Math.max(1, Math.round(figure.h));
  const floor = frame.y + frame.h;
  const gap = Number.isFinite(floorGap) ? Math.max(0, Math.min(1, floorGap)) : FLOOR_GAP;
  const keepInside = (value, size, limit) => Math.max(0, Math.min(Math.round(value), Math.max(0, limit - size)));
  return {
    x: keepInside(frame.x + (frame.w - w) / 2, w, page.width),
    y: keepInside(floor - h * (1 - gap), h, page.height),
  };
}

/** A page we can place on: two positive numbers. */
function isPage(page) {
  return !!page && Number.isFinite(page.width) && Number.isFinite(page.height)
    && page.width > 0 && page.height > 0;
}

/** @param {string} a @param {string} b */
export function crossesModern(a, b) {
  return (a === MODERN_STYLE) !== (b === MODERN_STYLE);
}

/**
 * True when two styles draw their figure in boxes of a different shape (blocky
 * and cartoon agree; modern and block-world each have their own), so a placed
 * figure has to be resized when a character crosses between them.
 * @param {string} a @param {string} b
 */
export function crossesFrames(a, b) {
  const from = placedSize(a);
  const to = placedSize(b);
  return from.w !== to.w || from.h !== to.h;
}

/**
 * A placed character's new box after a style change across a frame boundary:
 * the object keeps its share of the default box, and its bottom-centre point
 * stays exactly where it was (the feet stay on the floor).
 *
 * The target box is a Tall-page size, so it is scaled to the comic's page the
 * same way placeCharacterOnPage scales a new figure: changing a blocky kid to
 * block-world on a Wide page used to grow it to the full 326 x 978 and pin its
 * bottom, which on a Wide page is a fifth of the page too tall. A figure near
 * the top of the page would then start above it, so y never goes negative.
 * @param {object} object the placed character object
 * @param {string} fromStyle
 * @param {string} toStyle
 * @param {{ width: number, height: number }} [page] the comic's page, in page units
 * @returns {{ w: number, h: number, x: number, y: number } | null} null when nothing changes
 */
export function resizedAcrossStyles(object, fromStyle, toStyle, page = PAGE_SIZES.tall) {
  const from = placedSize(fromStyle);
  const base = placedSize(toStyle);
  const size = isPage(page) ? page : PAGE_SIZES.tall;
  const to = { w: base.w * (size.height / PAGE_SIZES.tall.height), h: base.h * (size.height / PAGE_SIZES.tall.height) };
  const w = Math.max(1, Math.round((object.w * to.w) / from.w));
  const h = Math.max(1, Math.round((object.h * to.h) / from.h));
  if (w === object.w && h === object.h) return null;
  return {
    w,
    h,
    x: Math.round(object.x + (object.w - w) / 2),
    y: Math.max(0, Math.round(object.y + (object.h - h))),
  };
}

/**
 * Tidy a typed name: trimmed, single spaces, at most MAX_NAME letters.
 * @param {string} name
 * @param {string} fallback used when the name is empty
 */
export function cleanName(name, fallback) {
  const tidy = String(name || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  return tidy || fallback;
}
