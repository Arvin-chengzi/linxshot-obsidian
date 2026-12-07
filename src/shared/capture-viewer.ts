import './capture-viewer.css';
import { isCaptureFileUrl, type CaptureFile, type CaptureFileLine, type CaptureFileLink, type CaptureFileRect } from './capture-file-format';
import { countEachMatch, highlightMatches } from './capture-text';
import type { CaptureViewerStrings } from './capture-viewer-strings';
import { joinPageText, textSpanLayout, type TextPoint } from './page-text';
import { measureText } from './measure-text';
import { VisibleIndex } from './visible-index';
import { getHotspotZIndexes } from './viewer-hotspots';

/** The .lxshot viewer shared by the Eagle and Obsidian plugins: the capture fit to its box,
 * clickable hotspots with a link popup, and selectable page text. Links and text lines are
 * drawn only near the visible part (docs/lxshot-format.md §9), so a capture with 50,000
 * links stays quick. No extension APIs; the host supplies how links open and text copies. */

export interface CaptureViewerHost {
  strings: CaptureViewerStrings;
  /** Called with an address already checked to be http(s). */
  openLink(url: string): void;
  /** Defaults to the Clipboard API, then the copy command. */
  copyText?(text: string): Promise<boolean>;
  /** Whether this viewer is the one the user is working in, so its shortcuts work before
   * it has been clicked. Without it, shortcuts need focus inside the viewer. */
  isActive?(): boolean;
  /** The host's recent searches, newest first, such as Eagle's search history: those that
   * occur in the capture are offered as buttons, and the first is found on open. */
  searches?: readonly string[];
}

/** Boxes taller than this (page px) are checked on every scroll instead of indexed. */
const TALL_BOX = 1200;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;
/** Matches drawn at most; a one-letter search on a long page could find tens of thousands. */
const MAX_MATCHES = 2000;
/** Recent searches offered as buttons at most. */
const MAX_RECENT = 10;

export function showCaptureViewerMessage(root: HTMLElement, message: string) {
  root.classList.add('lxv');
  const box = root.ownerDocument.createElement('div');
  box.className = 'lxv-message';
  box.textContent = message;
  root.replaceChildren(box);
}

