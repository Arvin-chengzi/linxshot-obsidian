import { addIcon, type Editor, FileView, FuzzySuggestModal, getAllTags, getLanguage, MarkdownView, Menu, Modal, normalizePath, parseLinktext, Notice, Platform, Plugin, PluginSettingTab, Setting, type SettingDefinitionItem, TFile, TFolder, type App, type TAbstractFile, type WorkspaceLeaf } from 'obsidian';
import { CaptureFileError, readCaptureFile, type CaptureFile } from './shared/capture-file-format';
import { mountCaptureViewer, showCaptureViewerMessage, type CaptureViewerHandle, type CaptureViewerLinkTarget, type CaptureViewerSelection } from './shared/capture-viewer';
import { fragmentLabel, fragmentOf, headingRect } from './shared/linked-captures';
import { stringsFor, type CaptureViewerStrings } from './shared/capture-viewer-strings';
import { startBridge, type BridgeServer, type CreateServer } from './shared/plugin-bridge';
import { capturesNeedingNotes, capturesToDelete, companionNotePath } from './bulk-notes';
import { CaptureIndex } from './capture-index';
import { linkList } from './link-list';
import { LINKS_IN_BOX_ICON, LINKS_IN_BOX_ICON_SVG, LINXSHOT_ICON, LINXSHOT_ICON_SVG } from './linxshot-icon';
import { CaptureSearchModal, CaptureTextCache } from './search-modal';
import { CARD_WIDTH, GALLERY_VIEW, GalleryView, ThumbnailCache } from './gallery';
import { articleMarkdown } from './article';
import { companionNote, exampleTemplate, fillTemplate, templateValues } from './companion-note';
import { registerCaptureEmbeds } from './embed';
import { embedSection, imageBox, onDay, rectSection, sectionSubpath, type EmbedSection } from './embed-size';
import { cropPng, isLargePng } from './shared/png-strips';
import { pluginStringsFor, type PluginStrings } from './plugin-strings';
import { quoteForLine, quoteMarkdown } from './quote';
import { groupReferences, linkedCaptures, pageKey, partnerMove, type PartReference } from './relations';
import { folderPath, receiveCapture } from './receive';
import './obsidian.css';

/** Opens .lxshot files in Obsidian with the shared viewer (links, page text), and writes a
 * companion note so the capture's address and text are searchable and linkable. On desktop it
 * also receives captures the Linxshot extension sends (docs/lxshot-format.md §12). */

interface Settings { folder: string; createNote: boolean; moveNotes: boolean; noteTemplate: string; markReferences: boolean; cardWidth: number; embedWidth: number; embedHeight: number }
const DEFAULT_SETTINGS: Settings = { folder: 'Linxshot', createNote: true, moveNotes: true, noteTemplate: '', markReferences: true, cardWidth: CARD_WIDTH.default, embedWidth: 0, embedHeight: 600 };

type BridgeState = { state: 'starting' } | { state: 'listening'; port: number } | { state: 'failed' } | { state: 'desktop-only' };

const VIEW_TYPE = 'linxshot-capture';
const EXTENSION = 'lxshot';
const IMAGE_EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

export default class LinxshotPlugin extends Plugin {
  strings: CaptureViewerStrings = stringsFor(getLanguage());
  pluginStrings: PluginStrings = pluginStringsFor(getLanguage());
  settings: Settings = { ...DEFAULT_SETTINGS };
  bridge: BridgeState = { state: 'starting' };
  /** When this vault's window was last in use; the extension sends to the newest. */
  private activeAt = Date.now();
  /** The note last worked in, where quotes from a capture go. */
  private lastNote?: MarkdownView;
  /** A template path already reported missing. */
  private missingTemplate?: string;

  /** Captures' text, kept for searching across them. */
  private readonly texts = new CaptureTextCache();
  private readonly thumbs = new ThumbnailCache();

  /** Which capture was taken of which page, for links between captures. */
  captures = new CaptureIndex(this, EXTENSION);

