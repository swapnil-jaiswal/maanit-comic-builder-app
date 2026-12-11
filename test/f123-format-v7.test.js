/** A1: format 7 (character turns + motion fields). Failing first. */
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION, CAPTION_BOXES, NO_BOX, FANCY_LOOK_IDS, FANCY_COLOUR_IDS, FANCY_CURVES, validateFancy, createComic, createObject, createPage, migrateComic, validateComic } from '../src/format/comic.js';
import { CHARACTER_TURN_LIMIT, turnLimitFor, validateMotion, validatePageReveal } from '../src/format/motion.js';

function comicWith(objects, pageProps = {}) {
  const comic = createComic('F123');
  comic.characters.push({ id: 'ch1', name: 'Hero', style: 'blocky', parts: {}, colors: {} });
  const page = Object.assign(createPage('story', '2'), pageProps);
  page.objects.push(...objects);
  comic.pages.push(page);
  return comic;
}
const errs = (objects, pageProps) => JSON.stringify(validateComic(comicWith(objects, pageProps)).errors);
const ch = (p = {}) => createObject('character', { characterId: 'ch1', expression: 'happy', x: 10, y: 10, w: 100, h: 200, ...p });

describe('format 7', () => {
  it('is version 7 and migrates a v6 comic in place without touching objects', () => {
    expect(FORMAT_VERSION).toBe(7);
    const doc = comicWith([ch()]); doc.version = 6;
    const before = JSON.stringify(doc.pages);
    expect(migrateComic(doc).version).toBe(7);
    expect(JSON.stringify(doc.pages)).toBe(before);
  });
  it('a new comic and a new object carry none of the new fields', () => {
    const s = JSON.stringify(createComic('x')) + JSON.stringify(ch());
    for (const k of ['move', 'moveSpeed', 'slideFrom', 'camera', 'reveal', 'turnY', 'tipX']) expect(s).not.toContain(`"${k}"`);
  });
  it('lets a character turn and tip up to 45 and flip upside-down', () => {
    expect(CHARACTER_TURN_LIMIT).toBe(45);
    expect(turnLimitFor('character')).toBe(45);
    expect(turnLimitFor('sticker')).toBe(60);
    expect(turnLimitFor('bubble')).toBe(0);
    expect(errs([ch({ turnY: 45, tipX: -30, flipY: true })])).not.toMatch(/turnY|tipX|flipY/);
    expect(errs([ch({ turnY: 60 })])).toMatch(/turnY/);
  });
  it('still refuses a turn on a bubble or a picture', () => {
    expect(errs([createObject('bubble', { text: 'hi', turnY: 15 })])).toMatch(/turnY/);
  });
  it('checks move, moveSpeed, slideFrom and camera', () => {
    expect(errs([ch({ move: 'bob', moveSpeed: 'fast', slideFrom: 'left' })])).not.toMatch(/move|slideFrom/);
    expect(errs([ch({ move: 'dance' })])).toMatch(/move/);
    expect(errs([ch({ moveSpeed: 'fast' })])).toMatch(/moveSpeed/);
    expect(errs([ch({ camera: 'zoom' })])).toMatch(/camera/);
    expect(errs([createObject('bubble', { text: 'hi', slideFrom: 'left' })])).toMatch(/slideFrom/);
  });
  it('checks a page reveal', () => {
    expect(errs([], { reveal: 'panels' })).not.toMatch(/reveal/);
    expect(errs([], { reveal: 'fade' })).toMatch(/reveal/);
  });
  it('validateMotion and validatePageReveal report through err', () => {
    const got = [];
    validateMotion({ type: 'sfx', move: 'shake' }, 'o', (p, m) => got.push([p, m]));
    validatePageReveal({}, 'p', (p, m) => got.push([p, m]));
    expect(got).toEqual([]);
    validateMotion({ type: 'flipbook', move: 'bob' }, 'o', (p, m) => got.push([p, m]));
    expect(got.length).toBe(1);
  });
});

