import { annotationBounds, type Annotation, type ImageEdits } from './annotations';
import { intersectRects } from './geometry';
import type { ImageSize } from './geometry';
import type { Rect, ScrollTextLine, TextLine } from './types';

/** A line counts as inside a crop only when nearly all of it is kept: a crop is often
 * used to remove content, so a half-visible line must not stay searchable. */
const KEEP_RATIO = 0.9;

const area = (rect: Rect) => Math.max(0, rect.width) * Math.max(0, rect.height);
function mostlyInside(rect: Rect, crop: Rect): boolean {
  const kept = intersectRects(rect, crop);
  return Boolean(kept) && area(kept!) >= area(rect) * KEEP_RATIO;
}

/** Scales lines from page coordinates to output pixels and drops lines outside the image. */
export function outputTextLines(lines: readonly TextLine[], capture: ImageSize, output: ImageSize): TextLine[] {
  const sx = output.width / capture.width, sy = output.height / capture.height;
  const bounds = { x: 0, y: 0, ...output };
  return lines.flatMap(line => {
    const { rect } = line;
    const scaled = { x: rect.x * sx, y: rect.y * sy, width: rect.width * sx, height: rect.height * sy };
    const centreY = scaled.y + scaled.height / 2;
    const kept = intersectRects(scaled, bounds);
    return kept && centreY >= 0 && centreY < output.height ? [{ ...line, rect: kept }] : [];
  });
}

/** Moves lines into a cropped bitmap. Lines that lose part of their box are dropped. */
export function cropTextLines(lines: readonly TextLine[], crop: Rect): TextLine[] {
  return lines.flatMap(line => {
    const kept = mostlyInside(line.rect, crop) ? intersectRects(line.rect, crop) : null;
    return kept ? [{ ...line, rect: { ...kept, x: kept.x - crop.x, y: kept.y - crop.y } }] : [];
  });
}

/** Lines that may be searched or highlighted: never under a redaction or blur, and
 * inside the current crop. Any overlap with a mask hides the whole line. */
export function searchableLines(lines: readonly TextLine[], annotations: readonly Annotation[] = [], edits: ImageEdits = {}): TextLine[] {
  const masks = annotations.filter(a => a.kind === 'redact' || a.kind === 'blur')
    .flatMap(a => { const box = a.clip ? intersectRects(annotationBounds(a), a.clip) : annotationBounds(a); return box ? [box] : []; });
  return lines.filter(({ rect }) => !masks.some(mask => intersectRects(rect, mask)) && (!edits.crop || mostlyInside(rect, edits.crop)));
}

// Accents are folded on Latin and Greek letters only. In Thai, Hindi, Japanese kana and many
// other scripts the combining marks are part of the word, so they are kept.
const FOLDABLE_MARKS = /([\p{Script=Latin}\p{Script=Greek}])\p{M}+/gu;

/** Search form of text: case, full/half width and Latin/Greek accents are ignored, so
 * "cafe" finds "Café", "strasse" finds "Straße" and "istanbul" finds "İstanbul".
 * Hangul syllables and kana with voicing marks are recomposed, so they compare whole. */
export function normalizeSearchText(value: string): string {
  return value.normalize('NFKD').toLowerCase().replace(FOLDABLE_MARKS, '$1')
    .replace(/ß/g, 'ss').replace(/ı/g, 'i').normalize('NFC');
}
const compact = (value: string) => value.replace(/\s+/g, '');

/** Stored search text: normalised and without spaces, so one substring test per capture
 * also finds phrases wrapped onto the next line. */
export function buildSearchText(lines: readonly TextLine[], annotations?: readonly Annotation[], edits?: ImageEdits): string {
  return compact(normalizeSearchText(searchableLines(lines, annotations, edits).map(line => line.text).join('\n')));
}

/** Spacing is ignored on both sides: a wrapped phrase, or a line break in Chinese, adds a
 * space that was never typed. */
export function textMatches(searchText: string, query: string): boolean {
  const needle = compact(normalizeSearchText(query));
  return needle.length > 0 && searchText.includes(needle);
}

/** Width of `text` drawn in `font`, in any unit; only ratios within one line are used. */
export type MeasureText = (text: string, font: string) => number;
export const FALLBACK_FONT = '16px system-ui, sans-serif';

/** One searchable character: normalised, with its UTF-16 span in the stored line text, and
 * whether a space or a line break comes before it. */
interface SearchChar { value: string; line: number; start: number; end: number; spaced: boolean }

export interface MatchOptions {
  /** Spaces between words must match: "there" does not find "the research", nor "the re"
   * find "there". Off for the extension, whose library search ignores every space. */
  wordSpaces?: boolean;
}

