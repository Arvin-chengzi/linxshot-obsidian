import { ItemView, Keymap, Menu, setIcon, type App, type HoverParent, type HoverPopover, type TFile, type WorkspaceLeaf } from 'obsidian';
import type { CaptureFile } from './shared/capture-file-format';
import { LINXSHOT_ICON } from './linxshot-icon';

/** The capture wall: every capture in the vault as a card with its thumbnail (the one stored in
 * the file, the top of the page), title, site and date. Filter by folder or by words in the
 * title or address, sort by date or name, and click a card to open the capture. Thumbnails are
 * read when a card scrolls into view and kept until the file changes. */

export const GALLERY_VIEW = 'linxshot-gallery';

export interface GalleryStrings {
  galleryTagAll: string; galleryNotesAll: string; galleryNotesWith: string; galleryNotesWithout: string;
  gallerySelected: string; galleryCreateNotes: string; galleryMove: string; galleryInsert: string; galleryDelete: string; gallerySelectAll: string; galleryClear: string; gallerySelectHint: string;
  galleryTitle: string; galleryFilter: string; galleryAllFolders: string; galleryRoot: string;
  gallerySortNewest: string; gallerySortOldest: string; gallerySortName: string;
  galleryEmpty: string; galleryNoMatch: string; galleryCount: string; gallerySize: string; galleryUnreadable: string;
}

export interface GalleryHost {
  app: App;
  strings: GalleryStrings;
  captures(): TFile[];
  /** Reads the capture without its text. */
  readCapture(file: TFile): Promise<CaptureFile>;
  /** What the companion note says about the capture, before the capture itself is read;
   * `note` is false when it has none. */
  noteInfo(file: TFile): { note: boolean; source?: string; captured?: number; tags: string[] };
  open(file: TFile, newTab: boolean): void;
  /** What can be done to several captures at once. */
  createNotes(files: TFile[]): void;
  moveTo(files: TFile[]): void;
  insertEmbeds(files: TFile[]): void;
  /** Asks first, and whether their companion notes go too. */
  deleteCaptures(files: TFile[]): void;
  cardWidth: number;
  saveCardWidth(width: number): void;
}

interface Thumb { mtime: number; url?: string; title?: string; source?: string; created?: number; failed?: boolean }

export const CARD_WIDTH = { min: 140, max: 420, default: 220 };

/** Thumbnails and details read from captures, shared by every open wall. */
export class ThumbnailCache {
  private readonly thumbs = new Map<string, Thumb>();
  private readonly pending = new Map<string, Promise<Thumb>>();

  peek(file: TFile): Thumb | undefined {
    const thumb = this.thumbs.get(file.path);
    return thumb?.mtime === file.stat.mtime ? thumb : undefined;
  }

  get(file: TFile, read: (file: TFile) => Promise<CaptureFile>): Promise<Thumb> {
    const known = this.peek(file);
    if (known) return Promise.resolve(known);
    const key = `${file.path}\n${file.stat.mtime}`;
    let job = this.pending.get(key);
    if (!job) {
      job = (async () => {
        let thumb: Thumb;
        try {
          const capture = await read(file);
          // A copy, so the whole file read for it can be let go.
          const bytes = await capture.thumbnail.arrayBuffer();
          const { manifest } = capture;
          thumb = {
            mtime: file.stat.mtime, url: URL.createObjectURL(new Blob([bytes], { type: manifest.thumbnail.type })),
            title: manifest.pageTitle || manifest.name, source: manifest.sourceUrl, created: manifest.createdAt,
          };
        } catch (error) {
          console.error(file.path, error);
          thumb = { mtime: file.stat.mtime, failed: true };
        }
        const old = this.thumbs.get(file.path);
        if (old?.url) URL.revokeObjectURL(old.url);
        this.thumbs.set(file.path, thumb);
        this.pending.delete(key);
        return thumb;
      })();
      this.pending.set(key, job);
    }
    return job;
  }

  forget(path: string) {
    const old = this.thumbs.get(path);
    if (old?.url) URL.revokeObjectURL(old.url);
    this.thumbs.delete(path);
  }

  clear() { for (const path of [...this.thumbs.keys()]) this.forget(path); }
}

type Sort = 'newest' | 'oldest' | 'name';
type NoteFilter = '' | 'with' | 'without';

/** Reads at most this many captures at once. */
const READ_AT_ONCE = 3;