/** Addendum D1: a caption may sit on no paper at all ("No box"). */
describe('format 7: a caption with no box', () => {
  const cap = (p = {}) => createObject('caption', { text: 'Later that night…', x: 20, y: 20, w: 300, h: 90, ...p });

  it('knows the three papers and "No box", and refuses any other name', () => {
    expect(NO_BOX).toBe('none');
    expect(CAPTION_BOXES).toEqual(['square', 'rounded', 'torn', 'none']);
    expect(errs([cap({ box: 'none' })])).not.toMatch(/box/);
    for (const box of ['square', 'rounded', 'torn']) expect(errs([cap({ box })])).not.toMatch(/box/);
    expect(errs([cap({ box: 'wavy' })])).toMatch(/box/);
  });

  it('leaves every other caption field alone, so a plain caption keeps its bytes', () => {
    // Absent is the default: a new caption names no box at all.
    expect('box' in cap()).toBe(false);
    expect(JSON.stringify(cap())).not.toContain('"box"');
    expect(errs([cap()])).not.toMatch(/box/);
  });

  it('gives "No box" to a caption only, never to a story box', () => {
    const storyBox = createObject('bubble', { style: 'narrator', text: 'hi', box: 'none' });
    expect(errs([storyBox])).toMatch(/box/);
  });
});

/** Addendum D2/D3: a caption may carry a fancy comic-cover title. */
describe('format 7: a fancy title', () => {
  const cap = (fancy) => createObject('caption', { text: 'The Dragon', x: 20, y: 20, w: 400, h: 120, fancy });

  it('names the looks, colours and curves the drawing code knows', () => {
    expect(FANCY_LOOK_IDS).toEqual(['hero', 'ribbon', 'spooky', 'cool']);
    expect(FANCY_COLOUR_IDS).toEqual(['red', 'blue', 'green', 'purple', 'gold']);
    expect(FANCY_CURVES).toEqual([0, 1, 2]);
  });

  it('takes a full fancy title, and takes one with only a look', () => {
    const full = { look: 'hero', colours: 'gold', curve: 2, pop: true };
    expect(errs([cap(full)])).not.toMatch(/fancy/);
    expect(errs([cap({ look: 'ribbon' })])).not.toMatch(/fancy/);
  });

  it('refuses an unknown look, colour, curve or pop', () => {
    expect(errs([cap({ look: 'huge' })])).toMatch(/fancy\.look/);
    expect(errs([cap({ look: 'hero', colours: 'pink' })])).toMatch(/fancy\.colours/);
    expect(errs([cap({ look: 'hero', curve: 3 })])).toMatch(/fancy\.curve/);
    expect(errs([cap({ look: 'hero', pop: 'yes' })])).toMatch(/fancy\.pop/);
  });

  it('needs a look, and belongs to a caption only', () => {
    expect(errs([cap({ colours: 'red' })])).toMatch(/fancy\.look/);
    expect(errs([cap('huge')])).toMatch(/fancy/);
    // A stray fancy on a bubble is refused by the file checker, like a stray
    // box 'none' on a bubble; a writer asking first is told no as well.
    const bubble = createObject('bubble', { text: 'hi', style: 'speech', tail: { x: 0, y: 0 }, fancy: { look: 'hero' } });
    expect(errs([bubble])).toMatch(/fancy/);
    const got = [];
    validateFancy(bubble, 'o', (p, m) => got.push([p, m]));
    expect(JSON.stringify(got)).toMatch(/fancy/);
  });

  it('refuses a fancy part it does not know', () => {
    expect(errs([cap({ look: 'hero', size: 9 })])).toMatch(/fancy\.size/);
    expect(errs([cap({ look: 'hero', colours: 'gold', curve: 2, pop: true })])).not.toMatch(/fancy/);
    const got = [];
    validateFancy(cap({ look: 'hero', extra: 1 }), 'o', (p) => got.push(p));
    expect(got).toEqual(['o.fancy.extra']);
  });

  it('is absent on an ordinary caption, so an old comic keeps every byte', () => {
    const doc = comicWith([createObject('caption', { text: 'The Dragon', x: 20, y: 20, w: 400, h: 120, box: 'torn' })]);
    doc.version = 6;
    const before = JSON.stringify(doc.pages);
    expect(migrateComic(doc).version).toBe(7);
    expect(JSON.stringify(doc.pages)).toBe(before);
    expect(JSON.stringify(doc.pages)).not.toContain('"fancy"');
  });
});
