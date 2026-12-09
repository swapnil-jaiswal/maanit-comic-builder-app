
import { describe, it, expect } from 'vitest';
import {
  MAX_REQUEST, MODES, SAFETY_LINE, FRIENDLY_LINE, NO_WORDS_LINE, STYLE_WORDS, OBJECT_STYLE_WORDS, REALISM_WORDS,
  REALISM_WORDS_NO_CAMERA, LIGHTS, CAMERAS, realismSentence,
  OBJECT_KINDS, STEPS_FOR, cleanField, describeShape, styleOf, colourName, looksOf, storyFor, storyLine,
  buildRequest, objectKind, objectKindIn,
} from '../../src/packages/aipicture/request.js';
import { buildPrompt } from '../../src/packages/mychars/prompt.js';

const ZED = {
  id: 'c1', name: 'Zed', style: 'cartoon',
  parts: { head: 'cartoon-basic/head-hair', body: 'cartoon-basic/body-hoodie', legs: 'cartoon-basic/legs-shorts', accessory: 'cartoon-basic/acc-cap' },
  colors: { skin: '#f1c27d', shirt: '#1e88e5', pants: '#43a047', hat: '#e53935' },
};
const MIA = {
  id: 'c2', name: 'Mia', style: 'blocky',
  parts: { head: 'blocky-basic/head-helmet', body: 'blocky-basic/body-shirt', legs: 'blocky-basic/legs-pants', accessory: 'blocky-basic/acc-none' },
  colors: { skin: '#8d5524', shirt: '#fdd835', pants: '#000000', hat: '#ffffff' },
};
const BEA = { ...MIA, id: 'c4', name: 'Bea' };
const ROBO = { id: 'c3', name: 'Robo', style: 'picture', parts: {}, colors: {}, poses: [{ name: 'standing', hash: 'a'.repeat(64) }] };
const NOVA = {
  id: 'c5', name: 'Nova', style: 'modern',
  parts: { 'hair-front': 'modern-basic/hair-front-curly', shirt: 'modern-basic/shirt-stripe', bottoms: 'modern-basic/bottoms-skirt', shoes: 'modern-basic/shoes-trainers', glasses: 'modern-basic/glasses-round', eyes: 'modern-basic/eyes-round' },
  colors: { skin: '#8d5524', hair: '#6d4c41', shirt: '#8e24aa', pants: '#1e88e5', shoes: '#ffffff' },
};
const ch = (id, characterId, extra = {}) => ({ id, type: 'character', characterId, x: 0, y: 0, w: 100, h: 300, panelId: null, ...extra });
const comicWith = (characters, ...pages) => ({ characters, pages });

describe('cleanField', () => {
  it('makes one tidy line', () => {
    expect(cleanField('  hi\nthere.  ', 50)).toBe('hi there');
    expect(cleanField('a\u200Bb', 10)).toBe('a b');
    expect(cleanField('a "big" castle', 50)).toBe("a 'big' castle");
    expect(cleanField(5, 10)).toBe('');
    expect(cleanField('abcdef ghi', 7)).toBe('abcdef');
  });
});

describe('describeShape', () => {
  it('names common shapes and asks for 1600 on the long side', () => {
    expect(describeShape(1600, 900)).toEqual({ shape: 'wide', ratio: '16:9', width: 1600, height: 900, text: 'wide 16:9 picture, 1600 x 900' });
    expect(describeShape(1200, 900).text).toBe('wide 4:3 picture, 1600 x 1200');
    expect(describeShape(500, 500).text).toBe('square 1:1 picture, 1600 x 1600');
    expect(describeShape(1020, 1000).text).toBe('square 1:1 picture, 1600 x 1569');
    expect(describeShape(600, 1200).text).toBe('tall 1:2 picture, 800 x 1600');
  });
  it('keeps the exact size when no name fits', () => {
    expect(describeShape(1240, 1754)).toEqual({ shape: 'tall', ratio: '', width: 1131, height: 1600, text: 'tall picture, 1131 x 1600' });
    expect(describeShape(1000, 520).text).toBe('wide picture, 1600 x 832');
  });
  it('refuses an empty box', () => {
    expect(() => describeShape(0, 5)).toThrow(TypeError);
    expect(() => describeShape(5, Number.NaN)).toThrow(TypeError);
  });
});

