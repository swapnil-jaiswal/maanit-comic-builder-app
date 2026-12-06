import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PANELS_PER_PAGE,
  MAX_BEATS,
  MAX_LINES_PER_BEAT,
  MAX_WHAT,
  clampPanels,
  filledBeats,
  formatLines,
  normaliseBoard,
  pageCount,
  pagesFromStoryboard,
  parseLines,
  spokenLineCount,
  summaryText,
} from '../../src/packages/storyboard/plan.js';
import { makeStoryboardPages } from '../../src/packages/storyboard/build.js';
import { Editor } from '../../src/core/editor.js';
import { createComic, createPage, validateComic } from '../../src/format/comic.js';
import { panelsForLayout, reservesStoryText } from '../../src/packages/panels/layouts.js';
import { addPage } from '../../src/core/edits.js';

const PAGE = { width: 1240, height: 1754 };
const EPS = 1e-6;

/** @returns {object} a comic with two characters */
function comicWithCast() {
  const comic = createComic();
  comic.characters = [
    { id: 'char_jj', name: 'JJ', style: 'blocky', parts: { head: 'blocky-basic/head-01' }, colors: {} },
    { id: 'char_mikey', name: 'Mikey', style: 'blocky', parts: { head: 'blocky-basic/head-02' }, colors: {} },
  ];
  return comic;
}

/** @param {object[]} objects @param {{x:number,y:number,w:number,h:number}} rect */
function allInside(objects, rect) {
  return objects.every(
    (o) => o.x >= rect.x - EPS && o.y >= rect.y - EPS &&
      o.x + o.w <= rect.x + rect.w + EPS && o.y + o.h <= rect.y + rect.h + EPS,
  );
}

function boardOf(linesPerBeat, panelsPerPage = 3) {
  return {
    panelsPerPage,
    beats: linesPerBeat.map((entry, i) => ({
      id: `beat_${i}`,
      what: entry.what || '',
      lines: entry.lines || [],
    })),
  };
}

describe('parseLines', () => {
  it('reads "Who: what" and keeps a line with no colon as speech', () => {
    expect(parseLines('JJ: Look, a map!\nLook at this!')).toEqual([
      { who: 'JJ', says: 'Look, a map!' },
      { who: '', says: 'Look at this!' },
    ]);
  });

  it('trims, skips blank lines and keeps only the first colon', () => {
    expect(parseLines('  Mikey :  Bury it: right here.  \n\n   \n')).toEqual([
      { who: 'Mikey', says: 'Bury it: right here.' },
    ]);
  });

  it('drops a line whose speech is empty', () => {
    expect(parseLines('JJ:\nJJ: Hi!')).toEqual([{ who: 'JJ', says: 'Hi!' }]);
  });

  it(`keeps at most ${MAX_LINES_PER_BEAT} lines`, () => {
    expect(parseLines('a\nb\nc\nd\ne\nf')).toHaveLength(MAX_LINES_PER_BEAT);
  });

  it('is safe with nothing typed', () => {
    expect(parseLines('')).toEqual([]);
    expect(parseLines(undefined)).toEqual([]);
    expect(parseLines(null)).toEqual([]);
  });

  it('round trips through formatLines', () => {
    const text = 'JJ: Look, a map!\n\nMikey: A real one!';
    expect(formatLines(parseLines(text))).toBe('JJ: Look, a map!\nMikey: A real one!');
  });
});

