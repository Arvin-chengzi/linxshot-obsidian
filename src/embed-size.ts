/** The size written after the bar in `![[capture.lxshot|600]]` or `|600x400`, as Obsidian
 * passes it on the embed element. Plain functions, no Obsidian API. */
export interface EmbedSize { width?: number; height?: number }

export function embedSize(value: string | null | undefined): EmbedSize {
  const match = /^\s*(\d{1,5})?\s*(?:x\s*(\d{1,5}))?\s*$/i.exec(value ?? '');
  if (!match || (!match[1] && !match[2])) return {};
  const width = match[1] ? Number(match[1]) : undefined;
  const height = match[2] ? Number(match[2]) : undefined;
  return { ...(width ? { width } : {}), ...(height ? { height } : {}) };
}

/** A link's box as percentages of the capture, so it stays on its link at any width. */
export function percentBox(rect: { x: number; y: number; width: number; height: number }, space: { width: number; height: number }) {
  const pct = (value: number, total: number) => `${Math.max(0, Math.min(100, (value / total) * 100)).toFixed(4)}%`;
  return { left: pct(rect.x, space.width), top: pct(rect.y, space.height), width: pct(rect.width, space.width), height: pct(rect.height, space.height) };
}

/** One part of a capture in page (CSS) pixels: top to bottom, and left to right when it is
 * narrower than the capture. */
export interface EmbedSection { top: number; bottom: number; left?: number; right?: number }

/** The part named after the # in `![[capture.lxshot#y=1200-2000]]` (1200 to 2000 page pixels
 * down) or `#y=1200-2000&x=100-800` (a box). Kept inside the capture; nothing (the whole
 * capture) when it is not a part. */
export function embedSection(subpath: string | null | undefined, space: { width: number; height: number }): EmbedSection | undefined {
  const ranges: Partial<Record<'x' | 'y', [number, number]>> = {};
  const value = (subpath ?? '').replace(/^#/, '').trim();
  if (!value) return undefined;
  for (const part of value.split('&')) {
    const match = /^\s*([xy])\s*=\s*(\d{1,7})\s*-\s*(\d{1,7})\s*$/i.exec(part);
    if (!match) return undefined;
    ranges[match[1].toLowerCase() as 'x' | 'y'] = [Number(match[2]), Number(match[3])];
  }
  const clamp = (range: [number, number] | undefined, size: number) => {
    if (!range) return [0, size] as const;
    const from = Math.min(range[0], size);
    const to = Math.min(range[1], size);
    return to - from >= 1 ? [from, to] as const : undefined;
  };
  const y = clamp(ranges.y, space.height);
  const x = clamp(ranges.x, space.width);
  if (!x || !y) return undefined;
  const narrower = x[0] > 0 || x[1] < space.width;
  return { top: y[0], bottom: y[1], ...(narrower ? { left: x[0], right: x[1] } : {}) };
}

/** A box drawn on the capture as a part; one as wide as the capture is just top to bottom. */
export function rectSection(rect: { x: number; y: number; width: number; height: number }, space: { width: number; height: number }): EmbedSection {
  const left = Math.max(0, rect.x);
  const right = Math.min(space.width, rect.x + rect.width);
  const top = Math.max(0, rect.y);
  const bottom = Math.min(space.height, rect.y + rect.height);
  return { top, bottom, ...(left > 0 || right < space.width ? { left, right } : {}) };
}

/** The subpath for a part, for links and embeds. */
export function sectionSubpath(section: EmbedSection): string {
  const y = `y=${Math.round(section.top)}-${Math.round(section.bottom)}`;
  return section.left === undefined || section.right === undefined ? `#${y}` : `#${y}&x=${Math.round(section.left)}-${Math.round(section.right)}`;
}

/** A box of the page (CSS pixels) in the image's own pixels, whole and inside the image: the
 * image may hold more pixels than the page (a high-density screen). */
export function imageBox(rect: { x: number; y: number; width: number; height: number }, space: { width: number; height: number }, image: { width: number; height: number }) {
  const sx = image.width / space.width, sy = image.height / space.height;
  const left = Math.max(0, Math.floor(rect.x * sx)), top = Math.max(0, Math.floor(rect.y * sy));
  const right = Math.min(image.width, Math.ceil((rect.x + rect.width) * sx)), bottom = Math.min(image.height, Math.ceil((rect.y + rect.height) * sy));
  return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

/** Whether a time (ms) falls on a day given as YYYY-MM-DD, in local time. */
export function onDay(time: number, day: string): boolean {
  const date = new Date(time);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` === day;
}
