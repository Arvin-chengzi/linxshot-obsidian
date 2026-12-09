import { Component, type App, type MarkdownPostProcessorContext, type Plugin, type TFile } from 'obsidian';
import { isCaptureFileUrl, type CaptureFile } from './shared/capture-file-format';
import { cropPng, isLargePng } from './shared/png-strips';
import { embedSection, embedSize, imageBox, percentBox, type EmbedSection } from './embed-size';

/** Shows `![[capture.lxshot]]` inside notes: the capture's image with its links clickable on
 * top, and a button that opens the full viewer. `![[capture.lxshot#y=1200-2000]]` shows only
 * that part of it, `#y=1200-2000&x=100-800` only that box. Obsidian has no public API for how a file type is embedded. Its own image
 * and PDF embeds go through an internal registry (app.embedRegistry), which works in reading
 * view and Live Preview, so that is used when it is there. Without it, a Markdown
 * post-processor (public API) covers reading view only. */

interface EmbedContext { containerEl: HTMLElement; sourcePath?: string; linktext?: string }
type EmbedCreator = (context: EmbedContext, file: TFile, subpath?: string) => Component;
interface EmbedRegistry {
  registerExtension(extension: string, creator: EmbedCreator): void;
  unregisterExtension(extension: string): void;
}

export interface EmbedHost {
  app: App;
  readCapture(file: TFile): Promise<CaptureFile>;
  /** Opens the full viewer, at the part when one is embedded. */
  openCapture(file: TFile, section?: EmbedSection): void;
  openLabel: string;
  failedLabel: string;
  /** The size of an embed that names none (`![[capture.lxshot]]`), from the settings. */
  defaultSize?(): { width?: number; height?: number };
  /** Phones: a part of a long capture is shown as that part cut out, since drawing the whole
   * picture enlarged to show a small part of it runs out of memory and restarts the app. */
  cropLargeImages?: boolean;
}

/** Links drawn at most per embed; a capture can have tens of thousands. */
const MAX_LINKS = 3000;

class CaptureEmbed extends Component {
  private imageUrl?: string;
  private partUrl?: string;
  private unloaded = false;

  constructor(private readonly host: EmbedHost, private readonly containerEl: HTMLElement, private readonly file: TFile, private readonly subpath?: string) { super(); }

  async loadFile() {
    const el = this.containerEl;
    el.addClass('linxshot-embed-host');
    el.empty();
    try {
      const capture = await this.host.readCapture(this.file);
      this.imageUrl = URL.createObjectURL(capture.image);
      this.render(capture, this.imageUrl);
    } catch (error) {
      console.error(error);
      el.empty();
      el.createDiv({ cls: 'linxshot-embed-error', text: this.host.failedLabel });
    }
  }

  onunload() {
    this.unloaded = true;
    if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
    if (this.partUrl) URL.revokeObjectURL(this.partUrl);
    this.imageUrl = this.partUrl = undefined;
  }

