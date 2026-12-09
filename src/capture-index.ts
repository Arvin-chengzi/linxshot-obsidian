import { TFile, type Plugin } from 'obsidian';
import { capturePathForNote, pageKey } from './relations';

/** One capture of a page, and when it was taken (ms; 0 when not known). */
export interface PageCapture { file: TFile; captured: number }

/** Which captures in the vault were taken of a page. Read from the `source` and `captured`
 * properties of companion notes (Obsidian has them cached, so nothing is read from disk), and
 * from captures opened or received in this session. Built again when notes or files change. */
export class CaptureIndex {
  private pages?: Map<string, PageCapture[]>;
  /** Captures read this session, which may have no note yet. */
  private readonly seen = new Map<string, { key: string; entry: PageCapture }>();

  constructor(private readonly plugin: Plugin, private readonly extension: string) {
    const { metadataCache, vault } = plugin.app;
    const stale = () => { this.pages = undefined; };
    plugin.registerEvent(metadataCache.on('changed', stale));
    plugin.registerEvent(vault.on('create', stale));
    plugin.registerEvent(vault.on('delete', stale));
    plugin.registerEvent(vault.on('rename', stale));
  }

  /** Notes a capture read from disk, so it is found before it has a note. */
  remember(file: TFile, sourceUrl: string, captured: number) {
    const key = pageKey(sourceUrl);
    if (!key) return;
    const known = this.seen.get(file.path);
    if (known?.key === key && known.entry.file === file && known.entry.captured === captured) return;
    this.seen.set(file.path, { key, entry: { file, captured } });
    this.pages = undefined;
  }

  /** The newest capture of the page with this key, if any is still in the vault. */
  find(key: string): TFile | undefined {
    return this.all(key)[0]?.file;
  }

  /** Every capture of the page with this key that is still in the vault, newest first. */
  all(key: string): PageCapture[] {
    const pages = this.pages ??= this.build();
    const vault = this.plugin.app.vault;
    return (pages.get(key) ?? []).filter(entry => vault.getFileByPath(entry.file.path) === entry.file);
  }

  private build(): Map<string, PageCapture[]> {
    const { metadataCache, vault } = this.plugin.app;
    const byPath = new Map<string, { key: string; entry: PageCapture }>();
    for (const note of vault.getMarkdownFiles()) {
      const frontmatter = metadataCache.getFileCache(note)?.frontmatter;
      const source: unknown = frontmatter?.source;
      if (typeof source !== 'string') continue;
      const capturePath = capturePathForNote(note.path, this.extension);
      const capture = capturePath ? vault.getFileByPath(capturePath) : null;
      const key = pageKey(source);
      if (!(capture instanceof TFile) || !key) continue;
      const captured = typeof frontmatter?.captured === 'string' ? Date.parse(frontmatter.captured) : NaN;
      byPath.set(capture.path, { key, entry: { file: capture, captured: Number.isFinite(captured) ? captured : 0 } });
    }
    // Captures read this session fill in what notes do not have (or no longer say).
    for (const [path, seen] of this.seen) if (!byPath.has(path)) byPath.set(path, seen);
    const pages = new Map<string, PageCapture[]>();
    for (const { key, entry } of byPath.values()) {
      const list = pages.get(key) ?? [];
      list.push(entry);
      pages.set(key, list);
    }
    for (const list of pages.values()) list.sort((a, b) => b.captured - a.captured || a.file.path.localeCompare(b.file.path));
    return pages;
  }
}
