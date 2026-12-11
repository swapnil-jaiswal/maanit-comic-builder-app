// @vitest-environment jsdom
/* global document, window, navigator */
/**
 * The ✨ dialog uses the comic's own chat (owner: K4). link.js (K2) and
 * card.js (K3) are mocked with small fakes that follow their contracts, so
 * this piece needs nothing built by K2/K3; the INTEGRATION spec joins them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const HOME = 'https://chatgpt.com/';
const WRONG = 'That is not a ChatGPT chat link. It starts with https://chatgpt.com/c/ (test).';

vi.mock('../../src/packages/aipicture/chat/link.js', () => {
  const ok = (t) => /^https:\/\/chatgpt\.com\/c\/[\w-]+$/.test(t);
  const setCmd = (comic, url) => {
    let had; let before;
    return {
      label: 'chat link', kind: 'setChat',
      do() { had = 'chatgpt' in comic; before = comic.chatgpt; if (url) comic.chatgpt = { url, savedAt: '2026-12-11T10:00:00.000Z' }; else delete comic.chatgpt; },
      undo() { if (had) comic.chatgpt = before; else delete comic.chatgpt; },
    };
  };
  const chatUrlFor = (c) => (c && c.chatgpt && ok(c.chatgpt.url) ? c.chatgpt.url : HOME);
  return {
    CHATGPT_HOME: HOME,
    WRONG_LINK: WRONG,
    chatUrlFor: vi.fn(chatUrlFor),
    hasChat: vi.fn((c) => chatUrlFor(c) !== HOME),
    setChatCommand: vi.fn(setCmd),
    keepChat: vi.fn((editor, text) => {
      const t = String(text || '').trim();
      if (!ok(t)) return { ok: false, message: WRONG };
      editor.stack.execute(setCmd(editor.comic, t));
      return { ok: true, url: t };
    }),
    forgetChat: vi.fn((editor) => {
      if (!editor.comic.chatgpt) return false;
      editor.stack.execute(setCmd(editor.comic, null));
      return true;
    }),
  };
});

vi.mock('../../src/packages/aipicture/chat/card.js', () => {
  const SAVED_LINE = '💬 This comic has its own ChatGPT chat ✓';
  return {
    ASK_TITLE: 'Keep using this ChatGPT chat for this comic?',
    ASK_STEPS: ['1', '2'],
    PASTE_LABEL: 'The ChatGPT chat link',
    KEEP_LABEL: '📌 Keep this chat',
    NOT_NOW_LABEL: 'Not now',
    SAVED_LINE,
    NEW_CHAT_LABEL: '🆕 New chat',
    PROJECT_HELP: 'Project',
    SAVED_CHAT_TIP: "Your comic's ChatGPT chat opens by itself, so it remembers the last picture.",
    renderChatCard: vi.fn((model, h) => {
      if (!model.saved && !model.asking) return null;
      const s = document.createElement('section');
      s.className = 'aipic-chat';
      s.dataset.chat = model.saved ? 'saved' : 'asking';
      const b = (t, fn) => { const x = document.createElement('button'); x.type = 'button'; x.textContent = t; x.addEventListener('click', fn); s.append(x); };
      if (model.saved) {
        const p = document.createElement('p'); p.textContent = SAVED_LINE; s.append(p);
        b('🆕 New chat', () => h.onNewChat());
      } else {
        const i = document.createElement('input'); i.name = 'aipic-chat-link'; i.value = model.draft || ''; s.append(i);
        if (model.message) { const p = document.createElement('p'); p.className = 'aipic-message'; p.textContent = model.message; s.append(p); }
        b('📌 Keep this chat', () => h.onKeep(i.value));
        b('Not now', () => h.onNotNow());
      }
      return s;
    }),
  };
});

const { Editor } = await import('../../src/core/editor.js');
const { registry } = await import('../../src/core/registry.js');
const { createComic } = await import('../../src/format/comic.js');
const { setup } = await import('../../src/packages/aipicture/index.js');
const { addToHistory } = await import('../../src/packages/aipicture/history.js');

const CHAT = 'https://chatgpt.com/c/abc-123';
let cleanUp = null;
let editor = null;
const stopNavigation = (e) => e.preventDefault();

const dialog = () => document.querySelector('dialog.aipic-dialog');
const buttonWith = (re) => [...dialog().querySelectorAll('button')].find((b) => re.test(b.textContent));
const copyLink = () => [...dialog().querySelectorAll('a.aipic-btn')].find((a) => /Copy and open ChatGPT/.test(a.textContent));
const card = () => dialog().querySelector('section[data-chat]');
const open = () => {
  registry.get('ai-picture').activate(editor);
  buttonWith(/A scene/).click();
  buttonWith(/A place/).click();
};
const close = () => { const c = dialog() && buttonWith(/Close/); if (c) c.click(); };

beforeEach(() => {
  editor = new Editor({ comic: createComic('Chat test') });
  cleanUp = setup(editor);
  document.execCommand = vi.fn(() => true);
  // jsdom cannot open tabs: stop the link's own navigation AFTER the app's handler ran.
  window.addEventListener('click', stopNavigation);
});

afterEach(() => {
  close();
  window.removeEventListener('click', stopNavigation);
  if (typeof cleanUp === 'function') cleanUp();
  vi.restoreAllMocks();
  document.body.textContent = '';
  document.head.textContent = '';
});

describe('one ChatGPT chat per comic, in the dialog', () => {
  it('no chat yet: the link goes home, opens a new tab, pop-up-safe', () => {
    open();
    const a = copyLink();
    expect(a.getAttribute('href')).toBe(HOME);
    expect(a.target).toBe('_blank');
    expect(a.rel).toMatch(/noopener/);
    expect(card()).toBeNull();
  });

  it('after a copy: no card then; the ask comes the next time the dialog opens', () => {
    open();
    copyLink().click();
    // Main's behaviour at the copy: the dialog just steps aside.
    expect(card()).toBeNull();
    close();
    // Reopened: the ask is at the top of the dialog at once, on the pick step.
    registry.get('ai-picture').activate(editor);
    expect(card()).not.toBeNull();
    expect(card().dataset.chat).toBe('asking');
    buttonWith(/^Not now$/).click();
    expect(card()).toBeNull();
    // The same opening: choosing a request and copying again asks nothing.
    buttonWith(/A scene/).click();
    buttonWith(/A place/).click();
    copyLink().click();
    expect(card()).toBeNull();
    close();
    open();
    expect(card() && card().dataset.chat).toBe('asking');
  });

  it('a wrong paste: the clear sentence; a right one: saved, one undo, links follow', () => {
    open();
    copyLink().click();
    close();
    open();
    card().querySelector('input').value = 'https://evil.example/c/x';
    buttonWith(/Keep this chat/).click();
    expect(card().querySelector('.aipic-message').textContent).toBe(WRONG);
    expect(editor.comic.chatgpt).toBeUndefined();

    card().querySelector('input').value = CHAT;
    buttonWith(/Keep this chat/).click();
    expect(editor.comic.chatgpt.url).toBe(CHAT);
    expect(card().dataset.chat).toBe('saved');
    expect(copyLink().getAttribute('href')).toBe(CHAT);
    expect(dialog().textContent).toContain('This comic has its own ChatGPT chat');

    editor.stack.undo();
    expect(editor.comic.chatgpt).toBeUndefined();
  });

  it('a saved chat: every link (and the window.open fallback) uses it; New chat forgets', async () => {
    editor.comic.chatgpt = { url: CHAT, savedAt: '2026-12-11T10:00:00.000Z' };
    open();
    expect(copyLink().getAttribute('href')).toBe(CHAT);
    expect(card().dataset.chat).toBe('saved');
    copyLink().click();
    expect(card().dataset.chat).toBe('saved');

    // the old-way copy fails: the words go through navigator.clipboard and the tab is opened by hand
    document.execCommand = vi.fn(() => false);
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    window.open = vi.fn(() => ({}));
    copyLink().click();
    await vi.waitFor(() => expect(window.open).toHaveBeenCalledWith(CHAT, '_blank'));

    // history "Copy again" goes to the same chat
    buttonWith(/My past requests/).click();
    const again = [...dialog().querySelectorAll('a.aipic-btn')].filter((a) => /Copy again/.test(a.textContent));
    expect(again.length).toBeGreaterThan(0);
    for (const a of again) expect(a.getAttribute('href')).toBe(CHAT);

    buttonWith(/New chat/).click();
    expect(editor.comic.chatgpt).toBeUndefined();
    for (const a of dialog().querySelectorAll('a.aipic-btn')) expect(a.getAttribute('href')).toBe(HOME);
  });

  it('the ask waits below the mode cards on the pick screen, and on top once a request starts', () => {
    open();
    copyLink().click();
    close();
    registry.get('ai-picture').activate(editor);
    const c = card();
    expect(c).not.toBeNull();
    expect(c.dataset.chat).toBe('asking');
    // The four "what do you want to make?" cards stay first: the ask does not
    // push them down.
    const body = dialog().querySelector('.aipic-body');
    expect(body.querySelector('.aipic-cards')).not.toBeNull();
    expect(body.lastElementChild).toBe(c);
    buttonWith(/A scene/).click();
    buttonWith(/A place/).click();
    expect(dialog().querySelector('.aipic-body').firstElementChild).toBe(card());
  });

  it('"Not now" holds for this comic for the whole opening; another comic asks again', () => {
    open();
    copyLink().click();
    close();
    open();
    expect(card().dataset.chat).toBe('asking');
    buttonWith(/^Not now$/).click();
    expect(card()).toBeNull();
    // A page change in the editor is the same comic: the answer still holds.
    editor.emit('page', editor.currentPageId);
    expect(card()).toBeNull();
    // A different comic, which has also copied before, is a new question.
    const other = createComic('Other comic');
    other.id = 'other-comic-1';
    addToHistory(window.localStorage, other.id, { mode: 'scene', what: 'x', text: 'Draw x' });
    editor.loadComic(other);
    expect(card() && card().dataset.chat).toBe('asking');
  });

  it('a copy in an earlier session still asks (the comic keeps its past requests)', () => {
    // Nothing was copied in this session: only storage knows, as it would after
    // a reload or a closed tab.
    addToHistory(window.localStorage, editor.comic.id, { mode: 'scene', what: 'a castle', text: 'Draw a castle' });
    open();
    expect(card()).not.toBeNull();
    expect(card().dataset.chat).toBe('asking');
  });

  it('the dialog keeps no address of its own', () => {
    const src = readFileSync('src/packages/aipicture/index.js', 'utf8');
    expect(src).not.toMatch(/['"`]https:\/\/chatgpt\.com/);
    expect(src).not.toMatch(/CHATGPT_URL/);
  });
});
