/**
 * How a link's address reads in a link card, the way a browser shows a hovered link:
 * percent-escapes decoded, no "https://" or "www.", and a long address shortened in the
 * middle so the site and the end of the path both stay in view. Display only: copying
 * and opening always use the original URL.
 */
export interface LinkAddress {
  /** The site, without "www."; empty when the URL has no web host (mailto:, a bad URL). */
  host: string;
  /** Everything after the host, decoded and maybe shortened with "…". */
  rest: string;
  /** The whole address decoded and not shortened, for a tooltip. */
  full: string;
}

/** About three lines of a link card's address. */
export const ADDRESS_MAX_CHARS = 90;

const ELLIPSIS = '…';
// Characters that would let a decoded address look like something else: control,
// invisible and text-direction characters stay escaped, as browsers keep them. Code point
// ranges rather than a regular expression, which would have to spell out control and
// invisible characters.
const UNSAFE: readonly (readonly [number, number])[] = [
  [0x0000, 0x001f], [0x007f, 0x009f], [0x00ad, 0x00ad], [0x061c, 0x061c], [0x115f, 0x1160],
  [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x2064], [0x2066, 0x206f], [0x3164, 0x3164],
  [0xfeff, 0xfeff], [0xffa0, 0xffa0],
];
const isUnsafe = (char: string) => {
  const code = char.codePointAt(0) ?? 0;
  return UNSAFE.some(([from, to]) => code >= from && code <= to);
};
/** Where a long address may wrap: after one of these. */
const BREAK_AFTER = new Set('/?&=#.-_~+,;:…');

/** Decodes percent-escapes for reading. Escapes that would change the address's
 *  structure (%2F, %3F, %23, %26 …) and unsafe characters stay escaped. */
export function decodeAddressPart(value: string): string {
  return value.replace(/(?:%[0-9a-fA-F]{2})+/g, run => {
    let decoded: string;
    try { decoded = decodeURI(run); } catch { return run; }
    return Array.from(decoded, char => (isUnsafe(char) ? encodeURIComponent(char) : char)).join('');
  });
}

export function linkAddress(url: string, max = ADDRESS_MAX_CHARS): LinkAddress {
  let parsed: URL | undefined;
  try { parsed = new URL(url); } catch { /* shown as it is */ }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    const whole = decodeAddressPart(url);
    return { host: '', rest: shortenText(whole, max), full: whole };
  }
  const host = parsed.host.replace(/^www\./i, '');
  const path = decodeAddressPart(parsed.pathname);
  const tail = decodeAddressPart(parsed.search + parsed.hash);
  const full = `${parsed.protocol}//${parsed.host}${decodeAddressPart(parsed.pathname)}${tail}`;
  return { host, rest: shortenRest(path, tail, max - length(host)), full };
}

/** Points where a long address may wrap: after a separator, not inside a word. */
export function addressPieces(value: string): string[] {
  // A loop rather than a lookbehind, which iOS before 16.4 cannot parse.
  const pieces: string[] = [];
  let piece = '';
  for (const char of value) {
    piece += char;
    if (BREAK_AFTER.has(char)) { pieces.push(piece); piece = ''; }
  }
  if (piece) pieces.push(piece);
  return pieces;
}

function shortenRest(path: string, tail: string, room: number): string {
  const whole = (path === '/' ? '' : path) + tail;
  if (length(whole) <= room) return whole;
  // Drop whole folders from the middle first, keeping the page's own name, as browsers do.
  const segments = path.split('/');
  for (let keep = 2; keep < segments.length; keep++) {
    const candidate = `/${ELLIPSIS}/${segments.slice(keep).join('/')}${tail}`;
    if (length(candidate) <= room) return candidate;
  }
  return shortenText(whole, room);
}

/** Cuts the middle out of text that is still too long, keeping more of the end. */
function shortenText(value: string, room: number): string {
  const chars = Array.from(value);
  if (chars.length <= room) return value;
  const usable = Math.max(2, room - 1);
  const head = Math.ceil(usable / 3);
  return chars.slice(0, head).join('') + ELLIPSIS + chars.slice(chars.length - (usable - head)).join('');
}

function length(value: string): number {
  return Array.from(value).length;
}
