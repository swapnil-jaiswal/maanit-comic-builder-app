import { describe, it, expect, vi } from 'vitest';
import { createComic, validateComic } from '../src/format/comic.js';
import { parseChatLink, validateChatgpt, CHATGPT_HOME, MAX_CHAT_URL, WRONG_LINK, ISO_DATE_TIME } from '../src/format/chatgpt.js';

const errs = (fn) => { const e = []; fn((p, m) => e.push(`${p}: ${m}`)); return e; };
const CHAT = 'https://chatgpt.com/c/6759a1b2-0c3d-8000-9e1f-123456789abc';
const PROJECT = 'https://chatgpt.com/g/g-p-67a1b2c3d4e5f60718293a4b5c6d7e8f-my-story/project';
const PROJECT_CHAT = 'https://chatgpt.com/g/g-p-67a1b2c3d4e5f60718293a4b5c6d7e8f-my-story/c/6759a1b2-0c3d-8000';

describe('parseChatLink', () => {
  it('constants', () => {
    expect(CHATGPT_HOME).toBe('https://chatgpt.com/');
    expect(MAX_CHAT_URL).toBe(300);
    expect(WRONG_LINK.startsWith('That is not a ChatGPT chat link. It starts with https://chatgpt.com/c/')).toBe(true);
  });
  it('a normal chat', () => {
    expect(parseChatLink(CHAT)).toEqual({ url: CHAT, kind: 'chat' });
  });
  it('a project and a chat inside a project', () => {
    expect(parseChatLink(PROJECT)).toEqual({ url: PROJECT, kind: 'project' });
    expect(parseChatLink(PROJECT_CHAT)).toEqual({ url: PROJECT_CHAT, kind: 'projectChat' });
  });
  it('trims, strips query, hash and one trailing slash', () => {
    expect(parseChatLink(`  ${CHAT}/?model=gpt-4o#end \n`)).toEqual({ url: CHAT, kind: 'chat' });
    expect(parseChatLink(`${PROJECT}?tab=chats`).url).toBe(PROJECT);
  });
  it('rewrites chat.openai.com and lowercases the host', () => {
    expect(parseChatLink('https://chat.openai.com/c/abc-123').url).toBe('https://chatgpt.com/c/abc-123');
    expect(parseChatLink('https://ChatGPT.com/c/AbC_123').url).toBe('https://chatgpt.com/c/AbC_123');
  });
  it.each([
    'http://chatgpt.com/c/abc',
    'https://chatgpt.com/',
    'https://chatgpt.com',
    'https://chatgpt.com/c/',
    'https://chatgpt.com/c/abc/def',
    'https://chatgpt.com/c/ab%2Fcd',
    'https://chatgpt.com/c/ab.cd',
    'https://www.chatgpt.com/c/abc',
    'https://chatgpt.com.evil.example/c/abc',
    'https://evil.example/c/abc',
    'https://evil.example/?u=https://chatgpt.com/c/abc',
    'https://user:pw@chatgpt.com/c/abc',
    'https://chatgpt.com:8443/c/abc',
    'https://chatgpt.com/g/g-abc123/project',
    'https://chatgpt.com/g/g-abc123/c/abc',
    'https://chatgpt.com/g/G-P-abc/project',
    'https://chatgpt.com/g/g-p-abc',
    'https://chatgpt.com/g/g-p-abc/project/extra',
    'https://chatgpt.com/share/abc',
    'https://chatgpt.com/gpts',
    'chatgpt.com/c/abc',
    'javascript:alert(1)//chatgpt.com/c/abc',
    'data:text/html,https://chatgpt.com/c/abc',
    `https://chatgpt.com/c/${'a'.repeat(101)}`,
    `https://chatgpt.com/c/abc?x=${'y'.repeat(400)}`,
    'see https://chatgpt.com/c/abc',
    '',
    '   ',
  ])('refuses %s', (text) => {
    expect(parseChatLink(text)).toBeNull();
  });
  it('refuses non-strings without throwing', () => {
    for (const v of [null, undefined, 42, {}, [], true]) expect(parseChatLink(v)).toBeNull();
  });
});