export class GalleryView extends ItemView implements HoverParent {
  /** The card preview Obsidian shows on Ctrl/Cmd-hover (with Page preview on). */
  hoverPopover: HoverPopover | null = null;
  private filter = '';
  private folder = '';
  private sort: Sort = 'newest';
  private tag = '';
  private notes: NoteFilter = '';
  /** Paths of the selected captures, and the card a Shift-click selects from. */
  private readonly selected = new Set<string>();
  private anchor?: string;
  /** The captures shown, in order, for Shift-click ranges and select all. */
  private shown: TFile[] = [];
  private readonly cards = new Map<string, HTMLElement>();
  private selectionBar!: HTMLElement;
  private selectionCount!: HTMLElement;
  private tagSelect!: HTMLSelectElement;
  private grid!: HTMLElement;
  private count!: HTMLElement;
  private size!: HTMLInputElement;
  private folderSelect!: HTMLSelectElement;
  private observer?: IntersectionObserver;
  private queue: Array<() => Promise<void>> = [];
  private reading = 0;
  private refreshTimer?: number;

  constructor(leaf: WorkspaceLeaf, private readonly host: GalleryHost, private readonly cache: ThumbnailCache) {
    super(leaf);
  }

  getViewType() { return GALLERY_VIEW; }
  getDisplayText() { return this.host.strings.galleryTitle; }
  // Linxshot's symbol: in a sidebar only the icon shows, and Obsidian's canvas uses the grid.
  getIcon() { return LINXSHOT_ICON; }

  getState() { return { ...super.getState(), filter: this.filter, folder: this.folder, sort: this.sort, tag: this.tag, notes: this.notes }; }

  async setState(state: unknown, result: Parameters<ItemView['setState']>[1]) {
    const saved = (state ?? {}) as { filter?: unknown; folder?: unknown; sort?: unknown; tag?: unknown; notes?: unknown };
    if (typeof saved.tag === 'string') this.tag = saved.tag;
    if (saved.notes === '' || saved.notes === 'with' || saved.notes === 'without') this.notes = saved.notes;
    if (typeof saved.filter === 'string') this.filter = saved.filter;
    if (typeof saved.folder === 'string') this.folder = saved.folder;
    if (saved.sort === 'newest' || saved.sort === 'oldest' || saved.sort === 'name') this.sort = saved.sort;
    await super.setState(state, result);
    if (this.grid) { this.syncControls(); this.render(); }
  }