describe('clampPanels and normaliseBoard', () => {
  it('only allows 1, 2, 3 or 4 panels a page', () => {
    expect([1, 2, 3, 4].every((n) => clampPanels(n) === n)).toBe(true);
    expect(clampPanels(0)).toBe(DEFAULT_PANELS_PER_PAGE);
    expect(clampPanels(5)).toBe(DEFAULT_PANELS_PER_PAGE);
    expect(clampPanels('2')).toBe(2);
    expect(clampPanels(undefined)).toBe(DEFAULT_PANELS_PER_PAGE);
  });

  it('turns a broken draft into something usable', () => {
    const board = normaliseBoard({ panelsPerPage: 9, beats: [{ what: 5, lines: [null, { who: 2, says: 'Hi' }] }, 'nope'] });
    expect(board.panelsPerPage).toBe(DEFAULT_PANELS_PER_PAGE);
    expect(board.beats).toHaveLength(2);
    expect(board.beats[0].what).toBe('');
    expect(board.beats[0].lines).toEqual([{ who: '', says: 'Hi' }]);
    expect(typeof board.beats[0].id).toBe('string');
    expect(board.beats[1].lines).toEqual([]);
  });

  it('copes with nothing saved and caps the beats', () => {
    expect(normaliseBoard(null)).toEqual({ panelsPerPage: DEFAULT_PANELS_PER_PAGE, beats: [] });
    const many = { panelsPerPage: 2, beats: new Array(MAX_BEATS + 5).fill({ what: 'x', lines: [] }) };
    expect(normaliseBoard(many).beats).toHaveLength(MAX_BEATS);
  });
});

describe('counts and the summary line', () => {
  it('groups beats into pages and ignores empty cards', () => {
    const board = boardOf([{ what: 'a' }, { what: 'b' }, { what: '' }, { what: 'c' }, { what: 'd' }], 3);
    expect(filledBeats(board)).toHaveLength(4);
    expect(pageCount(board)).toBe(2);
    expect(summaryText(board)).toBe('4 beats → 2 pages');
  });

  it('says "beat" and "page" for one', () => {
    expect(summaryText(boardOf([{ what: 'one' }], 3))).toBe('1 beat → 1 page');
    expect(summaryText(boardOf([], 3))).toBe('0 beats → 0 pages');
  });
});

