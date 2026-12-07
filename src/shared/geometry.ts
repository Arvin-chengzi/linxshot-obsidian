import type { LinkHotspot, Rect } from './types';

export function intersectRects(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, width: right - x, height: bottom - y };
}

export function scaleHotspots(
  links: LinkHotspot[],
  scaleX: number,
  scaleY: number,
): LinkHotspot[] {
  return links.map((link) => ({
    ...link,
    rect: {
      x: link.rect.x * scaleX,
      y: link.rect.y * scaleY,
      width: link.rect.width * scaleX,
      height: link.rect.height * scaleY,
    },
  }));
}

export function isSafeWebUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildScrollPositions(totalHeight: number, viewportHeight: number, overlapTop = 0): number[] {
  if (![totalHeight, viewportHeight, overlapTop].every(Number.isFinite)
    || totalHeight <= 0 || viewportHeight <= 0 || overlapTop < 0 || overlapTop >= viewportHeight) return [];
  const lastY = Math.max(0, totalHeight - viewportHeight);
  const step = viewportHeight - overlapTop;
  const positions = [0];
  for (let y = step; y < lastY;) {
    positions.push(y);
    const nextY = y + step;
    if (nextY <= y) return [];
    y = nextY;
  }
  if (lastY > 0) positions.push(lastY);
  return positions;
}

export function viewportRectForUnscrolledSelection(
  selection: Rect,
  originalScroll: { x: number; y: number },
  currentScroll: { x: number; y: number },
  viewport: { width: number; height: number },
): Rect | null {
  if (Math.abs(originalScroll.x - currentScroll.x) > 0.5 || Math.abs(originalScroll.y - currentScroll.y) > 0.5) return null;
  const rect = { ...selection, x: selection.x - currentScroll.x, y: selection.y - currentScroll.y };
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > viewport.width || rect.y + rect.height > viewport.height) return null;
  return rect;
}

export interface ImageSize { width: number; height: number }

// Use the same rounding as the selector label, independent of display density.
export function logicalImageSize(size: ImageSize): ImageSize {
  if (![size.width, size.height].every(value => Number.isFinite(value) && value >= 1)) {
    throw new Error('截图区域无效');
  }
  return { width: Math.round(size.width), height: Math.round(size.height) };
}

/** Map a visible logical rectangle to native source pixels and final output pixels.
 * Shared destination endpoints keep adjacent scroll slices contiguous after rounding.
 * Clipping the logical rectangle first also clips its destination, without stretching.
 */
export function captureDrawRegion(
  capture: Rect, viewport: Rect, bitmap: ImageSize, output: ImageSize,
  fromY = capture.y,
): { source: Rect; destination: Rect; logical: Rect } | null {
  const visible = intersectRects(capture, viewport);
  if (!visible) return null;
  const top = Math.max(visible.y, fromY);
  const bottom = visible.y + visible.height;
  if (bottom <= top) return null;
  const logical = { ...visible, y: top, height: bottom - top };
  const nativeX = bitmap.width / viewport.width;
  const nativeY = bitmap.height / viewport.height;
  const outputX = output.width / capture.width;
  const outputY = output.height / capture.height;
  const left = Math.round((logical.x - capture.x) * outputX);
  const right = Math.round((logical.x + logical.width - capture.x) * outputX);
  const targetTop = Math.round((top - capture.y) * outputY);
  const targetBottom = Math.round((bottom - capture.y) * outputY);
  if (right <= left || targetBottom <= targetTop) return null;
  return {
    source: {
      x: (logical.x - viewport.x) * nativeX, y: (top - viewport.y) * nativeY,
      width: logical.width * nativeX, height: logical.height * nativeY,
    },
    destination: { x: left, y: targetTop, width: right - left, height: targetBottom - targetTop },
    logical,
  };
}

export function outputHotspots(links: LinkHotspot[], capture: ImageSize, output: ImageSize): LinkHotspot[] {
  const bounds = { x: 0, y: 0, ...output };
  return scaleHotspots(links, output.width / capture.width, output.height / capture.height)
    .flatMap(link => {
      const rect = intersectRects(link.rect, bounds);
      return rect ? [{ ...link, rect }] : [];
    });
}