// Scripts written without spaces between words: a line break among them adds nothing.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const isWordChar = (value: string) => /[\p{L}\p{N}]/u.test(value) && !UNSPACED.test(value);

let graphemes: Intl.Segmenter | undefined;
/** Normalises whole user-perceived characters, so a letter and its accent, or a Hangul
 * syllable typed as separate jamo, fold together exactly as in the stored search text. */
function searchChars(lines: readonly TextLine[]): SearchChar[] {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const chars: SearchChar[] = [];
  lines.forEach(({ text }, line) => {
    // A new line counts as a space before its first character.
    let spaced = line > 0;
    for (const { segment, index } of graphemes!.segment(text)) {
      for (const value of normalizeSearchText(segment)) {
        if (/\s/.test(value)) { spaced = true; continue; }
        chars.push({ value, line, start: index, end: index + segment.length, spaced });
        spaced = false;
      }
    }
  });
  return chars;
}

/** Every match of `query` as a span of search characters. Matching ignores case, width and
 * spacing, so a phrase wrapped onto the next line of the same paragraph is found. */
function findMatches(lines: readonly TextLine[], query: string, options: MatchOptions = {}, chars?: SearchChar[]): Array<{ first: SearchChar; last: SearchChar }> {
  const typed = [...normalizeSearchText(query.trim())];
  const needle = typed.filter(value => !/\s/.test(value));
  if (!needle.length) return [];
  // For each query character, whether the user typed a space before it.
  const typedSpace: boolean[] = [];
  typed.forEach((value, at) => { if (!/\s/.test(value)) typedSpace.push(at > 0 && /\s/.test(typed[at - 1])); });
  chars ??= searchChars(lines);
  // Between two word characters, the text and the query must agree on whether a space (or,
  // in the text, a line break) is there.
  const splitsWords = (at: number, offset: number) => options.wordSpaces === true && offset > 0
    && chars[at + offset].spaced !== typedSpace[offset] && isWordChar(chars[at + offset - 1].value) && isWordChar(chars[at + offset].value);
  const matches: Array<{ first: SearchChar; last: SearchChar }> = [];
  for (let index = 0; index + needle.length <= chars.length;) {
    if (!needle.every((value, offset) => chars[index + offset].value === value && !splitsWords(index, offset))) { index++; continue; }
    const first = chars[index], last = chars[index + needle.length - 1];
    // Only join a line with the next line of the same paragraph, never back up the page.
    if (last.line - first.line > 1 || (last.line !== first.line && !followsOn(lines[first.line], lines[last.line]))) { index++; continue; }
    matches.push({ first, last });
    index += needle.length;
  }
  return matches;
}

/** Where a match is in the text: from `start` on line `line` to `end` on line `endLine`
 * (UTF-16 offsets in the stored line text; `endLine` is the next line for a wrapped match). */
export interface TextMatch { line: number; start: number; endLine: number; end: number }

/** Every match of `query`, in page order, found exactly as the viewer finds them. */
export function findTextMatches(lines: readonly TextLine[], query: string, options?: MatchOptions): TextMatch[] {
  return findMatches(lines, query, options).map(({ first, last }) => ({ line: first.line, start: first.start, endLine: last.line, end: last.end }));
}

/** Number of matches of `query`, counted exactly as the viewer highlights them. */
export function countMatches(lines: readonly TextLine[], query: string, options?: MatchOptions): number {
  return findMatches(lines, query, options).length;
}

/** Highlight boxes for every match of `query`, one entry per match.
 * A match wrapped onto the next line gets a box on each of its two lines. Each box covers
 * only the matched characters: their position is measured in the line's font and scaled
 * to the line's width. */
/** How many times each of `queries` occurs in the text, reading the text once. */
export function countEachMatch(lines: readonly TextLine[], queries: readonly string[], options?: MatchOptions): number[] {
  if (!queries.length) return [];
  const chars = searchChars(lines);
  return queries.map(query => query.trim() ? findMatches(lines, query.trim(), options, chars).length : 0);
}

export function highlightMatches(lines: readonly TextLine[], query: string, measure: MeasureText, options?: MatchOptions): Rect[][] {
  return findMatches(lines, query, options).map(({ first, last }) => {
    const boxes: Rect[] = [];
    for (let line = first.line; line <= last.line; line++) {
      const start = line === first.line ? first.start : 0;
      const end = line === last.line ? last.end : lines[line].text.length;
      boxes.push(characterBox(lines[line], start, end, measure));
    }
    return boxes;
  });
}

