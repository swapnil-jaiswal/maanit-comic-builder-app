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
 * pixels on its longest side, and the cache holds at most one picture per book,
 * actor and pose (`scopedSpriteName` of `actorSprite`): warming a book twice
 * draws nothing twice, and two books with an actor of the same id keep their own
 * pictures.
 */
import * as fabricModule from 'fabric';
import { actorSprite, toPlaybook } from '../../format/flipbook.js';
import { buildObject, renderContext } from '../../canvas/page.js';
import { posterSize } from './draw.js';

/** The longest side of a sprite, in pixels (plan P4: at most 256). */
export const SPRITE_MAX_SIDE = 256;

/**
 * The extra name an actor's drawn art carries: a sticker's two turns (format
 * v6) and a character's turn, tip and mirrors (format v7), and, for the
 * child's own picture sticker (`{ type: 'sticker', assetHash }`), the hash of
 * the picture it shows. Art turned or mirrored on the page draws different
 * pixels for the same pose, so a picture drawn before the turn must not be
 * handed out after it; and two pictures whose boxes and turns match must never
 * share one drawn picture. A pack sticker's flat art adds nothing, and so does
 * a sticker or a character that never turned or mirrored, so their names are
 * what they were. A character's own prefix (`@c`) keeps its keys apart from a
 * sticker's, so a book holding both never confuses the two.
 * @param {object} obj the actor's comic object
 * @returns {string}
 */
export function artTurnKey(obj) {
  if (!obj) return '';
  if (obj.type === 'character') {
    // A character's turn is its own (format v7): the same two fields a sticker
    // has, drawn by the character package, plus its two mirrors.
    const turn = Math.round(Number(obj.turnY) || 0);
    const tip = Math.round(Number(obj.tipX) || 0);
    const turned = turn || tip ? `@c${turn}x${tip}` : '';
    const mirrored = obj.flipX === true || obj.flipY === true
      ? `@f${obj.flipX === true ? 1 : 0}${obj.flipY === true ? 1 : 0}`
      : '';
    return `${turned}${mirrored}`;
  }
  if (obj.type !== 'sticker') return '';
  const turn = Math.round(Number(obj.turnY) || 0);
  const tip = Math.round(Number(obj.tipX) || 0);
  const turned = turn || tip ? `@t${turn}x${tip}` : '';
  // A sticker's own mirrors are drawn into the sprite (the actor bar copies
  // them off the page sticker), so a mirrored sticker's pixels differ from the
  // same sticker unmirrored. A lone flip and both flips are told apart too.
  const flip = obj.flipX === true || obj.flipY === true
    ? `@f${obj.flipX === true ? 1 : 0}${obj.flipY === true ? 1 : 0}`
    : '';
  const hash = typeof obj.assetHash === 'string' && obj.assetHash ? `#${obj.assetHash}` : '';
  return `${turned}${flip}${hash}`;
}

/**
 * The name one book's picture has in the cache: the flipbook object's own id,
 * then the name actorSprite() gives the pose (`obj_1f2a~actor_9c:happy`).
 *
 * An actor id is unique only inside its own flipbook, so two books can both hold
 * an actor called "same" — one cache, and the published picture table, must not
 * confuse the two. The same rule names the pictures inside a publication (see
 * publish/flipData.js), so a picture is one name everywhere.
 * @param {string} scope the flipbook object's id ('' when the book is unknown)
 * @param {string} name the name actorSprite() makes
 * @returns {string}
 */
