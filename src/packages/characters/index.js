/**
 * Characters and stickers (plan A6 and B1): renderers for "character" and
 * "sticker" objects, the character library and builder, and tools to place
 * them. Each character style has its own art pack (parts.js STYLE_PACKS).
 */
import { registry } from '../../core/registry.js';
import { renderers } from '../../core/renderers.js';
import { addObject, updateObject, putCharacter } from '../../core/edits.js';
import { createObject, newId, STICKER_TURN_LIMIT } from '../../format/comic.js';
import { loadPack, svgText, recolour, findItem } from '../../assets/packs.js';
import {
  partBoxes, partRef, starterCharacters, blankCharacter, packFor, EXPRESSIONS, SLOT_COLOURS,
  crossesFrames, placedSize, placeCharacterOnPage, resizedAcrossStyles, nearestFrame, standingInFrame,
  figureScale, figureFloorGap,
} from './parts.js';
import { effectivePanels } from '../panels/effective.js';
import {
  MODERN_STYLE, modernBox, modernLayers, modernColours, modernSignature, isEmptyLayer, recolourModern,
} from './modern.js';
import { makeLayerCache, LAYER_CACHE_LIMIT } from './layerCache.js';
import {
  BLOCKWORLD_STYLE, blockworldLayers, blockworldColours, blockworldBox, blockworldSignature,
  recolourBlock, blockworldPresets,
} from './blockworld.js';
import { openBuilder, characterArtUrl, forgetCharacterArt } from './builder.js';
import { loadPicture } from '../images/index.js';
import { PICTURE_STYLE, poseFor, libraryPlacement } from '../mychars/poses.js';
import { characterTurnKey, turnCharacterPart } from './turn.js';
import { currentDock } from '../../ui/dock.js';
const EXPRESSION_LABELS = { happy: '😀 Happy', sad: '😢 Sad', angry: '😠 Angry', surprised: '😮 Surprised' };

/** The parsed modern layers, by ref | colour | skin (a move reuses them). */
const layerCache = makeLayerCache(LAYER_CACHE_LIMIT);

/**
 * Parse an SVG into one Fabric group, in the SVG's own units.
 * @returns {Promise<{ obj: object, vbW: number, vbH: number, minX: number, minY: number } | null>}
 */
async function parseSvg(fabric, svg) {
  const { objects, options } = await fabric.loadSVGFromString(svg);
  const parts = objects.filter(Boolean);
  if (!parts.length) return null;
  const obj = fabric.util.groupSVGElements(parts, options);
  return {
    obj,
    vbW: options.viewBoxWidth || options.width || obj.width,
    vbH: options.viewBoxHeight || options.height || obj.height,
    minX: options.minX || 0,
    minY: options.minY || 0,
  };
}

/** Scale a parsed group into a box (page units, relative to the group's top-left). */
function fitInBox(obj, parsed, box) {
  const sx = box.w / parsed.vbW;
  const sy = box.h / parsed.vbH;
  // The drawing keeps its place inside the viewBox: scale that place too.
  obj.set({
    left: box.x + (parsed.obj.left - parsed.minX) * sx,
    top: box.y + (parsed.obj.top - parsed.minY) * sy,
    scaleX: (parsed.obj.scaleX || 1) * sx,
    scaleY: (parsed.obj.scaleY || 1) * sy,
  });
  return obj;
}

/** A Fabric object for an SVG, scaled to fill box (page units, relative to the group's top-left). */
async function svgInBox(fabric, svg, box) {
  const parsed = await parseSvg(fabric, svg);
  return parsed ? fitInBox(parsed.obj, parsed, box) : null;
}

/**
 * One modern layer in the object's box: the parse comes from the cache, and
 * every use gets a clone, so two characters never share one Fabric object.
 * An empty layer (glasses-none, an empty hair-back) draws nothing at all.
 * @param {{ ref: string, colour: string | null }} layer
 * @param {string} skin
 * @param {{ x: number, y: number, w: number, h: number }} box
 */
async function modernLayerObject(fabric, layer, skin, box) {
  const parsed = await layerCache.get(`${layer.ref}|${layer.colour || ''}|${skin || ''}`, async () => {
    const svg = recolourModern(await svgText(layer.ref), layer.colour, skin);
    return isEmptyLayer(svg) ? null : parseSvg(fabric, svg);
  });
  if (!parsed) return null;
  return fitInBox(await parsed.obj.clone(), parsed, box);
}

/**
 * One block-world layer in the object's box, drawn the same way as a modern
 * layer: the parse comes from the same cache (keyed by the ref and the two
 * colours it was recoloured with) and every use gets a clone. An empty layer
 * (hat-none, or any other "none" part) draws nothing at all.
 * @param {{ ref: string, colour: string | null }} layer
 * @param {string} skin
 * @param {{ x: number, y: number, w: number, h: number }} box
 */
async function blockworldLayerObject(fabric, layer, skin, box) {
  const parsed = await layerCache.get(`${layer.ref}|${layer.colour || ''}|${skin || ''}`, async () => {
    const svg = recolourBlock(await svgText(layer.ref), layer.colour, skin);
    return isEmptyLayer(svg) ? null : parseSvg(fabric, svg);
  });
  if (!parsed) return null;
  return fitInBox(await parsed.obj.clone(), parsed, box);
}

