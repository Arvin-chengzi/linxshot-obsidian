import { strFromU8, strToU8, Zip, ZipPassThrough } from 'fflate';
import { imageHeaderSize } from './image-header';
import { readBytes, readStoredZipDirectory, storedEntryRange, StoredZipError, type StoredZipEntry } from './stored-zip';

/** The single-capture .lxshot file (docs/lxshot-format.md): reading, validation and packing.
 * No DOM or extension APIs, so the Eagle and Obsidian plugins can use this file as it is. */

export const CAPTURE_FILE_FORMAT = 'linxshot-capture';
export const CAPTURE_FILE_VERSION = 1;
export const CAPTURE_FILE_EXTENSION = '.lxshot';
export const CAPTURE_FILE_MIME = 'application/vnd.linxshot.capture+zip';

export const CAPTURE_FILE_LIMITS = {
  fileBytes: 0xffffffff,
  jsonBytes: 32 * 1024 * 1024,
  imageEdge: 32760,
  imagePixels: 180_000_000,
  thumbnailWidth: 840,
  thumbnailHeight: 960,
  nameChars: 180,
  pageTitleChars: 1000,
  urlChars: 4096,
  linkTextChars: 200,
  links: 50_000,
  textLines: 20_000,
  textChars: 400_000,
  notes: 500,
  noteChars: 5000,
  fontChars: 200,
} as const;

/** Rects may reach past the coordinate space by this much, for rounding. */
const EPSILON = 0.01;
/** JPEG keeps its size in a frame header that can follow large metadata segments. */
const HEADER_BYTES = 256 * 1024;

export interface CaptureFileRect { x: number; y: number; width: number; height: number }
export interface CaptureFileLink { url: string; text: string; rect: CaptureFileRect; color?: string }
export interface CaptureFileLine { text: string; rect: CaptureFileRect; font?: string; rtl?: boolean; vertical?: boolean; spaces?: number }
export interface CaptureFileNote { text: string; rect: CaptureFileRect }
export interface CaptureFileImage<T extends string = string> { path: string; type: T; width: number; height: number }
export type CaptureImageType = 'image/png' | 'image/jpeg' | 'image/webp';
export type ThumbnailImageType = 'image/webp' | 'image/png';

export interface CaptureFileManifest {
  format: typeof CAPTURE_FILE_FORMAT;
  version: typeof CAPTURE_FILE_VERSION;
  id: string;
  name: string;
  pageTitle: string;
  /** Empty when the capture did not come from a web page. */
  sourceUrl: string;
  createdAt: number;
  exportedAt: number;
  generator: { name: string; version: string };
  /** Page (CSS) pixels: every rect is in this space; the image may hold more pixels. */
  space: { width: number; height: number };
  image: CaptureFileImage<CaptureImageType>;
  thumbnail: CaptureFileImage<ThumbnailImageType>;
  links: CaptureFileLink[];
  text?: { path: 'text.json'; lines: number; notes: number; chars: number };
}
export interface CaptureFileText { lines: CaptureFileLine[]; notes: CaptureFileNote[] }

export interface CaptureFile {
  manifest: CaptureFileManifest;
  image: Blob;
  thumbnail: Blob;
  /** Empty arrays when the file has no text, or when it was read without text. */
  text: CaptureFileText;
}

export type CaptureFileErrorCode =
  /** Not a ZIP, not a Linxshot capture, or damaged. */
  | 'INVALID_FILE'
  /** Written by a newer Linxshot: the reader should ask for an update. */
  | 'UNSUPPORTED_VERSION'
  /** Export only: more than a reader accepts. */
  | 'TOO_MANY_LINKS' | 'TOO_MUCH_TEXT' | 'TOO_LARGE';
export class CaptureFileError extends Error {
  constructor(public code: CaptureFileErrorCode, public detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'CaptureFileError';
  }
}
const invalid = (detail: string): never => { throw new CaptureFileError('INVALID_FILE', detail); };

const IMAGE_PATHS: Record<CaptureImageType, string> = { 'image/png': 'image.png', 'image/jpeg': 'image.jpg', 'image/webp': 'image.webp' };
const THUMBNAIL_PATHS: Record<ThumbnailImageType, string> = { 'image/webp': 'thumb.webp', 'image/png': 'thumb.png' };
const ENTRY_NAMES = new Set(['manifest.json', 'text.json', ...Object.values(IMAGE_PATHS), ...Object.values(THUMBNAIL_PATHS)]);

