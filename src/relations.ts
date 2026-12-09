/** Links between captures: a link in one capture to a page another capture was taken of.
 * Plain functions, no Obsidian API. */

/** A page address reduced to what names the page: http and https, "www." and a trailing
 * slash make no difference, and the #part is a place on the page. Empty for other schemes. */
export function pageKey(url: string): string {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return ''; }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const port = parsed.port ? `:${parsed.port}` : '';
  return `${host}${port}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
}

/** The capture a companion note belongs to: next to it, with its name. */
export function capturePathForNote(notePath: string, extension: string): string | undefined {
  return notePath.endsWith('.md') ? `${notePath.slice(0, -3)}.${extension}` : undefined;
}

/** The captures a capture links to, each once, in the order their links appear, without
 * itself. `find` gives the capture of a page key, if there is one. */
export function linkedCaptures<T>(links: readonly { url: string }[], self: T, find: (key: string) => T | undefined): T[] {
  const found: T[] = [];
  for (const link of links) {
    const key = pageKey(link.url);
    const target = key ? find(key) : undefined;
    if (target !== undefined && target !== self && !found.includes(target)) found.push(target);
  }
  return found;
}

/** When a capture or its companion note is renamed or moved, where its partner (the note or the
 * capture next to it, with its name) should go: from its place beside the old path to the same
 * place beside the new one. Nothing when the name and folder did not change, or for other files. */
export function partnerMove(oldPath: string, newPath: string, extension: string): { from: string; to: string } | undefined {
  const suffix = `.${extension}`;
  const partner = (path: string) => path.endsWith(suffix) ? `${path.slice(0, -suffix.length)}.md`
    : path.endsWith('.md') ? `${path.slice(0, -3)}${suffix}` : undefined;
  // Only a capture renamed to a capture, or a note to a note.
  if (oldPath.endsWith(suffix) !== newPath.endsWith(suffix) || oldPath.endsWith('.md') !== newPath.endsWith('.md')) return undefined;
  const from = partner(oldPath);
  const to = partner(newPath);
  return from && to && from !== to ? { from, to } : undefined;
}

/** A box of a capture that a note links to or embeds, and where in the note. */
export interface PartReference<T> { rect: { x: number; y: number; width: number; height: number }; note: T; line: number }

/** References to the same box (to the pixel) together, each note once (its first line), in
 * page order: top to bottom, then left to right. */
export function groupReferences<T>(references: readonly PartReference<T>[]) {
  const groups = new Map<string, { rect: PartReference<T>['rect']; notes: Array<{ note: T; line: number }> }>();
  for (const { rect, note, line } of references) {
    const key = [rect.x, rect.y, rect.width, rect.height].map(Math.round).join(',');
    const group = groups.get(key) ?? { rect, notes: [] };
    groups.set(key, group);
    const known = group.notes.find(entry => entry.note === note);
    if (!known) group.notes.push({ note, line });
    else known.line = Math.min(known.line, line);
  }
  return [...groups.values()].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}