async function buildCharacter(object, ctx) {
  const { fabric, comic } = ctx;
  const character = comic.characters.find((c) => c.id === object.characterId);
  if (!character) throw new Error(`No character ${object.characterId}`);
  // A character made outside the packs (style 'picture', package mychars): each
  // pose is a stored picture, so there are no parts to load. The picture is
  // fitted inside the object's box and stands on its floor, so a character's
  // feet stay on the ground whatever shape its picture has.
  if (character.style === 'picture') {
    const w = Math.max(1, Math.round(object.w));
    const h = Math.max(1, Math.round(object.h));
    const pose = poseFor(character, object.expression);
    /** @type {HTMLImageElement | null} */
    let picture = null;
    if (pose && ctx.assets) {
      // The images package keeps the decoded pictures in a small bounded
      // cache, so ten copies of one pose (and every redraw) read and decode
      // the bytes once.
      try {
        picture = await loadPicture(ctx.assets, pose.hash);
      } catch (e) {
        console.warn(`Could not load pose ${pose.name}:`, e);
      }
    }
    if (picture) {
      // A FabricImage's width and height crop its pixels instead of scaling
      // them, so the drawing keeps its own pixel size and is scaled inside the
      // fixed group (the core resets the outer group's scale to 1).
      const image = new fabric.FabricImage(picture, { left: 0, top: 0, objectCaching: false });
      const naturalW = picture.naturalWidth || picture.width || w;
      const naturalH = picture.naturalHeight || picture.height || h;
      const scale = Math.min(w / naturalW, h / naturalH);
      const drawnW = naturalW * scale;
      const drawnH = naturalH * scale;
      image.set({
        width: naturalW,
        height: naturalH,
        cropX: 0,
        cropY: 0,
        scaleX: scale,
        scaleY: scale,
        // Centred across, with its feet on the floor of the box.
        left: (w - drawnW) / 2,
        top: h - drawnH,
      });
      return [image];
    }
    // No picture (its bytes went missing): a dashed box with the name, never a crash.
    const box = new fabric.Rect({
      left: 0, top: 0, width: w, height: h, fill: '#f7f7f7', stroke: '#9a9a9a', strokeWidth: 4, strokeDashArray: [16, 12],
    });
    const fontSize = Math.max(12, Math.min(34, Math.round(Math.min(w, h) / 6)));
    const label = new fabric.Textbox(character.name || 'character', {
      left: 10,
      top: Math.max(6, Math.round(h / 2 - fontSize)),
      width: Math.max(20, w - 20),
      fontFamily: 'system-ui, sans-serif',
      fontSize,
      fill: '#7a7a7a',
      textAlign: 'center',
      objectCaching: false,
    });
    return [box, label];
  }
  // The modern style: 13 full-figure layers, all drawn in one box, so the
  // figure lines up by construction. A missing pack falls back to the old
  // blocky drawing below (its defaults still make a kid).
  if (character.style === MODERN_STYLE) {
    /** @type {object | null} */
    let modernPack = null;
    try {
      modernPack = await loadPack(packFor(MODERN_STYLE));
    } catch (e) {
      console.warn(e);
    }
    if (modernPack) {
      const box = modernBox(object.w, object.h);
      const colours = modernColours(character);
      const layers = modernLayers(modernPack, character, object.expression);
      const pictured = await Promise.all(layers.map(async (layer) => {
        try {
          return await modernLayerObject(fabric, layer, colours.skin, box);
        } catch (e) {
          console.warn(`Could not draw ${layer.ref}:`, e);
          return null;
        }
      }));
      return pictured.filter(Boolean);
    }
  }
  // The block-world style: 14 full-figure layers in the same 300 x 900 frame,
  // all drawn in one box, so the voxels line up by construction.
  if (character.style === BLOCKWORLD_STYLE) {
    /** @type {object | null} */
    let blockPack = null;
    try {
      blockPack = await loadPack(packFor(BLOCKWORLD_STYLE));
    } catch (e) {
      console.warn(e);
    }
    if (blockPack) {
      // The block-world frame is anchored on the figure's feet, not its bottom.
      const box = blockworldBox(object.w, object.h);
      const layers = blockworldLayers(blockPack, character, object.expression);
      const skin = blockworldColours(character).skin;
      const pictured = await Promise.all(layers.map(async (layer) => {
        try {
          return await blockworldLayerObject(fabric, layer, skin, box);
        } catch (e) {
          console.warn(`Could not draw ${layer.ref}:`, e);
          return null;
        }
      }));
      return pictured.filter(Boolean);
    }
  }
  let pack;
  try {
    pack = await loadPack(packFor(character.style));
  } catch (e) {
    console.warn(e); // a missing style pack falls back to blocky art
    pack = await loadPack(packFor('blocky'));
  }
  const boxes = partBoxes(object.w, object.h);
  const children = [];
  const skin = character.colors.skin || '#f2c9a0';
  for (const arm of [boxes.armLeft, boxes.armRight]) {
    children.push(new fabric.Rect({
      left: arm.x, top: arm.y, width: arm.w, height: arm.h, fill: skin, stroke: '#1d1d1d', strokeWidth: 4, strokeUniform: true,
      // Cartoon arms are rounded; blocky ones stay square.
      rx: character.style === 'cartoon' ? arm.w / 2 : 0,
      ry: character.style === 'cartoon' ? arm.w / 2 : 0,
    }));
  }
  for (const slot of ['legs', 'body', 'head', 'eyes', 'mouth', 'accessory']) {
    const ref = partRef(pack, character, slot, object.expression);
    if (!ref) continue;
    const svg = recolour(await svgText(ref), character.colors[SLOT_COLOURS[slot]] || null);
    const part = await svgInBox(fabric, svg, boxes[slot]);
    if (part) children.push(part);
  }
  return children;
}

/**
 * The colour a recolourable sticker has before the child picks one: the art
 * marks the recolourable area with the recolour key, which is never shown.
 */
export const STICKER_COLOURS = {
  'blocky-basic/star': '#ffd600',
  'blocky-basic/heart': '#e53935',
  'cartoon-basic/balloon': '#e53935',
};

