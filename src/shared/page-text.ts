import { characterBox, FALLBACK_FONT, searchableLines, type MeasureText } from './capture-text';
import { intersectRects } from './geometry';
import type { Annotation, ImageEdits } from './annotations';
import type { Rect, TextLine } from './types';

/** Lines that may be copied: the searchable lines, with any line that sticks out of the
 * crop cut down to the characters whose centres are inside it. */
export function copyableLines(lines: readonly TextLine[], annotations: readonly Annotation[] | undefined, edits: ImageEdits | undefined, measure: MeasureText): TextLine[] {
  const kept = searchableLines(lines, annotations, edits);
  const crop = edits?.crop;
  if (!crop) return kept;
  return kept.flatMap(line => {
    const inside = intersectRects(line.rect, crop);
    if (inside && inside.width >= line.rect.width - 0.01 && inside.height >= line.rect.height - 0.01) return [line];
    const clipped = clipLine(line, crop, measure);
    return clipped ? [clipped] : [];
  });
}

let graphemes: Intl.Segmenter | undefined;
function clipLine(line: TextLine, crop: Rect, measure: MeasureText): TextLine | null {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let start = -1, end = -1;
  for (const { segment, index } of graphemes.segment(line.text)) {
    const box = characterBox(line, index, index + segment.length, measure);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    if (x < crop.x || x > crop.x + crop.width || y < crop.y || y > crop.y + crop.height) continue;
    if (start < 0) start = index;
    end = index + segment.length;
  }
  if (start < 0) return null;
  const text = line.text.slice(start, end).trim();
  const rect = intersectRects(line.rect, crop);
  return text && rect ? { ...line, text, rect } : null;
}

/** A box in reading terms: `a` runs along the line, `b` across lines (both grow forward). */
interface FlowBox { a0: number; a1: number; b0: number; b1: number; mode: 'ltr' | 'rtl' | 'vertical' }
function flowBox({ rect, rtl, vertical }: TextLine): FlowBox {
  // Vertical text is taken as vertical-rl, the usual layout for Chinese and Japanese.
  if (vertical) return { a0: rect.y, a1: rect.y + rect.height, b0: -(rect.x + rect.width), b1: -rect.x, mode: 'vertical' };
  if (rtl) return { a0: -(rect.x + rect.width), a1: -rect.x, b0: rect.y, b1: rect.y + rect.height, mode: 'rtl' };
  return { a0: rect.x, a1: rect.x + rect.width, b0: rect.y, b1: rect.y + rect.height, mode: 'ltr' };
}
const thickness = (box: FlowBox) => box.b1 - box.b0;

/** Scripts written without spaces between words. Korean uses spaces, so it is not here. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\u3000-\u303F\uFF00-\uFFEF]/u;

/** Where a line ends and the next begins, in copied text. */
export interface TextPoint { line: number; offset: number }

/** Joins lines into text the way a reader would copy it. Pieces of one visual line are
 * joined with a space (or nothing, for touching pieces and CJK), wide gaps become tabs,
 * a paragraph wrapped across lines becomes one line, and other lines start a new line;
 * a larger gap leaves a blank line. Lines are taken in the order given (the page's
 * reading order). `from`/`to` limit the text to part of the lines, as in a selection. */
export function joinPageText(lines: readonly TextLine[], from: TextPoint = { line: 0, offset: 0 }, to?: TextPoint): string {
  if (!lines.length) return '';
  const end = to ?? { line: lines.length - 1, offset: lines[lines.length - 1].text.length };
  const first = Math.max(0, from.line), last = Math.min(lines.length - 1, end.line);
  if (first > last) return '';
  const boxes = lines.map(flowBox);

  // Rows: runs of lines that sit on the same visual line.
  const rowOf: number[] = [];
  const rows: FlowBox[] = [];
  boxes.forEach((box, index) => {
    const row = rows[rows.length - 1];
    if (index > 0 && row && sameRow(boxes[index - 1], box)) {
      row.a0 = Math.min(row.a0, box.a0); row.a1 = Math.max(row.a1, box.a1);
      row.b0 = Math.min(row.b0, box.b0); row.b1 = Math.max(row.b1, box.b1);
    } else rows.push({ ...box });
    rowOf.push(rows.length - 1);
  });
  // Blocks: runs of rows laid out as one paragraph. Their far edge is where a wrapped
  // line ends, so a line that stops well short of it was ended on purpose.
  const edge = rows.map(row => row.a1);
  for (let start = 0; start < rows.length;) {
    let stop = start + 1;
    while (stop < rows.length && sameBlock(rows[stop - 1], rows[stop])) stop++;
    const far = Math.max(...rows.slice(start, stop).map(row => row.a1));
    edge.fill(far, start, stop);
    start = stop;
  }

  let text = '';
  for (let index = first; index <= last; index++) {
    const piece = lines[index].text.slice(index === first ? from.offset : 0, index === last ? end.offset : undefined);
    if (!piece) continue;
    if (text) {
      const space = pageSpace(lines[index - 1], lines[index]);
      const separator = rowOf[index] === rowOf[index - 1]
        ? inRowSeparator(boxes[index - 1], boxes[index], space)
        : rowSeparator(rows[rowOf[index - 1]], rows[rowOf[index]], edge[rowOf[index - 1]], lines[index - 1].text, lines[index].text, boxes[index], space);
      text += separator === ' ' && (/\s$/.test(text) || /^\s/.test(piece)) ? '' : separator;
    }
    text += piece;
  }
  return text;
}

