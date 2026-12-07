import { CaptureFileError, readCaptureFile, type CaptureFile } from './shared/capture-file-format';
import { BridgeError, safeFileName } from './shared/plugin-bridge';

/** Keeps a .lxshot file sent by the extension in the vault (docs/lxshot-format.md §12). Plain
 * functions over a small vault interface, so they run in tests without Obsidian. */

export interface ReceiveVault {
  exists(path: string): boolean;
  createFolder(path: string): Promise<unknown>;
  createBinary(path: string, data: ArrayBuffer): Promise<unknown>;
}

export interface ReceiveOptions {
  vault: ReceiveVault;
  /** The vault folder the captures go to; empty for the vault's root. */
  folder: string;
  /** Writes the companion note next to the saved file. */
  createNote?: (path: string, capture: CaptureFile) => Promise<unknown>;
}

/** The folder setting as a vault path: forward slashes, no leading or trailing slash. */
export function folderPath(value: string): string {
  return value.replace(/\\/g, '/').split('/').map(part => part.trim()).filter(part => part && part !== '.' && part !== '..').join('/');
}

/** A file name that is also safe in Obsidian links, where # ^ [ ] | have meanings. */
export function vaultFileName(name: string): string {
  return safeFileName(name.replace(/[#^[\]|]/g, ' '));
}

/** "name", then "name (2)" and so on, until neither the capture nor its note exists. */
export function freeBaseName(folder: string, name: string, exists: (path: string) => boolean): string {
  const prefix = folder ? `${folder}/` : '';
  for (let index = 1; ; index++) {
    const base = `${prefix}${name}${index === 1 ? '' : ` (${index})`}`;
    if (!exists(`${base}.lxshot`) && !exists(`${base}.md`)) return base;
  }
}

/** Returns the saved file's vault path. */
export async function receiveCapture(bytes: Uint8Array, options: ReceiveOptions): Promise<string> {
  let capture: CaptureFile;
  try {
    capture = await readCaptureFile(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  } catch (error) {
    throw new BridgeError(400, error instanceof CaptureFileError && error.code === 'UNSUPPORTED_VERSION' ? 'UNSUPPORTED_VERSION' : 'INVALID_FILE');
  }
  const folder = folderPath(options.folder);
  if (folder && !options.vault.exists(folder)) await options.vault.createFolder(folder);
  const path = `${freeBaseName(folder, vaultFileName(capture.manifest.name), options.vault.exists)}.lxshot`;
  await options.vault.createBinary(path, bytes.slice().buffer as ArrayBuffer);
  // The capture is kept even if its note cannot be written; the note can be made later.
  if (options.createNote) await options.createNote(path, capture).catch(error => console.error(error));
  return path;
}