/**
 * The colour a pack item is drawn in before the child picks one: the item's own
 * `colour` in the pack index (the 3-D pack gives every item its natural
 * colour), or null for art that has none — those keep drawing the colour they
 * have always drawn (see stickerColour).
 * A value off a pack index that has not been checked (a remembered "recent"
 * row, a saved file) is only used when it is a plain #rrggbb, because it is
 * spliced into the art.
 * @param {object | null} item a pack item
 * @returns {string | null}
 */
export function itemColour(item) {
  const colour = item && typeof item.colour === 'string' ? item.colour : '';
  return /^#[0-9a-fA-F]{6}$/.test(colour) ? colour : null;
}

/**
 * The colour a recolourable sticker is drawn in: the child's tint, or the
 * sticker's own colour. Shared with the sticker library.
 * @param {string} ref "<pack>/<item>"
 * @param {string | null} tint
 */
export function stickerColour(ref, tint) {
  return tint || STICKER_COLOURS[ref] || '#e53935';
}

/** How wide every sticker is added, in page units. */
export const STICKER_WIDTH = 220;

/**
 * A sticker's box on the page: as wide as every sticker, as tall as its own
 * art. The block-world props are not square (a 59 x 86 sword, a 113 x 93
 * chest), and a square box stretches them; square art keeps 220 x 220.
 * @param {{ width?: number, height?: number }} item the pack item
 * @returns {{ w: number, h: number }}
 */
export function stickerSize(item) {
  const width = Number(item && item.width);
  const height = Number(item && item.height);
  const ratio = width > 0 && height > 0 ? height / width : 1;
  return { w: STICKER_WIDTH, h: Math.max(1, Math.round(STICKER_WIDTH * ratio)) };
}

/** How far the art leans, in degrees, when only one of the two turns is set. */
export const STICKER_TURN_SKEW = 10;

/**
 * A turn as the art draws it: a number in range, and 0 when it is absent.
 * The saved range is the format's (format v6), so a hand-made file cannot
 * fold a sticker in half.
 * @param {unknown} value
 * @returns {number} degrees
 */
export function stickerAngle(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-STICKER_TURN_LIMIT, Math.min(STICKER_TURN_LIMIT, n));
}

/**
 * How a turned sticker's art is drawn: `turnY` (around the up-down line)
 * foreshortens the width, `tipX` (forwards/back) foreshortens the height, and
 * one turn on its own leans the art a little, so a lean reads as a lean and
 * not as a narrow sticker.
 * @param {object} object a sticker object
 * @returns {{ turnY: number, tipX: number, scaleX: number, scaleY: number, skewX: number }}
 */
export function stickerTurn(object) {
  const turnY = stickerAngle(object && object.turnY);
  const tipX = stickerAngle(object && object.tipX);
  const rad = Math.PI / 180;
  let skewX = 0;
  if (turnY && !tipX) skewX = STICKER_TURN_SKEW * Math.sin(rad * turnY);
  else if (tipX && !turnY) skewX = -STICKER_TURN_SKEW * Math.sin(rad * tipX);
  return { turnY, tipX, scaleX: Math.cos(rad * turnY), scaleY: Math.cos(rad * tipX), skewX };
}

/**
 * Turn a sticker's art inside its own box.
 *
 * The art is scaled about the middle of the w x h box and leans with a small
 * skew; the box itself is untouched, so the selection handles, snapping, panel
 * order, thumbnails, the flipbook place and every export (PDF, DOCX, the
 * reader, the GIF) keep the same rectangle and get the turn for free.
 * @param {object} part the art, already fitted to (0, 0)-(w, h)
 * @param {object} object the sticker
 * @returns {object} the same part
 */
export function turnStickerPart(part, object) {
  const turn = stickerTurn(object);
  const base = baseOf(part);
  if (!turn.turnY && !turn.tipX) {
    // Flat: an art that was never turned is left exactly as it was made.
    if (part.stickerTurned !== true) return part;
    // The child pressed Flat again: put the art back where it was made, from
    // the base and not from the last turn, so a second press of Turn starts
    // from the flat art rather than from the turned one.
    part.set({
      originX: 'left',
      originY: 'top',
      left: base.left,
      top: base.top,
      scaleX: base.scaleX,
      scaleY: base.scaleY,
      skewX: base.skewX,
    });
    part.stickerTurned = false;
    if (typeof part.setCoords === 'function') part.setCoords();
    return part;
  }
  part.set({
    originX: 'center',
    originY: 'center',
    left: Math.max(0, Number(object.w) || 0) / 2,
    top: Math.max(0, Number(object.h) || 0) / 2,
    scaleX: base.scaleX * turn.scaleX,
    scaleY: base.scaleY * turn.scaleY,
    skewX: base.skewX + turn.skewX,
  });
  part.stickerTurned = true;
  if (typeof part.setCoords === 'function') part.setCoords();
  return part;
}

/**
 * The art as it was made, before any turn: a turn is always worked out from
 * this, so pressing Turn twice moves the art one step further and never
 * compounds the scale (a sticker would shrink away otherwise).
 * @param {object} part the art fitted to the box
 * @returns {{ left: number, top: number, scaleX: number, scaleY: number, skewX: number }}
 */
function baseOf(part) {
  if (part.stickerBase) return part.stickerBase;
  return {
    left: Number(part.left) || 0,
    top: Number(part.top) || 0,
    scaleX: Number(part.scaleX) || 1,
    scaleY: Number(part.scaleY) || 1,
    skewX: Number(part.skewX) || 0,
  };
}

/**
 * Remember the art as it was made, so turnStickerPart can always work from it.
 * @param {object} part the art, fitted to the sticker's box and not yet turned
 * @returns {object} the same part
 */
function rememberBase(part) {
  part.stickerBase = baseOf(part);
  return part;
}