  async onload() {
    this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData() as Partial<Settings> | null) };
    this.addSettingTab(new LinxshotSettingTab(this.app, this));
    // Before the views, whose tab and header button use them.
    addIcon(LINXSHOT_ICON, LINXSHOT_ICON_SVG);
    addIcon(LINKS_IN_BOX_ICON, LINKS_IN_BOX_ICON_SVG);
    this.registerView(VIEW_TYPE, leaf => new CaptureView(leaf, this));
    const settings = () => this.settings;
    // Ctrl/Cmd-hover over a card of the wall previews the capture (Page preview's settings list it).
    this.registerHoverLinkSource(GALLERY_VIEW, { display: this.pluginStrings.galleryTitle, defaultMod: true });
    this.registerView(GALLERY_VIEW, leaf => new GalleryView(leaf, {
      app: this.app,
      strings: this.pluginStrings,
      captures: () => this.app.vault.getFiles().filter(file => file.extension === EXTENSION),
      readCapture: file => readCapture(this, file, false),
      noteInfo: file => this.noteInfo(file),
      open: (file, newTab) => void this.app.workspace.getLeaf(newTab ? 'tab' : false).openFile(file),
      createNotes: files => void this.createNotes(files),
      moveTo: files => new FolderPicker(this.app, this.pluginStrings.galleryMovePlaceholder, folder => void this.moveCaptures(files, folder)).open(),
      insertEmbeds: files => void this.insertEmbeds(files),
      deleteCaptures: files => void this.deleteCaptures(files),
      get cardWidth() { return settings().cardWidth; },
      saveCardWidth: width => { this.settings.cardWidth = width; void this.saveData(this.settings); },
    }, this.thumbs));
    this.registerExtensions([EXTENSION], VIEW_TYPE);
    this.addCommand({
      id: 'create-note',
      name: this.strings.createNote,
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (file?.extension !== EXTENSION) return false;
        if (!checking) void this.openCompanionNote(file);
        return true;
      },
    });
    this.addCommand({
      id: 'quote-selection',
      name: this.pluginStrings.quoteCommand,
      checkCallback: checking => {
        const view = this.app.workspace.getActiveViewOfType(CaptureView);
        if (!view?.file) return false;
        if (!checking) view.quoteSelection();
        return true;
      },
    });
    this.registerEvent(this.app.workspace.on('active-leaf-change', leaf => {
      if (leaf?.view instanceof MarkdownView) this.lastNote = leaf.view;
    }));
    this.addCommand({
      id: 'copy-section-embed',
      name: this.pluginStrings.copySectionEmbed,
      checkCallback: checking => {
        const view = this.app.workspace.getActiveViewOfType(CaptureView);
        if (!view?.file) return false;
        if (!checking) void view.copySectionEmbed();
        return true;
      },
    });
    registerCaptureEmbeds(this, {
      app: this.app,
      readCapture: file => readCapture(this, file),
      openCapture: (file, section) => void this.app.workspace.getLeaf('tab').openFile(file, section ? { eState: { subpath: sectionSubpath(section) } } : undefined),
      openLabel: this.pluginStrings.openCapture,
      failedLabel: this.strings.invalid,
      defaultSize: () => ({ width: this.settings.embedWidth || undefined, height: this.settings.embedHeight || undefined }),
      cropLargeImages: Platform.isMobile,
    }, EXTENSION);
    // Right-click on a capture in the file list (and the viewer's "More options" menu).
    // The left ribbon's Linxshot button opens a menu of what the commands also do. Linxshot's
    // own symbol, so the button is not mistaken for another plugin's.
    this.addRibbonIcon(LINXSHOT_ICON, 'Linxshot', event => this.showRibbonMenu(event));
    this.addCommand({
      id: 'open-gallery',
      // Obsidian already puts “Linxshot:” before command names.
      name: this.pluginStrings.galleryCommand,
      icon: 'layout-grid',
      callback: () => void this.openGallery(),
    });
    this.addCommand({
      id: 'search-captures',
      name: this.pluginStrings.searchCommand,
      callback: () => this.openSearch(),
    });
    this.addCommand({
      id: 'copy-links',
      name: this.pluginStrings.copyLinks,
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (file?.extension !== EXTENSION) return false;
        if (!checking) void this.copyLinkList(file);
        return true;
      },
    });
    this.addCommand({
      id: 'copy-links-in-box',
      name: this.pluginStrings.copyLinksInBox,
      icon: LINKS_IN_BOX_ICON,
      checkCallback: checking => {
        const view = this.app.workspace.getActiveViewOfType(CaptureView);
        if (!view?.file) return false;
        if (!checking) void view.copyLinksInBox();
        return true;
      },
    });
    this.addCommand({
      id: 'other-captures',
      name: this.pluginStrings.otherCaptures,
      checkCallback: checking => {
        const view = this.app.workspace.getActiveViewOfType(CaptureView);
        if (!view?.otherCaptures().length) return false;
        if (!checking) view.showOtherCaptures();
        return true;
      },
    });
    this.addCommand({
      id: 'convert-to-article',
      name: this.pluginStrings.toArticle,
      icon: 'file-input',
      checkCallback: checking => {
        const file = this.app.workspace.getActiveFile();
        if (file?.extension !== EXTENSION) return false;
        if (!checking) void this.writeArticle(file);
        return true;
      },
    });
    for (const save of [false, true]) {
      this.addCommand({
        id: save ? 'save-box-image' : 'copy-box-image',
        name: save ? this.pluginStrings.saveBoxImage : this.pluginStrings.copyBoxImage,
        icon: save ? 'image-down' : 'crop',
        checkCallback: checking => {
          const view = this.app.workspace.getActiveViewOfType(CaptureView);
          if (!view?.file) return false;
          if (!checking) void view.boxImage(save);
          return true;
        },
      });
    }
    this.addCommand({
      id: 'insert-day-captures',
      name: this.pluginStrings.dayCommand,
      icon: 'calendar',
      // From anywhere, such as the capture wall: into the note being edited, else the note last
      // worked in, else copied.
      callback: () => new DayPicker(this, (day, style) => void this.insertDay(day, style)).open(),
    });
    this.addCommand({
      id: 'create-missing-notes',
      name: this.pluginStrings.notesForVault,
      callback: () => void this.createNotes(this.capturesIn([this.app.vault.getRoot()])),
    });
    // Several files or folders selected in the file explorer.
    this.registerEvent(this.app.workspace.on('files-menu', (menu, files) => {
      const captures = this.capturesIn(files);
      if (!captures.length) return;
      menu.addItem(item => item.setSection('action').setIcon('files').setTitle(this.pluginStrings.notesForSelection)
        .onClick(() => void this.createNotes(captures)));
    }));
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (file instanceof TFolder) {
        if (!this.capturesIn([file]).length) return;
        menu.addItem(item => item.setSection('action').setIcon('files').setTitle(this.pluginStrings.notesForFolder)
          .onClick(() => void this.createNotes(this.capturesIn([file]))));
        return;
      }
      if (!(file instanceof TFile) || file.extension !== EXTENSION) return;
      menu.addItem(item => item.setSection('action').setIcon('file-text').setTitle(this.strings.createNote)
        .onClick(() => void this.openCompanionNote(file)));
      menu.addItem(item => item.setSection('action').setIcon('link').setTitle(this.pluginStrings.copyEmbed)
        .onClick(() => void this.copyEmbed(file)));
      menu.addItem(item => item.setSection('action').setIcon('list').setTitle(this.pluginStrings.copyLinks)
        .onClick(() => void this.copyLinkList(file)));
      menu.addItem(item => item.setSection('action').setIcon('file-input').setTitle(this.pluginStrings.toArticle)
        .onClick(() => void this.writeArticle(file)));
      menu.addItem(item => item.setSection('action').setIcon('image-down').setTitle(this.pluginStrings.saveImage)
        .onClick(() => void this.saveImageCopy(file)));
    }));
    this.app.workspace.onLayoutReady(() => {
      this.startReceiving();
      // Registered once the vault has loaded, so only the user's own renames count.
      this.registerEvent(this.app.vault.on('rename', (file, oldPath) => {
        if (!this.settings.moveNotes || !(file instanceof TFile)) return;
        const move = partnerMove(oldPath, file.path, EXTENSION);
        // A moment later: when both were moved together (a folder, or both selected), the
        // partner has moved already and is left alone.
        if (move) window.setTimeout(() => void this.movePartner(file, file.path, move), 300);
      }));
    });
  }

  /** Listens for captures from the extension. Desktop only: it needs Node's http module. */
  private startReceiving() {
    const nodeRequire = (window as unknown as { require?: (id: string) => unknown }).require;
    if (!Platform.isDesktopApp || !nodeRequire) { this.bridge = { state: 'desktop-only' }; return; }
    this.registerDomEvent(window, 'focus', () => { this.activeAt = Date.now(); });
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => { this.activeAt = Date.now(); }));
    const http = nodeRequire('http') as { createServer: CreateServer };
    let server: BridgeServer | undefined;
    this.register(() => server?.close());
    startBridge(http.createServer, {
      app: 'obsidian',
      pluginVersion: this.manifest.version,
      name: () => this.app.vault.getName(),
      activeAt: () => this.activeAt,
      importCapture: bytes => this.receive(bytes),
    }).then(started => {
      server = started.server;
      this.bridge = { state: 'listening', port: started.port };
    }, error => {
      console.error(error);
      this.bridge = { state: 'failed' };
    });
  }

  private async receive(bytes: Uint8Array): Promise<string> {
    const vault = this.app.vault;
    const path = await receiveCapture(bytes, {
      folder: this.settings.folder,
      vault: {
        exists: path => vault.getAbstractFileByPath(normalizePath(path)) !== null,
        createFolder: path => vault.createFolder(normalizePath(path)),
        createBinary: (path, data) => vault.createBinary(normalizePath(path), data),
      },
      createNote: this.settings.createNote ? async (path, capture) => {
        const file = vault.getFileByPath(normalizePath(path));
        if (file) await this.writeCompanionNote(file, capture);
      } : undefined,
    });
    new Notice(this.pluginStrings.received.replace('{name}', path.split('/').pop() ?? path));
    return path;
  }

  async saveSettings() { await this.saveData(this.settings); }

  /** Puts selected page text into the note last worked in, as a quote linking back to its
   * place in the capture and to the original page; without an open note, copies it. */
  /** The note last worked in if it is still open; before any, the only open note. */
  private targetNote(): MarkdownView | undefined {
    const notes = this.app.workspace.getLeavesOfType('markdown').map(leaf => leaf.view).filter((view): view is MarkdownView => view instanceof MarkdownView);
    return this.lastNote && notes.includes(this.lastNote) ? this.lastNote : notes.length === 1 ? notes[0] : undefined;
  }

  /** Embeds the captures in the note last worked in, one per paragraph, after the cursor's
   * line; without an open note, copies the embeds. */
  async insertEmbeds(files: readonly TFile[]) {
    const text = this.pluginStrings;
    const open = this.targetNote();
    const embeds = files.map(file => `!${this.app.fileManager.generateMarkdownLink(file, open?.file?.path ?? '')}`).join('\n\n');
    if (!open?.file) {
      await navigator.clipboard.writeText(embeds);
      new Notice(text.galleryInsertCopied.replace('{count}', String(files.length)));
      return;
    }
    const editor = open.editor;
    const line = editor.getCursor().line;
    const current = editor.getLine(line);
    const added = `${current.trim() ? '\n\n' : ''}${embeds}\n`;
    editor.replaceRange(added, { line, ch: current.length });
    editor.setCursor({ line: line + added.split('\n').length - 1, ch: 0 });
    new Notice(text.galleryInserted.replace('{count}', String(files.length)).replace('{name}', open.file.basename));
  }

  /** Moves the captures into the folder (their notes follow, when that setting is on). A name
   * already taken there is skipped, never overwritten. */
  async moveCaptures(files: readonly TFile[], folder: TFolder) {
    const text = this.pluginStrings;
    let moved = 0;
    let skipped = 0;
    for (const file of files) {
      const to = normalizePath(folder.isRoot() ? file.name : `${folder.path}/${file.name}`);
      if (to === file.path) continue;
      if (this.app.vault.getAbstractFileByPath(to)) { skipped++; continue; }
      try { await this.app.fileManager.renameFile(file, to); moved++; }
      catch (error) { console.error(file.path, error); skipped++; }
    }
    new Notice(`${text.galleryMoved.replace('{count}', String(moved))}${skipped ? ` ${text.galleryMoveSkipped.replace('{count}', String(skipped))}` : ''}`);
  }

  async quote(file: TFile, capture: CaptureFile, selection: CaptureViewerSelection) {
    const open = this.targetNote();
    const link = this.app.fileManager.generateMarkdownLink(file, open?.file?.path ?? '', sectionSubpath(rectSection(selection.rect, capture.manifest.space)), capture.manifest.pageTitle || capture.manifest.name);
    const source = /^https?:/i.test(capture.manifest.sourceUrl) ? { label: this.pluginStrings.sourcePage, url: capture.manifest.sourceUrl } : undefined;
    const quote = quoteMarkdown(selection.text, link, source);
    if (!open?.file) {
      await navigator.clipboard.writeText(quote);
      new Notice(this.pluginStrings.quoteCopied);
      return;
    }
    const editor = open.editor;
    const line = editor.getCursor().line;
    const text = editor.getLine(line);
    const at = { line, ch: text.length };
    const added = quoteForLine(quote, text);
    editor.replaceRange(added, at);
    const lines = added.split('\n');
    editor.setCursor({ line: line + lines.length - 1, ch: 0 });
    new Notice(this.pluginStrings.quoted.replace('{name}', open.file.basename));
  }

  /** The ribbon button's menu: search all captures, and copy the links in a box of the open
   * capture (only while one is open). */
  private showRibbonMenu(event: MouseEvent) {
    const view = this.app.workspace.getActiveViewOfType(CaptureView);
    const menu = new Menu();
    menu.addItem(item => item.setIcon('layout-grid').setTitle(this.pluginStrings.galleryOpen).onClick(() => void this.openGallery()));
    menu.addItem(item => item.setIcon('search').setTitle(this.pluginStrings.searchCommand).onClick(() => this.openSearch()));
    menu.addItem(item => {
      item.setIcon(LINKS_IN_BOX_ICON).setTitle(view?.file ? this.pluginStrings.copyLinksInBox : `${this.pluginStrings.copyLinksInBox}（${this.pluginStrings.openCaptureFirst}）`);
      if (view?.file) item.onClick(() => void view.copyLinksInBox());
      else item.setDisabled(true);
    });
    menu.showAtMouseEvent(event);
  }

  /** Parts of the capture that notes quote, link to or embed (`#y=…`), with those notes. */
  partReferences(file: TFile, space: { width: number; height: number }) {
    const { metadataCache } = this.app;
    const found: PartReference<TFile>[] = [];
    for (const [notePath, targets] of Object.entries(metadataCache.resolvedLinks)) {
      if (!targets[file.path]) continue;
      const note = this.app.vault.getFileByPath(notePath);
      const cache = note && metadataCache.getFileCache(note);
      if (!note || !cache) continue;
      for (const ref of [...(cache.links ?? []), ...(cache.embeds ?? [])]) {
        const { path, subpath } = parseLinktext(ref.link);
        if (!subpath || metadataCache.getFirstLinkpathDest(path, note.path) !== file) continue;
        const section = embedSection(subpath, space);
        if (!section) continue;
        const left = section.left ?? 0;
        const rect = { x: left, y: section.top, width: (section.right ?? space.width) - left, height: section.bottom - section.top };
        found.push({ rect, note, line: ref.position.start.line });
      }
    }
    return groupReferences(found);
  }

  /** Opens a note at a line: where it is already open, else in a new tab. */
  async openNoteAt(note: TFile, line: number) {
    const { workspace } = this.app;
    const open = workspace.getLeavesOfType('markdown').find(leaf => (leaf.view as MarkdownView).file === note);
    const leaf = open ?? workspace.getLeaf('tab');
    await leaf.openFile(note, { active: true, eState: { line } });
    await workspace.revealLeaf(leaf);
  }

  /** Draws the marks again in every open capture, such as after the setting changed. */
  refreshMarks() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) (leaf.view as CaptureView).updateMarks();
  }

  /** What the capture's companion note says about it (nothing read from disk). */
  noteInfo(file: TFile) {
    const note = this.app.vault.getFileByPath(`${file.path.slice(0, -EXTENSION.length - 1)}.md`);
    const cache = note ? this.app.metadataCache.getFileCache(note) : null;
    const frontmatter = cache?.frontmatter;
    const captured = typeof frontmatter?.captured === 'string' ? Date.parse(frontmatter.captured) : NaN;
    return {
      note: !!note,
      source: typeof frontmatter?.source === 'string' ? frontmatter.source : undefined,
      captured: Number.isFinite(captured) ? captured : undefined,
      tags: cache ? [...new Set(getAllTags(cache) ?? [])] : [],
    };
  }

  /** The captures taken on a day (YYYY-MM-DD), oldest first: by the time in their note, or
   * when the file was made. */
  capturesOn(day: string): TFile[] {
    const when = (file: TFile) => this.noteInfo(file).captured ?? file.stat.ctime;
    return this.app.vault.getFiles().filter(file => file.extension === EXTENSION && onDay(when(file), day))
      .sort((a, b) => when(a) - when(b));
  }

  /** Puts the captures of a day at the cursor of the note being edited (or last worked in):
   * embeds, or a list of links. Without an open note, copies them. */
  async insertDay(day: string, style: 'embeds' | 'links') {
    const files = this.capturesOn(day);
    if (!files.length) { new Notice(this.pluginStrings.dayNone.replace('{date}', day)); return; }
    const active = this.app.workspace.activeEditor;
    const target = active?.editor ? undefined : this.targetNote();
    const editor: Editor | undefined = active?.editor ?? target?.editor;
    const sourcePath = (active?.editor ? active.file?.path : target?.file?.path) ?? '';
    const link = (file: TFile) => this.app.fileManager.generateMarkdownLink(file, sourcePath);
    const text = style === 'embeds' ? files.map(file => `!${link(file)}`).join('\n\n') : files.map(file => `- ${link(file)}`).join('\n');
    if (!editor) {
      await navigator.clipboard.writeText(text);
      new Notice(this.pluginStrings.dayCopied.replace('{count}', String(files.length)));
      return;
    }
    editor.replaceSelection(`${text}\n`);
    new Notice(this.pluginStrings.dayInserted.replace('{count}', String(files.length)));
  }

  /** The image of a box of the capture (page pixels), as a PNG. */
  async boxImage(capture: CaptureFile, rect: { x: number; y: number; width: number; height: number }): Promise<Blob> {
    const box = imageBox(rect, capture.manifest.space, capture.manifest.image);
    // A phone cannot decode a long capture whole (the result comes out black): only the rows
    // of the box are read.
    if (Platform.isMobile && isLargePng(capture.manifest.image)) {
      const png = await cropPng(() => createEl('canvas'), capture.image, box);
      if (png) return png;
    }
    const bitmap = await createImageBitmap(capture.image, box.x, box.y, box.width, box.height);
    try {
      const canvas = createEl('canvas');
      canvas.width = box.width;
      canvas.height = box.height;
      canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
      return await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('canvas'))), 'image/png'));
    } finally {
      bitmap.close();
    }
  }

  /** Copies a box of the capture as a picture, or saves it next to the capture as a PNG. */
  async useBoxImage(file: TFile, capture: CaptureFile, rect: { x: number; y: number; width: number; height: number }, save: boolean) {
    const text = this.pluginStrings;
    try {
      // Copying is given the picture still to be made: the clipboard must be asked right
      // away, while the drag still counts as the user's own action (phones refuse later).
      const png = this.boxImage(capture, rect);
      if (!save) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        new Notice(text.boxImageCopied);
        return;
      }
      const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : '';
      const name = (n: number) => normalizePath(`${folder}${file.basename} ${text.boxImageName}${n > 1 ? ` ${n}` : ''}.png`);
      let n = 1;
      while (this.app.vault.getAbstractFileByPath(name(n))) n++;
      await this.app.vault.createBinary(name(n), await (await png).arrayBuffer());
      new Notice(text.imageSaved.replace('{name}', name(n).split('/').pop() ?? name(n)));
    } catch (error) {
      console.error(error);
      new Notice(`${save ? text.saveBoxImage : text.copyBoxImage}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Shows the capture wall: the open one if there is one, else a new tab. */
  async openGallery() {
    const { workspace } = this.app;
    const leaf = workspace.getLeavesOfType(GALLERY_VIEW)[0] ?? workspace.getLeaf('tab');
    if (leaf.view.getViewType() !== GALLERY_VIEW) await leaf.setViewState({ type: GALLERY_VIEW, active: true });
    await workspace.revealLeaf(leaf);
  }

  onunload() { this.thumbs.clear(); }

  /** The dialog that searches the text of every capture; starts with the editor's selection. */
  openSearch() {
    const selected = this.app.workspace.activeEditor?.editor?.getSelection().trim() ?? '';
    new CaptureSearchModal({
      app: this.app,
      captures: () => this.app.vault.getFiles().filter(file => file.extension === EXTENSION),
      readCapture: file => readCapture(this, file),
      open: (file, query, index, newTab) => void this.app.workspace.getLeaf(newTab ? 'tab' : false)
        .openFile(file, { eState: { linxshotFind: { query, index } } }),
      strings: this.pluginStrings,
    }, this.texts, selected.includes('\n') ? '' : selected).open();
  }

  /** Copies the capture's links (those touching `box`, if given) as a Markdown list. */
  async copyLinkList(file: TFile, capture?: CaptureFile, box?: { x: number; y: number; width: number; height: number }) {
    try {
      capture ??= await readCapture(this, file);
      const { markdown, count } = linkList(capture.manifest.links, capture.manifest.sourceUrl, box);
      if (!count) { new Notice(this.pluginStrings.noLinks); return; }
      await navigator.clipboard.writeText(markdown);
      new Notice(this.pluginStrings.linksCopied.replace('{count}', String(count)));
    } catch (error) {
      console.error(error);
      new Notice(error instanceof CaptureFileError ? errorMessage(error, this.strings) : `${this.pluginStrings.copyLinks}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Copies `![[capture.lxshot]]`, or with a part, `![[capture.lxshot#y=1200-2000]]`, in the
   * vault's link style, to paste into a note. */
  async copyEmbed(file: TFile, section?: EmbedSection) {
    const link = this.app.fileManager.generateMarkdownLink(file, '', section ? sectionSubpath(section) : undefined);
    await navigator.clipboard.writeText(`!${link}`);
    new Notice(this.pluginStrings.embedCopied);
  }

  /** Writes the capture's page text as a Markdown article next to it, under a free name
   * (never over an earlier one), and opens it. */
  async writeArticle(file: TFile) {
    const text = this.pluginStrings;
    try {
      const capture = await readCapture(this, file);
      if (!capture.text.lines.length) { new Notice(text.articleNoText); return; }
      const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : '';
      const name = (n: number) => normalizePath(`${folder}${text.articleName.replace('{name}', file.basename)}${n > 1 ? ` ${n}` : ''}.md`);
      let n = 1;
      while (this.app.vault.getAbstractFileByPath(name(n))) n++;
      const path = name(n);
      const link = this.app.fileManager.generateMarkdownLink(file, path);
      const article = await this.app.vault.create(path, articleMarkdown(capture, link, { sourceLabel: text.sourcePage, captureLabel: text.articleCapture, notesHeading: this.strings.notesHeading }));
      await this.app.workspace.getLeaf('tab').openFile(article);
    } catch (error) {
      console.error(error);
      new Notice(error instanceof CaptureFileError ? errorMessage(error, this.strings) : `${text.toArticle}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Saves the capture's image next to it as an ordinary picture, under a free name. */
  async saveImageCopy(file: TFile) {
    try {
      const capture = await readCapture(this, file);
      const extension = IMAGE_EXTENSIONS[capture.manifest.image.type] ?? 'png';
      const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : '';
      let path = normalizePath(`${folder}${file.basename}.${extension}`);
      for (let n = 1; this.app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${folder}${file.basename} ${n}.${extension}`);
      await this.app.vault.createBinary(path, await capture.image.arrayBuffer());
      new Notice(this.pluginStrings.imageSaved.replace('{name}', path.split('/').pop() ?? path));
    } catch (error) {
      console.error(error);
      new Notice(error instanceof CaptureFileError ? errorMessage(error, this.strings) : `${this.pluginStrings.saveImage}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The companion note next to the capture, written first if there is none. */
  /** The captures among these files, and in these folders and their subfolders. */
  capturesIn(items: readonly TAbstractFile[]): TFile[] {
    const folders = items.filter((item): item is TFolder => item instanceof TFolder);
    const inFolder = (file: TFile) => folders.some(folder => folder.isRoot() || file.path.startsWith(`${folder.path}/`));
    const files = items.filter((item): item is TFile => item instanceof TFile && item.extension === EXTENSION);
    const found = folders.length ? this.app.vault.getFiles().filter(file => file.extension === EXTENSION && inFolder(file)) : [];
    return [...new Set([...files, ...found])];
  }

  /** Writes the companion note of each capture that has none, after asking. Existing notes are
   * never touched. One at a time, with the count in a notice. */
  async createNotes(captures: readonly TFile[]) {
    const text = this.pluginStrings;
    const byPath = new Map(captures.map(file => [file.path, file]));
    const { todo, skipped } = capturesNeedingNotes([...byPath.keys()], path => this.app.vault.getAbstractFileByPath(normalizePath(path)) !== null);
    if (!todo.length) { new Notice(text.notesNone); return; }
    const confirmed = await confirm(this.app, text.notesConfirmTitle,
      text.notesConfirmBody.replace('{count}', String(todo.length)).replace('{skipped}', String(skipped)), text.notesConfirmButton, text.cancel);
    if (!confirmed) return;
    const progress = new Notice('', 0);
    let created = 0;
    let failed = 0;
    for (const [index, path] of todo.entries()) {
      progress.setMessage(text.notesProgress.replace('{done}', String(index + 1)).replace('{count}', String(todo.length)));
      const file = byPath.get(path);
      // Created meanwhile (another note with that name, or a capture received) counts as done.
      if (!file || this.app.vault.getAbstractFileByPath(normalizePath(companionNotePath(path)))) continue;
      try {
        await this.writeCompanionNote(file);
        created++;
      } catch (error) {
        console.error(path, error);
        failed++;
      }
    }
    progress.hide();
    new Notice(`${text.notesDone.replace('{created}', String(created))}${failed ? ` ${text.notesFailed.replace('{failed}', String(failed))}` : ''}`, failed ? 0 : undefined);
  }

  /** Deletes the captures after asking, with their companion notes if the user ticks that.
   * Files go where Obsidian's settings send deleted files (the system trash or .trash). */
  async deleteCaptures(files: readonly TFile[]) {
    const text = this.pluginStrings;
    const vault = this.app.vault;
    const { captures, notes } = capturesToDelete(files.map(file => file.path), path => vault.getFileByPath(normalizePath(path)) !== null);
    if (!captures.length) return;
    const answer = await confirmDelete(this.app, text, captures.length, notes.length);
    if (!answer) return;
    const paths = [...(answer.notes ? notes : []), ...captures];
    let deleted = 0;
    let failed = 0;
    for (const path of paths) {
      const file = vault.getFileByPath(normalizePath(path));
      if (!file) continue;
      try {
        await this.app.fileManager.trashFile(file);
        deleted++;
      } catch (error) {
        console.error(path, error);
        failed++;
      }
    }
    new Notice(`${text.deleted.replace('{count}', String(deleted))}${failed ? ` ${text.deleteFailed.replace('{failed}', String(failed))}` : ''}`, failed ? 0 : undefined);
  }

  private async writeCompanionNote(file: TFile, capture?: CaptureFile): Promise<TFile> {
    const path = normalizePath(companionNotePath(file.path));
    const existing = this.app.vault.getFileByPath(path);
    if (existing) return existing;
    capture ??= await readCapture(this, file);
    this.captures.remember(file, capture.manifest.sourceUrl, capture.manifest.createdAt);
    // An embed ("!" before the link, in either link style) shows the capture in the note.
    const link = `!${this.app.fileManager.generateMarkdownLink(file, path)}`;
    // Captures of pages this one links to: their notes if they have one, so the graph and
    // backlinks connect the notes.
    // Links to a place on its own page (a table of contents) are not links to another capture.
    const ownPage = pageKey(capture.manifest.sourceUrl);
    const linked = linkedCaptures(capture.manifest.links, file, key => (key === ownPage ? undefined : this.captures.find(key))).map(target => {
      const note = this.app.vault.getFileByPath(normalizePath(companionNotePath(target.path)));
      return this.app.fileManager.generateMarkdownLink(note ?? target, path);
    });
    const template = await this.noteTemplate();
    const content = template === undefined
      ? companionNote(capture, link, { ...this.strings, linkedHeading: this.pluginStrings.linkedHeading }, linked)
      : fillTemplate(template, templateValues(capture, link.slice(1), linked));
    return this.app.vault.create(path, content);
  }

  /** The note template's text, if one is set and still there (else the built-in layout, with
   * a notice once per missing path). */
  private async noteTemplate(): Promise<string | undefined> {
    const setting = this.settings.noteTemplate.trim();
    if (!setting) return undefined;
    const path = normalizePath(setting.endsWith('.md') ? setting : `${setting}.md`);
    const file = this.app.vault.getFileByPath(path);
    if (file) return this.app.vault.cachedRead(file);
    if (this.missingTemplate !== path) {
      this.missingTemplate = path;
      new Notice(this.pluginStrings.noteTemplateMissing.replace('{path}', path), 8000);
    }
    return undefined;
  }

  /** Writes the example template (the built-in layout as placeholders) and uses it. */
  async createExampleTemplate(): Promise<string> {
    let path = normalizePath(this.pluginStrings.noteTemplateFile);
    for (let n = 2; this.app.vault.getAbstractFileByPath(path); n++) path = normalizePath(this.pluginStrings.noteTemplateFile.replace(/\.md$/, ` ${n}.md`));
    const file = await this.app.vault.create(path, exampleTemplate(this.strings));
    this.settings.noteTemplate = file.path;
    await this.saveSettings();
    await this.app.workspace.getLeaf('tab').openFile(file);
    return file.path;
  }

  /** Renames or moves the capture's note, or the note's capture, to stay beside it with the
   * same name. Links to it are updated as Obsidian's settings say. */
  private async movePartner(file: TFile, movedTo: string, move: { from: string; to: string }) {
    const vault = this.app.vault;
    const partner = vault.getFileByPath(move.from);
    // Gone, moved again, or a note that is not a capture's companion note.
    if (!partner || file.path !== movedTo) return;
    const note = file.extension === 'md' ? file : partner;
    if (typeof this.app.metadataCache.getFileCache(note)?.frontmatter?.source !== 'string') return;
    if (vault.getAbstractFileByPath(move.to)) {
      new Notice(this.pluginStrings.partnerBlocked.replace('{name}', partner.name));
      return;
    }
    try {
      await this.app.fileManager.renameFile(partner, move.to);
    } catch (error) {
      console.error(error);
      new Notice(this.pluginStrings.partnerBlocked.replace('{name}', partner.name));
    }
  }

  /** Opens the note next to the capture, writing it first if there is none. An existing
   * note is never overwritten: the user may have added to it. */
  async openCompanionNote(file: TFile, capture?: CaptureFile) {
    let note: TFile;
    try {
      note = await this.writeCompanionNote(file, capture);
    } catch (error) {
      console.error(error);
      new Notice(error instanceof CaptureFileError ? errorMessage(error, this.strings) : `${this.strings.createNote}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    await this.app.workspace.getLeaf('tab').openFile(note);
  }
}

/** A row of the settings: its controls are added by `add`. */
interface SettingsRow { name: string; desc?: string; add?(setting: Setting): void }
interface SettingsGroup { heading: string; desc?: string; rows: SettingsRow[] }

class LinxshotSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: LinxshotPlugin) { super(app, plugin); }

  /** Obsidian 1.13 and later: the settings as definitions, so its settings search finds them. */
  getSettingDefinitions(): SettingDefinitionItem[] {
    return this.groups().map(group => ({
      type: 'group' as const,
      heading: group.heading,
      items: group.rows.map((row, index) => {
        // A group has no description of its own: it goes above its first row's.
        const desc = index === 0 && group.desc ? describe(group.desc, row.desc) : row.desc;
        return { name: row.name, desc, render: (setting: Setting) => { row.add?.(setting); } };
      }),
    }));
  }

  /** Obsidian before 1.13, which does not read the definitions. */
  display() {
    const { containerEl } = this;
    containerEl.empty();
    for (const group of this.groups()) {
      const heading = new Setting(containerEl).setName(group.heading).setHeading();
      if (group.desc) heading.setDesc(group.desc);
      for (const row of group.rows) {
        const setting = new Setting(containerEl).setName(row.name);
        if (row.desc) setting.setDesc(row.desc);
        row.add?.(setting);
      }
    }
  }

  private groups(): SettingsGroup[] {
    const { plugin } = this;
    const text = plugin.pluginStrings;
    const bridge = plugin.bridge;
    const save = () => plugin.saveSettings();
    let templateInput: { setValue(value: string): unknown } | undefined;
    const sizeRow = (name: string, desc: string, key: 'embedWidth' | 'embedHeight', placeholder: string): SettingsRow => ({
      name, desc,
      add: setting => void setting.addText(input => {
        input.inputEl.type = 'number';
        input.inputEl.min = '0';
        input.setPlaceholder(placeholder).setValue(plugin.settings[key] ? String(plugin.settings[key]) : '')
          .onChange(async value => {
            const number = Math.round(Number(value));
            plugin.settings[key] = Number.isFinite(number) && number > 0 ? Math.min(number, 10000) : 0;
            await save();
          });
      }),
    });
    return [
      {
        heading: text.receiveHeading,
        desc: text.receiveDescription,
        rows: [
          {
            name: text.status,
            desc: bridge.state === 'listening' ? text.listening.replace('{port}', String(bridge.port))
              : bridge.state === 'failed' ? text.failed : bridge.state === 'desktop-only' ? text.desktopOnly : text.starting,
          },
          {
            name: text.folder, desc: text.folderDescription,
            add: setting => void setting.addText(input => input
              .setPlaceholder(DEFAULT_SETTINGS.folder)
              .setValue(plugin.settings.folder)
              .onChange(async value => { plugin.settings.folder = folderPath(value); await save(); })),
          },
          {
            name: text.createNote, desc: text.createNoteDescription,
            add: setting => void setting.addToggle(toggle => toggle
              .setValue(plugin.settings.createNote)
              .onChange(async value => { plugin.settings.createNote = value; await save(); })),
          },
        ],
      },
      {
        heading: text.notesSettingsHeading,
        rows: [
          {
            name: text.moveNotes, desc: text.moveNotesDescription,
            add: setting => void setting.addToggle(toggle => toggle
              .setValue(plugin.settings.moveNotes)
              .onChange(async value => { plugin.settings.moveNotes = value; await save(); })),
          },
          {
            name: text.noteTemplate, desc: text.noteTemplateDescription,
            add: setting => void setting
              .addText(input => {
                templateInput = input;
                input.setPlaceholder(text.noteTemplatePlaceholder).setValue(plugin.settings.noteTemplate)
                  .onChange(async value => { plugin.settings.noteTemplate = value.trim(); await save(); });
              })
              .addButton(button => button.setButtonText(text.noteTemplateExample).onClick(async () => {
                const path = await plugin.createExampleTemplate();
                templateInput?.setValue(path);
              })),
          },
        ],
      },
      {
        heading: text.embedSettingsHeading,
        rows: [
          sizeRow(text.embedWidth, text.embedWidthDescription, 'embedWidth', text.embedWidthPlaceholder),
          sizeRow(text.embedHeight, text.embedHeightDescription, 'embedHeight', '600'),
          {
            name: text.markReferences, desc: text.markReferencesDescription,
            add: setting => void setting.addToggle(toggle => toggle
              .setValue(plugin.settings.markReferences)
              .onChange(async value => { plugin.settings.markReferences = value; await save(); plugin.refreshMarks(); })),
          },
        ],
      },
    ];
  }
}

/** Two descriptions as one, each its own paragraph. */
function describe(first: string, second: string | undefined): DocumentFragment {
  return createFragment(fragment => {
    fragment.createDiv({ text: first });
    if (second) fragment.createDiv({ text: second });
  });
}

class CaptureView extends FileView {
  private viewer?: CaptureViewerHandle;
  private capture?: CaptureFile;
  /** A part asked for (a link or embed with #y=…) before the capture was drawn. */
  private pendingSubpath?: string;
  /** A search result to show (from searching all captures) before the capture was drawn. */
  private pendingFind?: { query: string; index: number };
  /** The header button listing other captures of the same page, while there are any. */
  private othersAction?: HTMLElement;
  private marksTimer?: number;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: LinxshotPlugin) {
    super(leaf);
    this.addAction('file-text', plugin.strings.createNote, () => {
      if (this.file) void plugin.openCompanionNote(this.file, this.capture);
    });
    this.addAction('scissors', plugin.pluginStrings.copySectionEmbed, () => void this.copySectionEmbed());
    this.addAction('crop', plugin.pluginStrings.copyBoxImage, () => void this.boxImage(false));
    this.addAction(LINKS_IN_BOX_ICON, plugin.pluginStrings.copyLinksInBox, () => void this.copyLinksInBox());
    // Notes that quote or embed parts of this capture change: mark the parts again.
    const later = () => {
      window.clearTimeout(this.marksTimer);
      this.marksTimer = window.setTimeout(() => this.updateMarks(), 500);
    };
    this.registerEvent(this.app.metadataCache.on('resolved', later));
    this.registerEvent(this.app.vault.on('delete', later));
    this.registerEvent(this.app.vault.on('rename', later));
    this.registerEvent(this.app.workspace.on('layout-change', () => this.clearNavbar()));
  }

  onResize() { this.clearNavbar(); }

  /** On phones Obsidian's navigation bar floats over the bottom of the view: how far it
   * reaches in, so the zoom buttons and the end of the page can sit above it. */
  private clearNavbar() {
    if (!Platform.isMobile) return;
    const bottom = this.contentEl.getBoundingClientRect().bottom;
    const navbar = this.contentEl.doc.querySelector('.mobile-navbar')?.getBoundingClientRect();
    const inset = navbar && navbar.height > 0 ? Math.max(0, bottom - navbar.top) : 0;
    this.contentEl.setCssProps({ '--linxshot-bottom-inset': `${Math.ceil(inset)}px` });
  }

  /** Marks the parts of the capture that notes quote, link to or embed; the button on a mark
   * opens the note (a menu when several notes refer to that part). */
  updateMarks() {
    const { viewer, capture, file } = this;
    if (!viewer || !capture || !file) return;
    const text = this.plugin.pluginStrings;
    const groups = this.plugin.settings.markReferences ? this.plugin.partReferences(file, capture.manifest.space) : [];
    viewer.setMarks(groups.map(({ rect, notes }) => ({
      rect,
      label: text.referencedIn.replace('{names}', notes.map(entry => entry.note.basename).join(', ')),
      open: event => {
        if (notes.length === 1) { void this.plugin.openNoteAt(notes[0].note, notes[0].line); return; }
        const menu = new Menu();
        for (const { note, line } of notes) menu.addItem(item => item.setIcon('file-text').setTitle(note.basename).onClick(() => void this.plugin.openNoteAt(note, line)));
        menu.showAtMouseEvent(event);
      },
    })));
  }

  /** Other captures of the page this one was taken of, newest first. */
  otherCaptures() {
    const key = this.capture ? pageKey(this.capture.manifest.sourceUrl) : '';
    return key ? this.plugin.captures.all(key).filter(entry => entry.file !== this.file) : [];
  }

  /** A menu of every capture of this page by date; picking one opens it in this pane. */
  showOtherCaptures(event?: MouseEvent) {
    const file = this.file;
    const key = this.capture ? pageKey(this.capture.manifest.sourceUrl) : '';
    if (!file || !key) return;
    const menu = new Menu();
    for (const entry of this.plugin.captures.all(key)) {
      const when = entry.captured ? new Date(entry.captured).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : this.plugin.pluginStrings.unknownDate;
      menu.addItem(item => item.setTitle(`${when}  ·  ${entry.file.basename}`).setChecked(entry.file === file)
        .onClick(() => { if (entry.file !== this.file) void this.leaf.openFile(entry.file); }));
    }
    if (event) menu.showAtMouseEvent(event);
    else {
      const box = (this.othersAction ?? this.contentEl).getBoundingClientRect();
      menu.showAtPosition({ x: box.left, y: box.bottom });
    }
  }

  /** Shows the header button when the vault has other captures of this page. */
  private updateOthersAction() {
    this.othersAction?.remove();
    this.othersAction = undefined;
    const count = this.otherCaptures().length;
    if (!count) return;
    this.othersAction = this.addAction('history', `${this.plugin.pluginStrings.otherCaptures} (${count})`, event => this.showOtherCaptures(event));
  }

  /** Quotes the selected page text into the note last worked in. */
  quoteSelection() {
    // Without page text there is no "Select text" button to turn on, so say why instead.
    if (this.capture && !this.capture.text.lines.length) { new Notice(this.plugin.pluginStrings.noPageText); return; }
    const selection = this.viewer?.selectedText();
    if (!this.file || !this.capture || !selection) { new Notice(this.plugin.pluginStrings.noSelection); return; }
    void this.plugin.quote(this.file, this.capture, selection);
  }

  /** Lets the user drag a box over the capture, then copies the links in it as a list. */
  async copyLinksInBox() {
    const file = this.file;
    const { viewer, capture } = this;
    if (!file || !viewer || !capture) return;
    const rect = await viewer.selectRegion(this.plugin.pluginStrings.linksRegionHint);
    if (rect && this.file === file) await this.plugin.copyLinkList(file, capture, rect);
  }

  /** Lets the user drag a box over the capture, then copies that part as a picture (or saves
   * it next to the capture). */
  async boxImage(save: boolean) {
    const file = this.file;
    const { viewer, capture } = this;
    if (!file || !viewer || !capture) return;
    const rect = await viewer.selectRegion(this.plugin.pluginStrings.boxImageHint);
    if (rect && this.file === file) await this.plugin.useBoxImage(file, capture, rect, save);
  }

  /** Lets the user drag a box over the capture, then copies an embed of that box. */
  async copySectionEmbed() {
    const file = this.file;
    const { viewer, capture } = this;
    if (!file || !viewer || !capture) return;
    const rect = await viewer.selectRegion(this.plugin.pluginStrings.regionHint);
    // Not if the pane moved on to another file meanwhile.
    if (rect && this.file === file) await this.plugin.copyEmbed(file, rectSection(rect, capture.manifest.space));
  }

  /** A link to a heading on the capture's own page: scrolls there, through Obsidian's own
   * navigation, so its back button (and Alt+Left) returns to where the link was. */
  private placeTarget(file: TFile, capture: CaptureFile, url: string): CaptureViewerLinkTarget | undefined {
    const fragment = fragmentOf(url);
    const rect = fragment ? headingRect(capture.text.lines, fragment, capture.manifest.links) : undefined;
    if (!rect) return undefined;
    return {
      label: this.plugin.pluginStrings.jumpToSection.replace('{name}', fragmentLabel(fragment)),
      browserLabel: this.plugin.pluginStrings.openInBrowser,
      kind: 'place',
      open: () => void this.leaf.openFile(file, { eState: { subpath: sectionSubpath(rectSection(rect, capture.manifest.space)) } }),
    };
  }

  /** Where the capture is scrolled to, so going back in Obsidian's history returns there. */
  getEphemeralState(): Record<string, unknown> {
    const scroller = this.contentEl.querySelector<HTMLElement>('.lxv-scroller');
    const state = super.getEphemeralState();
    return scroller ? { ...state, linxshotScroll: { top: scroller.scrollTop, left: scroller.scrollLeft } } : state;
  }

  /** The page is laid out once its picture has loaded; try for a second. */
  private restoreScroll(scroll: { top: number; left: number }, tries = 30) {
    const scroller = this.contentEl.querySelector<HTMLElement>('.lxv-scroller');
    if (!scroller) {
      if (tries > 0) window.setTimeout(() => this.restoreScroll(scroll, tries - 1), 33);
      return;
    }
    scroller.scrollTop = scroll.top;
    scroller.scrollLeft = scroll.left;
    if (Math.abs(scroller.scrollTop - scroll.top) > 1 && tries > 0) window.setTimeout(() => this.restoreScroll(scroll, tries - 1), 33);
  }

  /** Opening `[[capture.lxshot#y=1200-2000]]` scrolls to that part. */
  setEphemeralState(state: unknown) {
    super.setEphemeralState(state);
    const scroll = (state as { linxshotScroll?: { top?: unknown; left?: unknown } } | null)?.linxshotScroll;
    if (scroll && typeof scroll.top === 'number' && typeof scroll.left === 'number' && typeof (state as { subpath?: unknown }).subpath !== 'string') {
      this.restoreScroll({ top: scroll.top, left: scroll.left });
    }
    const find = (state as { linxshotFind?: { query?: unknown; index?: unknown } } | null)?.linxshotFind;
    if (find && typeof find.query === 'string') {
      this.pendingFind = { query: find.query, index: typeof find.index === 'number' ? find.index : 0 };
      this.findPending();
    }
    const subpath = (state as { subpath?: unknown } | null)?.subpath;
    if (typeof subpath !== 'string') return;
    this.pendingSubpath = subpath;
    this.scrollToPending();
  }

  private findPending() {
    const find = this.pendingFind;
    if (!this.viewer || !find) return;
    this.pendingFind = undefined;
    // After the viewer has laid itself out for the pane's width.
    window.requestAnimationFrame(() => this.viewer?.find(find.query, find.index));
  }

  private scrollToPending() {
    if (!this.viewer || !this.capture || this.pendingSubpath === undefined) return;
    const section = embedSection(this.pendingSubpath, this.capture.manifest.space);
    this.pendingSubpath = undefined;
    // After the viewer has laid itself out for the pane's width.
    if (!section) return;
    const { space } = this.capture.manifest;
    const left = section.left ?? 0;
    const rect = { x: left, y: section.top, width: (section.right ?? space.width) - left, height: section.bottom - section.top };
    window.requestAnimationFrame(() => this.viewer?.showRegion(rect));
  }

  getViewType() { return VIEW_TYPE; }
  getIcon() { return 'image'; }
  canAcceptExtension(extension: string) { return extension === EXTENSION; }

  async onLoadFile(file: TFile) {
    const strings = this.plugin.strings;
    this.contentEl.addClass('linxshot-view');
    try {
      const capture = await readCapture(this.plugin, file);
      // Another file may have been opened in this pane while this one was read.
      if (this.file !== file) return;
      this.capture = capture;
      this.viewer = mountCaptureViewer(this.contentEl, capture, capture.image, {
        strings,
        makeElement: tag => createEl(tag),
        openLink: url => window.open(url, '_blank'),
        // Drawing a long capture enlarged at once restarts the app on phones.
        tileLargeImages: Platform.isMobile,
        // Shortcuts work as soon as the file is opened, while this tab is the active one.
        isActive: () => this.app.workspace.getActiveViewOfType(CaptureView) === this,
        // A link to a page that is also captured in the vault opens that capture here.
        linkTarget: url => {
          const key = pageKey(url);
          // A link to a place on the capture's own page, such as a table of contents, goes there.
          if (key && key === pageKey(capture.manifest.sourceUrl)) return this.placeTarget(file, capture, url);
          const target = key ? this.plugin.captures.find(key) : undefined;
          if (!target || target === file) return undefined;
          return {
            label: this.plugin.pluginStrings.openLinkedCapture.replace('{name}', target.basename),
            browserLabel: this.plugin.pluginStrings.openInBrowser,
            open: () => void this.leaf.openFile(target),
          };
        },
        selectionAction: {
          label: this.plugin.pluginStrings.quote,
          run: selection => { if (this.file === file) void this.plugin.quote(file, capture, selection); },
        },
      });
      this.clearNavbar();
      this.scrollToPending();
      this.findPending();
      this.updateOthersAction();
      this.updateMarks();
    } catch (error) {
      console.error(error);
      if (this.file === file) showCaptureViewerMessage(this.contentEl, errorMessage(error, strings), tag => createEl(tag));
    }
  }

  async onUnloadFile() {
    window.clearTimeout(this.marksTimer);
    this.viewer?.();
    this.viewer = undefined;
    this.pendingSubpath = undefined;
    this.pendingFind = undefined;
    this.othersAction?.remove();
    this.othersAction = undefined;
    this.capture = undefined;
    this.contentEl.empty();
  }
}