describe('pagesFromStoryboard', () => {
  it('makes one page per group of beats, with the layout that matches', () => {
    const board = boardOf([
      { what: 'One' }, { what: 'Two' }, { what: 'Three' }, { what: 'Four' },
      { what: 'Five' }, { what: 'Six' },
    ], 4);
    const pages = pagesFromStoryboard(board, PAGE, []);
    expect(pages.map((p) => p.layout)).toEqual(['4', '2']);
    expect(pages[0].beats.map((b) => b.panelIndex)).toEqual([0, 1, 2, 3]);
    expect(pages[1].beats.map((b) => b.panelIndex)).toEqual([0, 1]);
  });

  it('uses the same panel rectangles as the panels package', () => {
    const pages = pagesFromStoryboard(boardOf([{ what: 'x' }], 2), PAGE, []);
    const rects = panelsForLayout('1', PAGE, { titleBar: false, storyText: reservesStoryText('1') });
    expect(pages[0].beats[0].panel).toEqual(rects[0]);
  });

  it('keeps every object inside its panel for all layouts', () => {
    for (const panelsPerPage of [1, 2, 3, 4]) {
      const beats = new Array(panelsPerPage).fill(0).map((_, i) => ({
        what: `A long enough caption for panel ${i} so the box grows a little`,
        lines: [
          { who: '', says: 'JJ: Look, a map!' },
          { who: '', says: 'Mikey: A real one!' },
          { who: '', says: 'A third line of speech that is quite long indeed' },
          { who: '', says: 'A fourth line' },
        ],
      }));
      const board = boardOf(beats, panelsPerPage);
      const pages = pagesFromStoryboard(board, PAGE, comicWithCast().characters);
      expect(pages).toHaveLength(1);
      for (const beat of pages[0].beats) {
        expect(beat.objects.length).toBe(1 + 4 + 0);
        expect(allInside(beat.objects, beat.panel)).toBe(true);
      }
    }
  });

  it('makes a caption at the top left, and none when "what" is empty', () => {
    const pages = pagesFromStoryboard(boardOf([
      { what: 'Mikey finds a map' },
      { what: '', lines: [{ who: '', says: 'Hello!' }] },
    ], 2), PAGE, []);
    const caption = pages[0].beats[0].objects.find((o) => o.type === 'caption');
    expect(caption.text).toBe('Mikey finds a map');
    expect(caption.x).toBeGreaterThanOrEqual(pages[0].beats[0].panel.x);
    expect(caption.x).toBeLessThan(pages[0].beats[0].panel.x + pages[0].beats[0].panel.w / 2);
    expect(caption.y).toBeLessThan(pages[0].beats[0].panel.y + pages[0].beats[0].panel.h / 4);
    // At most a quarter of the panel's height.
    expect(caption.h).toBeLessThanOrEqual(Math.floor(pages[0].beats[0].panel.h / 4));
    expect(pages[0].beats[1].objects.some((o) => o.type === 'caption')).toBe(false);
  });

  it('makes one bubble per line, stacked down the panel with alternating tails', () => {
    const pages = pagesFromStoryboard(boardOf([{
      what: '',
      lines: [{ who: 'JJ', says: 'One' }, { who: 'JJ', says: 'Two' }, { who: 'JJ', says: 'Three' }],
    }], 1), PAGE, []);
    const bubbles = pages[0].beats[0].objects.filter((o) => o.type === 'bubble');
    // JJ has no character in this comic, so each bubble keeps the name.
    expect(bubbles.map((b) => b.text)).toEqual(['JJ: One', 'JJ: Two', 'JJ: Three']);
    expect(bubbles[0].y).toBeLessThan(bubbles[1].y);
    expect(bubbles[1].y).toBeLessThan(bubbles[2].y);
    // Down-left, down-right, down-left.
    expect(bubbles[0].tail.x).toBeLessThan(bubbles[0].w / 2);
    expect(bubbles[1].tail.x).toBeGreaterThan(bubbles[1].w / 2);
    expect(bubbles[2].tail.x).toBeLessThan(bubbles[2].w / 2);
    expect(bubbles.every((b) => b.tail.y > b.h)).toBe(true);
  });

  it('puts a matching character at the bottom of the panel, happy, one per name', () => {
    const pages = pagesFromStoryboard(boardOf([{
      what: '',
      lines: [
        { who: 'jj', says: 'Hello!' },
        { who: 'JJ', says: 'Again!' },
        { who: 'Mikey', says: 'Hi!' },
        { who: 'Nobody', says: 'Who am I?' },
      ],
    }], 1), PAGE, comicWithCast().characters);
    const cast = pages[0].beats[0].objects.filter((o) => o.type === 'character');
    expect(cast.map((c) => c.characterId)).toEqual(['char_jj', 'char_mikey']);
    expect(cast.every((c) => c.expression === 'happy')).toBe(true);
    const panel = pages[0].beats[0].panel;
    for (const character of cast) {
      // Bottom of the panel, inside its margin.
      expect(character.y + character.h).toBeLessThanOrEqual(panel.y + panel.h);
      expect(character.y + character.h).toBeGreaterThan(panel.y + panel.h - 80);
      // Standing in the lower part of the panel.
      expect(character.y).toBeGreaterThan(panel.y + panel.h * 0.4);
    }
    // Two characters do not overlap.
    expect(cast[0].x + cast[0].w).toBeLessThanOrEqual(cast[1].x);
  });

  it('adds no character for a name the comic does not have', () => {
    const pages = pagesFromStoryboard(boardOf([{ what: '', lines: [{ who: 'Zed', says: 'Boo' }] }], 1), PAGE, []);
    expect(pages[0].beats[0].objects.some((o) => o.type === 'character')).toBe(false);
  });

  it('returns plain data without ids', () => {
    const pages = pagesFromStoryboard(boardOf([{ what: 'x', lines: [{ who: '', says: 'y' }] }], 1), PAGE, comicWithCast().characters);
    const objects = pages[0].beats[0].objects;
    expect(objects.length).toBeGreaterThan(0);
    expect(objects.every((o) => !Object.prototype.hasOwnProperty.call(o, 'id'))).toBe(true);
    expect(objects.every((o) => typeof o.type === 'string')).toBe(true);
  });

  it('makes no pages when every beat is empty', () => {
    expect(pagesFromStoryboard(boardOf([{ what: '', lines: [] }], 3), PAGE, [])).toEqual([]);
  });
});

