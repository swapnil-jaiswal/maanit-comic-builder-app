import { describe, it, expect } from 'vitest';
import {
  POSES, STYLES, MAX_PROMPT_FIELD, DEFAULT_STYLE, DEFAULT_PROMPT_POSE, CHATGPT_URL, COPY_MESSAGE, STEPS,
  buildPrompt, buildPosePrompt, buildPoseNotice,
} from '../../src/packages/mychars/prompt.js';

/** How every prompt opens: the character is made up, not somebody real. */
const START = "A made-up cartoon character for a kids' comic (not a real person)";

/** The prompt the brief asks for, word for word (and the safety sentence every request ends with). */
const EXAMPLE = `${START}: a friendly robot, wearing a red cape, `
  + 'main colours blue and silver. Full body, standing, facing the viewer. '
  + 'Plain white background, no shadow, no text, no other objects. Bright flat colours, clear dark outline. '
  + 'All names are made-up comic characters, not real or famous people.';

describe('buildPrompt', () => {
  it('writes the example sentence', () => {
    expect(buildPrompt({
      who: 'a friendly robot', clothes: 'a red cape', colours: 'blue and silver', pose: 'standing', style: 'cartoon',
    })).toBe(EXAMPLE);
  });

  it('asks for a made-up character, not a real person', () => {
    const text = buildPrompt({ who: 'a friendly robot' });
    expect(text.startsWith(`${START}: a friendly robot.`)).toBe(true);
    expect(text).toContain('not a real person');
    // The old wording, which a model may read as a portrait request, is gone.
    expect(text).not.toMatch(/^A cartoon character for a kids' comic/);
  });

  it('leaves every empty field out cleanly', () => {
    expect(buildPrompt({})).toBe(`${START}. `
      + 'Full body, facing the viewer. '
      + 'Plain white background, no shadow, no text, no other objects. Bright flat colours, clear dark outline. '
      + 'All names are made-up comic characters, not real or famous people.');
    expect(buildPrompt()).toBe(buildPrompt({}));
    expect(buildPrompt({ who: '', clothes: '  ', colours: null, pose: undefined, style: undefined })).toBe(buildPrompt({}));
  });

  it('always says the names are made up (review fix 3)', () => {
    expect(buildPrompt({})).toContain('All names are made-up comic characters, not real or famous people.');
    expect(buildPrompt({ who: 'Zed' })).toContain('All names are made-up comic characters, not real or famous people.');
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
    expect(text).toContain(`${START}: a robot, wearing a red cape, main colours blue and silver.`);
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

  it('turns invisible format characters into spaces', () => {
    // A zero-width space, a soft hyphen, a left-to-right mark and a byte-order
    // mark are all \p{Cf}: invisible, and not whitespace to \s.
    const text = buildPrompt({ who: 'a\u200Bfriendly\u00ADrobot\u200E waving\uFEFF' });
    expect(text).toContain(': a friendly robot waving.');
    expect(text).not.toMatch(/\p{Cf}/u);
    // A field of nothing but invisible characters adds no clause at all.
    expect(buildPrompt({ who: '\u200B\uFEFF\u200E' })).toBe(buildPrompt({}));
    expect(buildPrompt({ clothes: '\u00AD' })).toBe(buildPrompt({}));
  });

  it('drops a full stop or other punctuation at the end of a field', () => {
    expect(buildPrompt({ who: 'a robot.' })).toContain(': a robot. Full body');
    expect(buildPrompt({ who: 'a robot...' })).toContain(': a robot. Full body');
    expect(buildPrompt({ who: 'a robot!' })).toContain(': a robot. Full body');
    expect(buildPrompt({ who: 'a robot, waving?' })).toContain(': a robot, waving. Full body');
    expect(buildPrompt({ who: 'a robot . ' })).toContain(': a robot. Full body');
    // Punctuation inside the field stays where the child put it.
    expect(buildPrompt({ who: 'a robot, tall' })).toContain(': a robot, tall. Full body');
    expect(buildPrompt({ clothes: 'a red cape!', colours: 'blue; silver' }))
      .toContain(', wearing a red cape, main colours blue; silver.');
  });

  it('takes only a listed style, and falls back to cartoon', () => {
    expect(buildPrompt({ style: 'pixel art' })).toMatch(/^A made-up pixel art character for a kids' comic \(not a real person\)\./);
    expect(buildPrompt({ style: 'Comic Book' })).toMatch(/^A made-up comic book character for a kids' comic \(not a real person\)\./);
    expect(buildPrompt({ style: 'robot-style' })).toMatch(new RegExp(`^A made-up ${DEFAULT_STYLE} character`));
    expect(buildPrompt({ style: 'oil painting' })).toMatch(new RegExp(`^A made-up ${DEFAULT_STYLE} character`));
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

  it('drops the number that only kept two pose names apart', () => {
    expect(buildPosePrompt('standing 2')).toBe('Same character as before, same look and colours, now standing. '
      + 'Full body, plain white background, no shadow, no text.');
    expect(buildPosePrompt('standing 2.')).toContain('now standing.');
    expect(buildPosePrompt('  standing   12 ')).toContain('now standing.');
    // A number at the end always comes off: it is the dialog's way of keeping
    // two pose names apart, and a bare number means nothing to ChatGPT.
    expect(buildPosePrompt('turning 180')).toContain('now turning.');
    // A number inside the words is part of the pose, so it stays.
    expect(buildPosePrompt('6 arms up')).toContain('now 6 arms up.');
    // A name that is only a number leaves nothing to ask for.
    expect(buildPosePrompt('2')).toContain(`now ${DEFAULT_PROMPT_POSE}.`);
  });
});

describe('buildPoseNotice', () => {
  it('sends the child back to the chat the character was made in', () => {
    expect(buildPoseNotice('Robo')).toBe('Paste this in the same ChatGPT chat where you made Robo. '
      + "If you can't find it, start a new chat and attach the picture of Robo first.");
  });

  it('still reads when the name is empty', () => {
    expect(buildPoseNotice('')).toContain('where you made your character.');
    expect(buildPoseNotice()).toContain('the picture of your character first');
  });
});

describe('the lists and the words the dialog shows', () => {
  it('lists the poses and styles the brief names', () => {
    expect(POSES).toEqual(['standing', 'waving', 'running', 'jumping', 'sitting', 'pointing', 'surprised', 'laughing', 'seen from the side', 'from behind']);
    expect(STYLES).toEqual(['cartoon', 'comic book', 'cute', 'pixel art']);
    // A robot is a character, not a style.
    expect(STYLES.some((s) => s.indexOf('robot') >= 0)).toBe(false);
    expect(POSES).toContain(DEFAULT_PROMPT_POSE);
    expect(STYLES).toContain(DEFAULT_STYLE);
  });

  it('points at the real site and keeps the copy and step wording', () => {
    expect(CHATGPT_URL).toBe('https://chatgpt.com/');
    expect(COPY_MESSAGE).toBe('Press Ctrl+C to copy the words, then open ChatGPT.');
    // The steps are a list of three, shown only once the words are copied.
    expect(STEPS).toEqual([
      'Paste the words in ChatGPT.',
      'Right-click the picture → Copy image.',
      'Come back here and press Ctrl+V.',
    ]);
  });
});