describe('styleOf', () => {
  const all = [ZED, MIA, BEA, ROBO, NOVA];
  it('takes the most used style on the page', () => {
    const page = { objects: [ch('o1', 'c2'), ch('o2', 'c4'), ch('o3', 'c1')] };
    expect(styleOf(comicWith(all, page), page)).toBe('blocky');
  });
  it('breaks a tie by the first on the page', () => {
    const page = { objects: [ch('o1', 'c1'), ch('o2', 'c2')] };
    expect(styleOf(comicWith(all, page), page)).toBe('cartoon');
  });
  it('looks at the whole comic when the page has none, ignoring picture characters', () => {
    const one = { objects: [ch('o1', 'c3')] };
    const two = { objects: [ch('o2', 'c5')] };
    expect(styleOf(comicWith(all, one, two), one)).toBe('modern');
  });
  it('defaults to cartoon and understands blockworld', () => {
    const empty = { objects: [] };
    expect(styleOf(comicWith([], empty), empty)).toBe('cartoon');
    const retro = { ...ZED, id: 'r', style: 'retro' };
    const page = { objects: [ch('o1', 'r')] };
    expect(styleOf(comicWith([retro], page), page)).toBe('cartoon');
    const blocks = { ...ZED, id: 'b', style: 'blockworld' };
    const page2 = { objects: [ch('o1', 'b')] };
    expect(styleOf(comicWith([blocks], page2), page2)).toBe('blockworld');
    const old = { ...ZED, id: 'b2', style: 'block-world' };
    const page3 = { objects: [ch('o1', 'b2')] };
    expect(styleOf(comicWith([old], page3), page3)).toBe('blockworld');
    expect(STYLE_WORDS.blockworld).toMatch(/cubes/);
  });
});

describe('colourName and looksOf', () => {
  it('names colours plainly', () => {
    expect(colourName('#1e88e5')).toBe('blue');
    expect(colourName('#FF0000')).toBe('red');
    expect(colourName('#7f7f7f')).toBe('grey');
    expect(colourName('nope')).toBe('');
  });
  it('describes clothes, never skin', () => {
    expect(looksOf(ZED)).toBe('short hair, blue hoodie, green shorts, red cap');
    expect(looksOf(MIA)).toBe('a helmet, yellow shirt, black trousers');
    expect(looksOf(NOVA)).toBe('brown curly hair, purple stripe top, blue skirt, white trainers, glasses');
    expect(looksOf(ROBO)).toBe('');
    expect(looksOf(null)).toBe('');
  });
});

describe('storyFor and storyLine', () => {
  const p1 = { id: 'p1', x: 0, y: 0, w: 600, h: 400 };
  const p2 = { id: 'p2', x: 600, y: 0, w: 600, h: 400 };
  const page = {
    narration: 'It was a dark night.',
    dialogue: [{ speaker: 'Zed', text: 'Look out' }, { speaker: '', text: '  ' }],
    panels: [p1, p2],
    objects: [
      { id: 'a', type: 'caption', text: 'Meanwhile at school', panelId: 'p1', x: 0, y: 0, w: 10, h: 10 },
      { id: 'b', type: 'bubble', text: 'Run!', panelId: null, x: 100, y: 100, w: 100, h: 50 },
      { id: 'c', type: 'bubble', text: 'Elsewhere', panelId: 'p2', x: 0, y: 0, w: 10, h: 10 },
      ch('d', 'c1', { panelId: 'p2' }),
      ch('e', 'c3'),
      ch('f', 'c1'),
    ],
  };
  const comic = comicWith([ZED, ROBO], page);
  it('takes the panel words and every character on the page', () => {
    const story = storyFor(comic, page, p1);
    expect(story).toEqual({
      narration: 'It was a dark night',
      captions: ['Meanwhile at school'],
      dialogue: [{ speaker: 'Zed', text: 'Look out' }],
      speech: ['Run!'],
      characters: [
        { id: 'c1', name: 'Zed', looks: 'short hair, blue hoodie, green shorts, red cap' },
        { id: 'c3', name: 'Robo', looks: '' },
      ],
    });
    expect(storyLine(story)).toBe('narration "It was a dark night"; caption "Meanwhile at school"; Zed says "Look out"; someone says "Run!"');
  });
  it('takes every word on the page without a panel', () => {
    expect(storyFor(comic, page, null).speech).toEqual(['Run!', 'Elsewhere']);
  });
  it('keeps the story line short', () => {
    const long = { narration: 'x'.repeat(120), captions: ['y'.repeat(120), 'y'.repeat(120), 'y'.repeat(120), 'y'.repeat(120), 'y'.repeat(120)], dialogue: [], speech: [], characters: [] };
    expect(storyLine(long).length).toBeLessThanOrEqual(600);
    expect(storyLine({ narration: '', captions: [], dialogue: [], speech: [], characters: [] })).toBe('');
  });
});

