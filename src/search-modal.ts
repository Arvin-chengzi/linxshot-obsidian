import { Keymap, Modal, setIcon, type App, type TFile } from 'obsidian';
import type { CaptureFile } from './shared/capture-file-format';
import { findTextMatches } from './shared/capture-text';
import type { TextLine } from './shared/types';
import { snippet } from './search';
import { LINXSHOT_ICON } from './linxshot-icon';

/** Searches the text of every capture in the vault (page text and notes, matched as the
 * viewer's find bar does) and lists the captures with the most matches first. A result opens
 * the capture with that match found. Each capture's text is read once and kept until the file
 * changes, so later searches are quick. */

export interface SearchStrings {
  searchPlaceholder: string; searchReading: string; searchNone: string; searchCount: string; searchMore: string; searchNoCaptures: string;
}

export interface SearchHost {
  app: App;
  captures(): TFile[];
  readCapture(file: TFile): Promise<CaptureFile>;
  /** Opens the capture with match `index` of `query` found; in a new tab when `newTab`. */
  open(file: TFile, query: string, index: number, newTab: boolean): void;
  strings: SearchStrings;
}

interface CachedText { mtime: number; lines: TextLine[] }

/** Captures shown at most, and matches shown per capture. */
const MAX_RESULTS = 50;
const MAX_SNIPPETS = 3;

export class CaptureTextCache {
  private readonly texts = new Map<string, CachedText>();

  /** The capture's page text and notes as lines, in the order the viewer searches them. */
  async lines(file: TFile, read: (file: TFile) => Promise<CaptureFile>): Promise<TextLine[]> {
    const cached = this.texts.get(file.path);
    if (cached && cached.mtime === file.stat.mtime) return cached.lines;
    const capture = await read(file);
    const lines: TextLine[] = [...capture.text.lines, ...capture.text.notes.map(note => ({ text: note.text, rect: note.rect }))];
    this.texts.set(file.path, { mtime: file.stat.mtime, lines });
    return lines;
  }

  forget(path: string) { this.texts.delete(path); }
}

export class CaptureSearchModal extends Modal {
  private run = 0;
  private timer?: number;
  private readonly input: HTMLInputElement;
  private readonly status: HTMLElement;
  private readonly results: HTMLElement;

  constructor(private readonly host: SearchHost, private readonly cache: CaptureTextCache, private readonly initial = '') {
    super(host.app);
    // Laid out as Obsidian's own prompts (the command palette, quick switcher): a search
    // field on top and results below, without a title or close button.
    this.modalEl.empty();
    this.modalEl.addClass('prompt', 'linxshot-search-modal');
    const field = this.modalEl.createDiv({ cls: 'prompt-input-container' });
    this.input = field.createEl('input', { cls: 'prompt-input', attr: { type: 'text', enterkeyhint: 'search', placeholder: host.strings.searchPlaceholder, spellcheck: 'false' } });
    this.status = this.modalEl.createDiv({ cls: 'linxshot-search-status' });
    this.results = this.modalEl.createDiv({ cls: 'prompt-results linxshot-search-results' });
    this.input.addEventListener('input', () => {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.search(this.input.value), 250);
    });
    this.input.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      window.clearTimeout(this.timer);
      const first = this.results.querySelector<HTMLElement>('.linxshot-search-hit');
      if (first) first.click();
      else void this.search(this.input.value);
    });
  }

  onOpen() {
    this.input.value = this.initial;
    this.input.focus();
    this.input.select();
    if (this.initial.trim()) void this.search(this.initial);
  }

  onClose() {
    this.run++;
    window.clearTimeout(this.timer);
  }

  private async search(value: string) {
    const query = value.trim();
    const run = ++this.run;
    const text = this.host.strings;
    this.results.empty();
    this.status.setText('');
    if (!query) return;
    const files = this.host.captures();
    if (!files.length) { this.status.setText(text.searchNoCaptures); return; }
    const found: Array<{ file: TFile; lines: TextLine[]; matches: ReturnType<typeof findTextMatches> }> = [];
    for (const [at, file] of files.entries()) {
      this.status.setText(text.searchReading.replace('{done}', String(at + 1)).replace('{count}', String(files.length)));
      let lines: TextLine[];
      try { lines = await this.cache.lines(file, capture => this.host.readCapture(capture)); }
      catch (error) { console.error(file.path, error); continue; }
      // A newer search started, or the dialog closed, meanwhile.
      if (run !== this.run) return;
      const matches = findTextMatches(lines, query, { wordSpaces: true });
      if (matches.length) found.push({ file, lines, matches });
    }
    found.sort((a, b) => b.matches.length - a.matches.length || b.file.stat.mtime - a.file.stat.mtime);
    this.status.setText(found.length ? '' : text.searchNone);
    for (const { file, lines, matches } of found.slice(0, MAX_RESULTS)) {
      const group = this.results.createDiv({ cls: 'linxshot-search-group' });
      const head = group.createDiv({ cls: 'linxshot-search-hit linxshot-search-file' });
      head.createSpan({ cls: 'linxshot-search-name', text: file.basename });
      const badge = head.createSpan({ cls: 'linxshot-search-badge' });
      setIcon(badge.createSpan({ cls: 'linxshot-search-badge-icon' }), LINXSHOT_ICON);
      badge.createSpan({ text: 'Linxshot' });
      head.createSpan({ cls: 'linxshot-search-count', text: text.searchCount.replace('{count}', String(matches.length)) });
      this.onPick(head, file, query, 0);
      matches.slice(0, MAX_SNIPPETS).forEach((match, index) => {
        const part = snippet(lines, match);
        const row = group.createDiv({ cls: 'linxshot-search-hit linxshot-search-snippet' });
        row.appendText(part.before);
        row.createEl('mark', { text: part.match });
        row.appendText(part.after);
        this.onPick(row, file, query, index);
      });
    }
    if (found.length > MAX_RESULTS) this.results.createDiv({ cls: 'linxshot-search-more', text: text.searchMore.replace('{count}', String(found.length - MAX_RESULTS)) });
  }

  private onPick(el: HTMLElement, file: TFile, query: string, index: number) {
    el.addEventListener('click', event => {
      this.close();
      this.host.open(file, query, index, Keymap.isModEvent(event) !== false);
    });
  }
}
