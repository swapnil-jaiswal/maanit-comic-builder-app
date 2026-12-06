/**
 * Object renderers: how each object type is drawn.
 *
 * The canvas core (M1, lead) owns the single live Fabric canvas. A package
 * that adds an object type registers a renderer here instead of editing the
 * canvas code. Export (A5, D1, D2) uses the same renderers on an off-screen
 * canvas, so a page looks the same on screen and in a PNG or PDF.
 *
 * Coordinates are page units (docs/FORMAT.md); the canvas core scales them.
 * A renderer draws the object at its full size, w x h, with its top-left
 * corner at (0, 0). The canvas core then sets position, rotation and flips
 * itself, and turns the user's moves and resizes into { x, y, w, h, rotation }.
 * After a resize the object is redrawn at the new size (scale back to 1), so
 * text never stretches.
 *
 * @typedef {object} RenderContext
 * @property {object} fabric                         The Fabric.js module.
 * @property {import('./assets.js').AssetStore} assets
 * @property {(ref: string) => string} packUrl       "<pack>/<item>" to the pack folder URL.
 * @property {(ref: string) => string} fontFamily    Font reference to a CSS font-family.
 * @property {(children: object[], w: number, h: number, options?: object) => object} fixedGroup
 *   A Group exactly w x h with children placed by top-left coordinates in it,
 *   even when some stick out (src/canvas/fixedGroup.js). Use it for every
 *   renderer that returns a group.
 * @property {object} comic
 *
 * @typedef {object} ObjectRenderer
 * @property {string} type    One of OBJECT_TYPES in src/format/comic.js.
 * @property {(object: object, ctx: RenderContext) => Promise<object> | object} create
 *   Make the Fabric object for a model object.
 * @property {(view: object, object: object, ctx: RenderContext) => (void | 'rebuild')} [update]
 *   Optional. Bring an existing Fabric object in line with the model after a
 *   change and return nothing, or return 'rebuild' (or leave update out) to
 *   have the core call create() again and swap the new object in.
 * @property {(view: object, object: object) => object} [toPatch]
 *   Optional. Extra model fields to save after the user changes the Fabric
 *   object (for example a bubble's tail). Geometry is handled by the core.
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
    if (typeof renderer.create !== 'function') throw new Error(`The "${renderer.type}" renderer needs create().`);
    if (renderer.update !== undefined && typeof renderer.update !== 'function') {
      throw new Error(`The "${renderer.type}" renderer's update must be a function.`);
    }
    this.renderers.set(renderer.type, Object.freeze({ ...renderer }));
  }

  /** @param {string} type @returns {ObjectRenderer | null} */
  get(type) {
    return this.renderers.get(type) || null;
  }
}

/**
 * Page layers draw page-level parts that are not objects: panel frames, the
 * title bar, the narration box and dialogue lines. They sit under every
 * object, are not selectable, and are drawn in `order` (low first).
 *
 * @typedef {object} PageLayer
 * @property {string} id
 * @property {number} order
 * @property {(page: object, ctx: RenderContext) => object[]} build  Fabric objects to draw.
 */
export class PageLayerRegistry {
  constructor() {
    /** @type {Map<string, PageLayer>} */
    this.layers = new Map();
  }

  /** @param {PageLayer} layer */
  register(layer) {
    if (!layer || typeof layer.id !== 'string' || typeof layer.build !== 'function') {
      throw new Error('A page layer needs an id and build().');
    }
    if (this.layers.has(layer.id)) throw new Error(`Page layer "${layer.id}" is already registered.`);
    if (!Number.isFinite(layer.order)) throw new Error(`Page layer "${layer.id}" needs a number order.`);
    this.layers.set(layer.id, Object.freeze({ ...layer }));
  }

  /** @returns {PageLayer[]} */
  list() {
    return [...this.layers.values()].sort((a, b) => a.order - b.order);
  }
}

/** The single renderer registry the canvas core, export and packages share. */
export const renderers = new RendererRegistry();

/** The single page layer registry. */
export const pageLayers = new PageLayerRegistry();