describe('buildRequest', () => {
  it('builds the scene request with the fixed sentences first', () => {
    expect(buildRequest({ mode: 'scene', what: 'a castle on a hill.', shape: describeShape(1600, 900), style: 'cartoon', story: null, characters: [] })).toBe(
      "A picture for a children's comic. All names are made-up comic characters, not real or famous people. "
      + "Please draw a background for a kids' comic: a castle on a hill. "
      + 'Style: bright cartoon, round friendly shapes, flat colours, clear dark outline. '
      + 'Soft natural light from one side, clear depth with a near, middle and far part, real-looking materials (wood grain, stone, grass), eye-level camera. '
      + 'Shape: wide 16:9 picture, 1600 x 900, or the closest size you can, filling the whole picture edge to edge. '
      + 'No people, no characters, no frame. Do not draw any words or speech bubbles. Friendly and right for children.',
    );
  });
  it('builds the panel request with characters and story', () => {
    const story = { narration: '', captions: ['Meanwhile at school'], dialogue: [], speech: ['Run!'], characters: [] };
    expect(buildRequest({
      mode: 'panel', what: 'Zed jumps over a puddle', shape: describeShape(1200, 900), style: 'blocky', story,
      characters: [{ name: 'Zed', looks: 'short hair, blue hoodie, green shorts, red cap' }, { name: 'Robo', looks: '' }],
    })).toBe(
      "A picture for a children's comic. All names are made-up comic characters, not real or famous people. "
      + "Please draw one panel of a kids' comic with made-up characters (not real people): Zed jumps over a puddle. "
      + 'Characters: Zed (short hair, blue hoodie, green shorts, red cap), Robo. '
      + 'The story here: caption "Meanwhile at school"; someone says "Run!". '
      + 'Style: blocky cartoon, square heads and boxy bodies, flat colours, dark outline. '
      + 'Camera a little above eye level, characters lit by the same light, clear depth with a near, middle and far part, real-looking materials. '
      + 'Shape: wide 4:3 picture, 1600 x 1200, or the closest size you can, filling the whole picture edge to edge. '
      + 'Leave some empty sky or wall at the top for speech bubbles. '
      + 'Do not draw any words or speech bubbles. I will add them. Friendly and right for children.',
    );
  });
  it('fills in empty words, caps long ones and falls back to cartoon', () => {
    const shape = describeShape(500, 500);
    expect(buildRequest({ mode: 'scene', what: '', shape, style: 'nope', story: null, characters: [] }))
      .toMatch(/^A picture for a children's comic\. All names are made-up comic characters, not real or famous people\. Please draw a background for a kids' comic: a fun place for an adventure\. Style: bright cartoon/);
    expect(buildRequest({ mode: 'panel', what: '   ', shape, style: 'modern', story: null, characters: [] }))
      .toMatch(/: the characters having an adventure\. Style: modern flat cartoon/);
    const big = buildRequest({ mode: 'scene', what: 'a'.repeat(500), shape, style: 'cartoon', story: null, characters: [] });
    expect(big).toContain('a'.repeat(200));
    expect(big).not.toContain('a'.repeat(201));
    const many = Array.from({ length: 10 }, (_, i) => ({ name: `Kid${i}`, looks: 'z'.repeat(60) }));
    const huge = buildRequest({ mode: 'panel', what: 'b'.repeat(200), shape, style: 'cartoon', story: { narration: 'n'.repeat(120), captions: ['c'.repeat(120)], dialogue: [], speech: ['s'.repeat(120)], characters: [] }, characters: many });
    expect(huge.length).toBeLessThanOrEqual(MAX_REQUEST);
    expect(huge).not.toContain('Kid6');
  });
  it('never cuts a fixed sentence, however much the child types', () => {
    const shape = describeShape(1600, 900);
    const fixed = [
      "A picture for a children's comic. All names are made-up comic characters, not real or famous people.",
      'Style: bright cartoon, round friendly shapes, flat colours, clear dark outline.',
      'Shape: wide 16:9 picture, 1600 x 900, or the closest size you can',
      'Friendly and right for children.',
    ];
    const many = Array.from({ length: 6 }, (_, i) => ({ name: `Kid${i}`, looks: 'z'.repeat(200) }));
    const story = { narration: 'n'.repeat(120), captions: ['c'.repeat(120), 'd'.repeat(120)], dialogue: [{ speaker: 'Zed', text: 'x'.repeat(120) }], speech: ['s'.repeat(120)], characters: [] };
    const requests = [
      buildRequest({ mode: 'scene', what: 'a'.repeat(200), shape, style: 'cartoon', story }),
      buildRequest({ mode: 'panel', what: 'b'.repeat(200), shape, style: 'cartoon', story, characters: many }),
      buildRequest({ mode: 'object', kind: 'other', what: 'c'.repeat(200), shape, style: 'cartoon' }),
      buildRequest({ mode: 'character', character: { who: 'w'.repeat(60), clothes: 'c'.repeat(60), colours: 'x'.repeat(60), pose: 'jumping', style: 'cute' } }),
    ];
    for (const text of requests) {
      expect(text.length).toBeLessThanOrEqual(MAX_REQUEST);
      expect(text).toContain("All names are made-up comic characters, not real or famous people.");
    }
    for (const text of requests.slice(0, 3)) {
      expect(text).toContain(fixed[0]);
      expect(text).toContain(fixed[2]);
      expect(text).toContain(fixed[3]);
      expect(text).toContain('Do not draw any words or speech bubbles.');
    }
    expect(requests[0]).toContain(fixed[1]);
    expect(requests[1]).toContain(fixed[1]);
  });
});

