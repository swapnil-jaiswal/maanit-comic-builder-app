// @vitest-environment jsdom
/* global document, KeyboardEvent, Event */
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  renderChatCard, ASK_TITLE, ASK_STEPS, PASTE_LABEL, KEEP_LABEL, NOT_NOW_LABEL, SAVED_LINE, NEW_CHAT_LABEL,
  PROJECT_HELP, SAVED_CHAT_TIP,
} from '../../src/packages/aipicture/chat/card.js';
import { renderContinueBox } from '../../src/packages/aipicture/continuity/box.js';
import { STAY_TIP } from '../../src/packages/aipicture/continuity/words.js';

const model = (over = {}) => ({ saved: false, asking: false, message: null, draft: '', ...over });
const handlers = () => ({ onKeep: vi.fn(), onNotNow: vi.fn(), onNewChat: vi.fn(), onDraft: vi.fn() });
const buttonNamed = (root, text) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text);

afterEach(() => { document.body.textContent = ''; });

describe('renderChatCard', () => {
  it('nothing to show: null', () => {
    expect(renderChatCard(model(), handlers())).toBeNull();
  });

  it('asking: the friendly card', () => {
    const h = handlers();
    const root = renderChatCard(model({ asking: true, draft: 'https://chatgpt.com/c/x' }), h);
    document.body.append(root);
    expect(root.tagName).toBe('SECTION');
    expect(root.classList.contains('aipic-chat')).toBe(true);
    expect(root.dataset.chat).toBe('asking');
    expect(root.querySelector('.aipic-question').textContent).toBe(ASK_TITLE);
    expect([...root.querySelectorAll('ol li')].map((li) => li.textContent)).toEqual([...ASK_STEPS]);
    const box = root.querySelector('input[name=aipic-chat-link]');
    expect(box.type).toBe('text');
    expect(box.classList.contains('aipic-text')).toBe(true);
    expect(box.getAttribute('aria-label')).toBe(PASTE_LABEL);
    expect(box.getAttribute('inputmode')).toBe('url');
    expect(box.value).toBe('https://chatgpt.com/c/x');
    expect(root.textContent).toContain(PROJECT_HELP);
    expect(PROJECT_HELP).toMatch(/Project/);
    expect(root.querySelector('.aipic-message')).toBeNull();
    expect(root.textContent).not.toContain(SAVED_LINE);
  });

  it('keep, Enter, not now, typing', () => {
    const h = handlers();
    const root = renderChatCard(model({ asking: true }), h);
    document.body.append(root);
    const box = root.querySelector('input[name=aipic-chat-link]');
    box.value = 'https://chatgpt.com/c/abc';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(h.onDraft).toHaveBeenCalledWith('https://chatgpt.com/c/abc');
    buttonNamed(root, KEEP_LABEL).click();
    expect(h.onKeep).toHaveBeenLastCalledWith('https://chatgpt.com/c/abc');
    box.value = 'https://chatgpt.com/c/def';
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(h.onKeep).toHaveBeenLastCalledWith('https://chatgpt.com/c/def');
    buttonNamed(root, NOT_NOW_LABEL).click();
    expect(h.onNotNow).toHaveBeenCalledTimes(1);
    expect(h.onNewChat).not.toHaveBeenCalled();
  });

  it('a wrong paste: one clear sentence, as text', () => {
    const msg = 'That is not a ChatGPT chat link. <b>x</b>';
    const root = renderChatCard(model({ asking: true, message: msg, draft: '<img src=x onerror=alert(1)>' }), handlers());
    const p = root.querySelector('p.aipic-message');
    expect(p.textContent).toBe(msg);
    expect(p.getAttribute('role')).toBe('alert');
    expect(root.querySelector('b, img')).toBeNull();
  });

  it('saved: one line and New chat, wins over asking', () => {
    const h = handlers();
    const root = renderChatCard(model({ saved: true, asking: true }), h);
    expect(root.dataset.chat).toBe('saved');
    expect(root.querySelector('p.aipic-tip').textContent).toBe(SAVED_LINE);
    expect(SAVED_LINE).toBe('💬 This comic has its own ChatGPT chat ✓');
    expect(root.querySelector('input')).toBeNull();
    expect(root.querySelectorAll('button')).toHaveLength(1);
    buttonNamed(root, NEW_CHAT_LABEL).click();
    expect(h.onNewChat).toHaveBeenCalledTimes(1);
  });

  it('the steps are numbered once (by the list), and the grown-up line is short', () => {
    // The <ol> adds its own numbers: a 1️⃣/2️⃣ in the text numbered them twice.
    for (const line of ASK_STEPS) expect(line).not.toMatch(/^\d\ufe0f?\u20e3/);
    expect(ASK_STEPS[0].startsWith('In ChatGPT, after you send')).toBe(true);
    expect(PROJECT_HELP).toBe('Grown-ups: a ChatGPT Project link works too.');
  });

  it('saved: a refused press shows its one sentence', () => {
    const msg = 'This comic is full. Rub something out or delete a frame or a page.';
    const root = renderChatCard(model({ saved: true, message: msg }), handlers());
    const p = root.querySelector('p.aipic-message');
    expect(p.textContent).toBe(msg);
    expect(p.getAttribute('role')).toBe('alert');
    expect(root.dataset.chat).toBe('saved');
    // and nothing extra when there is no message
    expect(renderChatCard(model({ saved: true }), handlers()).querySelector('.aipic-message')).toBeNull();
  });

  it('no inline styles (no new colours/borders/shadows)', () => {
    for (const m of [model({ asking: true, message: 'x' }), model({ saved: true })]) {
      const root = renderChatCard(m, handlers());
      expect(root.querySelectorAll('[style]')).toHaveLength(0);
      expect(root.hasAttribute('style')).toBe(false);
    }
  });
});

describe('continue box tip', () => {
  const boxModel = (over = {}) => ({ ticked: true, choice: 'moment', reason: null, thumbUrl: null, mode: 'two',
    heroName: null, message: null, ...over });
  const boxHandlers = { onTick() {}, onChoice() {}, onCopyPicture() {}, onCopyBoth() {}, onCopyHero() {} };
  it('STAY_TIP by default, in both modes', () => {
    for (const mode of ['one', 'two']) {
      for (const tip of [undefined, null, '']) {
        const root = renderContinueBox(boxModel({ mode, tip }), boxHandlers);
        expect(root.textContent).toContain(STAY_TIP);
      }
    }
  });
  it('the saved-chat tip replaces it', () => {
    expect(SAVED_CHAT_TIP).toMatch(/chat opens by itself/);
    for (const mode of ['one', 'two']) {
      const root = renderContinueBox(boxModel({ mode, tip: SAVED_CHAT_TIP }), boxHandlers);
      expect(root.textContent).toContain(SAVED_CHAT_TIP);
      expect(root.textContent).not.toContain(STAY_TIP);
    }
  });
});