/** Asks for a day (today to start with) and whether to insert embeds or links. */
class DayPicker extends Modal {
  constructor(private readonly plugin: LinxshotPlugin, private readonly picked: (day: string, style: 'embeds' | 'links') => void) {
    super(plugin.app);
  }

  onOpen() {
    const text = this.plugin.pluginStrings;
    this.titleEl.setText(text.dayCommand);
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, '0');
    let day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    let style: 'embeds' | 'links' = 'embeds';
    const count = new Setting(this.contentEl);
    const showCount = () => count.setDesc(text.dayCount.replace('{count}', String(this.plugin.capturesOn(day).length)));
    new Setting(this.contentEl).setName(text.dayDate).addText(input => {
      input.inputEl.type = 'date';
      input.setValue(day).onChange(value => { if (value) { day = value; showCount(); } });
    });
    new Setting(this.contentEl).setName(text.dayStyle).addDropdown(dropdown => dropdown
      .addOption('embeds', text.dayEmbeds).addOption('links', text.dayLinks).setValue(style)
      .onChange(value => { style = value === 'links' ? 'links' : 'embeds'; }));
    this.contentEl.append(count.settingEl);
    count.addButton(button => button.setButtonText(text.dayInsert).setCta().onClick(() => { this.close(); this.picked(day, style); }));
    showCount();
  }

  onClose() { this.contentEl.empty(); }
}

