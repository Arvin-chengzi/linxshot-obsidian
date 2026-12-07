import type { LinkHotspot } from './types';

/** Layers aligned to the original array: smaller rectangles win pointer hits. */
export function getHotspotZIndexes(links: readonly LinkHotspot[]): number[] {
  const ranked = links.map((link, index) => ({
    index,
    area: link.rect.width * link.rect.height,
  })).sort((a, b) => b.area - a.area || a.index - b.index);

  const layers = new Array<number>(links.length);
  ranked.forEach(({ index }, rank) => { layers[index] = rank + 1; });
  return layers;
}
