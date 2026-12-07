/**
 * One picture per actor and pose, so a flipbook can move a character, sticker
 * or sound word the way it moves a drawing.
 *
 * A flipbook frame holds only strokes. An actor is a real comic object (format
 * v5, `flipbook.actors`): it is rasterised ONCE here, with the same renderers a
 * page uses, and from then on the app draws it with a plain `drawImage`. That
 * keeps the art exactly what the page shows, keeps play cheap on the old
 * laptop, and never stores a picture in the comic.
 *
 * The rasterising canvas is one throwaway Fabric StaticCanvas, reused for every
 * sprite and disposed with the sprites, so the app still has a single live
 * Fabric canvas (src/canvas/view.js owns that one). A sprite is at most 256
 * pixels on its longest side, and the cache holds at most one picture per
 * actor and pose (`actorSprite`): warming a book twice draws nothing twice.
 */
import * as fabricModule from 'fabric';
import { actorSprite } from '../../format/flipbook.js';
import { buildObject, renderContext } from '../../canvas/page.js';
import { posterSize } from './draw.js';

/** The longest side of a sprite, in pixels (plan P4: at most 256). */
export const SPRITE_MAX_SIDE = 256;

/**
 * The sprites one flipbook needs.
 *
 * @param {{
 *   editor?: object,
 *   maxSide?: number,
 *   fabric?: object,
 * }} [options]
 *   `editor` gives the comic (its characters and stickers) and the picture
 *   store; `maxSide` is the longest side of a sprite; `fabric` is the Fabric
 *   module, and a test passes a stand-in (the app never does).
 * @returns {{
 *   get: (actor: object, expression?: string) => HTMLCanvasElement | null,
 *   lookup: (book: object) => (spriteKey: string) => HTMLCanvasElement | null,
 *   warm: (book: object) => Promise<void>,
 *   keys: () => string[],
 *   dispose: () => void,
 * }}
 */
