/** Links between captures: a link in one capture to a page another capture was taken of, and
 * links to a place (#part) on a captured page. Plain functions, shared by the library viewer
 * and the Eagle plugin; each reads its captures its own way. */

/** Query parameters that only say where a visitor came from: the same page either way. */
const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|yclid|_hsenc|_hsmi|ref_src)$/i;

/** A page address reduced to what names the page, as Obsidian's pageKey: http and https,
 * "www." and a trailing slash make no difference, and the #part is a place on the page.
 * Tracking parameters are dropped too. Empty for other schemes. */
export function pageKey(url: string): string {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return ''; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const port = parsed.port ? `:${parsed.port}` : '';
  let search = parsed.search;
  const names = [...parsed.searchParams.keys()];
  if (names.some(name => TRACKING.test(name))) {
    for (const name of names) if (TRACKING.test(name)) parsed.searchParams.delete(name);
    search = parsed.search;
  }
  return `${host}${port}${parsed.pathname.replace(/\/+$/, '')}${search}`;
}

/** Captures by the page they were taken of, in `order` (the one a link opens first). Captures
 * of no web page are left out. */
export function indexByPage<T>(items: readonly T[], urlOf: (item: T) => string | undefined, order: (a: T, b: T) => number): Map<string, T[]> {
  const pages = new Map<string, T[]>();
  for (const item of items) {
    const url = urlOf(item);
    const key = url ? pageKey(url) : '';
    if (!key) continue;
    const list = pages.get(key) ?? [];
    list.push(item);
    pages.set(key, list);
  }
  for (const list of pages.values()) list.sort(order);
  return pages;
}

/** The first other capture of the page a link leads to, if there is one. Not for links to
 * a place on the capture's own page, such as a table of contents. */
export function linkedCapture<T extends { id: string }>(pages: ReadonlyMap<string, readonly T[]>, url: string, self: { id?: string | null; sourceUrl?: string }): T | undefined {
  const key = pageKey(url);
  if (!key || (self.sourceUrl && key === pageKey(self.sourceUrl))) return undefined;
  return pages.get(key)?.find(item => item.id !== self.id);
}

/** Every other capture this capture links to, each once, in the order their links appear. */
export function linkedCaptures<T extends { id: string }>(pages: ReadonlyMap<string, readonly T[]>, links: readonly { url: string }[], self: { id?: string | null; sourceUrl?: string }): T[] {
  const found: T[] = [];
  for (const link of links) {
    const target = linkedCapture(pages, link.url, self);
    if (target && !found.some(item => item.id === target.id)) found.push(target);
  }
  return found;
}

/** The #part of an address, decoded, or '' when there is none. */
export function fragmentOf(url: string): string {
  const at = url.indexOf('#');
  if (at < 0) return '';
  const raw = url.slice(at + 1);
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** Whether a link leads to a place on the page `sourceUrl` names (the capture's own page). */
export function isPlaceOnPage(url: string, sourceUrl: string): boolean {
  const key = pageKey(url);
  return Boolean(key && fragmentOf(url) && key === pageKey(sourceUrl));
}

type Box = { x: number; y: number; width: number; height: number };
/** Whether the middle of `inner` is inside `outer`. */
const contains = (outer: Box, inner: Box) => {
  const x = inner.x + inner.width / 2, y = inner.y + inner.height / 2;
  return x >= outer.x && x <= outer.x + outer.width && y >= outer.y && y <= outer.y + outer.height;
};

/** Letters and digits only, lower case: "History_of_hypertext", "history-of-hypertext" and the
 * heading "History of hypertext" all come out the same. */
const headingKey = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** Where on the capture the place a #part names is: a line of page text that reads as the
 * part, as a page's headings do (their ids are usually made from their words). Of several,
 * the one in the largest type; the first of those. Not a line that is a link itself, such as
 * a contents list's entry or a link to the section's own article: when the heading is not on
 * the capture (only part of the page was captured), there is nowhere to go. A capture keeps
 * no element ids, so a part named otherwise is not found either. */
export function headingRect(lines: readonly { text: string; rect: Box; font?: string }[], fragment: string, links: readonly { rect: Box }[] = []) {
  const key = headingKey(fragment);
  if (!key) return undefined;
  let best: { rect: Box; size: number } | undefined;
  for (const line of lines) {
    if (headingKey(line.text) !== key || links.some(link => contains(link.rect, line.rect))) continue;
    const size = Number(/(\d+(?:\.\d+)?)px/.exec(line.font ?? '')?.[1]) || line.rect.height;
    if (!best || size > best.size) best = { rect: line.rect, size };
  }
  return best?.rect;
}

/** A #part as a heading's words, for a button: "History_of_hypertext" reads "History of hypertext". */
export const fragmentLabel = (fragment: string) => fragment.replace(/_/g, ' ');
