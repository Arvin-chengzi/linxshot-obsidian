import { isCaptureFileUrl } from './shared/capture-file-format';
import { pageKey } from './relations';

/** A capture's links as a Markdown list, to paste into a note. Plain functions, no Obsidian API. */

interface Box { x: number; y: number; width: number; height: number }

/** `- [text](address)` per link, each address once (with the first text it had), in the
 * capture's order. Links to a place on the capture's own page (a table of contents, footnotes)
 * are left out, and, with a box, links outside it. */
export function linkList(links: readonly { url: string; text: string; rect: Box }[], ownPage: string, box?: Box): { markdown: string; count: number } {
  const seen = new Set<string>();
  const lines: string[] = [];
  const ownKey = pageKey(ownPage);
  for (const link of links) {
    if (!isCaptureFileUrl(link.url) || seen.has(link.url)) continue;
    if (ownKey && pageKey(link.url) === ownKey) continue;
    if (box && !overlaps(link.rect, box)) continue;
    seen.add(link.url);
    const text = link.text.replace(/\s+/g, ' ').trim();
    lines.push(`- [${escapeLinkText(text || link.url)}](${linkTarget(link.url)})`);
  }
  return { markdown: lines.join('\n'), count: lines.length };
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Link text with the characters that would end it or start other Markdown escaped. */
function escapeLinkText(text: string): string {
  return text.replace(/[[\]*_`<>|]/g, '\\$&');
}

/** An address as a Markdown link target: spaces and brackets would end it early. */
function linkTarget(url: string): string {
  return /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
}