describe('validateChatgpt', () => {
  const at = '2026-12-11T10:00:00.000Z';
  it('accepts a kept chat, a project, unknown extra keys', () => {
    expect(errs((err) => validateChatgpt({ url: CHAT, savedAt: at }, err))).toEqual([]);
    expect(errs((err) => validateChatgpt({ url: PROJECT, savedAt: '2026-12-11T15:30:00+05:30', later: 1 }, err))).toEqual([]);
  });
  it('not an object', () => {
    for (const v of [null, 'x', 3, []]) expect(errs((err) => validateChatgpt(v, err)).join()).toMatch(/^chatgpt:/);
  });
  it('bad or non-canonical url', () => {
    for (const url of ['https://evil.example/c/x', `${CHAT}?x=1`, `${CHAT}/`, 'https://chat.openai.com/c/abc', 7, undefined]) {
      expect(errs((err) => validateChatgpt({ url, savedAt: at }, err)).join()).toMatch(/chatgpt\.url/);
    }
  });
  it('bad savedAt', () => {
    for (const savedAt of [undefined, 'today', '2026-12-11', 5]) {
      expect(errs((err) => validateChatgpt({ url: CHAT, savedAt }, err)).join()).toMatch(/chatgpt\.savedAt/);
    }
  });
});

describe('validateComic', () => {
  it('an old comic (no chatgpt) still validates', () => {
    expect(validateComic(createComic('t')).ok).toBe(true);
  });
  it('checks comic.chatgpt when present', () => {
    const good = createComic('t');
    good.chatgpt = { url: CHAT, savedAt: '2026-12-11T10:00:00.000Z' };
    expect(validateComic(good)).toEqual({ ok: true, errors: [] });
  });
  it('a bad comic.chatgpt is dropped, not a reason to refuse the comic', () => {
    // A newer build (a wider gate) or a hand-edited file must not cost the
    // child the whole comic over one private link: it is warned about, left
    // out of the loaded object, and the comic validates.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const bad of [
        { url: 'https://evil.example/c/x', savedAt: '2026-12-11T10:00:00.000Z' },
        { url: CHAT, savedAt: 'yesterday' },
        'not an object',
        null,
      ]) {
        const c = createComic('t');
        c.chatgpt = bad;
        expect(validateComic(c)).toEqual({ ok: true, errors: [] });
        expect('chatgpt' in c).toBe(false);
      }
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
  it('a good chatgpt is kept untouched, and no warning is made', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const c = createComic('t');
      const kept = { url: CHAT, savedAt: '2026-12-11T10:00Z' }; // seconds optional
      c.chatgpt = { ...kept };
      expect(validateComic(c)).toEqual({ ok: true, errors: [] });
      expect(c.chatgpt).toEqual(kept);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe('ISO_DATE_TIME: one date-time rule for chatgpt.savedAt and scene.at', () => {
  it('seconds are optional; a date with no time is not a date-time', () => {
    expect(ISO_DATE_TIME.test('2026-12-11T10:00Z')).toBe(true);
    expect(ISO_DATE_TIME.test('2026-12-11T10:00:00Z')).toBe(true);
    expect(ISO_DATE_TIME.test('2026-12-11T10:00:00.123+05:30')).toBe(true);
    expect(ISO_DATE_TIME.test('2026-12-11 10:00:00Z')).toBe(false);
    expect(ISO_DATE_TIME.test('2026-12-11T10:00')).toBe(false);
  });
  it('continuity.js reads scene.at with that same rule', async () => {
    const { validateScene } = await import('../src/format/continuity.js');
    // Seconds are optional for a scene too: the two fields cannot drift apart.
    expect(errs((err) => validateScene({ at: '2026-12-11T10:00Z' }, 's', err))).toEqual([]);
  });
});
