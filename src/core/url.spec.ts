import { describe, expect, it } from 'vitest';
import { isSafeUrl } from './url';

describe('isSafeUrl', () => {
  it.each([
    'https://example.com/a?b=c&d=e#f',
    'http://example.com',
    'HTTPS://EXAMPLE.COM',
    'mailto:me@example.com',
    'tel:+33123456789',
    '/absolute/path',
    'relative/path.html',
    '../up',
    './here',
    '?query=1',
    '#fragment',
    '//cdn.example.com/x.js',
    '',
    'a b/c d',
    'page.html?next=javascript:alert(1)',
    'https://example.com/a%20b',
    'https://example.com/100%',
    'a/b:c',
    'https://example.com/?x=%E0%A4%A',
  ])('allows %j', url => {
    expect(isSafeUrl(url)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'JAVASCRIPT:alert(1)',
    ' javascript:alert(1)',
    '\tjavascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    'java\r\nscript:alert(1)',
    'jav&#x09;ascript:alert(1)',
    '\u0001javascript:alert(1)',
    '\u0000javascript:alert(1)',
    'java\u0000script:alert(1)',
    '\u00a0javascript:alert(1)',
    '\u2028javascript:alert(1)',
    '\ufeffjavascript:alert(1)',
    '&#106;avascript:alert(1)',
    '&#x6A;avascript:alert(1)',
    '&#x6a;&#x61;vascript:alert(1)',
    'javascript&colon;alert(1)',
    'javascript&#58;alert(1)',
    'java&Tab;script:alert(1)',
    'java&NewLine;script:alert(1)',
    '%6Aavascript:alert(1)',
    'javascript%3Aalert(1)',
    '%2526%2523106;avascript:alert(1)',
    'vbscript:msgbox(1)',
    'VBScript:msgbox(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
    'DATA:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'blob:https://example.com/uuid',
    'ftp://example.com/',
    'ws://example.com/',
    'view-source:https://example.com',
    'x:y',
  ])('refuses %j', url => {
    expect(isSafeUrl(url)).toBe(false);
  });

  it('refuses what is not a string', () => {
    expect(isSafeUrl(undefined)).toBe(false);
    expect(isSafeUrl(null)).toBe(false);
    expect(isSafeUrl(42)).toBe(false);
    expect(isSafeUrl({ toString: () => 'https://x' })).toBe(false);
  });

  it('refuses a URL that keeps changing under decoding', () => {
    expect(isSafeUrl('%2525252525252526%23106;avascript:alert(1)')).toBe(false);
  });

  it.each([
    '&#00000000106;avascript:alert(1)',
    '&#x0000006A;avascript:alert(1)',
    '&#0000000000000106avascript:alert(1)',
    'java&#0000009;script:alert(1)',
    '&#x00000000000000006a;avascript:x',
    '&#999999999999999999999;avascript:x'.replace('&#999999999999999999999;', '&#00106;'),
  ])('refuses a zero-padded character reference in the scheme: %s', url => expect(isSafeUrl(url)).toBe(false));

  it.each(['see notes: x', 'a b: c', 'Note to self: javascript is fine', 'x y:z', ' /path with spaces: here'])(
    'reads text with a space before the colon as a relative URL: %j',
    url => expect(isSafeUrl(url)).toBe(true),
  );

  it('still ignores spaces at the ends and controls inside a scheme', () => {
    expect(isSafeUrl('  javascript:alert(1)  ')).toBe(false);
    expect(isSafeUrl('\u00a0javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('java\u0000script:alert(1)')).toBe(false);
    expect(isSafeUrl('java\u200bscript:alert(1)')).toBe(false);
    expect(isSafeUrl(' https://example.com ')).toBe(true);
  });
});
