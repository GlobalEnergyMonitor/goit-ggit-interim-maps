import type { MapConfig, DataFiles } from '../config.ts';

type DataFile = keyof Omit<DataFiles, 'base' | 'source'>;

/** Where a map's data file lives:
 *  - dev and `npm run preview:local`: the local `npm run prep` output, served by the serveData plugin
 *    the way the CDN serves it (pre-compressed, with Content-Encoding)
 *  - a deployed build with data.source 'repo': the gzipped copy in public/data/, next to the pages
 *    (GitHub Pages serves it as plain bytes, so fetchData unzips it)
 *  - with data.source 'spaces': the uploaded copy on DO Spaces */
export function dataUrl(config: MapConfig, file: DataFile): string {
  const name = config.data[file];
  if (!name) throw new Error(`config.data.${file} is not set`);
  if (import.meta.env.DEV || import.meta.env.VITE_LOCAL_DATA === '1') return `/data/${config.slug}/${config.release}/${name}`;
  if (config.data.source === 'repo') {
    // pages live at trackers/<slug>/, the data at data/<slug>/<release>/ from the site root
    return new URL(`../../data/${config.slug}/${config.release}/${name}.gz`, location.href).href;
  }
  return config.data.base + name;
}

/** a file beside the map's data that isn't named in config.data (the manifest) */
export function siblingUrl(config: MapConfig, name: string): string {
  if (import.meta.env.DEV || import.meta.env.VITE_LOCAL_DATA === '1') return `/data/${config.slug}/${config.release}/${name}`;
  if (config.data.source === 'repo') return new URL(`../../data/${config.slug}/${config.release}/${name}.gz`, location.href).href;
  return config.data.base + name;
}

/** fetch a data file; gzip bytes the server didn't decode (no Content-Encoding) are unzipped here */
export async function fetchData(url: string): Promise<ArrayBuffer> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${r.statusText}: ${url}`);
  const buf = await r.arrayBuffer();
  const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
