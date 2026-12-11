import { existsSync, statSync, createReadStream } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';

/** Dev/preview: serve mapdata/<map>/<release>/<file> at /data/ from `npm run prep` / `npm run upload --dry-run`
 *  the way the CDN does — a pre-compressed copy (.gz, else .br) with Content-Encoding when the
 *  browser accepts it and it is not older than the raw file, else the raw file. */
export function serveData(root: string): Plugin {
  const dataDir = resolve(root, 'mapdata');
  const handler = (req: any, res: any, next: () => void) => {
    const path = decodeURIComponent((req.url ?? '').split('?')[0]);
    if (!path.startsWith('/data/') || path.includes('..')) return next();
    const file = join(dataDir, path.slice('/data/'.length));
    const accept = String(req.headers['accept-encoding'] ?? '');
    // a compressed copy older than the file (prep re-run since the upload) is stale: skip it
    const fresh = (c: string) => existsSync(c) && (!existsSync(file) || statSync(c).mtimeMs >= statSync(file).mtimeMs);
    const enc = (['gzip', 'br'] as const).find(e => fresh(`${file}.${e === 'gzip' ? 'gz' : 'br'}`) && accept.includes(e));
    const src = enc ? `${file}.${enc === 'gzip' ? 'gz' : 'br'}` : file;
    if (!existsSync(src)) return next();
    res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'application/octet-stream');
    res.setHeader('Content-Length', statSync(src).size);
    res.setHeader('Cache-Control', 'no-cache');
    if (enc) res.setHeader('Content-Encoding', enc);
    createReadStream(src).pipe(res);
  };
  return {
    name: 'gem-serve-data',
    configureServer(s) { s.middlewares.use(handler); },
    configurePreviewServer(s) { s.middlewares.use(handler); },
  };
}