async function buildSticker(object, ctx) {
  // A picture sticker (the child's own, made with ChatGPT and cleaned by the
  // app) shows a picture from the comic's assets, the way an image object does.
  // It goes inside the same turned part, so Turn/Tip and the flips work the
  // same; its colours are its own, so `tint` is not offered and not used.
  if (typeof object.assetHash === 'string' && object.assetHash) {
    const part = await buildStickerPicture(object, ctx);
    return part ? [turnStickerPart(rememberBase(part), object)] : [];
  }
  const svg = recolour(await svgText(object.assetRef), stickerColour(object.assetRef, object.tint));
  const part = await svgInBox(ctx.fabric, svg, { x: 0, y: 0, w: object.w, h: object.h });
  return part ? [turnStickerPart(rememberBase(part), object)] : [];
}

/**
 * What this sticker's art was drawn from: the pack item or the picture, its
 * colour, and the box. A turn is not in it — only turnY and tipX changed means
 * the same art, so the group is kept and only the turn is applied again.
 * @param {object} object the sticker
 * @returns {string}
 */
function stickerArtKey(object) {
  return [
    Math.round(Number(object.w) || 0),
    Math.round(Number(object.h) || 0),
    typeof object.assetRef === 'string' ? object.assetRef : '',
    typeof object.assetHash === 'string' ? object.assetHash : '',
    typeof object.tint === 'string' ? object.tint : '',
  ].join('|');
}

/**
 * The child's own sticker as one picture, fitted to the sticker's w x h box.
 * Fabric's width and height on an image are a crop of its pixels, not a size,
 * so the picture keeps its own pixels and is scaled into the box.
 * @param {object} object the picture sticker
 * @param {import('../../core/renderers.js').RenderContext} ctx
 * @returns {Promise<object | null>} the image part, or null when it cannot be read
 */
async function buildStickerPicture(object, ctx) {
  const w = Math.max(1, Math.round(Number(object.w) || 1));
  const h = Math.max(1, Math.round(Number(object.h) || 1));
  let element = null;
  try {
    element = await loadPicture(ctx.assets, object.assetHash);
  } catch (e) {
    console.error(`Could not load picture ${object.assetHash}:`, e);
  }
  if (!element) return null;
  const image = new ctx.fabric.FabricImage(element, { left: 0, top: 0, objectCaching: false });
  const naturalW = element.naturalWidth || element.width || w;
  const naturalH = element.naturalHeight || element.height || h;
  image.set({ width: naturalW, height: naturalH, cropX: 0, cropY: 0, scaleX: w / naturalW, scaleY: h / naturalH });
  return image;
}

/**
 * The picture a picture character's object shows, or null.
 * @param {object} character
 * @param {string} expression
 * @returns {string | null}
 */
function pictureHash(character, expression) {
  const pose = poseFor(character, expression);
  return pose ? pose.hash : null;
}

/**
 * Turn every layer of a figure, so the turn is drawn once and every place that
 * shows this group gets it: in the box's own coordinates while the figure is
 * being drawn (create), and through the plane the group has already put its
 * layers in once it is drawn (update).
 * @param {object[]} parts the art, fitted to the box
 * @param {object} object the character object
 * @param {{ x: number, y: number }} [plane] where the parts' own coordinates
 *   start, in box coordinates (see turnCharacterPart)
 */
function turnFigure(parts, object, plane) {
  for (const part of parts) turnCharacterPart(part, object, plane);
}

/**
 * Where a part's own left/top starts, in box coordinates, once the art is
 * inside the group Fabric made for it: a group centres its children on the
 * children's bounds, and fixedGroup then moves the box back to its own (0, 0),
 * so what is left of that move for every layer is a fixed shift. It is read
 * once, after the group is made, and kept on it: 0 for art that fills its box
 * exactly (a picture), half the box for a figure that hangs from its feet.
 * @param {object[]} parts the layers, after the group has been made
 * @param {{ left: number, top: number }[]} box where each layer was drawn
 * @returns {{ x: number, y: number }}
 */
function characterPlane(parts, box) {
  const part = parts[0];
  const drawn = box[0];
  if (!part || !drawn) return { x: 0, y: 0 };
  return { x: Number(drawn.left) - Number(part.left || 0), y: Number(drawn.top) - Number(part.top || 0) };
}

/**
 * Keep an existing character group in line with the model.
 *
 * A picture character keeps the pixels it already decoded: a move changes
 * neither its pose nor its box, so nothing is read from the store and nothing
 * is decoded again. A new pose or a new size needs new pixels, so the core
 * rebuilds the group (and the images package's cache serves the same bytes
 * without a second decode).
 *
 * A turn (or a flip) is not new ink either: the art is the same, so the group
 * is kept and its layers are turned again in place. Every style that keeps its
 * group therefore compares characterTurnKey as well as its own signature.
 */
function updateCharacter(view, object, ctx) {
  const character = (ctx.comic.characters || []).find((c) => c.id === object.characterId);
  if (!character || (!character.style || character.style === 'blocky' || character.style === 'cartoon')) return 'rebuild';
  if (character.style === MODERN_STYLE) {
    // The 13 layers depend on the expression, the parts and the colours only:
    // a move or a resize keeps the group (the core scales it).
    if (view.modernSignature !== modernSignature(character, object.expression)) return 'rebuild';
  } else if (character.style === BLOCKWORLD_STYLE) {
    // The same rule for the 14 block-world layers (whose box is anchored on the
    // figure's feet): moving or resizing a placed figure is geometry, not new
    // ink, so re-reading and re-parsing every part would only slow a drag.
    if (view.blockworldSignature !== blockworldSignature(character, object.expression)) return 'rebuild';
  } else if (character.style === PICTURE_STYLE) {
    const samePose = view.pictureHash === pictureHash(character, object.expression);
    const sameBox = !!view.pictureBox && view.pictureBox.w === object.w && view.pictureBox.h === object.h;
    if (!samePose || !sameBox) return 'rebuild';
  } else {
    return 'rebuild';
  }
  // Same ink: a press of Turn, Tip or Flat only has to turn what is drawn.
  const turnKey = characterTurnKey(object);
  if ((view.characterTurnKey || '') !== turnKey) {
    turnFigure(characterParts(view), object, view.characterPlane);
    view.characterTurnKey = turnKey;
    // The group keeps a cache of its own drawing, so it must be made again.
    view.dirty = true;
  }
  return undefined;
}