/** Picks a folder of the vault by typing part of its path. */
class FolderPicker extends FuzzySuggestModal<TFolder> {
  constructor(app: App, placeholder: string, private readonly picked: (folder: TFolder) => void) {
    super(app);
    this.setPlaceholder(placeholder);
  }

  getItems() { return this.app.vault.getAllFolders(true); }
  getItemText(folder: TFolder) { return folder.isRoot() ? '/' : folder.path; }
  onChooseItem(folder: TFolder) { this.picked(folder); }
}

/** Asks a yes-or-no question in a dialog; closing it counts as no. */
function confirm(app: App, title: string, message: string, yes: string, no: string): Promise<boolean> {
  return new Promise(resolve => {
    let answer = false;
    const modal = new Modal(app);
    modal.titleEl.setText(title);
    modal.contentEl.createEl('p', { text: message });
    new Setting(modal.contentEl)
      .addButton(button => button.setButtonText(no).onClick(() => modal.close()))
      .addButton(button => button.setButtonText(yes).setCta().onClick(() => { answer = true; modal.close(); }));
    modal.onClose = () => resolve(answer);
    modal.open();
  });
}

/** Asks before deleting captures, with a choice to delete their companion notes too (off at
 * first: a note holds what the user wrote). Undefined when the user cancels. */