describe('makeStoryboardPages', () => {
  /** @returns {Editor} */
  function editorWithStoryPage() {
    const comic = comicWithCast();
    const editor = new Editor({ comic });
    const page = createPage('story', '1');
    editor.stack.execute(addPage(comic, page));
    editor.setCurrentPage(page.id);
    return editor;
  }

  it('adds the pages after the current one, in one undo step', () => {
    const editor = editorWithStoryPage();
    const board = boardOf([
      { what: 'A map!', lines: [{ who: 'JJ', says: 'Look!' }, { who: 'Mikey', says: 'Wow!' }] },
      { what: 'They dig', lines: [{ who: 'JJ', says: 'Dig here' }] },
    ], 2);
    const before = editor.comic.pages.length;
    const created = makeStoryboardPages(editor, board);

    expect(created).toHaveLength(1);
    expect(editor.comic.pages.length).toBe(before + 1);
    const page = editor.comic.pages.find((p) => p.id === created[0]);
    expect(page.kind).toBe('story');
    expect(page.layout).toBe('2');
    expect(page.panels).toHaveLength(2);
    expect(page.titleBar).toBeNull();
    // Caption, two bubbles and two characters in the first panel.
    const first = page.objects.filter((o) => o.panelId === page.panels[0].id);
    expect(first.map((o) => o.type).sort()).toEqual(['bubble', 'bubble', 'caption', 'character', 'character']);
    expect(page.objects.filter((o) => o.panelId === page.panels[1].id).map((o) => o.type).sort())
      .toEqual(['bubble', 'caption', 'character']);
    // The page goes straight after the current page.
    expect(editor.comic.pages.findIndex((p) => p.id === created[0])).toBe(before);
    expect(validateComic(editor.comic)).toEqual({ ok: true, errors: [] });

    editor.stack.undo();
    expect(editor.comic.pages.length).toBe(before);
  });

  it('makes several pages when there are more beats than panels', () => {
    const editor = editorWithStoryPage();
    const created = makeStoryboardPages(editor, boardOf([
      { what: 'One' }, { what: 'Two' }, { what: 'Three' }, { what: 'Four' }, { what: 'Five' },
    ], 3));
    expect(created).toHaveLength(2);
    expect(created.map((id) => editor.comic.pages.find((p) => p.id === id).layout)).toEqual(['3', '2']);
    expect(validateComic(editor.comic).ok).toBe(true);
  });

  it('refuses when the comic has no beats', () => {
    const editor = editorWithStoryPage();
    expect(() => makeStoryboardPages(editor, boardOf([]))).toThrow(/at least one beat/);
  });

  it('refuses kindly when the comic would pass the page limit', () => {
    const editor = editorWithStoryPage();
    const room = 60 - editor.comic.pages.length;
    const beats = new Array(room + 1).fill(0).map(() => ({ what: 'b', lines: [] }));
    expect(() => makeStoryboardPages(editor, boardOf(beats, 1))).toThrow(/up to 60/);
    // Nothing was added: the whole transaction was refused before it began.
    expect(editor.comic.pages.length).toBe(2);
  });
});

