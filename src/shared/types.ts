/** The types the plugin shares with the Linxshot extension (a subset of its types.ts). */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LinkHotspot {
  url: string;
  text: string;
  rect: Rect;
  color?: string;
}

/** One rendered line of page text, in image coordinates once stored. */
export interface TextLine {
  text: string;
  rect: Rect;
  /** CSS font of the line, used to place a highlight on the matched words only. */
  font?: string;
  /** Characters run right to left (Arabic, Hebrew). */
  rtl?: boolean;
  /** Characters run top to bottom and the rect is a column (vertical CJK). */
  vertical?: boolean;
  /** Whitespace in the page next to this line: 1 before it, 2 after it, 3 both, 0 none.
   * Tells copied text where words were separated, including at line wraps (Korean and
   * Thai can wrap inside or between words). Missing on captures made before it existed. */
  spaces?: number;
}

/** Only used while collecting; the id identifies the same line across scroll frames. */
export interface ScrollTextLine extends TextLine {
  fragmentId?: string;
  /** Position of the line's text node in document order, so a full-page capture keeps
   * the page's reading order (columns stay whole) instead of sorting by position. */
  order?: number;
}
