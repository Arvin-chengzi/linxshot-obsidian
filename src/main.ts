import { FileView, getLanguage, normalizePath, Notice, Platform, Plugin, PluginSettingTab, Setting, TFile, type App, type WorkspaceLeaf } from 'obsidian';
import { CaptureFileError, readCaptureFile, type CaptureFile } from './shared/capture-file-format';
import { mountCaptureViewer, showCaptureViewerMessage } from './shared/capture-viewer';
import { stringsFor, type CaptureViewerStrings } from './shared/capture-viewer-strings';
import { startBridge, type BridgeServer, type CreateServer } from './shared/plugin-bridge';
import { companionNote } from './companion-note';
import { pluginStringsFor, type PluginStrings } from './plugin-strings';
import { folderPath, receiveCapture } from './receive';
import './obsidian.css';

/** Opens .lxshot files in Obsidian with the shared viewer (links, page text), and writes a
 * companion note so the capture's address and text are searchable and linkable. On desktop it
 * also receives captures the Linxshot extension sends (docs/lxshot-format.md §12). */

interface Settings { folder: string; createNote: boolean }
const DEFAULT_SETTINGS: Settings = { folder: 'Linxshot', createNote: true };

type BridgeState = { state: 'starting' } | { state: 'listening'; port: number } | { state: 'failed' } | { state: 'desktop-only' };

const VIEW_TYPE = 'linxshot-capture';
const EXTENSION = 'lxshot';

export default class LinxshotPlugin extends Plugin {
  strings: CaptureViewerStrings = stringsFor(getLanguage());
  pluginStrings: PluginStrings = pluginStringsFor(getLanguage());
  settings: Settings = { ...DEFAULT_SETTINGS };
  bridge: BridgeState = { state: 'starting' };
  /** When this vault's window was last in use; the extension sends to the newest. */
  private activeAt = Date.now();

  async onload() {
    this.settings = { ...DEFAULT_SETTINGS, ...(await this.loadData() as Partial<Settings> | null) };
    this.addSettingTab(new LinxshotSettingTab(this.app, this));
    this.registerView(VIEW_TYPE, leaf => new CaptureView(leaf, this));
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
    this.app.workspace.onLayoutReady(() => this.startReceiving());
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

  /** The companion note next to the capture, written first if there is none. */
  private async writeCompanionNote(file: TFile, capture?: CaptureFile): Promise<TFile> {
    const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : '';
    const path = normalizePath(`${folder}${file.basename}.md`);
    const existing = this.app.vault.getFileByPath(path);
    if (existing) return existing;
    capture ??= await readCapture(this, file);
    const link = this.app.fileManager.generateMarkdownLink(file, path);
    return this.app.vault.create(path, companionNote(capture, link, this.strings));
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

class LinxshotSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: LinxshotPlugin) { super(app, plugin); }

  display() {
    const { containerEl, plugin } = this;
    const text = plugin.pluginStrings;
    containerEl.empty();
    new Setting(containerEl).setName(text.receiveHeading).setDesc(text.receiveDescription).setHeading();
    const bridge = plugin.bridge;
    new Setting(containerEl).setName(text.status).setDesc(
      bridge.state === 'listening' ? text.listening.replace('{port}', String(bridge.port))
        : bridge.state === 'failed' ? text.failed : bridge.state === 'desktop-only' ? text.desktopOnly : text.starting);
    new Setting(containerEl).setName(text.folder).setDesc(text.folderDescription).addText(input => input
      .setPlaceholder(DEFAULT_SETTINGS.folder)
      .setValue(plugin.settings.folder)
      .onChange(async value => { plugin.settings.folder = folderPath(value); await plugin.saveSettings(); }));
    new Setting(containerEl).setName(text.createNote).setDesc(text.createNoteDescription).addToggle(toggle => toggle
      .setValue(plugin.settings.createNote)
      .onChange(async value => { plugin.settings.createNote = value; await plugin.saveSettings(); }));
  }
}

class CaptureView extends FileView {
  private unmount?: () => void;
  private capture?: CaptureFile;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: LinxshotPlugin) {
    super(leaf);
    this.addAction('file-text', plugin.strings.createNote, () => {
      if (this.file) void plugin.openCompanionNote(this.file, this.capture);
    });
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
      this.unmount = mountCaptureViewer(this.contentEl, capture, capture.image, {
        strings,
        openLink: url => window.open(url, '_blank'),
        // Shortcuts work as soon as the file is opened, while this tab is the active one.
        isActive: () => this.app.workspace.getActiveViewOfType(CaptureView) === this,
      });
    } catch (error) {
      console.error(error);
      if (this.file === file) showCaptureViewerMessage(this.contentEl, errorMessage(error, strings));
    }
  }

  async onUnloadFile() {
    this.unmount?.();
    this.unmount = undefined;
    this.capture = undefined;
    this.contentEl.empty();
  }
}

/** The vault API reads the whole file; it works the same on desktop and mobile. */
async function readCapture(plugin: Plugin, file: TFile): Promise<CaptureFile> {
  const data = await plugin.app.vault.readBinary(file);
  return readCaptureFile(new Blob([data]));
}

function errorMessage(error: unknown, strings: CaptureViewerStrings): string {
  return error instanceof CaptureFileError && error.code === 'UNSUPPORTED_VERSION' ? strings.newer : strings.invalid;
}
