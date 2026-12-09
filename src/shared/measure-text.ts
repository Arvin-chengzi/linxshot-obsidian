import type { MeasureText } from './capture-text';

/** Text widths for placing search highlights and selectable text, measured with the browser's
 * own fonts on a canvas of `doc`. */
export function textMeasurer(doc: Document): MeasureText {
  let context: CanvasRenderingContext2D | null | undefined;
  return (text, font) => {
    context ??= doc.createElement('canvas').getContext('2d');
    if (!context) return 0;
    context.font = font;
    return context.measureText(text).width;
  };
}
