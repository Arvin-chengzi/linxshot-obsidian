import { strFromU8 } from 'fflate';

/** Reads ZIP files whose entries are stored uncompressed, as Linxshot writes them. Refusing
 * compressed entries rules out decompression bombs, and lets each entry be read as a plain
 * byte range of the file, so a large file is never loaded into memory. No DOM or extension
 * APIs: the .lxshot reader shares this file. */

export interface StoredZipEntry { headerOffset: number; size: number }
export class StoredZipError extends Error {
  constructor(public kind: 'unreadable' | 'compressed') { super(kind); this.name = 'StoredZipError'; }
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const EOCD_BYTES = 22;
const unreadable = () => new StoredZipError('unreadable');

/** Entries whose names pass `accept`. A name that appears twice is refused, so a crafted file
 * cannot show one entry to one reader and another entry to the next. */
export async function readStoredZipDirectory(file: Blob, accept: (name: string) => boolean): Promise<Map<string, StoredZipEntry>> {
  const tailStart = Math.max(0, file.size - EOCD_BYTES - 0xffff);
  const tail = await readBytes(file, tailStart, file.size);
  let eocd = -1;
  for (let index = tail.length - EOCD_BYTES; index >= 0; index--) {
    if (u32(tail, index) === EOCD_SIGNATURE) { eocd = index; break; }
  }
  if (eocd < 0) throw unreadable();
  const count = u16(tail, eocd + 10), directorySize = u32(tail, eocd + 12), directoryOffset = u32(tail, eocd + 16);
  if (directoryOffset + directorySize > tailStart + eocd) throw unreadable();
  const directory = await readBytes(file, directoryOffset, directoryOffset + directorySize);
  const entries = new Map<string, StoredZipEntry>();
  let compressed = false;
  for (let index = 0, position = 0; index < count; index++) {
    if (position + 46 > directory.length || u32(directory, position) !== CENTRAL_SIGNATURE) throw unreadable();
    const flags = u16(directory, position + 8), method = u16(directory, position + 10);
    const size = u32(directory, position + 20), originalSize = u32(directory, position + 24);
    const nameLength = u16(directory, position + 28), next = position + 46 + nameLength + u16(directory, position + 30) + u16(directory, position + 32);
    if (next > directory.length || flags & 1) throw unreadable();
    if (method !== 0) compressed = true;
    else if (size !== originalSize) throw unreadable();
    const name = strFromU8(directory.subarray(position + 46, position + 46 + nameLength), !(flags & 0x800));
    if (accept(name)) {
      if (entries.has(name)) throw unreadable();
      entries.set(name, { headerOffset: u32(directory, position + 42), size });
    }
    position = next;
  }
  if (compressed) throw new StoredZipError('compressed');
  return entries;
}

/** The local header repeats the name and may carry a different extra field, so data starts after it. */
export async function storedEntryRange(file: Blob, entry: StoredZipEntry): Promise<{ start: number; end: number }> {
  const header = await readBytes(file, entry.headerOffset, entry.headerOffset + 30);
  if (header.length < 30 || u32(header, 0) !== LOCAL_SIGNATURE) throw unreadable();
  const start = entry.headerOffset + 30 + u16(header, 26) + u16(header, 28);
  const end = start + entry.size;
  if (end > file.size) throw unreadable();
  return { start, end };
}

export async function readBytes(file: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}
function u16(bytes: Uint8Array, offset: number): number { return bytes[offset] | bytes[offset + 1] << 8; }
function u32(bytes: Uint8Array, offset: number): number { return (u16(bytes, offset) | u16(bytes, offset + 2) << 16) >>> 0; }
