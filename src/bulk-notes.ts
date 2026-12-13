/** Companion notes for many captures at once: which captures still need one, and which go
 * with captures being deleted. Plain functions, no Obsidian API. */

/** The companion note's path: next to the capture, with its name. */
export function companionNotePath(capturePath: string): string {
  const slash = capturePath.lastIndexOf('/');
  const folder = slash >= 0 ? capturePath.slice(0, slash + 1) : '';
  const name = capturePath.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  return `${folder}${dot > 0 ? name.slice(0, dot) : name}.md`;
}

/** The captures (by path, each once, in path order) without a note yet, and how many have one. */
export function capturesNeedingNotes(capturePaths: readonly string[], exists: (path: string) => boolean): { todo: string[]; skipped: number } {
  const unique = [...new Set(capturePaths)].sort((a, b) => a.localeCompare(b));
  const todo = unique.filter(path => !exists(companionNotePath(path)));
  return { todo, skipped: unique.length - todo.length };
}

/** The captures to delete (each once, in path order) and the companion notes that exist for them. */
export function capturesToDelete(capturePaths: readonly string[], exists: (path: string) => boolean): { captures: string[]; notes: string[] } {
  const captures = [...new Set(capturePaths)].sort((a, b) => a.localeCompare(b));
  return { captures, notes: captures.map(companionNotePath).filter(exists) };
}