/**
 * The layers a character group was drawn with.
 * @param {object} view the group
 * @returns {object[]}
 */
function characterParts(view) {
  if (Array.isArray(view.characterParts)) return view.characterParts;
  if (typeof view.getObjects === 'function') return view.getObjects();
  return Array.isArray(view.children) ? view.children : [];
}

renderers.register({
  type: 'character',
  async create(object, ctx) {
    // A turn is drawn inside the group (like a sticker's), so the group is
    // still exactly w x h and the box never moves.
    const parts = await buildCharacter(object, ctx);
    turnFigure(parts, object);
    // Where the art was drawn, before the group centres it on the children.
    const boxed = parts.map((part) => ({ left: Number(part.left || 0), top: Number(part.top || 0) }));
    const view = ctx.fixedGroup(parts, object.w, object.h, { objectCaching: true });
    // The plane the layers now live in, so a press can put them back exactly
    // where this drawing put them.
    view.characterPlane = characterPlane(parts, boxed);
    const character = (ctx.comic.characters || []).find((c) => c.id === object.characterId);
    if (character && character.style === MODERN_STYLE) {
      // What this group was drawn from, so update() can tell a move from a
      // change that needs new layers.
      view.modernSignature = modernSignature(character, object.expression);
    }
    if (character && character.style === BLOCKWORLD_STYLE) {
      // The same record for a block-world figure (blockworldSignature covers
      // the expression, the parts and the resolved colours, not the box).
      view.blockworldSignature = blockworldSignature(character, object.expression);
    }
    if (character && character.style === PICTURE_STYLE) {
      // What this group was drawn from, so update() can tell a move from a
      // change that needs new pixels.
      view.pictureHash = pictureHash(character, object.expression);
      view.pictureBox = { w: object.w, h: object.h };
    }
    // The art inside this group, and the turn it was drawn with, so a press
    // turns the same layers instead of rebuilding them.
    view.characterParts = parts;
    view.characterTurnKey = characterTurnKey(object);
    return view;
  },
  update: updateCharacter,
});

renderers.register({
  type: 'sticker',
  async create(object, ctx) {
    // The turns are drawn inside this group (turnStickerPart), so the group
    // is still exactly w x h and nothing outside the sticker has to know.
    const group = ctx.fixedGroup(await buildSticker(object, ctx), object.w, object.h, { objectCaching: true });
    // What the group was drawn from, and the art inside it, so update() can
    // tell a turn from new art.
    group.stickerPart = group.getObjects ? group.getObjects()[0] : null;
    group.stickerKey = stickerArtKey(object);
    return group;
  },
  /**
   * A press of Turn or Tip changes neither the pack item nor the picture, so
   * the group is kept and its art is turned again in place: a picture sticker
   * is not read and decoded from the store for nothing (it is the slowest
   * sticker there is). New art, a new colour or a new box means a new part, so
   * the core rebuilds the group.
   */
  update(view, object) {
    const part = view && view.stickerPart;
    if (!part || view.stickerKey !== stickerArtKey(object)) return 'rebuild';
    turnStickerPart(part, object);
    // The group keeps a cache of its own drawing, so it must be made again.
    view.dirty = true;
    return undefined;
  },
});

/** Make sure the comic has this character, inside the current transaction. */
function ensureCharacter(editor, character) {
  if (editor.comic.characters.some((c) => c.id === character.id)) return;
  editor.stack.execute(putCharacter(editor.comic, character, 'add character'));
}

/**
 * Put a character on the current page, adding it to the comic if needed.
 * Exported for the tests: this is the path the library's button takes, and it
 * is where every new figure is put on a panel's floor (placeOnPage).
 *
 * The size comes from one scale per comic, worked out from a blocky kid's
 * height and the panel the figure lands in (figureScale), so every style
 * stands inside its panel and keeps its size next to the other characters. A
 * block-world figure keeps exactly the page-scaled box it has always had.
 */
export function addCharacterToPage(editor, character) {
  editor.stack.sealLast();
  editor.stack.transaction(`add ${character.name}`, () => {
    ensureCharacter(editor, character);
    // The panel the figure lands in: the one holding the middle of the page,
    // or the nearest one when that middle is in a gutter.
    const frame = standInPanel(editor);
    const page = editor.comic.page;
    // A picture character starts in its first pose, in the picture's own shape;
    // a modern kid or a block-world figure is a tall drawing of its own
    // (placedSize).
    let placement;
    if (character.style === BLOCKWORLD_STYLE) {
      // Unchanged: scaled to the comic's live page so it keeps the same share
      // of the page height on a Wide or Square page.
      placement = { expression: 'happy', ...placeCharacterOnPage(character.style, page) };
    } else if (character.style === MODERN_STYLE) {
      const scale = figureScale(frame);
      const base = placedSize(character.style);
      placement = {
        expression: 'happy',
        w: Math.max(1, Math.round(base.w * scale)),
        h: Math.max(1, Math.round(base.h * scale)),
      };
    } else {
      const base = libraryPlacement(character, editor.comic.assets, page);
      const scale = figureScale(frame);
      placement = {
        ...base,
        w: Math.max(1, Math.round(base.w * scale)),
        h: Math.max(1, Math.round(base.h * scale)),
      };
    }
    const object = createObject('character', {
      characterId: character.id, w: placement.w, h: placement.h, expression: placement.expression,
    });
    placeOnPage(editor, object, standOn(editor, object, character.style, frame));
  });
  editor.stack.sealLast();
}

