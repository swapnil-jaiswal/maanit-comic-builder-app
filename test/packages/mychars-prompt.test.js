import { describe, it, expect } from 'vitest';
import {
  POSES, STYLES, MAX_PROMPT_FIELD, DEFAULT_STYLE, DEFAULT_PROMPT_POSE, CHATGPT_URL, COPY_MESSAGE, STEPS_LINE,
  buildPrompt, buildPosePrompt,
} from '../../src/packages/mychars/prompt.js';

/** The prompt the brief asks for, word for word. */
const EXAMPLE = "A cartoon character for a kids' comic: a friendly robot, wearing a red cape, "
  + 'main colours blue and silver. Full body, standing, facing the viewer. '
  + 'Plain white background, no shadow, no text, no other objects. Bright flat colours, clear dark outline.';

describe('buildPrompt', () => {
  it('writes the example sentence', () => {
    expect(buildPrompt({
      who: 'a friendly robot', clothes: 'a red cape', colours: 'blue and silver', pose: 'standing', style: 'cartoon',
    })).toBe(EXAMPLE);
  });

  it('leaves every empty field out cleanly', () => {
    expect(buildPrompt({})).toBe("A cartoon character for a kids' comic. "
      + 'Full body, facing the viewer. '
      + 'Plain white background, no shadow, no text, no other objects. Bright flat colours, clear dark outline.');
    expect(buildPrompt()).toBe(buildPrompt({}));
    expect(buildPrompt({ who: '', clothes: '  ', colours: null, pose: undefined, style: '' })).toBe(buildPrompt({}));
  });

  it('never leaves a double space, an empty clause or "wearing ." behind', () => {
    const cases = [
      { who: 'a robot' },
      { clothes: 'a red cape' },
      { colours: 'blue' },
      { who: 'a robot', colours: 'blue' },
      { clothes: 'a cape', colours: 'green' },
      { who: ' ', clothes: ' ', colours: ' ' },
      { who: 'a\nrobot', clothes: 'a\t cape' },
    ];
    for (const fields of cases) {
      const text = buildPrompt(fields);
      expect(text).not.toMatch(/ {2}/);
      expect(text).not.toMatch(/,\s*,/);
      expect(text).not.toMatch(/wearing \./);
      expect(text).not.toMatch(/main colours \./);
      expect(text).not.toMatch(/^\s|\s$/);
      expect(text).toContain('Plain white background');
    }
  });

  it('adds clothes and colours in the right words', () => {
    const text = buildPrompt({ who: 'a robot', clothes: 'a red cape', colours: 'blue and silver' });
    expect(text).toContain("A cartoon character for a kids' comic: a robot, wearing a red cape, main colours blue and silver.");
  });

  it('caps a long field at 60 characters, without a trailing space', () => {
    const long = 'a'.repeat(40) + ' ' + 'b'.repeat(40);
    const text = buildPrompt({ who: long });
    const who = text.slice(text.indexOf(': ') + 2, text.indexOf('. Full body'));
    expect(who).toHaveLength(MAX_PROMPT_FIELD);
    expect(who).toBe(long.slice(0, MAX_PROMPT_FIELD).trim());
    expect(buildPrompt({ clothes: 'x'.repeat(200) })).not.toMatch(/ {2}/);
  });

  it('strips control characters instead of letting them reach ChatGPT', () => {
    const text = buildPrompt({ who: 'a\u0000friendly\nrobot\twith\u007f a cape' });
    expect(text).toContain(': a friendly robot with a cape.');
    // Nothing below a space, and no line break, survives.
    // eslint-disable-next-line no-control-regex
    expect(text).not.toMatch(/[\u0000-\u001f\u007f]/);
    expect(text.split('\n')).toHaveLength(1);
  });

  it('takes only a listed style, and falls back to cartoon', () => {
    expect(buildPrompt({ style: 'pixel art' })).toMatch(/^A pixel art character for a kids' comic\./);
    expect(buildPrompt({ style: 'Comic Book' })).toMatch(/^A comic book character for a kids' comic\./);
    expect(buildPrompt({ style: 'robot-style' })).toMatch(new RegExp(`^A ${DEFAULT_STYLE} character`));
    expect(buildPrompt({ style: 'oil painting' })).toMatch(new RegExp(`^A ${DEFAULT_STYLE} character`));
  });

  it('puts the pose in the body line', () => {
    expect(buildPrompt({ pose: 'jumping' })).toContain('Full body, jumping, facing the viewer.');
    expect(buildPrompt({ pose: '  high\nfive ' })).toContain('Full body, high five, facing the viewer.');
  });
});

describe('buildPosePrompt', () => {
  it('keeps the look and changes only the pose', () => {
    expect(buildPosePrompt('waving')).toBe('Same character as before, same look and colours, now waving. '
      + 'Full body, plain white background, no shadow, no text.');
  });

  it('falls back to standing when the pose field is empty', () => {
    expect(buildPosePrompt('')).toContain(`now ${DEFAULT_PROMPT_POSE}.`);
    expect(buildPosePrompt()).toContain(`now ${DEFAULT_PROMPT_POSE}.`);
    expect(buildPosePrompt('   ')).toContain(`now ${DEFAULT_PROMPT_POSE}.`);
  });

  it('cleans and caps the pose like the other fields', () => {
    const text = buildPosePrompt('waving\u0007 at\u0000 the\tviewer');
    expect(text).toContain('now waving at the viewer.');
    const long = buildPosePrompt('z'.repeat(200));
    expect(long).not.toContain('z'.repeat(MAX_PROMPT_FIELD + 1));
    expect(long).not.toMatch(/ {2}/);
  });
});

describe('the lists and the words the dialog shows', () => {
  it('lists the poses and styles the brief names', () => {
    expect(POSES).toEqual(['standing', 'waving', 'running', 'jumping', 'sitting', 'pointing', 'surprised', 'laughing']);
    expect(STYLES).toEqual(['cartoon', 'comic book', 'cute', 'pixel art']);
    // A robot is a character, not a style.
    expect(STYLES.some((s) => s.indexOf('robot') >= 0)).toBe(false);
    expect(POSES).toContain(DEFAULT_PROMPT_POSE);
    expect(STYLES).toContain(DEFAULT_STYLE);
  });

  it('points at the real site and keeps the copy and step wording', () => {
    expect(CHATGPT_URL).toBe('https://chatgpt.com/');
    expect(COPY_MESSAGE).toBe('Copy the words in the box yourself.');
    expect(STEPS_LINE).toBe('1. Paste the words in ChatGPT. 2. Download the picture. '
      + '3. Come back and press ➕ New character from a picture.');
  });
});
