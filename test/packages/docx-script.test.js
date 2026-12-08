/**
 * The words of a comic, in reading order (Word export, piece docx-a).
 *
 * Plain data tests: no DOM, no browser, no canvas. Every page is written out
 * as it is saved, so the script can be asked what the child will read.
 */
import { describe, it, expect } from 'vitest';
import { LINE_KINDS, scriptLine, splitSpeaker, wordsOfComic } from '../../src/packages/docx/script.js';
import { sampleComic } from '../../src/sample/sample.js';

/** A page with nothing on it but what this test puts there. */
function page(changes = {}) {
  return {
    id: 'page_1',
    kind: 'story',
    layout: '1',
    titleBar: null,
    narration: '',
    dialogue: [],
    panels: [],
    objects: [],
    ...changes,
  };
}

/** A comic of these pages, Tall unless told otherwise. */
function comic(pages, size = { width: 1240, height: 1754 }) {
  return { title: 'A comic', page: size, pages };
}

/** A panel with its numbers and an id. */
function panel(id, x, y, w, h) {
  return { id, x, y, w, h };
}

/** A bubble of words in a panel. */
function bubble(text, panelId, x = 40, y = 40, style = 'speech') {
  return { id: `b_${text}_${panelId}`, type: 'bubble', style, text, x, y, w: 300, h: 150, panelId };
}

describe('wordsOfComic', () => {
  it('reads the sample comic page by page, title first and story text last', () => {
    const script = wordsOfComic(sampleComic());
    expect(script).toHaveLength(3);
    expect(script.map((p) => p.pageNumber)).toEqual([1, 2, 3]);

    // The cover: two captions and one sound word, in reading order.
    expect(script[0].lines).toEqual([
      { kind: 'caption', text: 'The Amazing Story of JJ and Mikey' },
      { kind: 'sound', text: 'WOW!' },
      { kind: 'caption', text: 'Two best friends. One giant treasure hunt.' },
    ]);

    // The story page: its title bar, its two bubbles, then the narration.
    // Each spoken line is listed once, and the bubble lends it the dialogue's
    // speaker — the page carries the same words in `dialogue` and in the
    // bubbles, and the bubble is where the child sees them.
    expect(script[1].lines).toEqual([
      { kind: 'title', text: 'Page 1 · Episode 1' },
      { kind: 'bubble', speaker: 'JJ', text: 'Look, a map!' },
      { kind: 'bubble', speaker: 'Mikey', text: "Treasure! Let's go!" },
      { kind: 'story', text: 'JJ and Mikey find an old map inside a stone block.' },
    ]);

    // The recap page has a title bar, a sound word and the narration.
    expect(script[2].lines).toEqual([
      { kind: 'title', text: 'Recap' },
      { kind: 'sound', text: 'To be continued...' },
      { kind: 'story', text: 'What happened: ✔ found a map  ✔ made a plan  ✔ set off on an adventure' },
    ]);
  });

  it('never lists the same words twice, however they are spaced or capitalised', () => {
    const told = comic([page({
      narration: '',
      dialogue: [{ speaker: 'Zoe', text: 'Hello there' }],
      panels: [panel('p1', 100, 100, 900, 900)],
      objects: [bubble('hello   THERE', 'p1')],
    })]);
    expect(wordsOfComic(told)[0].lines).toEqual([{ kind: 'bubble', speaker: 'Zoe', text: 'hello   THERE' }]);
  });

  it('keeps a story line that no bubble holds, after the narration', () => {
    const told = comic([page({
      narration: 'It was raining.',
      dialogue: [{ speaker: 'Zoe', text: 'Not again!' }, { text: 'Nobody answered.' }],
      panels: [panel('p1', 100, 100, 900, 900)],
      objects: [bubble('Not again!', 'p1')],
    })]);
    expect(wordsOfComic(told)[0].lines).toEqual([
      { kind: 'bubble', speaker: 'Zoe', text: 'Not again!' },
      { kind: 'story', text: 'It was raining.' },
      { kind: 'bubble', text: 'Nobody answered.' },
    ]);
  });

  it('follows the panels as the reader does, and rows left to right inside one', () => {
    // The panels are saved right to left, and the bubbles are stacked
    // bottom-up in the array: only the page's own geometry may decide.
    const told = comic([page({
      layout: 'w2',
      panels: [panel('right', 900, 100, 700, 700), panel('left', 100, 100, 700, 700)],
      objects: [
        bubble('bottom right', 'right', 940, 500),
        bubble('top right', 'right', 940, 140),
        bubble('bottom left', 'left', 140, 500),
        bubble('top left', 'left', 140, 140),
      ],
    })], { width: 1760, height: 990 });
    expect(wordsOfComic(told)[0].lines.map((line) => line.text)).toEqual([
      'top left', 'bottom left', 'top right', 'bottom right',
    ]);
  });

  it('keeps typed line breaks, drops empty words, and reads a narrator box as story', () => {
    const told = comic([page({
      panels: [panel('p1', 100, 100, 900, 900)],
      objects: [
        bubble('one\ntwo', 'p1', 40, 40),
        bubble('   ', 'p1', 40, 300),
        bubble('A long time ago', 'p1', 40, 600, 'narrator'),
        { id: 'cap', type: 'caption', text: '', x: 40, y: 800, w: 100, h: 50, panelId: 'p1' },
        { id: 'sfx', type: 'sfx', text: 'BOOM!', x: 40, y: 900, w: 100, h: 50, panelId: 'p1' },
      ],
    })]);
    expect(wordsOfComic(told)[0].lines).toEqual([
      { kind: 'bubble', text: 'one\ntwo' },
      { kind: 'story', text: 'A long time ago' },
      { kind: 'sound', text: 'BOOM!' },
    ]);
  });

  it('has every kind of line in LINE_KINDS', () => {
    const kinds = new Set(wordsOfComic(sampleComic()).flatMap((p) => p.lines.map((line) => line.kind)));
    for (const kind of kinds) expect(LINE_KINDS).toContain(kind);
  });

  it('returns a pageNumber for a comic with nothing on it', () => {
    expect(wordsOfComic(comic([page(), page()]))).toEqual([
      { pageNumber: 1, lines: [] },
      { pageNumber: 2, lines: [] },
    ]);
    expect(wordsOfComic(null)).toEqual([]);
  });
});