export function captureImagePath(type: CaptureImageType): string { return IMAGE_PATHS[type]; }
export function thumbnailPath(type: ThumbnailImageType): string { return THUMBNAIL_PATHS[type]; }

// ---------- validation ----------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown, max: number): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= max;
const isString = (v: unknown, min: number, max: number): v is string => typeof v === 'string' && v.length >= min && v.length <= max;
const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** http/https only, without a user name or password (same rule as shared captures). */
export function isCaptureFileUrl(value: unknown): value is string {
  if (!isString(value, 1, CAPTURE_FILE_LIMITS.urlChars)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch { return false; }
}

export function isRectInSpace(value: unknown, space: { width: number; height: number }): value is CaptureFileRect {
  if (!isObject(value)) return false;
  const { x, y, width, height } = value;
  return isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(width) && isFiniteNumber(height) &&
    width > 0 && height > 0 && x >= -EPSILON && y >= -EPSILON &&
    x + width <= space.width + EPSILON && y + height <= space.height + EPSILON;
}
const rect = ({ x, y, width, height }: CaptureFileRect): CaptureFileRect => ({ x, y, width, height });

function validateImage<T extends string>(value: unknown, paths: Record<T, string>, maxWidth: number, maxHeight: number, label: string): CaptureFileImage<T> {
  if (!isObject(value) || typeof value.type !== 'string' || !Object.hasOwn(paths, value.type)) return invalid(`${label} type`);
  const type = value.type as T;
  if (value.path !== paths[type]) return invalid(`${label} path`);
  const { width, height } = value;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || (width as number) < 1 || (height as number) < 1 ||
    (width as number) > maxWidth || (height as number) > maxHeight || (width as number) * (height as number) > CAPTURE_FILE_LIMITS.imagePixels) {
    return invalid(`${label} size`);
  }
  return { path: paths[type], type, width: width as number, height: height as number };
}

function validateLink(value: unknown, space: CaptureFileManifest['space']): CaptureFileLink {
  if (!isObject(value) || !isCaptureFileUrl(value.url) || !isString(value.text, 0, CAPTURE_FILE_LIMITS.linkTextChars) ||
    !isRectInSpace(value.rect, space) || (value.color !== undefined && !isColor(value.color))) return invalid('link');
  return { url: value.url, text: value.text, rect: rect(value.rect), ...(value.color !== undefined ? { color: value.color as string } : {}) };
}

/** Throws CaptureFileError; unknown fields are dropped. */
export function validateCaptureManifest(value: unknown): CaptureFileManifest {
  if (!isObject(value) || value.format !== CAPTURE_FILE_FORMAT) return invalid('format');
  if (value.version !== CAPTURE_FILE_VERSION) {
    if (Number.isSafeInteger(value.version) && (value.version as number) > CAPTURE_FILE_VERSION) throw new CaptureFileError('UNSUPPORTED_VERSION', String(value.version));
    return invalid('version');
  }
  const L = CAPTURE_FILE_LIMITS;
  if (!isString(value.id, 1, 100)) return invalid('id');
  if (!isString(value.name, 1, L.nameChars) || !value.name.trim()) return invalid('name');
  if (!isString(value.pageTitle, 0, L.pageTitleChars)) return invalid('pageTitle');
  if (value.sourceUrl !== '' && !isCaptureFileUrl(value.sourceUrl)) return invalid('sourceUrl');
  if (!isFiniteNumber(value.createdAt) || value.createdAt < 0 || !isFiniteNumber(value.exportedAt) || value.exportedAt < 0) return invalid('time');
  const generator = value.generator;
  if (!isObject(generator) || !isString(generator.name, 1, 100) || !isString(generator.version, 0, 100)) return invalid('generator');
  const space = value.space;
  if (!isObject(space) || !isFiniteNumber(space.width) || !isFiniteNumber(space.height) ||
    space.width <= 0 || space.height <= 0 || space.width > L.imageEdge || space.height > L.imageEdge) return invalid('space');
  const box = { width: space.width, height: space.height };
  const image = validateImage(value.image, IMAGE_PATHS, L.imageEdge, L.imageEdge, 'image');
  const thumbnail = validateImage(value.thumbnail, THUMBNAIL_PATHS, L.thumbnailWidth, L.thumbnailHeight, 'thumbnail');
  if (!Array.isArray(value.links) || value.links.length > L.links) return invalid('links');
  const links = value.links.map(link => validateLink(link, box));
  let text: CaptureFileManifest['text'];
  if (value.text !== undefined) {
    const t = value.text;
    if (!isObject(t) || t.path !== 'text.json' || !isCount(t.lines, L.textLines) || !isCount(t.notes, L.notes) ||
      !isCount(t.chars, L.textChars + L.notes * L.noteChars) || (t.lines === 0 && t.notes === 0)) return invalid('text');
    text = { path: 'text.json', lines: t.lines, notes: t.notes, chars: t.chars };
  }
  return {
    format: CAPTURE_FILE_FORMAT, version: CAPTURE_FILE_VERSION, id: value.id, name: value.name, pageTitle: value.pageTitle,
    sourceUrl: value.sourceUrl as string, createdAt: value.createdAt, exportedAt: value.exportedAt,
    generator: { name: generator.name, version: generator.version }, space: box, image, thumbnail, links,
    ...(text ? { text } : {}),
  };
}