/** Whether `next` is the following line: below a horizontal line, beside a vertical column. */
function followsOn(line: TextLine, next: TextLine): boolean {
  if (!line.vertical) return next.rect.y > line.rect.y;
  // Columns sit side by side; vertical-rl moves left and vertical-lr moves right.
  return Math.abs(next.rect.x - line.rect.x) > Math.min(line.rect.width, next.rect.width) / 2;
}

/** Box of characters [start, end) of a line. Distances are measured along the reading
 * direction and scaled to the line's real length, then laid out right to left for RTL
 * text and top to bottom for vertical text. */
export function characterBox({ text, rect, font, rtl, vertical }: TextLine, start: number, end: number, measure: MeasureText): Rect {
  const face = font || FALLBACK_FONT;
  const full = measure(text, face);
  if (!(full > 0)) return { ...rect };
  const length = vertical ? rect.height : rect.width;
  const scale = length / full;
  const from = measure(text.slice(0, start), face) * scale;
  const to = measure(text.slice(0, end), face) * scale;
  const size = Math.max(1, to - from);
  const offset = rtl ? length - to : from;
  return vertical
    ? { x: rect.x, y: rect.y + offset, width: rect.width, height: size }
    : { x: rect.x + offset, y: rect.y, width: size, height: rect.height };
}

export function parseTextLines(value: string | undefined): TextLine[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return (parsed as unknown[]).filter(isTextLine);
  } catch { return []; }
}

type Unchecked<T> = { [K in keyof T]?: unknown };

function isTextLine(value: unknown): value is TextLine {
  if (typeof value !== 'object' || value === null) return false;
  const line = value as Unchecked<TextLine>;
  if (typeof line.text !== 'string' || typeof line.rect !== 'object' || line.rect === null) return false;
  const rect = line.rect as Unchecked<Rect>;
  return [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)
    && (line.font === undefined || (typeof line.font === 'string' && line.font.length < 300))
    && (line.rtl === undefined || typeof line.rtl === 'boolean') && (line.vertical === undefined || typeof line.vertical === 'boolean')
    && (line.spaces === undefined || (Number.isInteger(line.spaces) && (line.spaces as number) >= 0 && (line.spaces as number) <= 3));
}

/** Collects lines across scroll frames. Each line belongs to the frame strip that holds
 * its centre, so a line cut by a frame edge is kept once, whole. */
export class ScrollText {
  private lines: Array<{ key: string; line: TextLine; order?: number }> = [];
  private added = new Map<string, { key: string; line: TextLine; order?: number }>();

  /** The most complete box seen for each identified line in any frame. A line cut by the
   * viewport edge in one frame is often whole in the next, and the whole box is the one
   * that lines up with the image and with the rest of its paragraph. */
  private fullest = new Map<string, Rect>();

  addFrame(lines: readonly ScrollTextLine[], scrollY: number, strip: Rect): void {
    for (const { fragmentId, order, ...line } of lines) {
      const { text, rect } = line;
      let page = { ...rect, y: rect.y + scrollY };
      if (fragmentId) {
        const known = this.fullest.get(fragmentId);
        if (!known || area(page) > area(known)) {
          this.fullest.set(fragmentId, page);
          const added = this.added.get(fragmentId);
          if (added) added.line = { ...added.line, rect: page };
        } else page = known;
      }
      const centre = page.y + page.height / 2;
      if (centre < strip.y || centre >= strip.y + strip.height) continue;
      const key = fragmentId ?? `${text}@${Math.round(page.x)},${Math.round(page.y)}`;
      if (this.added.has(key)) continue;
      const entry = { key, line: { ...line, rect: page }, ...(Number.isFinite(order) ? { order } : {}) };
      this.lines.push(entry);
      this.added.set(key, entry);
    }
  }

  /** Forget lines below `height`, after the page shortened and is captured again from there. */
  truncate(height: number): void {
    this.lines = this.lines.filter(({ line }) => line.rect.y + line.rect.height / 2 < height);
    this.added = new Map(this.lines.map(entry => [entry.key, entry]));
    this.fullest = new Map([...this.fullest].filter(([key]) => this.added.has(key)));
  }

  clear(): void { this.lines = []; this.added.clear(); this.fullest.clear(); }

  /** Lines in the page's reading order: document order when every frame reported it
   * (lines of one node keep the order they were seen, top to bottom), else by position. */
  toLines(): TextLine[] {
    const byDocument = this.lines.every(({ order }) => order !== undefined);
    return [...this.lines]
      .sort(byDocument ? (a, b) => a.order! - b.order! : (a, b) => a.line.rect.y - b.line.rect.y || a.line.rect.x - b.line.rect.x)
      .map(({ line }) => ({ ...line, rect: { ...line.rect } }));
  }
}