describe('splitSpeaker', () => {
  it('takes the name a child typed before the colon', () => {
    expect(splitSpeaker('Zap: Hello!')).toEqual({ speaker: 'Zap', text: 'Hello!' });
    expect(splitSpeaker('Mr. Fox:  After you.')).toEqual({ speaker: 'Mr. Fox', text: 'After you.' });
    expect(splitSpeaker('Anna Marie: Hi')).toEqual({ speaker: 'Anna Marie', text: 'Hi' });
  });

  it('leaves a time, a box with no name, or a long sentence alone', () => {
    expect(splitSpeaker('10:30')).toBeNull();
    expect(splitSpeaker(': Hello')).toBeNull();
    expect(splitSpeaker('Zap:Hello')).toBeNull();
    expect(splitSpeaker('this is a whole sentence: with a colon in it')).toBeNull();
    expect(splitSpeaker('Zap:   ')).toBeNull();
    expect(splitSpeaker('Hello there')).toBeNull();
  });
});

describe('scriptLine', () => {
  it('names a speaker, labels a sound word, and leaves the rest as typed', () => {
    expect(scriptLine({ kind: 'bubble', speaker: 'Zap', text: 'Hello!' })).toBe('Zap: Hello!');
    expect(scriptLine({ kind: 'sound', text: 'BOOM!' })).toBe('Sound: BOOM!');
    expect(scriptLine({ kind: 'caption', text: 'Later that day' })).toBe('Later that day');
    expect(scriptLine({ kind: 'story', text: 'a\nb' })).toBe('a\nb');
    expect(scriptLine({ kind: 'bubble', speaker: '  ', text: 'Hi' })).toBe('Hi');
  });
});