export function scopedSpriteName(scope, name) {
  return scope ? `${scope}~${name}` : name;
}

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
  /** Sprite name (`<bookId>~<actorId>:<pose>`) to its canvas: one per picture. */
  const cache = new Map();
  /** That same name to the plain name actorSprite() gave it, for keys(). */
  const named = new Map();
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
    if (disposed) return null; // the studio closed: never make a sheet after that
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
    // A sticker's or a character's own mirrors are the exception: an actor
    // keeps them, and the painter's key.flipX is the animation's, so the
    // object's flip has to be drawn into the picture or a mirrored sticker or
    // character comes out unmirrored. A character's turn (turnY, tipX, format
    // v7) travels with the copy too, and the character renderer applies it from
    // the flat art, so the sprite is exactly what the page shows.
    const keepsOwnMirrors = obj.type === 'sticker' || obj.type === 'character';
    const copy = {
      ...JSON.parse(JSON.stringify(obj)),
      x: 0,
      y: 0,
      rotation: 0,
      flipX: keepsOwnMirrors && obj.flipX === true,
      flipY: keepsOwnMirrors && obj.flipY === true,
      w: size.width,
      h: size.height,
    };
    if (copy.type === 'character') copy.expression = expression || copy.expression || 'happy';
    const ctx = context();
    if (!ctx) return null;

    const view = await buildObject(copy, ctx);
    // The studio can close while the art is still being made: the picture that
    // comes back then has no owner, and a sheet made now would never be freed.
    if (disposed) return null;
    const canvas = board(size.width, size.height);
    if (!canvas) return null;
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

  /** Every flipbook object of the open comic, in page then drawing order. */
  function flipbookObjects() {
    const out = [];
    const comic = editor && editor.comic;
    const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
    for (const page of pages) {
      const objects = page && Array.isArray(page.objects) ? page.objects : [];
      for (const object of objects) {
        if (object && object.type === 'flipbook' && Array.isArray(object.actors)) out.push(object);
      }
    }
    return out;
  }

  /** The id that belongs to one flipbook object, or '' when it has none. */
  function scopeOf(object) {
    return object && typeof object.id === 'string' ? object.id : '';
  }

  /**
   * What a playbook holds, as one string, so the book a painter holds can be
   * recognised as the playbook of one flipbook object of the comic. Two books
   * that differ only in the picture of an actor with the same id read the same
   * here: a playbook carries where an actor stands, never its art.
   * @param {object} book a playbook
   * @returns {string}
   */
  function signature(book) {
    const frames = Array.isArray(book && book.frames) ? book.frames : [];
    const actors = Array.isArray(book && book.actors) ? book.actors : [];
    return JSON.stringify([
      book && book.fps,
      book && book.loop === true,
      book && book.pingpong === true,
      frames.map((frame) => [frame && frame.hold, (frame && frame.strokes) || []]),
      actors.map((actor) => [
        actor && actor.w,
        actor && actor.h,
        actor && actor.ease,
        actor && actor.squash === true,
        actor && actor.sound,
        (Array.isArray(actor && actor.keys) ? actor.keys : []).map((key) => [
          key && key.f,
          key && key.x,
          key && key.y,
          key && key.scale,
          key && key.rot,
          key && key.flipX === true,
          key && key.hide === true,
          key && key.sprite,
        ]),
      ]),
    ]);
  }

  /** The playbook a flipbook object makes, kept once per object and read back. */
  const playbookOf = new WeakMap();
  /** The flipbook object a book came from, kept once per book (null if none). */
  const sourceOf = new WeakMap();

  /** The id a playbook carries in `objectId`, or '' when it carries none. */
  function bookScope(book) {
    return book && typeof book.objectId === 'string' ? book.objectId : '';
  }

  /**
   * The flipbook object a playbook was made from, or null when the comic no
   * longer holds it.
   *
   * A playbook from toPlaybook() names its flipbook object (`objectId`), and
   * that is the only way to tell two books apart that are identical apart from
   * the art of an actor with the same id, so the id decides when it is there.
   * A hand-made book, or one from somewhere else, has no id: it is found by
   * what it holds, as before.
   * @param {object} book a playbook
   * @returns {object | null}
   */
  function sourceBook(book) {
    if (!book || typeof book !== 'object') return null;
    if (sourceOf.has(book)) return sourceOf.get(book);
    let found = null;
    const wanted = bookScope(book);
    if (wanted) {
      // Only that object can be this book. Never fall back to the projection
      // here: a twin with the same geometry would be the wrong book's art.
      for (const object of flipbookObjects()) {
        if (scopeOf(object) === wanted) {
          found = object;
          break;
        }
      }
    } else {
      const want = signature(book);
      for (const object of flipbookObjects()) {
        let candidate = playbookOf.get(object);
        if (!candidate) {
          try {
            candidate = toPlaybook(object);
          } catch {
            // A broken object draws nothing; the next book may still be the one.
            candidate = null;
          }
          if (candidate) playbookOf.set(object, candidate);
        }
        if (candidate && signature(candidate) === want) {
          found = object;
          break;
        }
      }
    }
    sourceOf.set(book, found);
    return found;
  }

  /** The comic's actors by id, for a book the comic no longer holds. */
  function modelActors() {
    const map = new Map();
    for (const object of flipbookObjects()) {
      for (const actor of object.actors) {
        if (actor && typeof actor.id === 'string' && !map.has(actor.id)) map.set(actor.id, actor);
      }
    }
    return map;
  }

  /** The actor this book draws for one wanted picture, or null. */
  function actorFor(book, want) {
    const source = sourceBook(book);
    if (source) {
      for (const actor of source.actors) {
        if (actor && actor.id === want.actorId) return actor;
      }
      return null; // the actor went away while warming
    }
    // A book this comic no longer holds (or a hand-made one): the old search.
    return modelActors().get(want.actorId) || null;
  }

  /** The book's own part of a picture name, so two books never share one. */
  function scopeOfBook(book) {
    // The name the book carries, which is the id the publisher writes in front
    // of every picture (flipData.bookSpriteName). A book that names no object
    // is scoped by the one it was found to be, and '' if it is not one.
    return bookScope(book) || scopeOf(sourceBook(book));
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

  /** A wanted picture's name in the cache, turned art and all. */
  function cacheName(scope, want, actor) {
    return `${scopedSpriteName(scope, want.key)}${artTurnKey(actor && actor.obj)}`;
  }

  async function drawWanted(book) {
    if (disposed) return;
    const scope = scopeOfBook(book);
    for (const want of wants(book)) {
      if (disposed) return; // the studio closed: draw nothing more
      const actor = actorFor(book, want);
      const name = cacheName(scope, want, actor);
      if (cache.has(name)) continue; // already drawn: nothing twice
      if (!actor) continue; // the actor went away while warming
      try {
        const canvas = await rasterise(actor, want.expression);
        if (disposed) return; // closed while this pose was being drawn
        if (!canvas) continue;
        cache.set(name, canvas);
        named.set(name, want.key);
      } catch (e) {
        // One actor that will not draw must not stop the cartoon playing.
        console.error(`Could not draw the actor "${want.key}":`, e);
      }
    }
  }

  /** The book that holds this actor, for get(); '' when the comic has moved on. */
  function scopeOfActor(actor) {
    if (!actor) return '';
    for (const object of flipbookObjects()) {
      for (const held of object.actors) {
        if (held === actor) return scopeOf(object);
        if (held && typeof held.id === 'string' && held.id === actor.id && held.obj === actor.obj) {
          return scopeOf(object);
        }
      }
    }
    return '';
  }

  return {
    /** The picture for one actor and pose, or null until it has been drawn. */
    get(actor, expression) {
      if (disposed) return null;
      const name = actorSprite(actor, expression);
      const scope = scopeOfActor(actor);
      return cache.get(`${scopedSpriteName(scope, name)}${artTurnKey(actor && actor.obj)}`) || null;
    },

    /** What draw.js's paintAt wants for `sprites`: a name to a picture. */
    lookup(book) {
      const scope = scopeOfBook(book);
      const names = new Set(wants(book).map((want) => want.key));
      // The same wanted picture drawn with a different turn is a different
      // cache name, so the turned art is found by the actor it belongs to.
      const cacheNames = new Map();
      for (const want of wants(book)) {
        const actor = actorFor(book, want);
        if (!cacheNames.has(want.key)) cacheNames.set(want.key, cacheName(scope, want, actor));
      }
      return (spriteKey) => {
        if (disposed || !names.has(spriteKey)) return null;
        return cache.get(cacheNames.get(spriteKey)) || null;
      };
    },

    /** Draw every pose this book needs; safe to call again (missing ones only). */
    warm(book) {
      queue = queue.then(() => drawWanted(book));
      return queue;
    },

    /** The sprite names drawn so far, for the tests and for a progress count. */
    keys() {
      return [...named.values()];
    },

    /** Drop every picture, and the throwaway canvas with them. */
    dispose() {
      disposed = true;
      cache.clear();
      named.clear();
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