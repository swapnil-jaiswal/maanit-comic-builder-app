import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

// K1's parser is mocked so this piece needs nothing built by K1 (the real one
// replaces it at the join; the INTEGRATION spec covers the pair).
vi.mock('../../src/format/chatgpt.js', () => ({
  CHATGPT_HOME: 'https://chatgpt.com/',
  WRONG_LINK: 'That is not a ChatGPT chat link. It starts with https://chatgpt.com/c/ (test).',
  MAX_CHAT_URL: 300,
  parseChatLink(text) {
    if (typeof text !== 'string') return null;
    const t = text.trim().replace(/[?#].*$/, '').replace(/\/$/, '');
    return /^https:\/\/chatgpt\.com\/c\/[\w-]{1,100}$/.test(t) ? { url: t, kind: 'chat' } : null;
  },
  validateChatgpt() {},
}));

const { Editor } = await import('../../src/core/editor.js');
const { createComic } = await import('../../src/format/comic.js');
const { chatUrlFor, hasChat, setChatCommand, keepChat, forgetChat, CHATGPT_HOME, WRONG_LINK } =
  await import('../../src/packages/aipicture/chat/link.js');
const { CHATGPT_URL } = await import('../../src/packages/mychars/prompt.js');
const { ComicFullError } = await import('../../src/core/sizeBudget.js');

const URL1 = 'https://chatgpt.com/c/abc-123';
const URL2 = 'https://chatgpt.com/c/def-456';
const NOW = new Date('2026-12-11T10:00:00.000Z');

describe('chatUrlFor / hasChat', () => {
  it('home for anything without a valid chat', () => {
    for (const c of [null, undefined, {}, { chatgpt: null }, { chatgpt: 'x' }, { chatgpt: {} },
      { chatgpt: { url: 'https://evil.example/c/x' } }, { chatgpt: { url: `${URL1}?x=1` } }]) {
      expect(chatUrlFor(c)).toBe(CHATGPT_HOME);
      expect(hasChat(c)).toBe(false);
    }
  });
  it("the comic's own chat", () => {
    const c = { chatgpt: { url: URL1, savedAt: NOW.toISOString() } };
    expect(chatUrlFor(c)).toBe(URL1);
    expect(hasChat(c)).toBe(true);
  });
});

describe('setChatCommand', () => {
  it('sets and undoes exactly', () => {
    const comic = createComic('t');
    const cmd = setChatCommand(comic, URL1, NOW);
    expect(cmd.label).toBe('chat link');
    expect(cmd.kind).toBe('setChat');
    cmd.do();
    expect(comic.chatgpt).toEqual({ url: URL1, savedAt: '2026-12-11T10:00:00.000Z' });
    cmd.undo();
    expect('chatgpt' in comic).toBe(false);
  });
  it('replaces and forgets, restoring the earlier value on undo', () => {
    const comic = createComic('t');
    const before = { url: URL1, savedAt: '2026-01-01T00:00:00.000Z', later: 1 };
    comic.chatgpt = before;
    const replace = setChatCommand(comic, URL2, NOW);
    replace.do();
    expect(comic.chatgpt.url).toBe(URL2);
    replace.undo();
    expect(comic.chatgpt).toBe(before);
    const forget = setChatCommand(comic, null);
    forget.do();
    expect('chatgpt' in comic).toBe(false);
    forget.undo();
    expect(comic.chatgpt).toBe(before);
  });
  it('refuses a non-canonical link at creation', () => {
    expect(() => setChatCommand(createComic('t'), 'https://evil.example/c/x')).toThrow(WRONG_LINK);
    expect(() => setChatCommand(createComic('t'), `${URL1}?x=1`)).toThrow(WRONG_LINK);
  });
});

describe('keepChat / forgetChat', () => {
  it('keeps a pasted link as ONE undoable step', () => {
    const editor = new Editor({ comic: createComic('t') });
    expect(keepChat(editor, `  ${URL1}?model=x `)).toEqual({ ok: true, url: URL1 });
    expect(editor.comic.chatgpt.url).toBe(URL1);
    expect(chatUrlFor(editor.comic)).toBe(URL1);
    editor.stack.undo();
    expect('chatgpt' in editor.comic).toBe(false);
    expect(editor.stack.canUndo).toBe(false);
  });
  it('a wrong paste changes nothing', () => {
    const editor = new Editor({ comic: createComic('t') });
    expect(keepChat(editor, 'https://evil.example/c/x')).toEqual({ ok: false, message: WRONG_LINK });
    expect(keepChat(editor, '')).toEqual({ ok: false, message: WRONG_LINK });
    expect(editor.stack.canUndo).toBe(false);
    expect('chatgpt' in editor.comic).toBe(false);
  });
  it('forgets as ONE undoable step; nothing to forget is a no-op', () => {
    const editor = new Editor({ comic: createComic('t') });
    expect(forgetChat(editor)).toEqual({ ok: false, message: '' });
    expect(editor.stack.canUndo).toBe(false);
    keepChat(editor, URL1);
    expect(forgetChat(editor)).toEqual({ ok: true, message: '' });
    expect(chatUrlFor(editor.comic)).toBe(CHATGPT_HOME);
    editor.stack.undo();
    expect(chatUrlFor(editor.comic)).toBe(URL1);
  });
  it('a full comic: the refusal comes back as its sentence, never a thrown press', () => {
    // guardGrowth throws ComicFullError at the 8 MB ceiling; the ✨ press must
    // read that sentence instead of dying inside the click handler.
    const full = 'This comic is full. Rub something out or delete a frame or a page.';
    const editor = {
      comic: { id: 'c1' },
      stack: { execute: () => { throw new ComicFullError(full); } },
    };
    expect(keepChat(editor, URL1)).toEqual({ ok: false, message: full });
    expect('chatgpt' in editor.comic).toBe(false);
    editor.comic.chatgpt = { url: URL1, savedAt: NOW.toISOString() };
    expect(forgetChat(editor)).toEqual({ ok: false, message: full });
    expect(editor.comic.chatgpt).toEqual({ url: URL1, savedAt: NOW.toISOString() });
  });
  it('any other failure still escapes, so a real bug is not swallowed', () => {
    const editor = { comic: { id: 'c1' }, stack: { execute: () => { throw new Error('boom'); } } };
    expect(() => keepChat(editor, URL1)).toThrow('boom');
    editor.comic.chatgpt = { url: URL1, savedAt: NOW.toISOString() };
    expect(() => forgetChat(editor)).toThrow('boom');
  });
});

describe('one address only', () => {
  it('mychars/prompt.js CHATGPT_URL comes from the shared helper', () => {
    expect(CHATGPT_URL).toBe('https://chatgpt.com/');
    const src = readFileSync('src/packages/mychars/prompt.js', 'utf8');
    expect(src).not.toMatch(/['"`]https:\/\/chatgpt\.com/);
  });
  it('link.js keeps no address of its own', () => {
    const src = readFileSync('src/packages/aipicture/chat/link.js', 'utf8');
    expect(src).not.toMatch(/['"`]https:\/\/chatgpt\.com/);
  });
});
