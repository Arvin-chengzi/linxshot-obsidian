import type { CaptureFileManifest, CaptureFileText } from './shared/capture-file-format';
import { joinPageText } from './shared/page-text';

/** The companion note for a capture (docs/lxshot-format.md §7): the source address and site
 * tag in frontmatter, the user's notes, and the page text, so Obsidian's search and links
 * reach what is in the picture. Plain functions, no Obsidian API. */

export interface CompanionNoteStrings { notesHeading: string; pageTextHeading: string; linkedHeading?: string }

export function companionNote(
  capture: { manifest: CaptureFileManifest; text: CaptureFileText },
  /** A link to the .lxshot file, in the vault's own link style. */
  captureLink: string,
  strings: CompanionNoteStrings,
  /** Links to the captures (or their notes) of pages this capture links to. */
  linked: readonly string[] = [],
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
  if (linked.length && strings.linkedHeading) parts.push(`## ${strings.linkedHeading}`, linked.map(link => `- ${link}`).join('\n'));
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

/** What a note template can use, as `{{name}}`. */
export const TEMPLATE_FIELDS = ['title', 'source', 'site', 'tag', 'captured', 'date', 'time', 'name', 'embed', 'link', 'notes', 'text', 'linked'] as const;
export type TemplateValues = Record<(typeof TEMPLATE_FIELDS)[number], string>;

export function templateValues(
  capture: { manifest: CaptureFileManifest; text: CaptureFileText },
  /** A link to the .lxshot file, in the vault's own link style (no "!"). */
  captureLink: string,
  linked: readonly string[] = [],
): TemplateValues {
  const { manifest, text } = capture;
  const when = new Date(manifest.createdAt);
  const pad = (value: number) => String(value).padStart(2, '0');
  let site = '';
  try { site = new URL(manifest.sourceUrl).hostname.replace(/^www\./, ''); } catch { /* no address */ }
  return {
    title: manifest.pageTitle || manifest.name,
    source: manifest.sourceUrl,
    site,
    tag: siteTag(manifest.sourceUrl),
    captured: when.toISOString(),
    date: `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`,
    time: `${pad(when.getHours())}:${pad(when.getMinutes())}`,
    name: manifest.name,
    embed: `!${captureLink}`,
    link: captureLink,
    notes: text.notes.map(note => markdownText(note.text)).join('\n\n'),
    text: markdownText(joinPageText(text.lines)),
    linked: linked.map(link => `- ${link}`).join('\n'),
  };
}

/** Fills `{{name}}` placeholders (TEMPLATE_FIELDS; others are left for Obsidian's own
 * templates). In the frontmatter, values are written as YAML: quoted when they need it, and a
 * line whose only value is an empty placeholder (`tag: {{tag}}`, `  - {{tag}}`) is dropped.
 * The properties Linxshot relies on (`source`, `captured`) are added when the template has
 * none, so captures and notes still find each other. */
export function fillTemplate(template: string, values: TemplateValues): string {
  const known = new Set<string>(TEMPLATE_FIELDS);
  const field = /\{\{\s*([a-z]+)\s*\}\}/g;
  const plain = (text: string) => text.replace(field, (whole, name: string) => (known.has(name) ? values[name as keyof TemplateValues] : whole));
  const source = template.replace(/\r\n/g, '\n');
  const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source);
  const body = plain(front ? source.slice(front[0].length) : source.replace(/^\n+/, ''));
  const lines = (front ? front[1].split('\n') : []).flatMap(line => {
    let empty = false, used = false;
    const filled = line.replace(/(["']?)\{\{\s*([a-z]+)\s*\}\}\1/g, (whole, quote: string, name: string) => {
      if (!known.has(name)) return whole;
      used = true;
      const value = values[name as keyof TemplateValues];
      if (!value) empty = true;
      return quote ? JSON.stringify(value) : yamlValue(value);
    });
    // `key: {{x}}` or `- {{x}}` with nothing to put there.
    if (used && empty && /^\s*(?:-\s*|[^:#]+:\s*)(?:""|''|)\s*$/.test(filled)) return [];
    return [filled];
  });
  const has = (key: string) => lines.some(line => new RegExp(`^${key}\\s*:`).test(line));
  if (values.source && !has('source')) lines.unshift(`source: ${JSON.stringify(values.source)}`);
  if (!has('captured')) lines.push(`captured: ${values.captured}`);
  return `---\n${lines.join('\n')}\n---\n\n${body.replace(/^\n+/, '')}`.replace(/\n*$/, '\n');
}

/** A YAML scalar: as it is when that is safe, else in double quotes (JSON's escaping). */
function yamlValue(value: string): string {
  return /^[\p{L}\p{N}_.+-][\p{L}\p{N}_.:+\-/ ]*$/u.test(value) && !/:\s|\s$/.test(value) ? value : JSON.stringify(value);
}

/** The template that gives the same note as the built-in format, as a starting point. */
export function exampleTemplate(strings: CompanionNoteStrings): string {
  return [
    '---', 'source: {{source}}', 'title: {{title}}', 'captured: {{captured}}', 'tags:', '  - {{tag}}', '---', '',
    '{{embed}}', '', `## ${strings.notesHeading}`, '', '{{notes}}', '', `## ${strings.pageTextHeading}`, '', '{{text}}', '',
  ].join('\n');
}