/** Draws the capture into `root` and returns a function that removes it again. */
export function mountCaptureViewer(root: HTMLElement, capture: CaptureFile, imageBlob: Blob, host: CaptureViewerHost): () => void {
  const doc = root.ownerDocument;
  const win = doc.defaultView ?? window;
  const text = host.strings;
  const copyText = host.copyText ?? ((value: string) => copyWithBrowser(doc, value));
  const { manifest } = capture;
  const { space } = manifest;
  const links = manifest.links;
  const lines = capture.text.lines;
  const cleanups: Array<() => void> = [];
  const listen = <K extends keyof DocumentEventMap>(type: K, handler: (event: DocumentEventMap[K]) => void) => {
    doc.addEventListener(type, handler);
    cleanups.push(() => doc.removeEventListener(type, handler));
  };
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = ''): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    return node;
  };

  root.classList.add('lxv');
  // Focusable, so select all and copy act on this view only.
  root.tabIndex = -1;
  const scroller = element('div', 'lxv-scroller');
  const stage = element('div', 'lxv-stage lxv-show-links');
  const image = element('img', 'lxv-capture');
  image.alt = manifest.pageTitle || manifest.name;
  image.draggable = false;
  const imageUrl = URL.createObjectURL(imageBlob);
  cleanups.push(() => URL.revokeObjectURL(imageUrl));
  image.src = imageUrl;
  const linkLayer = element('div', 'lxv-links');
  const textLayer = element('div', 'lxv-text-layer');
  const textContent = element('div', 'lxv-text-content');
  const textEnd = element('div', 'lxv-text-end');
  textContent.append(textEnd);
  textContent.style.width = `${space.width}px`;
  textContent.style.height = `${space.height}px`;
  textLayer.append(textContent);
  stage.append(image, linkLayer, textLayer);
  scroller.append(stage);

  const popup = element('div', 'lxv-popup');
  const toolbar = element('div', 'lxv-toolbar');
  const linkToggle = toggle(text.hotspots, true, on => { stage.classList.toggle('lxv-show-links', on); });
  toolbar.append(linkToggle);
  let textMode = false;
  if (lines.length) {
    toolbar.append(toggle(text.selectText, false, on => {
      textMode = on;
      stage.classList.toggle('lxv-text-mode', on);
      if (!on) win.getSelection()?.removeAllRanges();
      hidePopup();
      update();
    }));
  }
  linkToggle.hidden = !links.length;
  const zoomOut = toolButton('−', text.zoomOut, () => zoomBy(1 / ZOOM_STEP));
  const zoomLabel = toolButton('', text.fitWidth, () => zoomTo(1));
  zoomLabel.classList.add('lxv-zoom-level');
  const zoomIn = toolButton('+', text.zoomIn, () => zoomBy(ZOOM_STEP));
  const zoomGroup = element('div', 'lxv-zoom');
  zoomGroup.append(zoomOut, zoomLabel, zoomIn);
  toolbar.prepend(zoomGroup);

  // Find: a bar kept above the capture whenever it has words, so the count never covers
  // the picture; matches are boxes on a layer between the image and the hotspots. The
  // user's notes are searched with the page text, as they are in Eagle's annotation and the
  // Obsidian note.
  const searchLines: CaptureFileLine[] = [...lines, ...capture.text.notes.map(note => ({ text: note.text, rect: note.rect }))];
  const findLayer = element('div', 'lxv-find-layer');
  stage.insertBefore(findLayer, linkLayer);
  const findBar = element('div', 'lxv-find');
  findBar.hidden = !searchLines.length;
  root.classList.toggle('lxv-finding', !findBar.hidden);
  const findInput = element('input', 'lxv-find-input');
  findInput.type = 'search';
  findInput.placeholder = text.findPlaceholder;
  findInput.setAttribute('aria-label', text.findPlaceholder);
  findInput.spellcheck = false;
  const findCount = element('span', 'lxv-find-count');
  findCount.setAttribute('role', 'status');
  const findPrevious = toolButton('↑', text.previousMatch, () => stepMatch(-1));
  const findNext = toolButton('↓', text.nextMatch, () => stepMatch(1));
  const findClear = toolButton('×', text.clearFind, clearFind);
  const findRecent = element('div', 'lxv-find-recent');
  findRecent.hidden = true;
  findBar.append(findInput, findCount, findPrevious, findNext, findClear, findRecent);
  let query = '';
  let matches: CaptureFileRect[][] = [];
  let hits: Array<{ box: HTMLElement; rect: CaptureFileRect }[]> = [];
  let currentMatch = -1;
  let findTimer: number | undefined;
  cleanups.push(() => win.clearTimeout(findTimer));

  root.replaceChildren(scroller, findBar, toolbar, popup);

  function toolButton(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const button = element('button', 'lxv-toggle');
    button.type = 'button';
    button.textContent = label;
    button.title = title;
    button.setAttribute('aria-label', title);
    button.addEventListener('click', onClick);
    return button;
  }

  function toggle(label: string, initial: boolean, onChange: (on: boolean) => void): HTMLButtonElement {
    const button = element('button', 'lxv-toggle');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-pressed', String(initial));
    button.addEventListener('click', () => {
      const on = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', String(on));
      onChange(on);
    });
    return button;
  }

  // ---------- layout and zoom ----------
  /** Zoom relative to the fit width, which is 100%: the page fit to the view's width, or
   * its own size when it is narrower (never enlarged). */
  let zoom = 1;
  let scale = 1;
  const fitScale = () => Math.min(1, Math.max(1, scroller.clientWidth - 32) / space.width);

  function layout() {
    const next = fitScale() * zoom;
    const rescale = next !== scale;
    scale = next;
    // Drawn hotspots are moved, not drawn again: far cheaper when thousands are shown.
    if (rescale) {
      shownLinks.forEach((anchor, index) => placeLink(anchor, links[index].rect));
      hits.forEach(boxes => boxes.forEach(({ box, rect }) => placeLink(box, rect)));
    }
    stage.style.width = `${space.width * scale}px`;
    stage.style.height = `${space.height * scale}px`;
    textContent.style.transform = `scale(${scale})`;
    const percent = `${Math.round(zoom * 100)}%`;
    zoomLabel.textContent = percent;
    zoomLabel.setAttribute('aria-label', `${text.fitWidth} (${percent})`);
    zoomOut.disabled = zoom <= MIN_ZOOM;
    zoomIn.disabled = zoom >= MAX_ZOOM;
    update();
  }

  /** Zooms keeping the page point under `at` (client coordinates; default the view's
   * center) where it is on screen. */
  function zoomTo(next: number, at?: { x: number; y: number }) {
    const view = scroller.getBoundingClientRect();
    const x = (at?.x ?? view.left + view.width / 2) - view.left;
    const y = (at?.y ?? view.top + view.height / 2) - view.top;
    const pageX = (scroller.scrollLeft + x - stage.offsetLeft) / scale;
    const pageY = (scroller.scrollTop + y - stage.offsetTop) / scale;
    // Close to 100% snaps to it, so stepping or pinching gets back there exactly.
    zoom = Math.abs(next - 1) < 0.02 ? 1 : Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    hidePopup();
    layout();
    scroller.scrollLeft = stage.offsetLeft + pageX * scale - x;
    scroller.scrollTop = stage.offsetTop + pageY * scale - y;
  }
  function zoomBy(factor: number) {
    const next = zoom * factor;
    // Stepping across 100% stops there.
    zoomTo((zoom < 1 && next > 1) || (zoom > 1 && next < 1) ? 1 : next);
  }

  // Ctrl + wheel (and a touchpad pinch, which arrives as one) zooms at the pointer.
  scroller.addEventListener('wheel', event => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const delta = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
    zoomTo(zoom * Math.exp(-Math.max(-300, Math.min(300, delta)) * 0.002), { x: event.clientX, y: event.clientY });
  }, { passive: false });

  /** Keys reach the viewer when focus is inside it, or when the host says its view is the
   * active one and focus is not in some other text field (a freshly opened view has no
   * focus of its own yet). */
  function ownsKeys(): boolean {
    const active = doc.activeElement;
    if (active && root.contains(active)) return true;
    if (!host.isActive?.()) return false;
    return !(active instanceof win.HTMLElement && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)));
  }
  // Captured on the window, before the host app's own shortcuts (which would zoom the
  // whole app, or select everything in it).
  const onKey = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || !ownsKeys()) return;
    const key = event.key.toLowerCase();
    // In the find field, select all is the field's own.
    if (key === 'a' && doc.activeElement === findInput) return;
    if (key === 'f' && searchLines.length) { findInput.focus(); findInput.select(); }
    else if (key === '=' || key === '+') zoomBy(ZOOM_STEP);
    else if (key === '-' || key === '_') zoomBy(1 / ZOOM_STEP);
    else if (key === '0') zoomTo(1);
    else if (key === 'a' && textMode) selectAllText();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  win.addEventListener('keydown', onKey, true);
  cleanups.push(() => win.removeEventListener('keydown', onKey, true));

  // ---------- links ----------
  const linkIndex = new VisibleIndex(links.map(link => link.rect), TALL_BOX);
  const linkStack = getHotspotZIndexes(links);
  const shownLinks = new Map<number, HTMLAnchorElement>();

  function linkElement(link: CaptureFileLink, index: number): HTMLAnchorElement {
    const anchor = element('a', 'lxv-hotspot');
    anchor.href = link.url;
    anchor.dataset.link = String(index);
    anchor.setAttribute('aria-label', link.text || link.url);
    placeLink(anchor, link.rect);
    anchor.style.zIndex = String(linkStack[index]);
    if (link.color) {
      const [r, g, b] = [1, 3, 5].map(start => parseInt(link.color!.slice(start, start + 2), 16));
      anchor.style.setProperty('--lxv-c-normal', `rgba(${r}, ${g}, ${b}, 0.2)`);
      anchor.style.setProperty('--lxv-c-active', `rgba(${r}, ${g}, ${b}, 0.5)`);
      anchor.style.setProperty('--lxv-c-clear', `${link.color}00`);
    }
    return anchor;
  }

  function placeLink(anchor: HTMLElement, { x, y, width, height }: CaptureFileLink['rect']) {
    const style = anchor.style;
    style.left = `${x * scale}px`;
    style.top = `${y * scale}px`;
    style.width = `${width * scale}px`;
    style.height = `${height * scale}px`;
  }

  function updateLinks(top: number, bottom: number) {
    const wanted = new Set(textMode ? [] : linkIndex.query(top, bottom));
    for (const [index, anchor] of shownLinks) {
      if (!wanted.has(index)) { anchor.remove(); shownLinks.delete(index); }
    }
    const added: HTMLAnchorElement[] = [];
    for (const index of wanted) {
      if (shownLinks.has(index)) continue;
      const anchor = linkElement(links[index], index);
      shownLinks.set(index, anchor);
      added.push(anchor);
    }
    if (added.length) linkLayer.append(...added);
  }

  const linkAt = (event: Event) => (event.target as Element).closest<HTMLAnchorElement>('a[data-link]');
  const open = (url: string) => {
    // The file was checked when read; check again before handing the address on.
    if (isCaptureFileUrl(url)) host.openLink(url);
  };
  linkLayer.addEventListener('click', event => {
    const anchor = linkAt(event);
    if (!anchor) return;
    event.preventDefault();
    open(links[Number(anchor.dataset.link)].url);
  });
  linkLayer.addEventListener('auxclick', event => {
    const anchor = linkAt(event);
    if (!anchor || event.button !== 1) return;
    event.preventDefault();
    open(links[Number(anchor.dataset.link)].url);
  });
  linkLayer.addEventListener('pointerover', event => {
    const anchor = linkAt(event);
    if (anchor) showPopup(anchor, Number(anchor.dataset.link));
  });
  linkLayer.addEventListener('pointerout', event => {
    const next = event.relatedTarget instanceof Element ? event.relatedTarget.closest('a[data-link]') : null;
    if (!next) scheduleHide();
  });
  // The popup stays while the pointer moves onto it, so its button can be clicked.
  popup.addEventListener('pointerenter', cancelHide);
  popup.addEventListener('pointerleave', scheduleHide);

  let shownLink = -1;
  let hideTimer: number | undefined;
  function cancelHide() {
    if (hideTimer !== undefined) win.clearTimeout(hideTimer);
    hideTimer = undefined;
  }
  function scheduleHide() {
    cancelHide();
    hideTimer = win.setTimeout(hidePopup, 240);
  }
  cleanups.push(cancelHide);

  function showPopup(anchor: HTMLElement, index: number) {
    cancelHide();
    if (index === shownLink && popup.classList.contains('lxv-visible')) return;
    shownLink = index;
    const link = links[index];
    popup.replaceChildren();
    if (link.text && link.text !== link.url) {
      const title = element('strong');
      title.textContent = link.text;
      popup.append(title);
    }
    const row = element('div', 'lxv-url-row');
    const copy = element('button');
    copy.type = 'button';
    copy.textContent = text.copyLink;
    const url = element('span', 'lxv-url');
    url.textContent = link.url;
    row.append(copy, url);
    const feedback = element('em');
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;
    copy.addEventListener('click', async () => {
      const ok = await copyText(link.url);
      feedback.textContent = ok ? text.copied : text.copyFailed;
      feedback.hidden = false;
    });
    popup.append(row, feedback);
    popup.classList.add('lxv-visible');
    // Placed inside the viewer, not the window: a host pane may sit anywhere on screen.
    const area = root.getBoundingClientRect();
    const box = anchor.getBoundingClientRect();
    const tip = popup.getBoundingClientRect();
    const left = box.left - area.left, top = box.top - area.top, bottom = box.bottom - area.top;
    const below = bottom + 6 + tip.height <= area.height;
    popup.style.left = `${Math.max(8, Math.min(left, area.width - tip.width - 8))}px`;
    popup.style.top = `${below ? bottom + 6 : Math.max(8, top - tip.height - 6)}px`;
  }
  function hidePopup() {
    cancelHide();
    shownLink = -1;
    popup.classList.remove('lxv-visible');
  }

  // ---------- page text ----------
  const lineIndex = new VisibleIndex(lines.map(line => line.rect), TALL_BOX);
  const shownLines = new Map<number, HTMLSpanElement>();

  function lineElement(line: CaptureFileLine, index: number): HTMLSpanElement {
    const layout = textSpanLayout(line, measureText);
    const span = element('span', line.vertical ? 'lxv-vertical' : '');
    span.dataset.line = String(index);
    span.dir = line.rtl ? 'rtl' : 'ltr';
    span.textContent = line.text;
    const rtl = line.rtl && !line.vertical;
    // Right-to-left text is anchored at its right edge, where it starts.
    if (rtl) span.style.right = `${space.width - line.rect.x - line.rect.width}px`;
    else span.style.left = `${line.rect.x}px`;
    span.style.top = `${line.rect.y}px`;
    span.style.font = layout.font;
    span.style.fontSize = `${layout.fontSize}px`;
    span.style.lineHeight = '1';
    span.style.transformOrigin = rtl ? '100% 0' : '0 0';
    span.style.transform = `scale(${layout.scaleX}, ${layout.scaleY})`;
    return span;
  }

  /** The selection's range when it touches the text, else undefined. */
  function textRange(): Range | undefined {
    const selection = win.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return undefined;
    const range = selection.getRangeAt(0);
    return range.intersectsNode(textContent) ? range : undefined;
  }
  function rangePoints(range: Range): [TextPoint, TextPoint] {
    const start = textContent.contains(range.startContainer) ? pointAt(range.startContainer, range.startOffset) : { line: 0, offset: 0 };
    const end = textContent.contains(range.endContainer) ? pointAt(range.endContainer, range.endOffset) : lastPoint();
    return [start, end];
  }

  /** Lines a selection runs through stay drawn, so scrolling does not cut it short. */
  function selectedLineRange(): [number, number] | undefined {
    const range = textRange();
    // Select all is anchored on the layer itself and means every line, drawn or not.
    if (!range || (range.startContainer === textContent && range.endContainer === textContent)) return undefined;
    const [start, end] = rangePoints(range);
    return [start.line, end.line];
  }

  function updateLines(top: number, bottom: number) {
    if (!textMode) {
      shownLines.forEach(span => span.remove());
      shownLines.clear();
      return;
    }
    const keep = selectedLineRange();
    const wanted = new Set(lineIndex.query(top, bottom));
    if (keep) for (const index of shownLines.keys()) if (index >= keep[0] && index <= keep[1]) wanted.add(index);
    // Lines stay in reading order in the DOM, and drawn lines are never moved, so a
    // selection inside them survives.
    const order = [...wanted].sort((a, b) => a - b);
    const added: HTMLSpanElement[] = [];
    let cursor: Element | null = textContent.firstElementChild;
    const isLine = (node: Element | null): node is HTMLSpanElement => node?.tagName === 'SPAN';
    for (const index of order) {
      while (isLine(cursor) && Number(cursor.dataset.line) < index) {
        const next: Element | null = cursor.nextElementSibling;
        if (!wanted.has(Number(cursor.dataset.line))) { shownLines.delete(Number(cursor.dataset.line)); cursor.remove(); }
        cursor = next;
      }
      if (isLine(cursor) && Number(cursor.dataset.line) === index) { cursor = cursor.nextElementSibling; continue; }
      const span = lineElement(lines[index], index);
      textContent.insertBefore(span, cursor);
      shownLines.set(index, span);
      added.push(span);
    }
    while (isLine(cursor)) {
      const next: Element | null = cursor.nextElementSibling;
      shownLines.delete(Number(cursor.dataset.line));
      cursor.remove();
      cursor = next;
    }
    fitLines(added);
  }

  // The canvas measures text set horizontally. Vertical text and some fonts lay out to a
  // different length, so stretch each line by its rendered length (read all, then write).
  function fitLines(spans: HTMLSpanElement[]) {
    const sizes = spans.map(span => [span.offsetWidth, span.offsetHeight]);
    spans.forEach((span, at) => {
      const line = lines[Number(span.dataset.line)];
      const natural = line.vertical ? sizes[at][1] : sizes[at][0];
      if (!(natural > 0)) return;
      const layout = textSpanLayout(line, measureText);
      const along = (line.vertical ? line.rect.height : line.rect.width) / natural;
      span.style.transform = line.vertical ? `scale(${layout.scaleX}, ${along})` : `scale(${along}, ${layout.scaleY})`;
    });
  }

  function lastPoint(): TextPoint { return { line: lines.length - 1, offset: lines[lines.length - 1].text.length }; }

  /** A DOM boundary point inside the text, as a line and a character offset. Points between
   * lines count from the nearest drawn line; the start and end of the layer itself (select
   * all) mean the first and last line of the page, drawn or not. */
  function pointAt(node: Node, offset: number): TextPoint {
    const lineOf = (target: Element | null) => {
      const index = Number(target?.closest('[data-line]')?.getAttribute('data-line'));
      return Number.isInteger(index) && index >= 0 && index < lines.length ? index : undefined;
    };
    if (node.nodeType === Node.TEXT_NODE) {
      const index = lineOf(node.parentElement);
      return index === undefined ? lastPoint() : { line: index, offset: Math.min(offset, lines[index].text.length) };
    }
    const target = node as Element;
    if (target !== textContent) {
      const own = lineOf(target);
      return own === undefined ? lastPoint() : { line: own, offset: offset > 0 ? lines[own].text.length : 0 };
    }
    if (offset === 0) return { line: 0, offset: 0 };
    const child = target.childNodes[offset];
    const next = child instanceof Element ? lineOf(child) : undefined;
    return next === undefined ? lastPoint() : { line: next, offset: 0 };
  }

  listen('copy', event => {
    if (!textMode || !lines.length || !event.clipboardData) return;
    const range = textRange();
    if (!range) return;
    const [start, end] = rangePoints(range);
    event.clipboardData.setData('text/plain', joinPageText(lines, start, end));
    event.preventDefault();
  });
  function selectAllText() {
    const range = doc.createRange();
    range.selectNodeContents(textContent);
    const selection = win.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  textLayer.addEventListener('pointerdown', event => { if (event.button === 0) textContent.classList.add('lxv-selecting'); });
  listen('pointerup', () => textContent.classList.remove('lxv-selecting'));

  // ---------- find ----------
  function findMatches(value: string, scroll: boolean) {
    query = value.trim();
    // Spaces between words count, as in Eagle's and Obsidian's own search.
    matches = query ? highlightMatches(searchLines, query, measureText, { wordSpaces: true }).slice(0, MAX_MATCHES) : [];
    hits = matches.map(rects => rects.map(rect => {
      const box = element('div', 'lxv-find-hit');
      placeLink(box, rect);
      return { box, rect };
    }));
    findLayer.replaceChildren(...hits.flatMap(boxes => boxes.map(({ box }) => box)));
    currentMatch = matches.length ? 0 : -1;
    showMatch(scroll);
  }

  function showMatch(scroll: boolean) {
    hits.forEach((boxes, index) => boxes.forEach(({ box }) => box.classList.toggle('lxv-current', index === currentMatch)));
    findCount.textContent = !query ? '' : matches.length
      ? text.matchCount.replace('{current}', String(currentMatch + 1)).replace('{count}', String(matches.length))
      : text.noMatches;
    findPrevious.disabled = findNext.disabled = matches.length < 2;
    findClear.hidden = !query;
    for (const chip of findRecent.querySelectorAll<HTMLElement>('.lxv-find-chip')) chip.setAttribute('aria-pressed', String(chip.dataset.query === query));
    if (scroll && currentMatch >= 0) scrollToMatch(matches[currentMatch][0]);
  }

  function stepMatch(by: number) {
    if (!matches.length) return;
    currentMatch = (currentMatch + by + matches.length) % matches.length;
    showMatch(true);
  }

  /** Brings a match into view, a third of the way down, unless it is already on screen. */
  function scrollToMatch(rect: CaptureFileRect) {
    hidePopup();
    const x = stage.offsetLeft + rect.x * scale, y = stage.offsetTop + rect.y * scale;
    const width = rect.width * scale, height = rect.height * scale;
    if (y < scroller.scrollTop || y + height > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = y - scroller.clientHeight / 3;
    if (x < scroller.scrollLeft || x + width > scroller.scrollLeft + scroller.clientWidth) scroller.scrollLeft = x - scroller.clientWidth / 3;
  }

  function clearFind() {
    win.clearTimeout(findTimer);
    findInput.value = '';
    findMatches('', false);
    root.focus();
  }

  findInput.addEventListener('input', () => {
    win.clearTimeout(findTimer);
    findTimer = win.setTimeout(() => findMatches(findInput.value, true), 150);
  });
  findInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      win.clearTimeout(findTimer);
      // Enter on new words finds them; on the same words it moves on (Shift: back).
      if (findInput.value.trim() !== query) findMatches(findInput.value, true);
      else stepMatch(event.shiftKey ? -1 : 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      clearFind();
    }
  });

  // ---------- drawing ----------
  let frame = 0;
  function update() {
    if (frame) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      const screen = scroller.clientHeight / scale;
      const top = (scroller.scrollTop - stage.offsetTop) / scale;
      // Up to a screen above and below, so a fast scroll does not show empty hotspots;
      // zoomed out, a screen is much of the page, so the margin stays small.
      const margin = Math.min(screen, 1500);
      updateLinks(top - margin, top + screen + margin);
      updateLines(top - margin, top + screen + margin);
    });
  }
  cleanups.push(() => { if (frame) win.cancelAnimationFrame(frame); });
  scroller.addEventListener('scroll', () => { hidePopup(); update(); }, { passive: true });
  const resize = new ResizeObserver(() => layout());
  resize.observe(scroller);
  cleanups.push(() => resize.disconnect());
  layout();

  // The host's recent searches that the capture has are offered as buttons with their counts,
  // and the newest is found at once; with none, the bar stays empty.
  const recent = [...new Set((host.searches ?? []).map(words => words.trim()).filter(Boolean))].slice(0, MAX_RECENT);
  const counts = searchLines.length ? countEachMatch(searchLines, recent, { wordSpaces: true }) : [];
  const offered = recent.flatMap((words, at) => counts[at] ? [{ words, count: counts[at] }] : []);
  if (offered.length) {
    const label = element('span', 'lxv-find-recent-label');
    label.textContent = text.recentSearches;
    findRecent.append(label, ...offered.map(({ words, count }) => {
      const chip = element('button', 'lxv-find-chip');
      chip.type = 'button';
      chip.dataset.query = words;
      chip.setAttribute('aria-pressed', 'false');
      const name = element('span');
      name.textContent = words;
      const number = element('span', 'lxv-find-chip-count');
      number.textContent = String(Math.min(count, MAX_MATCHES));
      chip.append(name, number);
      chip.addEventListener('click', () => {
        win.clearTimeout(findTimer);
        findInput.value = words;
        findMatches(words, true);
      });
      return chip;
    }));
    findRecent.hidden = false;
  }
  showMatch(false);
  if (offered.length) {
    findInput.value = offered[0].words;
    findMatches(offered[0].words, true);
  }

  return () => {
    cleanups.forEach(cleanup => cleanup());
    root.replaceChildren();
  };
}

/** The Clipboard API, then the copy command, which a click allows where the API is refused. */
export async function copyWithBrowser(doc: Document, value: string): Promise<boolean> {
  try { await (doc.defaultView ?? window).navigator.clipboard.writeText(value); return true; }
  catch { /* Refused: fall back to the copy command. */ }
  const field = doc.createElement('textarea');
  field.value = value;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  doc.body.append(field);
  field.select();
  try { return doc.execCommand('copy'); }
  catch { return false; }
  finally { field.remove(); }
}