  async onOpen() {
    const text = this.host.strings;
    this.contentEl.empty();
    this.contentEl.addClass('linxshot-gallery');
    const bar = this.contentEl.createDiv({ cls: 'linxshot-gallery-bar' });
    const filter = bar.createEl('input', { cls: 'linxshot-gallery-filter', attr: { type: 'search', placeholder: text.galleryFilter, spellcheck: 'false' } });
    filter.value = this.filter;
    filter.addEventListener('input', () => { this.filter = filter.value; this.render(); });
    this.folderSelect = bar.createEl('select', { cls: 'dropdown' });
    this.folderSelect.addEventListener('change', () => { this.folder = this.folderSelect.value; this.render(); });
    this.tagSelect = bar.createEl('select', { cls: 'dropdown' });
    this.tagSelect.addEventListener('change', () => { this.tag = this.tagSelect.value; this.render(); });
    const notes = bar.createEl('select', { cls: 'dropdown linxshot-gallery-notes' });
    for (const [value, label] of [['', text.galleryNotesAll], ['with', text.galleryNotesWith], ['without', text.galleryNotesWithout]] as const) {
      notes.createEl('option', { value, text: label });
    }
    notes.value = this.notes;
    notes.addEventListener('change', () => { this.notes = notes.value as NoteFilter; this.render(); });
    const sort = bar.createEl('select', { cls: 'dropdown linxshot-gallery-sort' });
    for (const [value, label] of [['newest', text.gallerySortNewest], ['oldest', text.gallerySortOldest], ['name', text.gallerySortName]] as const) {
      sort.createEl('option', { value, text: label });
    }
    sort.value = this.sort;
    sort.addEventListener('change', () => { this.sort = sort.value as Sort; this.render(); });
    const size = this.size = bar.createEl('input', { cls: 'slider linxshot-gallery-size', attr: { type: 'range', min: CARD_WIDTH.min, max: CARD_WIDTH.max, step: 10, 'aria-label': text.gallerySize } });
    size.value = String(this.host.cardWidth);
    size.addEventListener('input', () => this.setCardWidth(Number(size.value)));
    size.addEventListener('change', () => this.host.saveCardWidth(Number(size.value)));
    this.count = bar.createDiv({ cls: 'linxshot-gallery-count', attr: { title: text.gallerySelectHint } });

    // What to do with the selected captures; shown while any are selected.
    this.selectionBar = this.contentEl.createDiv({ cls: 'linxshot-gallery-selection' });
    this.selectionCount = this.selectionBar.createSpan({ cls: 'linxshot-gallery-selection-count' });
    const action = (label: string, run: (files: TFile[]) => void, cls?: string) => {
      const button = this.selectionBar.createEl('button', { cls, text: label });
      button.addEventListener('click', () => run(this.selectedFiles()));
    };
    action(text.galleryCreateNotes, files => this.host.createNotes(files));
    action(text.galleryMove, files => this.host.moveTo(files));
    action(text.galleryInsert, files => this.host.insertEmbeds(files));
    action(text.galleryDelete, files => this.host.deleteCaptures(files), 'mod-warning');
    const all = this.selectionBar.createEl('button', { cls: 'linxshot-gallery-selection-plain', text: text.gallerySelectAll });
    all.addEventListener('click', () => this.select(this.shown.map(file => file.path)));
    const clear = this.selectionBar.createEl('button', { cls: 'linxshot-gallery-selection-plain', text: text.galleryClear });
    clear.addEventListener('click', () => this.select([]));
    this.contentEl.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.selected.size) { event.preventDefault(); this.select([]); }
    });

    this.grid = this.contentEl.createDiv({ cls: 'linxshot-gallery-grid', attr: { tabindex: '-1' } });
    this.setCardWidth(this.host.cardWidth);
    this.observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        this.observer?.unobserve(entry.target);
        (entry.target as HTMLElement & { linxshotLoad?: () => void }).linxshotLoad?.();
      }
    }, { root: this.grid, rootMargin: '400px 0px' });

    const later = () => {
      window.clearTimeout(this.refreshTimer);
      this.refreshTimer = window.setTimeout(() => this.render(), 300);
    };
    const isCapture = (file: { path: string }) => file.path.toLowerCase().endsWith('.lxshot');
    this.registerEvent(this.app.vault.on('create', file => { if (isCapture(file)) later(); }));
    this.registerEvent(this.app.vault.on('delete', file => { if (isCapture(file)) { this.cache.forget(file.path); later(); } }));
    this.registerEvent(this.app.vault.on('modify', file => { if (isCapture(file)) later(); }));
    this.registerEvent(this.app.vault.on('rename', (file, oldPath) => { if (isCapture(file) || isCapture({ path: oldPath })) later(); }));
    // A companion note's tags or properties changed.
    this.registerEvent(this.app.metadataCache.on('changed', file => {
      if (file.extension === 'md' && this.app.vault.getFileByPath(`${file.path.slice(0, -3)}.lxshot`)) later();
    }));
    this.render();
  }

  async onClose() {
    this.observer?.disconnect();
    this.queue = [];
    window.clearTimeout(this.refreshTimer);
  }

  private setCardWidth(width: number) {
    this.grid.style.setProperty('--linxshot-card-width', `${width}px`);
    // Obsidian's sliders fill up to the thumb by this ratio; its SliderComponent sets it, a
    // plain range input has to.
    this.size.setCssProps({ '--slider-fill-ratio': String((width - CARD_WIDTH.min) / (CARD_WIDTH.max - CARD_WIDTH.min)) });
  }

  private syncControls() {
    const filter = this.contentEl.querySelector<HTMLInputElement>('.linxshot-gallery-filter');
    if (filter) filter.value = this.filter;
    const sort = this.contentEl.querySelector<HTMLSelectElement>('.linxshot-gallery-sort');
    if (sort) sort.value = this.sort;
  }

  /** The capture's date: from the capture once read, else its note, else when the file was made. */
  private dateOf(file: TFile): number {
    return this.cache.peek(file)?.created ?? this.host.noteInfo(file).captured ?? file.stat.ctime;
  }

  private sourceOf(file: TFile): string {
    return this.cache.peek(file)?.source ?? this.host.noteInfo(file).source ?? '';
  }

  private render() {
    const text = this.host.strings;
    const all = this.host.captures();
    // Folders that hold captures, for the folder filter.
    const folders = [...new Set(all.map(file => file.parent?.path ?? '/'))].sort((a, b) => a.localeCompare(b));
    if (this.folder && !folders.includes(this.folder)) this.folder = '';
    this.folderSelect.empty();
    this.folderSelect.createEl('option', { value: '', text: text.galleryAllFolders });
    for (const folder of folders) this.folderSelect.createEl('option', { value: folder, text: folder === '/' ? text.galleryRoot : folder });
    this.folderSelect.value = this.folder;

    // Tags of the captures' notes, for the tag filter.
    const tags = new Set<string>();
    for (const file of all) for (const tag of this.host.noteInfo(file).tags) tags.add(tag);
    if (this.tag && !tags.has(this.tag)) this.tag = '';
    this.tagSelect.empty();
    this.tagSelect.createEl('option', { value: '', text: text.galleryTagAll });
    for (const tag of [...tags].sort((a, b) => a.localeCompare(b))) this.tagSelect.createEl('option', { value: tag, text: tag });
    this.tagSelect.value = this.tag;
    this.tagSelect.toggle(tags.size > 0);

    const words = this.filter.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = all.filter(file => {
      if (this.folder && (file.parent?.path ?? '/') !== this.folder) return false;
      if (this.tag || this.notes) {
        const info = this.host.noteInfo(file);
        if (this.notes === 'with' && !info.note) return false;
        if (this.notes === 'without' && info.note) return false;
        if (this.tag && !info.tags.includes(this.tag)) return false;
      }
      if (!words.length) return true;
      const hay = `${file.basename} ${this.cache.peek(file)?.title ?? ''} ${this.sourceOf(file)}`.toLowerCase();
      return words.every(word => hay.includes(word));
    });
    const byName = (a: TFile, b: TFile) => a.basename.localeCompare(b.basename, undefined, { numeric: true });
    if (this.sort === 'name') shown.sort(byName);
    else {
      const dates = new Map(shown.map(file => [file, this.dateOf(file)]));
      const sign = this.sort === 'newest' ? -1 : 1;
      shown.sort((a, b) => sign * (dates.get(a)! - dates.get(b)!) || byName(a, b));
    }

    this.observer?.disconnect();
    this.queue = [];
    // Drawn again in place, without jumping back to the top.
    const scroll = this.grid.scrollTop;
    this.grid.empty();
    this.cards.clear();
    this.shown = shown;
    // Only what is shown stays selected.
    const paths = new Set(shown.map(file => file.path));
    for (const path of [...this.selected]) if (!paths.has(path)) this.selected.delete(path);
    this.count.setText(text.galleryCount.replace('{count}', String(shown.length)));
    if (!shown.length) this.grid.createDiv({ cls: 'linxshot-gallery-empty', text: all.length ? text.galleryNoMatch : text.galleryEmpty });
    for (const file of shown) this.card(file);
    this.grid.scrollTop = scroll;
    this.showSelection();
  }

  private selectedFiles(): TFile[] {
    return this.shown.filter(file => this.selected.has(file.path));
  }

  /** Selects exactly these captures. */
  private select(paths: readonly string[]) {
    this.selected.clear();
    for (const path of paths) this.selected.add(path);
    this.showSelection();
  }

  private showSelection() {
    for (const [path, card] of this.cards) card.toggleClass('is-selected', this.selected.has(path));
    this.contentEl.toggleClass('is-selecting', this.selected.size > 0);
    this.selectionBar.toggle(this.selected.size > 0);
    this.selectionCount.setText(this.host.strings.gallerySelected.replace('{count}', String(this.selected.size)));
  }

  /** Alt-click (as in Obsidian's file explorer) or the check button adds or removes one card;
   * Shift-click selects from the last card picked to this one. */
  private pick(file: TFile, range: boolean) {
    const at = this.shown.indexOf(file);
    const from = this.anchor ? this.shown.findIndex(entry => entry.path === this.anchor) : -1;
    if (range && from >= 0) {
      const [start, end] = [from, at].sort((a, b) => a - b);
      for (const entry of this.shown.slice(start, end + 1)) this.selected.add(entry.path);
    } else if (this.selected.has(file.path)) this.selected.delete(file.path);
    else this.selected.add(file.path);
    this.anchor = file.path;
    this.showSelection();
    this.grid.focus({ preventScroll: true });
  }

  private card(file: TFile) {
    const card = this.grid.createDiv({ cls: 'linxshot-gallery-card', attr: { draggable: 'true', title: file.path } });
    this.cards.set(file.path, card);
    const picture = card.createDiv({ cls: 'linxshot-gallery-picture' });
    const check = card.createDiv({ cls: 'linxshot-gallery-check', attr: { role: 'checkbox', 'aria-label': file.basename } });
    setIcon(check, 'check');
    check.addEventListener('click', event => { event.stopPropagation(); this.pick(file, event.shiftKey); });
    const caption = card.createDiv({ cls: 'linxshot-gallery-caption' });
    caption.createDiv({ cls: 'linxshot-gallery-name', text: file.basename });
    const meta = caption.createDiv({ cls: 'linxshot-gallery-meta' });
    const fill = (thumb?: Thumb) => {
      const parts: string[] = [];
      const source = thumb?.source ?? this.sourceOf(file);
      try { if (source) parts.push(new URL(source).hostname.replace(/^www\./, '')); } catch { /* not an address */ }
      const date = thumb?.created ?? this.dateOf(file);
      if (date) parts.push(new Date(date).toLocaleDateString());
      meta.setText(parts.join(' · '));
      picture.empty();
      if (thumb?.url) picture.createEl('img', { attr: { src: thumb.url, alt: '', draggable: 'false' } });
      else if (thumb?.failed) picture.createDiv({ cls: 'linxshot-gallery-failed', text: this.host.strings.galleryUnreadable });
    };
    const known = this.cache.peek(file);
    fill(known);
    if (!known) {
      picture.addClass('is-loading');
      (card as HTMLElement & { linxshotLoad?: () => void }).linxshotLoad = () => this.enqueue(async () => {
        const thumb = await this.cache.get(file, capture => this.host.readCapture(capture));
        picture.removeClass('is-loading');
        fill(thumb);
      });
      this.observer?.observe(card);
    }

    card.addEventListener('click', event => {
      if ((event.altKey && !event.shiftKey) || event.shiftKey) { event.preventDefault(); this.pick(file, event.shiftKey); return; }
      // While picking, a plain click picks too, so a slip does not open a capture.
      if (this.selected.size) { this.pick(file, false); return; }
      this.anchor = file.path;
      this.host.open(file, Keymap.isModEvent(event) !== false);
    });
    // Obsidian's Page preview: the whole capture in a popover, as for links in notes.
    card.addEventListener('mouseover', event => {
      this.app.workspace.trigger('hover-link', { event, source: GALLERY_VIEW, hoverParent: this, targetEl: card, linktext: file.path, sourcePath: '' });
    });
    card.addEventListener('auxclick', event => { if (event.button === 1) this.host.open(file, true); });
    card.addEventListener('contextmenu', event => {
      event.preventDefault();
      const menu = new Menu();
      const files = this.selected.has(file.path) ? this.selectedFiles() : [];
      if (files.length > 1) {
        const text = this.host.strings;
        menu.addItem(item => item.setIcon('files').setTitle(text.galleryCreateNotes).onClick(() => this.host.createNotes(files)));
        menu.addItem(item => item.setIcon('folder-input').setTitle(text.galleryMove).onClick(() => this.host.moveTo(files)));
        menu.addItem(item => item.setIcon('image-plus').setTitle(text.galleryInsert).onClick(() => this.host.insertEmbeds(files)));
        menu.addSeparator();
        menu.addItem(item => item.setIcon('trash-2').setTitle(text.galleryDelete).setWarning(true).onClick(() => this.host.deleteCaptures(files)));
      } else this.app.workspace.trigger('file-menu', menu, file, 'linxshot-gallery', this.leaf);
      menu.showAtMouseEvent(event);
    });
    // Dragged like a file from the file explorer: into a note (a link or embed) or onto a canvas.
    card.addEventListener('dragstart', event => {
      const drag = (this.app as App & { dragManager?: { dragFile(event: DragEvent, file: TFile): unknown; dragFiles?(event: DragEvent, files: TFile[]): unknown; onDragStart(event: DragEvent, data: unknown): void } }).dragManager;
      if (!drag) return;
      // Several selected cards are dragged together, as files are from the explorer.
      const files = this.selected.has(file.path) ? this.selectedFiles() : [];
      drag.onDragStart(event, files.length > 1 && drag.dragFiles ? drag.dragFiles(event, files) : drag.dragFile(event, file));
    });
  }

  private enqueue(job: () => Promise<void>) {
    this.queue.push(job);
    this.next();
  }

  private next() {
    while (this.reading < READ_AT_ONCE && this.queue.length) {
      const job = this.queue.shift()!;
      this.reading++;
      void job().finally(() => { this.reading--; this.next(); });
    }
  }
}