describe('storyboard review fixes', () => {
  it('zig-zags several bubbles in two columns, tall enough to read', () => {
    const pages = pagesFromStoryboard(boardOf([{
      what: '',
      lines: [{ who: '', says: 'One' }, { who: '', says: 'Two' }, { who: '', says: 'Three' }, { who: '', says: 'Four' }],
    }], 3), PAGE, []);
    const beat = pages[0].beats[0];
    const bubbles = beat.objects.filter((o) => o.type === 'bubble');
    expect(bubbles[0].x).toBeLessThan(bubbles[1].x);
    expect(bubbles[0].x).toBe(bubbles[2].x);
    for (const b of bubbles) {
      expect(b.h).toBeGreaterThanOrEqual(70);
      expect(b.w).toBeLessThanOrEqual(beat.panel.w / 2);
      expect(b.y + b.h).toBeLessThanOrEqual(beat.panel.y + beat.panel.h);
      expect(b.y).toBeGreaterThanOrEqual(beat.panel.y);
    }
    // Bubbles in the same column never overlap.
    expect(bubbles[2].y).toBeGreaterThanOrEqual(bubbles[0].y + bubbles[0].h);
    expect(bubbles[3].y).toBeGreaterThanOrEqual(bubbles[1].y + bubbles[1].h);
  });

  it('drops the name of a speaker who is drawn in the panel', () => {
    const jj = { id: 'char_jj', name: 'JJ' };
    const pages = pagesFromStoryboard(boardOf([{ what: '', lines: [{ who: 'JJ', says: 'Hi!' }, { who: 'Zed', says: 'Yo!' }] }], 1), PAGE, [jj]);
    const bubbles = pages[0].beats[0].objects.filter((o) => o.type === 'bubble');
    expect(bubbles.map((b) => b.text)).toEqual(['Hi!', 'Zed: Yo!']);
  });

  it('counts every spoken line, past the limit', () => {
    expect(spokenLineCount('a\nB: b\nC:\n\nd\ne\nf')).toBe(5);
    expect(spokenLineCount(undefined)).toBe(0);
  });

  it('keeps the typed text in a draft and reads the lines from it', () => {
    const board = normaliseBoard({ beats: [{ id: 'b1', what: '', lines: [], text: 'JJ: Hi!\nMikey:' }] });
    expect(board.beats[0].text).toBe('JJ: Hi!\nMikey:');
    expect(board.beats[0].lines).toEqual([{ who: 'JJ', says: 'Hi!' }]);
  });
});

describe('bubbles follow their speaker', () => {
  it('puts each drawn speaker\'s bubbles on their side, without overlapping', () => {
    const jj = { id: 'char_jj', name: 'JJ' };
    const mikey = { id: 'char_mk', name: 'Mikey' };
    const pages = pagesFromStoryboard(boardOf([{
      what: '',
      lines: [{ who: 'JJ', says: 'Hello' }, { who: 'JJ', says: 'Still JJ' }, { who: 'Mikey', says: 'Hi' }],
    }], 1), PAGE, [jj, mikey]);
    const beat = pages[0].beats[0];
    const chars = beat.objects.filter((o) => o.type === 'character');
    const bubbles = beat.objects.filter((o) => o.type === 'bubble');
    const jjX = chars.find((c) => c.characterId === 'char_jj').x;
    const mikeyX = chars.find((c) => c.characterId === 'char_mk').x;
    expect(jjX).toBeLessThan(mikeyX);
    expect(bubbles[0].x).toBe(bubbles[1].x);
    expect(bubbles[0].x).toBeLessThan(bubbles[2].x);
    expect(bubbles[1].tail.x).toBeLessThan(bubbles[1].w / 2);
    expect(bubbles[2].tail.x).toBeGreaterThan(bubbles[2].w / 2);
    expect(bubbles[1].y).toBeGreaterThanOrEqual(bubbles[0].y + bubbles[0].h);
  });

  it('keeps a beat\'s "what happens" short', () => {
    const board = normaliseBoard({ beats: [{ what: 'x'.repeat(500), lines: [] }] });
    expect(board.beats[0].what).toHaveLength(MAX_WHAT);
  });
});