function validateLine(value: unknown, space: CaptureFileManifest['space']): CaptureFileLine {
  if (!isObject(value) || !isString(value.text, 1, CAPTURE_FILE_LIMITS.textChars) || !isRectInSpace(value.rect, space)) return invalid('line');
  const { font, rtl, vertical, spaces } = value;
  if ((font !== undefined && !isString(font, 1, CAPTURE_FILE_LIMITS.fontChars)) || (rtl !== undefined && typeof rtl !== 'boolean') ||
    (vertical !== undefined && typeof vertical !== 'boolean') || (spaces !== undefined && !isCount(spaces, 3))) return invalid('line');
  return {
    text: value.text, rect: rect(value.rect),
    ...(font !== undefined ? { font: font as string } : {}), ...(rtl !== undefined ? { rtl: rtl as boolean } : {}),
    ...(vertical !== undefined ? { vertical: vertical as boolean } : {}), ...(spaces !== undefined ? { spaces: spaces as number } : {}),
  };
}

function validateNote(value: unknown, space: CaptureFileManifest['space']): CaptureFileNote {
  if (!isObject(value) || !isString(value.text, 1, CAPTURE_FILE_LIMITS.noteChars) || !value.text.trim() || !isRectInSpace(value.rect, space)) return invalid('note');
  return { text: value.text, rect: rect(value.rect) };
}

/** text.json, checked against the counts the manifest promised. */
export function validateCaptureText(value: unknown, manifest: CaptureFileManifest): CaptureFileText {
  const expected = manifest.text;
  if (!expected) return invalid('text');
  if (!isObject(value) || !Array.isArray(value.lines) || !Array.isArray(value.notes) ||
    value.lines.length !== expected.lines || value.notes.length !== expected.notes) return invalid('text counts');
  const lines = value.lines.map(line => validateLine(line, manifest.space));
  const notes = value.notes.map(note => validateNote(note, manifest.space));
  const lineChars = lines.reduce((sum, line) => sum + line.text.length, 0);
  const noteChars = notes.reduce((sum, note) => sum + note.text.length, 0);
  if (lineChars > CAPTURE_FILE_LIMITS.textChars || lineChars + noteChars !== expected.chars) return invalid('text chars');
  return { lines, notes };
}

// ---------- reading ----------

export interface ReadCaptureFileOptions {
  /** Skip text.json, e.g. when only a thumbnail is needed. Default true. */
  text?: boolean;
}

/** Reads and checks the whole file; any failure rejects it (CaptureFileError). Images are
 * returned as slices of the file, so a long capture is not copied into memory. */
