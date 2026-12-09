import { isCaptureFileUrl, type CaptureFileLine, type CaptureFileLink, type CaptureFileManifest, type CaptureFileText } from './shared/capture-file-format';
import { joinPageText } from './shared/page-text';
import { markdownText } from './companion-note';

/** The capture's page text as a Markdown article: lines in a much larger font become
 * headings, links become `[text](address)` where their words are found in the line under
 * them, and the rest is joined into paragraphs as when copying. Plain functions, no Obsidian
 * API. */

export interface ArticleStrings { sourceLabel: string; captureLabel: string; notesHeading: string }

/** The font size of a line in CSS pixels, from its CSS font ("700 24px Arial"). */
function fontSize(line: CaptureFileLine): number | undefined {
  const match = line.font && /(\d+(?:\.\d+)?)px/.exec(line.font);
  return match ? Number(match[1]) : undefined;
}

/** The size most of the text is set in. */
function bodySize(lines: readonly CaptureFileLine[]): number | undefined {
  const weight = new Map<number, number>();
  for (const line of lines) {
    const size = fontSize(line);
    if (size) weight.set(size, (weight.get(size) ?? 0) + line.text.length);
  }
  let best: number | undefined, most = 0;
  for (const [size, count] of weight) if (count > most) { best = size; most = count; }
  return best;
}

/** `##` or `###` for a short line set much larger than the body, else nothing. */
export function headingLevel(line: CaptureFileLine, body: number | undefined): number {
  const size = fontSize(line);
  if (!size || !body || line.text.trim().length > 120 || line.vertical) return 0;
  if (size >= body * 1.8) return 2;
  if (size >= body * 1.3) return 3;
  return 0;
}

const escapeLinkText = (text: string) => text.replace(/([[\]\\])/g, '\\$1');
/** The address as Markdown: readable (%E4%BF%84… shown as the characters), in <> when it has
 * spaces or brackets. */
function linkAddress(url: string): string {
  let readable = url;
  try { readable = decodeURI(url); } catch { /* keep it encoded */ }
  // Characters that would end the link or the address stay encoded.
  readable = readable.replace(/[<>\n]/g, encodeURIComponent);
  return /[\s()]/.test(readable) ? `<${readable}>` : readable;
}

/** The line's text with its links written as Markdown links: each link over the line whose
 * words are in it, left to right. Links whose words are not found stay plain text. */
export function linkLine(line: CaptureFileLine, links: readonly CaptureFileLink[]): string {
  let out = '', at = 0;
  for (const link of linksOver(line, links)) {
    const words = link.text.replace(/\s+/g, ' ').trim();
    if (!words) continue;
    const found = line.text.indexOf(words, at);
    if (found < 0) continue;
    out += line.text.slice(at, found) + `[${escapeLinkText(words)}](${linkAddress(link.url)})`;
    at = found + words.length;
  }
  return out + line.text.slice(at);
}

/** Web links over the line, left to right. */
function linksOver(line: CaptureFileLine, links: readonly CaptureFileLink[]): CaptureFileLink[] {
  const { rect } = line;
  return links.filter(link => {
    const box = link.rect;
    const across = Math.min(rect.y + rect.height, box.y + box.height) - Math.max(rect.y, box.y);
    const along = Math.min(rect.x + rect.width, box.x + box.width) - Math.max(rect.x, box.x);
    return across >= Math.min(rect.height, box.height) * 0.5 && along > 0 && isCaptureFileUrl(link.url) && /^https?:/i.test(link.url);
  }).sort((a, b) => a.rect.x - b.rect.x);
}

/** Links whose words run over several pieces of text (a link with an italic part, say): the
 * first piece opens the link and the piece that completes its words closes it. When the
 * pieces stop matching, the pieces are left as they were. */
export function linkLines(lines: readonly CaptureFileLine[], links: readonly CaptureFileLink[]): string[] {
  const out: string[] = [];
  let open: { rest: string; url: string; start: number } | undefined;
  const unwind = () => {
    if (!open) return;
    for (let index = open.start; index < out.length; index++) out[index] = lines[index].text;
    out[open.start] = linkLine(lines[open.start], links);
    open = undefined;
  };
  lines.forEach((line, index) => {
    const piece = line.text.replace(/\s+/g, ' ').trim();
    if (open) {
      if (piece && open.rest.startsWith(piece)) {
        open.rest = open.rest.slice(piece.length).trimStart();
        out.push(escapeLinkText(line.text));
        if (!open.rest) { out[index] += `](${linkAddress(open.url)})`; open = undefined; }
        return;
      }
      unwind();
    }
    const linked = linkLine(line, links);
    if (linked !== line.text || !piece) { out.push(linked); return; }
    const starts = linksOver(line, links).find(link => {
      const words = link.text.replace(/\s+/g, ' ').trim();
      return words.length > piece.length && words.startsWith(piece);
    });
    if (!starts) { out.push(line.text); return; }
    open = { rest: starts.text.replace(/\s+/g, ' ').trim().slice(piece.length).trimStart(), url: starts.url, start: index };
    out.push(`[${escapeLinkText(line.text)}`);
  });
  unwind();
  return out;
}

export function articleMarkdown(
  capture: { manifest: CaptureFileManifest; text: CaptureFileText },
  /** A link to the .lxshot file, in the vault's own link style. */
  captureLink: string,
  strings: ArticleStrings,
): string {
  const { manifest, text } = capture;
  const title = manifest.pageTitle || manifest.name;
  const front = ['---'];
  if (manifest.sourceUrl) front.push(`source: ${JSON.stringify(manifest.sourceUrl)}`);
  front.push(`title: ${JSON.stringify(title)}`, `captured: ${new Date(manifest.createdAt).toISOString()}`, '---');

  const from = [`${strings.captureLabel}: ${captureLink}`];
  if (/^https?:/i.test(manifest.sourceUrl)) from.unshift(`${strings.sourceLabel}: [${escapeLinkText(title)}](${linkAddress(manifest.sourceUrl)})`);
  const parts = [front.join('\n'), `# ${title}`, `> ${from.join(' · ')}`];

  const body = bodySize(text.lines);
  // Runs of ordinary lines are joined as when copying; headings stand alone.
  let run: CaptureFileLine[] = [];
  const flush = () => {
    if (!run.length) return;
    const joined = joinPageText(run);
    run = [];
    for (const paragraph of joined.split(/\n{2,}/)) if (paragraph.trim()) parts.push(markdownText(paragraph.trim()));
  };
  const linked = linkLines(text.lines, manifest.links);
  for (const [index, line] of text.lines.entries()) {
    const level = headingLevel(line, body);
    if (!level) { run.push({ ...line, text: linked[index] }); continue; }
    flush();
    const heading = line.text.replace(/\s+/g, ' ').trim();
    // The page title is already the article's title.
    if (heading && heading !== title.trim()) parts.push(`${'#'.repeat(level)} ${heading}`);
  }
  flush();
  if (text.notes.length) parts.push(`## ${strings.notesHeading}`, text.notes.map(note => markdownText(note.text)).join('\n\n'));
  return `${parts.join('\n\n')}\n`;
}