describe('object and character requests', () => {
  it('lists the eight object kinds and the five modes', () => {
    expect(MODES).toEqual(['scene', 'panel', 'character', 'object', 'sticker']);
    expect(OBJECT_KINDS.map((k) => k.id)).toEqual(['cave', 'building', 'nature', 'vehicle', 'animal', 'tool', 'food', 'other']);
    expect(objectKind('nope').id).toBe('other');
    expect(Object.isFrozen(OBJECT_KINDS)).toBe(true);
  });
  it('builds a 3D-looking object request on white', () => {
    expect(buildRequest({ mode: 'object', kind: 'vehicle', what: 'a flying bus!', shape: describeShape(1600, 1600), style: 'blocky' })).toBe(
      "A picture for a children's comic. All names are made-up comic characters, not real or famous people. "
      + "Please draw one vehicle for a kids' comic: a flying bus. "
      + 'Make it look 3D: smooth shading, depth and a soft shadow just under it, like a toy or a game model, but drawn, not a photo. '
      + 'Style: blocky cartoon, square boxy shapes, dark outline. Show the whole thing, centred, with a little space around it. '
      + 'Plain white background, no text, no people, no other objects. '
      + 'Studio light from the top left, soft shadow under it, real material texture, three-quarter view. '
      + 'Do not draw any words or speech bubbles. '
      + 'Shape: square 1:1 picture, 1600 x 1600, or the closest size you can. Friendly and right for children.',
    );
  });
  it('fills in an example, keeps weapons toy-like and finds the kind again', () => {
    const shape = describeShape(1600, 1600);
    const tool = buildRequest({ mode: 'object', kind: 'tool', what: '', shape, style: 'nope' });
    expect(tool).toMatch(/Please draw one cartoon weapon or tool \(toy-like, no blood\) for a kids' comic: a shiny cartoon sword\. /);
    expect(tool).toContain('Style: bright cartoon, round friendly shapes, clear dark outline.');
    expect(objectKindIn(tool)).toBe('tool');
    const portal = buildRequest({ mode: 'object', kind: 'other', what: 'a treasure chest', shape, style: 'blockworld' });
    expect(portal).toContain('portal, a treasure chest or a crystal');
    expect(portal).toContain('built from cubes');
    expect(objectKindIn(portal)).toBe('other');
    for (const k of OBJECT_KINDS) expect(objectKindIn(buildRequest({ mode: 'object', kind: k.id, what: 'x', shape, style: 'cartoon' }))).toBe(k.id);
    expect(objectKindIn('something else')).toBe('other');
  });
  it('asks for a character with the My characters words, wrapped like every request', () => {
    const character = { who: 'a friendly robot', clothes: 'a red scarf', colours: 'silver and blue', pose: 'waving', style: 'cute' };
    const text = buildRequest({ mode: 'character', character });
    expect(text).toBe(`${SAFETY_LINE} ${buildPrompt(character)} ${FRIENDLY_LINE}`);
    expect(text.startsWith(SAFETY_LINE)).toBe(true);
    expect(text.endsWith(FRIENDLY_LINE)).toBe(true);
    expect(text).toContain('friendly robot');
    expect(text).toContain('Plain white background');
    expect(text).toContain('All names are made-up comic characters, not real or famous people.');
    expect(buildRequest({ mode: 'character' })).toBe(`${SAFETY_LINE} ${buildPrompt({})} ${FRIENDLY_LINE}`);
  });
  it('tells the child where each picture goes', () => {
    expect(Object.keys(STEPS_FOR)).toEqual(['scene', 'panel', 'character', 'object', 'sticker']);
    for (const mode of MODES) expect(STEPS_FOR[mode][0]).toBe('Paste the words in ChatGPT.');
    expect(STEPS_FOR.character[2]).toMatch(/My stuff/);
    expect(STEPS_FOR.object[2]).toMatch(/Objects/);
    for (const mode of ['scene', 'panel']) {
      expect(STEPS_FOR[mode][2]).toBe('Come back here and press Ctrl+V. The picture goes into the panel you chose.');
    }
    for (const mode of MODES) expect(STEPS_FOR[mode][2]).toMatch(/^Come back here/);
  });
});

describe('realism, light and camera', () => {
  const shape = describeShape(1600, 900);
  const STYLES = Object.keys(STYLE_WORDS);
  const LIGHT_KEYS = [...Object.keys(LIGHTS), 'nope'];
  const CAMERA_KEYS = [...Object.keys(CAMERAS), 'nope'];
  const FLAT_MODES = ['scene', 'panel', 'object'];
  // A 40-line story: 1 narration, 8 captions, 16 spoken lines, 15 bubbles.
  const longStory = {
    narration: 'n'.repeat(120),
    captions: Array.from({ length: 8 }, (_, i) => `caption ${i} `.repeat(10)),
    dialogue: Array.from({ length: 16 }, (_, i) => ({ speaker: `Kid${i}`, text: 'd'.repeat(60) })),
    speech: Array.from({ length: 15 }, () => 's'.repeat(60)),
    characters: [],
  };
  const times = (text, part) => text.split(part).length - 1;
  const characters = Array.from({ length: 6 }, (_, i) => ({ name: `Kid${i}`, looks: 'z'.repeat(60) }));

  it('names every light and camera choice with fixed words', () => {
    expect(Object.keys(LIGHTS)).toEqual(['day', 'sunset', 'night', 'cave']);
    expect(Object.keys(CAMERAS)).toEqual(['eye', 'above', 'close', 'far']);
    expect(Object.keys(REALISM_WORDS)).toEqual(['scene', 'panel', 'object']);
    for (const key of Object.keys(LIGHTS)) expect(LIGHTS[key]).toMatch(/\.$/);
    for (const key of Object.keys(CAMERAS)) expect(CAMERAS[key]).toMatch(/\.$/);
    for (const mode of FLAT_MODES) expect(REALISM_WORDS[mode]).toMatch(/\.$/);
    expect(Object.isFrozen(LIGHTS)).toBe(true);
    expect(Object.isFrozen(CAMERAS)).toBe(true);
    expect(Object.isFrozen(REALISM_WORDS)).toBe(true);
  });

  it('keeps every request inside 1500 with its fixed sentences whole, in every mode', () => {
    const picker = { who: 'a friendly robot', clothes: 'a red scarf', colours: 'silver and blue', pose: 'jumping', style: 'cute' };
    for (const mode of MODES) {
      for (const style of STYLES) {
        for (const light of [undefined, ...LIGHT_KEYS]) {
          for (const camera of [undefined, ...CAMERA_KEYS]) {
            const text = buildRequest({
              mode, what: 'a'.repeat(600), shape, style, story: longStory, characters, kind: 'other', light, camera, character: picker,
            });
            expect(text.length).toBeLessThanOrEqual(MAX_REQUEST);
            // Every mode, the character one too, starts with the safety line and
            // ends with the friendly line.
            expect(text.startsWith(SAFETY_LINE)).toBe(true);
            expect(text.endsWith(FRIENDLY_LINE)).toBe(true);
            expect(text).not.toMatch(/minecraft|photo of a real/i);
            // The picture modes keep the no-words line and the realism words,
            // the character words are the My characters prompt's own.
            if (mode !== 'character') {
              expect(text).toContain(NO_WORDS_LINE);
              // A picked camera replaces the realism sentence's own camera
              // clause and a picked light its own light clause; an unknown one
              // adds nothing, so the sentence stays whole.
              const pickedCamera = Object.prototype.hasOwnProperty.call(CAMERAS, camera);
              const pickedLight = Object.prototype.hasOwnProperty.call(LIGHTS, light);
              const realism = realismSentence(mode, { light: pickedLight, camera: pickedCamera });
              expect(text).toContain(realism);
              expect(text).not.toMatch(/real person/i);
            } else {
              expect(text).toContain('Plain white background');
            }
          }
        }
      }
    }
  });

  it('never says two camera sentences: a picked camera replaces the default one', () => {
    const seen = (text) => times(text.toLowerCase(), 'camera');
    // With no camera picked, the realism sentence's own camera is the only one.
    for (const mode of ['scene', 'panel']) {
      expect(seen(buildRequest({ mode, what: 'a big tree', shape, style: 'cartoon' }))).toBe(1);
      for (const style of STYLES) {
        for (const camera of Object.keys(CAMERAS)) {
          const text = buildRequest({ mode, what: 'a big tree', shape, style, story: longStory, characters, camera });
          expect(seen(text)).toBe(1);
          expect(text).toContain(CAMERAS[camera]);
        }
      }
    }
    // The two pairs the review found contradicting each other.
    const scene = buildRequest({ mode: 'scene', what: 'a village', shape, style: 'cartoon', camera: 'above' });
    expect(scene).toContain(CAMERAS.above);
    expect(scene).not.toContain('eye-level camera');
    const panel = buildRequest({ mode: 'panel', what: 'a race', shape, style: 'cartoon', camera: 'eye' });
    expect(panel).toContain(CAMERAS.eye);
    expect(panel).not.toContain('Camera a little above eye level');
    // An unknown camera adds nothing, so the realism sentence keeps its own.
    const unknown = buildRequest({ mode: 'panel', what: 'a race', shape, style: 'cartoon', camera: 'nope' });
    expect(unknown).toContain(REALISM_WORDS.panel);
    expect(seen(unknown)).toBe(1);
    // The object request never has a camera picker at all.
    expect(seen(buildRequest({ mode: 'object', kind: 'other', what: 'a crystal', shape, style: 'cartoon', camera: 'close' }))).toBe(0);
  });

  it('never says two lights: a picked light replaces the realism sentence\'s own', () => {
    const ownLight = { scene: 'Soft natural light from one side', panel: 'characters lit by the same light' };
    // The two exported tables are the composer's own words, so they cannot drift.
    for (const mode of ['scene', 'panel']) {
      expect(REALISM_WORDS[mode]).toBe(realismSentence(mode));
      expect(REALISM_WORDS_NO_CAMERA[mode]).toBe(realismSentence(mode, { camera: true }));
    }
    for (const mode of ['scene', 'panel']) {
      const base = { mode, what: 'a big tree', shape, style: 'cartoon', story: null, characters: [] };
      // With no light picked, the realism sentence keeps its own light.
      expect(buildRequest(base)).toContain(ownLight[mode]);
      for (const light of Object.keys(LIGHTS)) {
        for (const camera of [undefined, ...Object.keys(CAMERAS)]) {
          const text = buildRequest({ ...base, light, camera });
          expect(times(text, LIGHTS[light])).toBe(1);
          // The mode's own light clause is gone, so only one light is asked for.
          expect(text).not.toContain(ownLight[mode]);
          expect(text).toContain(realismSentence(mode, { light: true, camera: Boolean(camera) }));
        }
      }
    }
    // The two pairs the review found contradicting each other: Night over the
    // scene's soft natural light, and Cave glow over the panel's shared light.
    const night = buildRequest({ mode: 'scene', what: 'a forest', shape, style: 'cartoon', light: 'night' });
    expect(night).toContain(LIGHTS.night);
    expect(night).not.toContain('Soft natural light');
    const cave = buildRequest({ mode: 'panel', what: 'a chase', shape, style: 'cartoon', light: 'cave' });
    expect(cave).toContain(LIGHTS.cave);
    expect(cave).not.toContain('lit by the same light');
    // An unknown light adds nothing and leaves the mode's own light in place.
    for (const mode of ['scene', 'panel']) {
      expect(buildRequest({ mode, what: 'a tree', shape, style: 'cartoon', light: 'nope' })).toContain(REALISM_WORDS[mode]);
    }
    // The object request has no light picker, so its studio light is always one.
    expect(buildRequest({ mode: 'object', kind: 'other', what: 'a crystal', shape, style: 'cartoon', light: 'night' }))
      .toContain(REALISM_WORDS.object);
  });

  it('adds the chosen light and camera words exactly once, and nothing for an unknown one', () => {
    for (const mode of ['scene', 'panel']) {
      for (const style of STYLES) {
        const base = { mode, what: 'a big tree', shape, style, story: null, characters: [] };
        const night = buildRequest({ ...base, light: 'night' });
        expect(times(night, LIGHTS.night)).toBe(1);
        expect(times(buildRequest({ ...base, light: 'day' }), LIGHTS.day)).toBe(1);
        expect(times(buildRequest({ ...base, light: 'sunset' }), LIGHTS.sunset)).toBe(1);
        expect(times(buildRequest({ ...base, light: 'cave' }), LIGHTS.cave)).toBe(1);
        const plain = buildRequest(base);
        for (const key of Object.keys(LIGHTS)) expect(times(plain, LIGHTS[key])).toBe(0);
        for (const key of Object.keys(CAMERAS)) expect(times(plain, CAMERAS[key])).toBe(0);
        expect(times(buildRequest({ ...base, light: 'nope' }), LIGHTS.night)).toBe(0);
        for (const key of Object.keys(CAMERAS)) {
          expect(times(buildRequest({ ...base, camera: key }), CAMERAS[key])).toBe(1);
        }
        expect(times(buildRequest({ ...base, camera: 'nope' }), CAMERAS.close)).toBe(0);
        expect(times(buildRequest({ ...base, light: 'night', camera: 'far' }), LIGHTS.night)).toBe(1);
        expect(times(buildRequest({ ...base, light: 'night', camera: 'far' }), CAMERAS.far)).toBe(1);
      }
    }
  });

  it('leaves the object request on its fixed studio light and three-quarter view', () => {
    const withPickers = buildRequest({ mode: 'object', kind: 'other', what: 'a crystal', shape, style: 'cartoon', light: 'night', camera: 'close' });
    const without = buildRequest({ mode: 'object', kind: 'other', what: 'a crystal', shape, style: 'cartoon' });
    expect(withPickers).toBe(without);
    for (const key of Object.keys(LIGHTS)) expect(times(withPickers, LIGHTS[key])).toBe(0);
    for (const key of Object.keys(CAMERAS)) expect(times(withPickers, CAMERAS[key])).toBe(0);
  });

  it('asks for detailed cube textures in the block world words, with no game names', () => {
    for (const words of [STYLE_WORDS.blockworld, OBJECT_STYLE_WORDS.blockworld]) {
      expect(words).toContain('detailed textures on each cube, soft realistic light');
      expect(words).toContain('original design');
      expect(words).toMatch(/cubes/);
      expect(words).not.toMatch(/minecraft|creeper|mojang/i);
    }
    const scene = buildRequest({ mode: 'scene', what: 'a village', shape, style: 'blockworld' });
    const object = buildRequest({ mode: 'object', kind: 'building', what: 'a hut', shape, style: 'blockworld' });
    expect(scene).toContain('detailed textures on each cube, soft realistic light');
    expect(object).toContain('detailed textures on each cube, soft realistic light');
  });

  it('keeps even the longest character request inside 1500', () => {
    const text = buildRequest({
      mode: 'character',
      character: { who: 'w'.repeat(60), clothes: 'c'.repeat(60), colours: 'x'.repeat(60), pose: 'jumping', style: 'cute' },
    });
    expect(text.length).toBeLessThanOrEqual(MAX_REQUEST);
    expect(text).not.toMatch(/minecraft|photo of a real/i);
    expect(text).toContain("not a real person");
  });
});