export async function readCaptureFile(file: Blob, options: ReadCaptureFileOptions = {}): Promise<CaptureFile> {
  if (file.size < 1 || file.size > CAPTURE_FILE_LIMITS.fileBytes) return invalid('file size');
  let entries: Map<string, StoredZipEntry>;
  try { entries = await readStoredZipDirectory(file, name => ENTRY_NAMES.has(name)); }
  catch (error) { return invalid(error instanceof StoredZipError ? `zip ${error.kind}` : 'zip'); }
  const manifest = validateCaptureManifest(await readJson(file, entries.get('manifest.json'), 'manifest'));
  const image = await readImage(file, entries.get(manifest.image.path), manifest.image, 'image');
  const thumbnail = await readImage(file, entries.get(manifest.thumbnail.path), manifest.thumbnail, 'thumbnail');
  const text = manifest.text && options.text !== false
    ? validateCaptureText(await readJson(file, entries.get(manifest.text.path), 'text'), manifest)
    : { lines: [], notes: [] };
  return { manifest, image, thumbnail, text };
}

async function entrySpan(file: Blob, entry: StoredZipEntry | undefined, label: string) {
  if (!entry) return invalid(`missing ${label}`);
  try { return await storedEntryRange(file, entry); }
  catch { return invalid(`zip ${label}`); }
}

async function readJson(file: Blob, entry: StoredZipEntry | undefined, label: string): Promise<unknown> {
  const { start, end } = await entrySpan(file, entry, label);
  if (end - start > CAPTURE_FILE_LIMITS.jsonBytes) return invalid(`${label} size`);
  try { return JSON.parse(strFromU8(await readBytes(file, start, end))); }
  catch { return invalid(`${label} json`); }
}

async function readImage(file: Blob, entry: StoredZipEntry | undefined, image: CaptureFileImage, label: string): Promise<Blob> {
  const { start, end } = await entrySpan(file, entry, label);
  const size = imageHeaderSize(await readBytes(file, start, Math.min(end, start + HEADER_BYTES)), image.type);
  if (size?.width !== image.width || size.height !== image.height) return invalid(`${label} header`);
  return file.slice(start, end, image.type);
}

// ---------- packing ----------

export interface CaptureFileParts {
  manifest: CaptureFileManifest;
  image: Blob;
  thumbnail: Blob;
  text?: CaptureFileText;
}

/** Checks the parts with the reader's own rules, then writes stored entries, manifest first.
 * Throws CaptureFileError instead of writing a file a reader would refuse. */
export async function packCaptureFile(parts: CaptureFileParts): Promise<Blob> {
  const manifest = validateCaptureManifest(parts.manifest);
  const text = manifest.text ? validateCaptureText(parts.text, manifest) : undefined;
  if (!manifest.text && (parts.text?.lines.length || parts.text?.notes.length)) return invalid('text without manifest entry');
  const manifestBytes = strToU8(JSON.stringify(manifest));
  const textBytes = text && strToU8(JSON.stringify(text));
  if (manifestBytes.length > CAPTURE_FILE_LIMITS.jsonBytes || (textBytes?.length ?? 0) > CAPTURE_FILE_LIMITS.jsonBytes) throw new CaptureFileError('TOO_LARGE', 'json');
  for (const [blob, info, label] of [[parts.image, manifest.image, 'image'], [parts.thumbnail, manifest.thumbnail, 'thumbnail']] as const) {
    const size = imageHeaderSize(await readBytes(blob, 0, HEADER_BYTES), info.type);
    if (size?.width !== info.width || size.height !== info.height) return invalid(`${label} header`);
  }

  const output: Blob[] = [];
  let chunks: Uint8Array<ArrayBuffer>[] = [], failure: Error | null = null;
  const zip = new Zip((error, chunk) => { if (error) failure = error; else chunks.push(chunk as Uint8Array<ArrayBuffer>); });
  const write = (path: string, bytes: Uint8Array) => {
    const entry = new ZipPassThrough(path);
    zip.add(entry);
    entry.push(bytes, true);
    if (failure) throw failure;
    output.push(new Blob(chunks));
    chunks = [];
  };
  write('manifest.json', manifestBytes);
  write(manifest.image.path, new Uint8Array(await parts.image.arrayBuffer()));
  write(manifest.thumbnail.path, new Uint8Array(await parts.thumbnail.arrayBuffer()));
  if (textBytes) write('text.json', textBytes);
  zip.end();
  if (failure) throw failure;
  const blob = new Blob([...output, new Blob(chunks)], { type: CAPTURE_FILE_MIME });
  if (blob.size > CAPTURE_FILE_LIMITS.fileBytes) throw new CaptureFileError('TOO_LARGE', 'file');
  return blob;
}
