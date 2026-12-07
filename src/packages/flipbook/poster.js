/**
 * How a flipbook looks when it is not moving: a still picture of the cartoon
 * at its first moment, actors included (format v5).
 *
 * PNG, PDF, print, page thumbnails, the published comic and the page in the
 * editor all use this renderer, so they agree with each other. It is a normal
 * object renderer (`{ type, create }`) registered by the flipbook package's
 * index.js; it is NOT registered here.
 *
 * The renderer has no side effects: no timers, no audio, and no ▶ mark (the
 * mark is editor interface only and is never part of exported art). The stage
 * is drawn on a canvas with see-through bars, so a box that is not 4:3 shows
 * the paper through the bars exactly like the studio does.
 *
 * The still picture is painted by the one painter, draw.js's paintAt, at film
 * time 0, so a character actor stands where Play would have it on the first
 * frame. Its sprites are made for this picture alone and freed again straight
 * after, so a page with a flipbook never keeps a second canvas alive.
 */
import * as fabricModule from 'fabric';
import { FLIP_SIZES, toPlaybook } from '../../format/flipbook.js';
import * as draw from './draw.js';
import { createSprites } from './sprites.js';

/**
 * draw.js's one painter (added by P2 of the flipbook plan). Named here rather
 * than imported directly so this file also builds and runs while P2 is still
 * landing, when a still picture is drawn from the frame alone.
 */
const PAINT = 'paintAt';

/** @type {import('../../core/renderers.js').ObjectRenderer} */
export const flipbookRenderer = {
  type: 'flipbook',

  /**
   * @param {object} object a flipbook object from the comic
   * @param {import('../../core/renderers.js').RenderContext} ctx
   * @returns {Promise<object>} a Fabric group exactly object.w x object.h
   */
  async create(object, ctx) {
    const fabric = (ctx && ctx.fabric) || fabricModule;
    const w = Math.max(1, Math.round(object.w));
    const h = Math.max(1, Math.round(object.h));
    const size = draw.posterSize(w, h, FLIP_SIZES.posterMaxSide);
    const frames = object && Array.isArray(object.frames) ? object.frames : [];
    const frame = frames[0] || null;
    const book = toPlaybook(object);
    // P2 adds paintAt to draw.js; until it lands the still picture is frame 1
    // alone, which is exactly what this renderer drew before actors existed.
    // (Looked up by name so a build made before P2 lands does not warn.)
    const paint = typeof draw[PAINT] === 'function' ? draw[PAINT] : null;

    let element = null;
    let sprites = null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const c2d = canvas.getContext('2d');
      if (c2d) {
        const fit = draw.fitStage(size.width, size.height);
        if (paint && book.actors.length > 0) {
          sprites = createSprites({
            editor: { comic: ctx && ctx.comic, assets: ctx && ctx.assets },
            fabric,
          });
          await sprites.warm(book);
          paint(c2d, book, 0, fit, { sprites: sprites.lookup(book) });
        } else if (paint) {
          paint(c2d, book, 0, fit);
        } else {
          draw.drawFrame(c2d, frame, fit);
        }
        element = canvas;
      }
    } catch (e) {
      console.error('Could not draw the flipbook picture:', e);
      element = null;
    } finally {
      if (sprites) sprites.dispose();
    }

    if (!element) {
      // No canvas to draw on (a broken canvas): an empty box the size of the
      // object is still better than nothing, and keeps the box's place.
      const blank = new fabric.Rect({ left: 0, top: 0, width: w, height: h, fill: 'rgba(0,0,0,0)' });
      return ctx.fixedGroup([blank], w, h);
    }

    // Fabric's width and height on an image crop its pixels, not scale them,
    // so the picture keeps its own pixel size and is scaled to the box inside
    // a fixed group (docs/FORMAT.md 2a).
    const image = new fabric.FabricImage(element, { left: 0, top: 0, objectCaching: false });
    image.set({
      width: size.width,
      height: size.height,
      cropX: 0,
      cropY: 0,
      scaleX: w / size.width,
      scaleY: h / size.height,
    });
    return ctx.fixedGroup([image], w, h);
  },
};