function sameRow(previous: FlowBox, next: FlowBox): boolean {
  if (previous.mode !== next.mode) return false;
  const overlap = Math.min(previous.b1, next.b1) - Math.max(previous.b0, next.b0);
  // Must also move forward along the line; a piece further back starts a new line.
  return overlap >= Math.min(thickness(previous), thickness(next)) * 0.5 && next.a0 >= previous.a1 - Math.min(thickness(previous), thickness(next)) * 0.5;
}

/** Whether the page had whitespace between two lines, when the capture recorded it. */
function pageSpace(previous: TextLine, next: TextLine): boolean | undefined {
  if (previous.spaces === undefined || next.spaces === undefined) return undefined;
  return Boolean(previous.spaces & 2 || next.spaces & 1);
}

function inRowSeparator(previous: FlowBox, next: FlowBox, space: boolean | undefined): string {
  const size = Math.min(thickness(previous), thickness(next));
  const gap = next.a0 - previous.a1;
  // Wider than a line is tall: table cells or separate items, not a word space.
  if (gap > size * 1.2) return '\t';
  // Without recorded whitespace, a visible gap is taken as a space. With it, only a gap
  // clearly wider than a space (separate items with no whitespace between) adds one.
  if (space === undefined) return gap > size * 0.15 ? ' ' : '';
  return space || gap > size * 0.4 ? ' ' : '';
}

/** Whether `next` is the following line of the same paragraph: same size, close below,
 * starting under the line above (a first-line indent is allowed). */
function sameBlock(previous: FlowBox, next: FlowBox): boolean {
  if (previous.mode !== next.mode) return false;
  const size = Math.max(thickness(previous), thickness(next));
  const gap = next.b0 - previous.b1;
  return Math.abs(thickness(previous) - thickness(next)) <= size * 0.25
    && gap >= -size * 0.1 && gap <= size * 0.6
    && next.a0 <= previous.a0 + size * 0.5 && next.a0 >= previous.a0 - size * 3;
}

function rowSeparator(previous: FlowBox, next: FlowBox, edge: number, previousText: string, nextText: string, nextPiece: FlowBox, space: boolean | undefined): string {
  if (previous.mode !== next.mode) return '\n';
  const size = Math.max(thickness(previous), thickness(next));
  // The browser wraps when the next word does not fit, so the first word below must be
  // wider than the room left before the paragraph's edge. Its width is estimated from
  // the average character width of its piece. Short lines (list items) never join.
  const word = /^\S+/u.exec(nextText)?.[0] ?? '';
  const firstWord = noSpaceBetween(previousText, nextText) ? 1 : word.length;
  const wordWidth = (nextPiece.a1 - nextPiece.a0) / Math.max(1, nextText.length) * firstWord;
  const wrapped = sameBlock(previous, next) && edge - previous.a1 < wordWidth + size * 0.3
    && previous.a1 - previous.a0 >= size * 8;
  // A wrap keeps the page's own whitespace; Korean and Thai can wrap inside a word.
  if (wrapped && space !== undefined) return space ? ' ' : '';
  if (wrapped) return /-$/.test(previousText) || noSpaceBetween(previousText, nextText) ? '' : ' ';
  return next.b0 - previous.b1 > size ? '\n\n' : '\n';
}

function noSpaceBetween(before: string, after: string): boolean {
  return NO_SPACES.test(before.slice(-1)) && NO_SPACES.test([...after][0] ?? '');
}

/** How to draw a line as selectable text over the image: in the line's own font, then
 * stretched so it covers exactly the line's box. `lineHeight` is the height the span is
 * given before stretching: the font's own height when `fontHeight` tells it (a selection is
 * drawn that tall, so lines then neither overlap nor leave gaps), else its size. */
export interface TextSpanLayout { font: string; fontSize: number; lineHeight: number; scaleX: number; scaleY: number }
export function textSpanLayout(line: TextLine, measure: MeasureText, fontHeight?: (font: string) => number): TextSpanLayout {
  const font = line.font || FALLBACK_FONT;
  const parsed = Number(/(\d+(?:\.\d+)?)px/.exec(font)?.[1]);
  const fontSize = parsed > 0 ? parsed : 16;
  const advance = measure(line.text, font);
  const along = line.vertical ? line.rect.height : line.rect.width;
  const across = line.vertical ? line.rect.width : line.rect.height;
  const stretch = advance > 0 ? along / advance : 1;
  const height = fontHeight?.(font);
  const lineHeight = height && height > 0 ? height : fontSize;
  const thick = across / lineHeight;
  return line.vertical ? { font, fontSize, lineHeight, scaleX: thick, scaleY: stretch } : { font, fontSize, lineHeight, scaleX: stretch, scaleY: thick };
}

/** A font shorthand with the line height `lineHeight` (px): the shorthand alone resets it to
 * normal. Captured fonts usually carry the page's own line height ("16px / 26px"): it is
 * replaced. */
export function withLineHeight(font: string, lineHeight: number): string {
  return font.replace(/(\d(?:\.\d+)?(?:px|pt|em|rem|%))(?:\s*\/\s*[^\s,]+)?(?=\s)/, `$1/${lineHeight}px`);
}
