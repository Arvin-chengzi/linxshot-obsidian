import type { CaptureFileManifest, CaptureFileText } from './shared/capture-file-format';
import { joinPageText } from './shared/page-text';

/** The companion note for a capture (docs/lxshot-format.md §7): the source address and site
 * tag in frontmatter, the user's notes, and the page text, so Obsidian's search and links
 * reach what is in the picture. Plain functions, no Obsidian API. */

export interface CompanionNoteStrings { notesHeading: string; pageTextHeading: string }

export function companionNote(
  capture: { manifest: CaptureFileManifest; text: CaptureFileText },
  /** A link to the .lxshot file, in the vault's own link style. */
  captureLink: string,
  strings: CompanionNoteStrings,
): string {
  const { manifest, text } = capture;
  const front = ['---'];
  if (manifest.sourceUrl) front.push(`source: ${JSON.stringify(manifest.sourceUrl)}`);
  front.push(`title: ${JSON.stringify(manifest.pageTitle || manifest.name)}`);
  front.push(`captured: ${new Date(manifest.createdAt).toISOString()}`);
  const tag = siteTag(manifest.sourceUrl);
  if (tag) front.push('tags:', `  - ${JSON.stringify(tag)}`);
  front.push('---');

  const parts = [front.join('\n'), captureLink];
  if (text.notes.length) parts.push(`## ${strings.notesHeading}`, text.notes.map(note => markdownText(note.text)).join('\n\n'));
  const page = joinPageText(text.lines);
  if (page.trim()) parts.push(`## ${strings.pageTextHeading}`, markdownText(page));
  return `${parts.join('\n\n')}\n`;
}

/** The site as an Obsidian tag: no "www.", and dots (not allowed in tags) become hyphens.
 * Empty for no address, and for IP addresses, which would be an all-number tag. */
export function siteTag(sourceUrl: string): string {
  let host: string;
  try { host = new URL(sourceUrl).hostname; }
  catch { return ''; }
  if (!host || /^[\d.]+$/.test(host) || host.startsWith('[')) return '';
  return host.replace(/^www\./, '').replace(/[^\p{L}\p{N}_/-]+/gu, '-');
}

/** Page text as plain Markdown paragraphs: a line that would start a heading, list, quote,
 * table, code block or comment is escaped, so the note shows the words as they were. */
export function markdownText(value: string): string {
  return value.split('\n').map(line => {
    const text = line.replace(/^[ \t]+/, '');
    if (/^\d+[.)]/.test(text)) return text.replace(/^(\d+)([.)])/, '$1\\$2');
    return /^(#|>|[-+*_=]|\||<|`{3}|~{3}|%%|\$\$)/.test(text) ? `\\${text}` : text;
  }).join('\n');
}
