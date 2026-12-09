/** The local connection the Linxshot extension sends .lxshot files through, shared by the
 * Eagle and Obsidian plugins (docs/lxshot-format.md §12). Each plugin listens on the loopback
 * address only, on ports of its own, and answers only browser extensions: a web page cannot
 * set an extension Origin, and the Host check stops a page that rebinds its own name to
 * 127.0.0.1. The extension reaches it through CORS, so it needs no host permission. Every
 * file is checked like an imported one before the plugin keeps it.
 *
 * Node's http module is passed in, and only the parts used are typed here, so the module
 * also type-checks where Node's types are not loaded (the extension, the Obsidian plugin). */

export type BridgeApp = 'eagle' | 'obsidian';

/** Tried in order. Eagle's own API is 41595, and other Eagle plugins use the ports just above
 * it. Obsidian has more ports: every open vault runs its own copy of the plugin. */
export const BRIDGE_PORTS: Record<BridgeApp, readonly number[]> = {
  eagle: [41618, 41619, 41620, 41621],
  obsidian: [41622, 41623, 41624, 41625, 41626, 41627, 41628, 41629],
};
export const BRIDGE_API = 1;
export const STATUS_PATH = '/linxshot/v1/status';
export const CAPTURES_PATH = '/linxshot/v1/captures';
/** Larger than any capture the extension makes; the whole body is held in memory. */
export const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;

export interface BridgeStatus {
  ok: true;
  plugin: 'linxshot';
  app: BridgeApp;
  api: number;
  version: string;
  /** Where files go, such as the vault's name. */
  name?: string;
  /** When the user last worked in this window (ms), so the extension can pick the vault in use. */
  activeAt?: number;
}

export interface BridgeOptions {
  app: BridgeApp;
  pluginVersion: string;
  name?: () => string | undefined;
  activeAt?: () => number | undefined;
  /** Keeps a checked .lxshot file and returns where it went (an item id or a path). Throws
   * BridgeError for a file that is not a capture. */
  importCapture(bytes: Uint8Array): Promise<string>;
}

export class BridgeError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

interface Request {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  on(event: 'data', listener: (chunk: Uint8Array) => void): unknown;
  on(event: 'end', listener: () => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  destroy(): void;
}
interface Response {
  headersSent: boolean;
  writeHead(status: number, headers: Record<string, string>): unknown;
  end(body?: string): unknown;
}
export interface BridgeServer {
  listen(port: number, host: string, callback: () => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
  off(event: 'error', listener: (error: Error) => void): unknown;
  address(): unknown;
  close(callback?: () => void): unknown;
}
export type CreateServer = (handler: (req: Request, res: Response) => void) => BridgeServer;

/** A file name every file system accepts; the capture keeps its own name inside the file. */
export function safeFileName(name: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are not allowed in file names
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().replace(/^\.+|[. ]+$/g, '').slice(0, 100).trim();
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned) || !cleaned ? 'Linxshot' : cleaned;
}

const header = (req: Request, name: string) => { const value = req.headers[name]; return Array.isArray(value) ? value[0] : value; };

/** Chrome and Edge extension pages send chrome-extension://<32 letters a–p>. */
export function isExtensionOrigin(origin: string | undefined): origin is string {
  return typeof origin === 'string' && /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
}

function isLoopbackHost(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST',
    'Access-Control-Allow-Headers': 'Content-Type',
    // Chrome asks before a page reaches a local address (Private Network Access).
    'Access-Control-Allow-Private-Network': 'true',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

function send(res: Response, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

function readBody(req: Request, limit: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    if (Number(header(req, 'content-length') ?? NaN) > limit) { reject(new BridgeError(413, 'TOO_LARGE')); return; }
    const chunks: Uint8Array[] = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { reject(new BridgeError(413, 'TOO_LARGE')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const body = new Uint8Array(size);
      let at = 0;
      for (const chunk of chunks) { body.set(chunk, at); at += chunk.length; }
      resolve(body);
    });
    req.on('error', reject);
  });
}

export function bridgeHandler(options: BridgeOptions, port: () => number, limit = MAX_UPLOAD_BYTES) {
  return async (req: Request, res: Response): Promise<void> => {
    const origin = header(req, 'origin');
    if (!isLoopbackHost(header(req, 'host'), port()) || !isExtensionOrigin(origin)) {
      send(res, 403, { ok: false, error: 'FORBIDDEN' });
      return;
    }
    const cors = corsHeaders(origin);
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    if (req.method === 'GET' && path === STATUS_PATH) {
      const name = options.name?.(), activeAt = options.activeAt?.();
      const status: BridgeStatus = {
        ok: true, plugin: 'linxshot', app: options.app, api: BRIDGE_API, version: options.pluginVersion,
        ...(name ? { name } : {}), ...(activeAt ? { activeAt } : {}),
      };
      send(res, 200, status, cors);
      return;
    }
    if (req.method === 'POST' && path === CAPTURES_PATH) {
      try {
        const bytes = await readBody(req, limit);
        const saved = await options.importCapture(bytes);
        send(res, 200, { ok: true, itemId: saved }, cors);
      } catch (error) {
        if (error instanceof BridgeError) send(res, error.status, { ok: false, error: error.code }, cors);
        else send(res, 500, { ok: false, error: 'IMPORT_FAILED' }, cors);
      }
      return;
    }
    send(res, 404, { ok: false, error: 'NOT_FOUND' }, cors);
  };
}

/** Listens on the first free port of `ports`, on 127.0.0.1 only. */
export async function startBridge(createServer: CreateServer, options: BridgeOptions, ports: readonly number[] = BRIDGE_PORTS[options.app]): Promise<{ port: number; server: BridgeServer }> {
  let port = 0;
  const handle = bridgeHandler(options, () => port);
  for (const candidate of ports) {
    const server = createServer((req, res) => {
      handle(req, res).catch(() => { if (!res.headersSent) send(res, 500, { ok: false, error: 'IMPORT_FAILED' }); });
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(candidate, '127.0.0.1', () => { server.off('error', reject); resolve(); });
      });
      const address = server.address() as { port?: number } | null;
      port = address?.port ?? candidate;
      return { port, server };
    } catch {
      server.close();
    }
  }
  throw new Error('NO_FREE_PORT');
}
