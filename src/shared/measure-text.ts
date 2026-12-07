import type { MeasureText } from './capture-text';

let measureContext: CanvasRenderingContext2D | null | undefined;
/** Text widths for placing search highlights and selectable text, measured with the browser's own fonts. */
export const measureText: MeasureText = (text, font) => {
  measureContext ??= document.createElement('canvas').getContext('2d');
  if (!measureContext) return 0;
  measureContext.font = font;
  return measureContext.measureText(text).width;
};
