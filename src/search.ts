import type { TextMatch } from './shared/capture-text';

/** Search across captures: a few words around each match, for the result list. Plain
 * functions, no Obsidian API. */

export interface Snippet { before: string; match: string; after: string }

/** The match with up to `radius` characters of its line(s) before and after it, cut at a
 * space where there is one nearby, and "…" where the line goes on. */
export function snippet(lines: readonly { text: string }[], match: TextMatch, radius = 40): Snippet {
  const first = lines[match.line].text;
  const last = lines[match.endLine].text;
  // A wrapped match is joined with a space, except in scripts written without spaces.
  const joiner = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(`${first.slice(-1)}${last.slice(0, 1)}`) ? '' : ' ';
  const matched = match.line === match.endLine ? first.slice(match.start, match.end) : `${first.slice(match.start)}${joiner}${last.slice(0, match.end)}`;
  let before = first.slice(0, match.start);
  let after = last.slice(match.end);
  if (before.length > radius) {
    const cut = before.length - radius;
    const space = before.indexOf(' ', cut);
    before = `…${before.slice(space >= 0 && space - cut < 12 ? space + 1 : cut)}`;
  }
  if (after.length > radius) {
    const space = after.lastIndexOf(' ', radius);
    after = `${after.slice(0, space >= 0 && radius - space < 12 ? space : radius)}…`;
  }
  return { before: before.replace(/\s+/g, ' ').trimStart(), match: matched.replace(/\s+/g, ' '), after: after.replace(/\s+/g, ' ').trimEnd() };
}