/**
 * Where a new character stands: feet on the floor of the panel it lands in,
 * centred across it — for every style, not only block-world. Existing placed
 * characters are never moved; this only runs as the object is added.
 * @param {object} editor
 * @param {object} object the character about to be added
 * @param {string} style
 * @param {{ x: number, y: number, w: number, h: number } | null} frame
 * @returns {{ x: number, y: number } | null}
 */
function standOn(editor, object, style, frame) {
  if (!frame) return null;
  return standingInFrame(object, frame, editor.comic.page, figureFloorGap(style));
}

/** Make a new character with the builder, then put it on the page. */
async function makeNewCharacter(editor) {
  const start = blankCharacter(newId('char'));
  start.name = `Hero ${editor.comic.characters.length + 1}`;
  const made = await openBuilder(start, { title: '✨ Make a character', saveLabel: '✅ Add to page' });
  if (made) addCharacterToPage(editor, made);
}

/** Change a character's look; every panel that shows it changes too. */
export async function changeCharacter(editor, characterId) {
  const character = editor.comic.characters.find((c) => c.id === characterId);
  // A picture character is changed in 🧑‍🎨 My characters, never in the builder.
  if (!character || character.style === 'picture') return;
  const changed = await openBuilder(character, { title: `✏️ Change ${character.name}`, saveLabel: '✅ Save' });
  if (!changed) return;
  // The picker's thumbnail is drawn from the old look: drop it so the card
  // shows the new look next time the picker opens.
  forgetCharacterArt(changed.id);
  const from = character.style;
  const to = changed.style;
  editor.stack.sealLast();
  editor.stack.transaction(`change ${changed.name}`, () => {
    editor.stack.execute(putCharacter(editor.comic, changed, `change ${changed.name}`));
    // Crossing to a style with a different frame (blocky/cartoon ↔ modern or
    // block-world) changes the shape of the placed figure, so every object of
    // this character is resized in the same undo step.
    if (!crossesFrames(from, to)) return;
    for (const page of editor.comic.pages || []) {
      for (const object of page.objects || []) {
        if (object.type !== 'character' || object.characterId !== changed.id) continue;
        const patch = resizedAcrossStyles(object, from, to, editor.comic.page);
        if (patch) editor.stack.execute(updateObject(editor.comic, page.id, object.id, patch, `resize ${changed.name}`));
      }
    }
  });
  editor.stack.sealLast();
}

/**
 * The panel a new character lands in: the one holding the middle of the page,
 * or, when that middle is in a gutter, the nearest one. Every style stands in
 * it (the review: only block-world figures used to, so JJ's legs crossed the
 * border and the phone reader showed the cut).
 * @returns {{ x: number, y: number, w: number, h: number } | null} null when the page has no panels
 */
function standInPanel(editor) {
  const { width, height } = editor.comic.page;
  const frames = effectivePanels(editor.comic, editor.currentPage);
  return nearestFrame(frames, { x: width / 2, y: height / 2 });
}

/**
 * Put the new object on the page: standing where `stand` says (a character in
 * its panel), else centred with a little scatter, so two adds do not land
 * exactly on top of each other — and pulled back inside the page, because a
 * Wide or Square page is shorter than the Tall one this scatter was written
 * for.
 */
function placeOnPage(editor, object, stand = null) {
  const { width, height } = editor.comic.page;
  const keepInside = (value, size, limit) => Math.max(0, Math.min(Math.round(value), Math.max(0, limit - size)));
  object.x = stand ? stand.x : keepInside((width - object.w) / 2 + (Math.random() - 0.5) * 120, object.w, width);
  object.y = stand ? stand.y : keepInside((height - object.h) / 2 + (Math.random() - 0.5) * 120, object.h, height);
  editor.stack.execute(addObject(editor.comic, editor.currentPageId, object));
  editor.select([object.id]);
}

// ---- Popovers ----

