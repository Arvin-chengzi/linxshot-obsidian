import type { MeasureText } from './capture-text';

/** Text widths for placing search highlights and selectable text, measured with the browser's
 * own fonts on a canvas that `canvas` makes (the host's own way of making elements). */
/** The height a font's text is drawn (and selected) at: its ascent and descent, measured on
 * a canvas that `canvas` makes. 0 where the browser does not tell it. */
export function fontHeights(canvas: () => HTMLCanvasElement): (font: string) => number {
  let context: CanvasRenderingContext2D | null | undefined;
  const known = new Map<string, number>();
  return font => {
    const cached = known.get(font);
    if (cached !== undefined) return cached;
    context ??= canvas().getContext('2d');
    if (!context) return 0;
    context.font = font;
    const metrics = context.measureText('Hg');
    const height = (metrics.fontBoundingBoxAscent ?? 0) + (metrics.fontBoundingBoxDescent ?? 0);
    known.set(font, height);
    return height;
  };
}

export function textMeasurer(canvas: () => HTMLCanvasElement): MeasureText {
  let context: CanvasRenderingContext2D | null | undefined;
  return (text, font) => {
    context ??= canvas().getContext('2d');
    if (!context) return 0;
    context.font = font;
    return context.measureText(text).width;
  };
}