export function createSprites({ editor, maxSide = SPRITE_MAX_SIDE, fabric = fabricModule } = {}) {
  /** Sprite name (`<actorId>:<pose>`) to its canvas. One entry per actor + pose. */
  const cache = new Map();
  /** The throwaway Fabric StaticCanvas, made on the first sprite and reused. */
  let sheet = null;
  /** Warming is one job at a time, so two callers cannot draw the same pose twice. */
  let queue = Promise.resolve();
  let disposed = false;

  /** The render context for the page renderers, or null with no comic. */
  function context() {
    const comic = editor && editor.comic ? editor.comic : null;
    if (!comic) return null;
    try {
      return renderContext(comic, (editor && editor.assets) || null);
    } catch (e) {
      console.error('Could not set up the flipbook sprites:', e);
      return null;
    }
  }

  /** The throwaway canvas, made once and kept until dispose(). */
  function board(width, height) {
    if (sheet) {
      sheet.setDimensions({ width, height });
      sheet.clear();
      return sheet;
    }
    const el = document.createElement('canvas');
    sheet = new fabric.StaticCanvas(el, {
      width,
      height,
      enableRetinaScaling: false,
      renderOnAddRemove: false,
      selection: false,
    });
    return sheet;
  }

  /** How big this actor's sprite is, in pixels: its own shape, at most maxSide. */
  function sizeFor(obj) {
    return posterSize(Math.max(1, Number(obj.w) || 1), Math.max(1, Number(obj.h) || 1), maxSide);
  }

  /**
   * Draw one pose on the throwaway canvas and keep a plain copy of its pixels.
   * @param {object} actor a model actor (`{ id, obj, keys }`)
   * @param {string | undefined} expression the pose to draw, for a character
   * @returns {Promise<HTMLCanvasElement | null>}
   */
  async function rasterise(actor, expression) {
    const obj = actor && actor.obj;
    if (!obj) return null;
    const size = sizeFor(obj);
    // A copy: the comic's own object must never be touched (its x, y and flips
    // are ignored by the format; here they would move the picture off-screen).
    const copy = {
      ...JSON.parse(JSON.stringify(obj)),
      x: 0,
      y: 0,
      rotation: 0,
      flipX: false,
      flipY: false,
      w: size.width,
      h: size.height,
    };
    if (copy.type === 'character') copy.expression = expression || copy.expression || 'happy';
    const ctx = context();
    if (!ctx) return null;

    const view = await buildObject(copy, ctx);
    const canvas = board(size.width, size.height);
    canvas.add(view);
    canvas.renderAll();
    const out = document.createElement('canvas');
    out.width = size.width;
    out.height = size.height;
    const c2d = out.getContext('2d');
    const source = canvas.lowerCanvasEl;
    if (!c2d || !source) throw new Error('This browser cannot make pictures.');
    c2d.drawImage(source, 0, 0);
    canvas.remove(view);
    return out;
  }

  /** Every model actor of the open comic, by id (an actor id never repeats). */
  function modelActors() {
    const map = new Map();
    const comic = editor && editor.comic;
    const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
    for (const page of pages) {
      const objects = page && Array.isArray(page.objects) ? page.objects : [];
      for (const object of objects) {
        if (!object || object.type !== 'flipbook' || !Array.isArray(object.actors)) continue;
        for (const actor of object.actors) {
          if (actor && typeof actor.id === 'string' && !map.has(actor.id)) map.set(actor.id, actor);
        }
      }
    }
    return map;
  }

  /**
   * The sprite names a book needs, once each, in the order they are first used.
   * A playbook names them in its keys; a flipbook object's keys say which pose
   * the actor has from there on.
   * @param {object} book a playbook (toPlaybook) or a flipbook object
   * @returns {{ key: string, actorId: string, expression: string }[]}
   */
  function wants(book) {
    const out = [];
    const seen = new Set();
    const actors = book && Array.isArray(book.actors) ? book.actors : [];
    for (const actor of actors) {
      if (!actor || !Array.isArray(actor.keys)) continue;
      for (const key of actor.keys) {
        if (!key) continue;
        let name;
        if (typeof key.sprite === 'string') name = key.sprite;
        else if (actor.obj) name = actorSprite(actor, key.expression);
        else continue;
        if (seen.has(name)) continue;
        seen.add(name);
        const cut = name.indexOf(':');
        const actorId = actor.id || (cut > 0 ? name.slice(0, cut) : '');
        // For a playbook the pose comes back out of the name: '<actorId>:<pose>'.
        const expression = actor.obj ? key.expression : cut > 0 ? name.slice(cut + 1) : '';
        out.push({ key: name, actorId, expression });
      }
    }
    return out;
  }

  async function drawWanted(book) {
    if (disposed) return;
    const actors = modelActors();
    for (const want of wants(book)) {
      if (cache.has(want.key)) continue; // already drawn: nothing twice
      const actor = actors.get(want.actorId);
      if (!actor) continue; // the actor went away while warming
      try {
        const canvas = await rasterise(actor, want.expression);
        if (canvas && !disposed) cache.set(want.key, canvas);
      } catch (e) {
        // One actor that will not draw must not stop the cartoon playing.
        console.error(`Could not draw the actor "${want.key}":`, e);
      }
    }
  }

  return {
    /** The picture for one actor and pose, or null until it has been drawn. */
    get(actor, expression) {
      if (disposed) return null;
      return cache.get(actorSprite(actor, expression)) || null;
    },

    /** What draw.js's paintAt wants for `sprites`: a name to a picture. */
    lookup(book) {
      const names = new Set(wants(book).map((want) => want.key));
      return (spriteKey) => (disposed || !names.has(spriteKey) ? null : cache.get(spriteKey) || null);
    },

    /** Draw every pose this book needs; safe to call again (missing ones only). */
    warm(book) {
      queue = queue.then(() => drawWanted(book));
      return queue;
    },

    /** The sprite names drawn so far, for the tests and for a progress count. */
    keys() {
      return [...cache.keys()];
    },

    /** Drop every picture, and the throwaway canvas with them. */
    dispose() {
      disposed = true;
      cache.clear();
      if (sheet) {
        try {
          const done = sheet.dispose();
          if (done && typeof done.catch === 'function') done.catch(() => false);
        } catch (e) {
          console.error('Could not free the flipbook sprites:', e);
        }
        sheet = null;
      }
    },
  };
}
