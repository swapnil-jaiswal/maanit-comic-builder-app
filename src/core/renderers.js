/**
 * Object renderers: how each object type is drawn.
 *
 * The canvas core (M1, lead) owns the single live Fabric canvas. A package
 * that adds an object type registers a renderer here instead of editing the
 * canvas code. Export (A5, D1, D2) uses the same renderers on an off-screen
 * canvas, so a page looks the same on screen and in a PNG or PDF.
 *
 * Coordinates are page units (docs/FORMAT.md); the canvas core scales them.
 *
 * @typedef {object} RenderContext
 * @property {object} fabric                         The Fabric.js module.
 * @property {import('./assets.js').AssetStore} assets
 * @property {(ref: string) => string} packUrl       "<pack>/<item>" to a URL.
 * @property {object} comic
 *
 * @typedef {object} ObjectRenderer
 * @property {string} type    One of OBJECT_TYPES in src/format/comic.js.
 * @property {(object: object, ctx: RenderContext) => Promise<object> | object} create
 *   Make the Fabric object for a model object.
 * @property {(view: object, object: object, ctx: RenderContext) => void} update
 *   Bring an existing Fabric object in line with the model after a change.
 * @property {(view: object, object: object) => object} [toPatch]
 *   After the user moves or resizes the Fabric object, return the model
 *   patch for updateObject (for example { x, y, w, h, rotation }).
 */

import { OBJECT_TYPES } from '../format/comic.js';

export class RendererRegistry {
  constructor() {
    /** @type {Map<string, ObjectRenderer>} */
    this.renderers = new Map();
  }

  /** @param {ObjectRenderer} renderer */
  register(renderer) {
    if (!renderer || !OBJECT_TYPES.includes(renderer.type)) {
      throw new Error('A renderer needs a known object type.');
    }
    if (this.renderers.has(renderer.type)) throw new Error(`A renderer for "${renderer.type}" is already registered.`);
    if (typeof renderer.create !== 'function' || typeof renderer.update !== 'function') {
      throw new Error(`The "${renderer.type}" renderer needs create() and update().`);
    }
    this.renderers.set(renderer.type, Object.freeze({ ...renderer }));
  }

  /** @param {string} type @returns {ObjectRenderer | null} */
  get(type) {
    return this.renderers.get(type) || null;
  }
}

/** The single renderer registry the canvas core, export and packages share. */
export const renderers = new RendererRegistry();
