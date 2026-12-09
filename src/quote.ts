import { markdownText } from './companion-note';

/** A quote of a capture's page text for a note: the words as a blockquote, then a line with a
 * link back to that spot in the capture and, if known, to the original page. Plain
 * functions, no Obsidian API. */
export function quoteMarkdown(text: string, captureLink: string, source?: { label: string; url: string }): string {
  const body = markdownText(text.trim()).split('\n').map(line => (line ? `> ${line}` : '>'));
  const credit = source ? `${captureLink} · [${source.label}](${markdownUrl(source.url)})` : captureLink;
  return [...body, '>', `> — ${credit}`].join('\n');
}

/** An address as a Markdown link target: spaces and brackets would end it early. */
function markdownUrl(url: string): string {
  return /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url;
}

/** What to add at the end of the cursor's line in a note: a blank line first when that line
 * has text, so the quote starts a block of its own. */
export function quoteForLine(quote: string, line: string): string {
  return `${line.trim() ? '\n\n' : ''}${quote}\n`;
}
