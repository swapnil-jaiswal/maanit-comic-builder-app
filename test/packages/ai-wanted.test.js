/**
 * Unit tests for the "still wanted" ticket behind "Use it" (M5 review fix 2).
 *
 * Node environment: no DOM and no Fabric canvas. takeTicket and stillWanted are
 * plain functions so the cancel rule can be checked here; the dialog itself is
 * exercised by hand.
 */
import { describe, expect, it } from 'vitest';
import { stillWanted, takeTicket } from '../../src/packages/ai/wanted.js';

const comic = { id: 'comic-1' };
const page = { id: 'page-1' };
const blob = { size: 10 };

describe('takeTicket', () => {
  it('copies the comic, the page id, the picture and the token', () => {
    const ticket = takeTicket(comic, page, blob, 3);
    expect(ticket.comic).toBe(comic);
    expect(ticket.pageId).toBe('page-1');
    expect(ticket.blob).toBe(blob);
    expect(ticket.token).toBe(3);
  });

  it('turns a missing page, comic or picture into null', () => {
    const ticket = takeTicket(null, null, null, 0);
    expect(ticket).toEqual({ comic: null, pageId: null, blob: null, token: 0 });
    expect(takeTicket(comic, { nope: true }, blob, 1).pageId).toBe(null);
  });
});

describe('stillWanted', () => {
  const ticket = takeTicket(comic, page, blob, 5);
  const same = () => ({ comic, pageId: 'page-1', blob, token: 5 });

  it('is true while nothing has changed', () => {
    expect(stillWanted(ticket, same())).toBe(true);
  });

  it('stops once the token is bumped (dialog closed, thrown away, destroyed)', () => {
    expect(stillWanted(ticket, { ...same(), token: 6 })).toBe(false);
  });

  it('stops when the child is on another page', () => {
    expect(stillWanted(ticket, { ...same(), pageId: 'page-2' })).toBe(false);
  });

  it('stops when the page has gone (deleted, or the comic was replaced)', () => {
    expect(stillWanted(ticket, { ...same(), pageId: null })).toBe(false);
  });

  it('stops when the comic has been replaced', () => {
    expect(stillWanted(ticket, { ...same(), comic: { id: 'comic-2' } })).toBe(false);
  });

  it('stops when a different picture is held now', () => {
    expect(stillWanted(ticket, { ...same(), blob: { size: 10 } })).toBe(false);
  });

  it('stops when the picture was cleared (held as null)', () => {
    expect(stillWanted(ticket, { ...same(), blob: null })).toBe(false);
  });

  it('is false for a ticket taken with nothing to add', () => {
    const empty = takeTicket(comic, page, null, 1);
    expect(stillWanted(empty, { ...same(), blob: null, token: 1 })).toBe(false);
    const noPage = takeTicket(comic, null, blob, 1);
    expect(stillWanted(noPage, { ...same(), pageId: null, token: 1 })).toBe(false);
  });

  it('is false rather than throwing when given nothing', () => {
    expect(stillWanted(null, same())).toBe(false);
    expect(stillWanted(ticket, null)).toBe(false);
  });
});