  private render(capture: CaptureFile, imageUrl: string) {
    const { manifest } = capture;
    const { space } = manifest;
    const section = embedSection(this.subpath, space);
    const top = section?.top ?? 0;
    const bottom = section?.bottom ?? space.height;
    const left = section?.left ?? 0;
    const right = section?.right ?? space.width;
    const own = embedSize(this.containerEl.getAttribute('width') ?? this.containerEl.getAttribute('alt'));
    const fallback = this.host.defaultSize?.() ?? {};
    const size = { width: own.width ?? fallback.width, height: own.height ?? fallback.height };
    const embed = this.containerEl.createDiv({ cls: 'linxshot-embed' });
    if (size.width) embed.style.setProperty('--linxshot-embed-width', `${size.width}px`);
    // A box narrower than the note is shown at its own size, not enlarged, unless asked to be.
    else embed.style.maxWidth = `min(100%, ${right - left}px)`;
    if (size.height) embed.style.setProperty('--linxshot-embed-height', `${size.height}px`);

    const bar = embed.createDiv({ cls: 'linxshot-embed-bar' });
    bar.createSpan({ cls: 'linxshot-embed-title', text: manifest.pageTitle || manifest.name });
    const open = bar.createEl('button', { cls: 'linxshot-embed-open', text: this.host.openLabel });
    open.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); this.host.openCapture(this.file, section); });

    const scroller = embed.createDiv({ cls: 'linxshot-embed-scroller' });
    // The part is a window onto the whole capture, the size of the part, with the capture
    // moved up and left by the part's top and left (percentages of the window).
    const crop = scroller.createDiv({ cls: 'linxshot-embed-crop' });
    crop.style.aspectRatio = `${right - left} / ${bottom - top}`;
    const stage = crop.createDiv({ cls: 'linxshot-embed-stage' });
    stage.style.aspectRatio = `${space.width} / ${space.height}`;
    stage.style.width = `${(space.width / (right - left)) * 100}%`;
    stage.style.left = `${(-left / (right - left)) * 100}%`;
    stage.style.top = `${(-top / (bottom - top)) * 100}%`;
    if (section && this.host.cropLargeImages && isLargePng(manifest.image)) {
      // Only the part, placed where it is on the whole capture; nothing until it is cut out.
      const part = stage.createEl('img', { cls: 'linxshot-embed-part', attr: { alt: manifest.name, draggable: 'false' } });
      part.setCssStyles({
        left: `${(left / space.width) * 100}%`, top: `${(top / space.height) * 100}%`,
        width: `${((right - left) / space.width) * 100}%`, height: `${((bottom - top) / space.height) * 100}%`,
      });
      const box = imageBox({ x: left, y: top, width: right - left, height: bottom - top }, space, manifest.image);
      void cropPng(() => createEl('canvas'), capture.image, box).then(png => {
        if (!png || this.unloaded) return;
        this.partUrl = URL.createObjectURL(png);
        part.src = this.partUrl;
      }, error => console.error(error));
    } else stage.createEl('img', { attr: { src: imageUrl, alt: manifest.name, draggable: 'false' } });
    const links = stage.createDiv({ cls: 'linxshot-embed-links' });
    let drawn = 0;
    for (const link of manifest.links) {
      if (drawn >= MAX_LINKS) break;
      const { x, y, width, height } = link.rect;
      if (y + height <= top || y >= bottom || x + width <= left || x >= right || !isCaptureFileUrl(link.url)) continue;
      drawn++;
      const anchor = links.createEl('a', { cls: 'linxshot-embed-link', href: link.url, attr: { title: link.text ? `${link.text}\n${link.url}` : link.url, target: '_blank', rel: 'noopener' } });
      Object.assign(anchor.style, percentBox(link.rect, space));
      // Keep the click from moving the editor's cursor into the embed's source in Live Preview.
      anchor.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); window.open(link.url, '_blank'); });
    }
    // Clicks on the picture itself do nothing, so selecting near an embed does not edit it.
    stage.addEventListener('mousedown', event => event.stopPropagation());
  }
}

export function registerCaptureEmbeds(plugin: Plugin, host: EmbedHost, extension: string): 'registry' | 'reading-view' {
  const registry = (host.app as unknown as { embedRegistry?: EmbedRegistry }).embedRegistry;
  if (registry?.registerExtension && registry.unregisterExtension) {
    registry.registerExtension(extension, (context, file, subpath) => new CaptureEmbed(host, context.containerEl, file, subpath));
    plugin.register(() => registry.unregisterExtension(extension));
    return 'registry';
  }
  plugin.registerMarkdownPostProcessor((el: HTMLElement, context: MarkdownPostProcessorContext) => {
    for (const embedEl of Array.from(el.querySelectorAll<HTMLElement>('.internal-embed[src]'))) {
      const [link, ...rest] = (embedEl.getAttribute('src') ?? '').split('#');
      const file = host.app.metadataCache.getFirstLinkpathDest(link, context.sourcePath);
      if (file?.extension !== extension) continue;
      const embed = new CaptureEmbed(host, embedEl, file, rest.length ? `#${rest.join('#')}` : undefined);
      context.addChild(embed as unknown as Parameters<MarkdownPostProcessorContext['addChild']>[0]);
      void embed.loadFile();
    }
  });
  return 'reading-view';
}
