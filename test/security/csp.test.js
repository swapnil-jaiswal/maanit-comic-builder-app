/**
 * The editor page had no Content Security Policy (audit finding 5 / 10): a
 * future escaping mistake anywhere in the app would have run with the page's
 * full authority, and nothing would have stopped it loading a script from
 * anywhere on the web.
 *
 * The page is a static file served by GitHub Pages, so the policy is a meta
 * tag: it must be the strict one, allow no eval and no inline script, and name
 * only the origins the app really uses (itself, Google's sign-in for Drive,
 * and blob/data pictures).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

/** The policy the page really carries. */
function policy() {
  const match = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"\s*\/?>/);
  expect(match).not.toBeNull();
  return match[1];
}

/** One directive of the policy, without its name ("script-src 'self'" -> "'self'"). */
function directive(name) {
  const found = policy().split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name} `));
  expect(found, `no ${name} in the policy`).toBeTruthy();
  return found.slice(name.length).trim();
}

describe('index.html: the content security policy', () => {
  it('is in the head, before the stylesheet and the module script', () => {
    const at = html.indexOf('http-equiv="Content-Security-Policy"');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(html.indexOf('<link rel="stylesheet"'));
    expect(at).toBeLessThan(html.indexOf('<script'));
  });

  it('is the strict policy, allowing only what the app really loads', () => {
    expect(policy()).toBe(
      "default-src 'self'; " +
      "script-src 'self' https://accounts.google.com/gsi/client; " +
      'frame-src https://accounts.google.com; ' +
      "connect-src 'self' https://www.googleapis.com https://accounts.google.com https://oauth2.googleapis.com; " +
      "img-src 'self' blob: data:; " +
      "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; " +
      "worker-src 'self' blob:; " +
      "media-src 'self' blob: data:; " +
      "object-src 'none'; " +
      "base-uri 'self'; " +
      "form-action 'none'",
    );
  });

  it('lets the Google sign-in revoke call out to oauth2.googleapis.com', () => {
    // Disconnecting Drive calls google.accounts.oauth2.revoke(), which posts to
    // https://oauth2.googleapis.com/revoke: without it here, the browser blocks
    // the call and the token is never dropped at Google's end.
    expect(directive('connect-src').split(/\s+/)).toContain('https://oauth2.googleapis.com');
  });

  it('never allows eval, a wildcard, or an inline script', () => {
    const all = policy();
    expect(all).not.toContain('unsafe-eval');
    expect(all).not.toContain('*');
    expect(directive('script-src')).not.toContain('unsafe-inline');
    // Every script in the page comes from a file, so 'self' is enough for it.
    const inline = [...html.matchAll(/<script\b([^>]*)>/g)].filter((m) => !/\bsrc=/.test(m[1]));
    expect(inline).toEqual([]);
  });

  it('keeps the things a page may not do switched off', () => {
    expect(directive('object-src')).toBe("'none'");
    expect(directive('base-uri')).toBe("'self'");
    expect(directive('form-action')).toBe("'none'");
  });
});
