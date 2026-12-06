/**
 * How a flipbook looks when it is not moving: a still picture of frame 1.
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
 */
import * as fabricModule from 'fabric';
import { FLIP_SIZES } from '../../format/flipbook.js';
import { drawFrame, fitStage, posterSize } from './draw.js';

/** @type {import('../../core/renderers.js').ObjectRenderer} */
export const flipbookRenderer = {
  type: 'flipbook',

  /**
   * @param {object} object a flipbook object from the comic
   * @param {import('../../core/renderers.js').RenderContext} ctx
   * @returns {object} a Fabric group exactly object.w x object.h
   */
  create(object, ctx) {
    const fabric = (ctx && ctx.fabric) || fabricModule;
    const w = Math.max(1, Math.round(object.w));
    const h = Math.max(1, Math.round(object.h));
    const size = posterSize(w, h, FLIP_SIZES.posterMaxSide);
    const frames = object && Array.isArray(object.frames) ? object.frames : [];
    const frame = frames[0] || null;

    let element = null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const c2d = canvas.getContext('2d');
      if (c2d) {
        drawFrame(c2d, frame, fitStage(size.width, size.height));
        element = canvas;
      }
    } catch (e) {
      console.error('Could not draw the flipbook picture:', e);
      element = null;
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