function confirmDelete(app: App, text: PluginStrings, count: number, notes: number): Promise<{ notes: boolean } | undefined> {
  return new Promise(resolve => {
    let answer: { notes: boolean } | undefined;
    let withNotes = false;
    const modal = new Modal(app);
    modal.titleEl.setText(text.deleteTitle);
    modal.contentEl.createEl('p', { text: text.deleteBody.replace('{count}', String(count)) });
    if (notes) {
      new Setting(modal.contentEl).setName(text.deleteNotes).setDesc(text.deleteNotesDescription.replace('{count}', String(notes)))
        .addToggle(toggle => toggle.setValue(false).onChange(value => { withNotes = value; }));
    }
    // mod-warning is what setWarning() adds: it is deprecated, and setDestructive() needs Obsidian 1.13.
    new Setting(modal.contentEl)
      .addButton(button => button.setButtonText(text.cancel).onClick(() => modal.close()))
      .addButton(button => { button.buttonEl.addClass('mod-warning'); button.setButtonText(text.deleteButton).onClick(() => { answer = { notes: withNotes }; modal.close(); }); });
    modal.onClose = () => resolve(answer);
    modal.open();
  });
}

/** The vault API reads the whole file; it works the same on desktop and mobile. */
async function readCapture(plugin: LinxshotPlugin, file: TFile, text = true): Promise<CaptureFile> {
  const data = await plugin.app.vault.readBinary(file);
  const capture = await readCaptureFile(new Blob([data]), { text });
  plugin.captures.remember(file, capture.manifest.sourceUrl, capture.manifest.createdAt);
  return capture;
}

function errorMessage(error: unknown, strings: CaptureViewerStrings): string {
  return error instanceof CaptureFileError && error.code === 'UNSUPPORTED_VERSION' ? strings.newer : strings.invalid;
}