let popover = null;
/** The dock section the open picker joined, and the dock that holds it. */
let popoverSection = null;
let popoverDock = null;
function openPopover(title, build, sectionTitle = title) {
  closePopover();
  injectStyle();
  popover = document.createElement('div');
  popover.className = 'characters-pop';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', title);
  const head = document.createElement('div');
  head.className = 'characters-head';
  head.textContent = title;
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '✖';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closePopover);
  head.append(close);
  popover.append(head);
  build(popover);
  document.body.append(popover);
  // The picker joins the shared dock (round 2 follow-up): floating at the left
  // of the window it could still reach a Tall page's dock, and the dock is the
  // one place that knows where there is room. It keeps its class names, cards
  // and "🧍 <name>" names; the dock only moves the element into a section.
  popoverDock = currentDock();
  if (popoverDock) {
    popoverSection = popoverDock.add({ id: 'characters', title: sectionTitle, order: 5, element: popover });
  }
  popover.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePopover(); });
  // A click anywhere else closes it too (after this click has finished).
  setTimeout(() => document.addEventListener('pointerdown', outsideClick, true), 0);
}
function outsideClick(e) {
  if (!popover) return;
  const target = /** @type {Node} */ (e.target);
  if (popover.contains(target)) return;
  // The picker lives in the dock now, so the dock holding it is not "outside":
  // a tap on another section, or on the picker's own heading, must not put it
  // away behind the child's back.
  if (popoverDock && popoverDock.element.contains(target)) return;
  closePopover();
}
function closePopover() {
  document.removeEventListener('pointerdown', outsideClick, true);
  if (popoverSection) popoverSection.remove();
  popoverSection = null;
  popoverDock = null;
  if (popover) popover.remove();
  popover = null;
}
function button(label, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

let styled = false;
function injectStyle() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
.characters-pop { position: fixed; left: 10rem; top: 4.5rem; z-index: 50; background: #fff; border: 3px solid #1d1d1d;
  border-radius: 14px; padding: 0.6rem; display: flex; flex-wrap: wrap; gap: 0.5rem; max-width: 30rem;
  max-height: calc(100vh - 6rem); overflow-y: auto; box-shadow: 0 6px 20px rgba(0,0,0,.25); }
.characters-head { width: 100%; display: flex; justify-content: space-between; align-items: center; font-weight: bold; }
.characters-cards { width: 100%; display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: flex-start; }
.characters-heading { width: 100%; margin: 0.15rem 0 0; font-size: 1rem; font-weight: bold; color: #1d1d1d; }
.characters-card { position: relative; }
.characters-card-pick { width: 6rem; min-height: 6rem; display: flex; flex-direction: column; align-items: center; gap: 0.2rem;
  padding: 0.35rem; border: 3px solid #d8d8d8; border-radius: 12px; background: #fff; color: #1d1d1d; font: inherit; cursor: pointer; }
.characters-card-pick:hover, .characters-card-pick:focus-visible { border-color: #2f6fdf; }
.characters-thumb { width: 64px; height: 64px; display: flex; align-items: center; justify-content: center;
  background: #f4f7ff; border-radius: 8px; overflow: hidden; font-size: 30px; line-height: 1; }
.characters-thumb img { width: 64px; height: 64px; object-fit: contain; display: block; }
.characters-card-name { font-size: 14px; font-weight: bold; max-width: 5.6rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.characters-card-edit { position: absolute; top: -0.5rem; right: -0.5rem; width: 44px; height: 44px; min-width: 44px; min-height: 44px;
  padding: 0; display: flex; align-items: center; justify-content: center; border: 3px solid #1d1d1d; border-radius: 50%;
  background: #ffe082; font-size: 18px; cursor: pointer; }
.characters-grid img { width: 64px; height: 64px; display: block; }
.characters-library-row { display: flex; gap: 0.3rem; }
.characters-tint { width: 44px; height: 44px; min-width: 44px; padding: 0; border: 3px solid #fff; box-shadow: 0 0 0 2px #888; }
/* One "chosen" mark everywhere: the plain yellow a pressed tools button shows
   (app.css --selected). A swatch cannot show the yellow behind its own colour,
   so it takes the same yellow as a ring — the sticker library's colour row uses
   exactly this mark. */
.characters-tint[aria-pressed='true'] { box-shadow: 0 0 0 4px var(--selected); }`;
  document.head.append(s);
}

/**
 * One character's card in the picker: a 64 px thumbnail of the art it is drawn
 * with on the page (filled in after the picker opens, from the cache), the
 * name beneath, and the ✏️ in the corner of a character of this comic. The
 * card's button keeps the entry's accessible name exactly "🧍 <name>", which
 * is what the browser specs click.
 * @param {object} editor
 * @param {object} character
 * @param {boolean} own one of this comic's characters (so it can be changed)
 */
function characterCard(editor, character, own) {
  const card = document.createElement('div');
  card.className = 'characters-card';
  const pick = button('', () => {
    addCharacterToPage(editor, character);
    closePopover();
  });
  pick.className = 'characters-card-pick';
  pick.setAttribute('aria-label', `🧍 ${character.name}`);
  pick.title = `Add ${character.name}`;
  const thumb = document.createElement('span');
  thumb.className = 'characters-thumb';
  const name = document.createElement('span');
  name.className = 'characters-card-name';
  name.textContent = character.name;
  pick.append(thumb, name);
  card.append(pick);
  if (own && character.style !== PICTURE_STYLE) {
    const edit = button('✏️', () => {
      closePopover();
      changeCharacter(editor, character.id).catch((e) => console.error(e));
    });
    edit.className = 'characters-card-edit';
    edit.setAttribute('aria-label', `Change ${character.name}`);
    edit.title = `Change ${character.name}`;
    card.append(edit);
  }
  // Drawn after the picker has opened (a timer, not during the click), so the
  // panel appears at once and the art arrives a frame later.
  setTimeout(() => { fillThumb(editor, character, thumb); }, 0);
  return card;
}

/**
 * Fill one card's 64 px thumbnail: the first pose's picture for a picture
 * character, else the character's own composed art (cached by look).
 */
async function fillThumb(editor, character, box) {
  try {
    let url = null;
    if (character.style === PICTURE_STYLE) {
      const pose = poseFor(character);
      if (pose && editor.assets) url = await editor.assets.url(pose.hash);
    } else {
      url = await characterArtUrl(character);
    }
    if (!url || !box.isConnected) return;
    const img = document.createElement('img');
    img.alt = '';
    img.src = url;
    box.replaceChildren(img);
  } catch (e) {
    console.warn('Could not draw a character thumbnail:', e);
  }
}

registry.register({
  id: 'character',
  label: 'Character',
  icon: '🧍',
  group: 'add',
  order: 40,
  shortcut: 'h',
  oneShot: true,
  activate(editor) {
    openPopover('Add a character', (el) => {
      el.append(button('✨ Make a new one', () => {
        closePopover();
        makeNewCharacter(editor).catch((e) => console.error(e));
      }));
      // The comic's own characters first, then the ready-made ones it does
      // not have yet (the blocky starters, then the block-world six), under
      // one "Ready-made" heading.
      const own = editor.comic.characters;
      const missing = (c) => !own.some((o) => o.id === c.id);
      const ready = [...starterCharacters().filter(missing), ...blockworldPresets().filter(missing)];
      const cards = document.createElement('div');
      cards.className = 'characters-cards';
      for (const character of own) cards.append(characterCard(editor, character, true));
      if (ready.length) {
        const heading = document.createElement('h3');
        heading.className = 'characters-heading';
        heading.textContent = 'Ready-made';
        cards.append(heading);
        for (const character of ready) cards.append(characterCard(editor, character, false));
      }
      el.append(cards);
    }, '🧍 Characters');
  },
});

registry.register({
  id: 'sticker',
  label: 'Sticker',
  icon: '⭐',
  group: 'add',
  order: 50,
  shortcut: 'k',
  oneShot: true,
  async activate(editor) {
    // One sticker library for both rail tiles: ⭐ lands on the art style's own
    // stickers, 🧊 (src/packages/stickers) lands on the block pack. Imported
    // here, not at the top of the file, because the library imports this
    // module's colours and a top-level import both ways would be a cycle.
    const { openLibrary } = await import('../stickers/index.js');
    openLibrary(editor, 'style');
  },
});

/** While one character is selected, offer its expressions. */
/** Colours a recolourable sticker can take; the sticker library reuses them. */
export const TINTS = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#2f6fdf', '#8e24aa', '#ff69b4', '#212121'];

/**
 * While one character is selected, offer its expressions and "Change look";
 * while one recolourable sticker is selected, offer colours (plan B3).
 */
export function setup(editor) {
  let bar = null;
  /** The dock section the bar joined (when there is a dock) and its title. */
  let barSection = null;
  let barDock = null;
  let barTitle = '';
  let token = 0;
  const removeBar = () => {
    if (barSection) barSection.remove();
    barSection = null;
    barDock = null;
    barTitle = '';
    if (bar) bar.remove();
    bar = null;
  };
  /**
   * The icon each bar's dock heading carries. Colours are a paint job, not a
   * person: a 🧍 over "Sticker colour" reads as another character tool.
   */
  const BAR_ICONS = { 'Sticker colour': '🎨' };
  const openBar = (label) => {
    if (!bar) {
      injectStyle();
      bar = document.createElement('div');
      bar.className = 'characters-pop';
      barDock = currentDock();
      if (!barDock) {
        // Without a dock, bottom right, beside the page rather than over the comic.
        Object.assign(bar.style, { top: 'auto', left: 'auto', right: '1rem', bottom: '8.5rem', maxWidth: '15rem' });
      }
      document.body.append(bar);
    }
    bar.setAttribute('aria-label', label);
    bar.textContent = '';
    // The bar follows the selection: the dock gives it a section like the
    // bubble, caption and sound panels, so it sits beside the page instead of
    // over the dock's right edge. The heading says what the buttons change.
    if (barDock && label !== barTitle) {
      barTitle = label;
      barSection = barDock.add({ id: 'character', title: `${BAR_ICONS[label] || '🧍'} ${label}`, order: 26, element: bar });
    }
    return bar;
  };
  const change = (object, patch, label) => {
    editor.stack.sealLast();
    editor.stack.execute(updateObject(editor.comic, editor.currentPageId, object.id, patch, label));
    editor.stack.sealLast();
  };

  const showCharacter = (object) => {
    const el = openBar('Expression');
    for (const e of EXPRESSIONS) {
      const b = button(EXPRESSION_LABELS[e], () => change(object, { expression: e }, 'expression'));
      b.setAttribute('aria-pressed', String(object.expression === e));
      el.append(b);
    }
    el.append(button('✏️ Change look', () => {
      changeCharacter(editor, object.characterId).catch((err) => console.error(err));
    }));
  };

  const showSticker = async (object, mine) => {
    let item;
    try {
      ({ item } = await findItem(object.assetRef));
    } catch {
      item = null;
    }
    if (mine !== token) return; // the selection changed meanwhile
    if (!item || !item.recolourable) { removeBar(); return; }
    const el = openBar('Sticker colour');
    // "Original" is the sticker's own colour, the one the pack gives it: a new
    // placement is stored with that tint, so Original must put it back rather
    // than clear the tint. Art with no colour of its own keeps drawing the way
    // it always has (tint null).
    const own = itemColour(item);
    // An old sticker has no tint at all and draws in its own colour already:
    // pressing Original must not write one on, or the press would recolour the
    // sticker and leave an undo step that changed nothing.
    const original = button('↩️ Original', () => {
      if (object.tint == null) return;
      change(object, { tint: own }, 'colour');
    });
    original.setAttribute('aria-pressed', String(!object.tint || object.tint === own));
    el.append(original);
    for (const colour of TINTS) {
      const b = button('', () => change(object, { tint: colour }, 'colour'));
      b.className = 'characters-tint';
      b.style.background = colour;
      b.setAttribute('aria-label', `Colour ${colour}`);
      b.setAttribute('aria-pressed', String(object.tint === colour));
      el.append(b);
    }
  };

  const refresh = () => {
    const mine = ++token;
    const ids = editor.selection;
    const object = ids.length === 1 ? editor.currentPage.objects.find((o) => o.id === ids[0]) : null;
    // Picture characters have their own pose bar (package mychars); the pack
    // expressions and the part builder do not apply to them.
    const isPicture = object && object.type === 'character'
      && editor.comic.characters.some((c) => c.id === object.characterId && c.style === 'picture');
    if (isPicture) removeBar();
    else if (object && object.type === 'character') showCharacter(object);
    else if (object && object.type === 'sticker') showSticker(object, mine).catch((e) => console.error(e));
    else removeBar();
  };
  const offs = [editor.on('selection', refresh), editor.on('change', refresh), editor.on('page', refresh)];
  return () => {
    for (const off of offs) if (typeof off === 'function') off();
    removeBar();
  };
}