// Gzip every built data file from mapdata/ into public/data/, where a deployed build reads it
// (data.source 'repo'). GitHub Pages serves the .gz files as plain bytes and the page unzips them.
//
//   node scripts/stage.mjs [map ...]     (default: every map that has built data)
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(import.meta.dirname, '..');
const DATA = join(ROOT, 'mapdata'), OUT = join(ROOT, 'public', 'data');
const maps = process.argv.slice(2).length ? process.argv.slice(2) : existsSync(DATA) ? readdirSync(DATA) : [];
for (const slug of maps) {
  for (const release of readdirSync(join(DATA, slug))) {
    const from = join(DATA, slug, release), to = join(OUT, slug, release);
    if (!statSync(from).isDirectory()) continue;
    rmSync(to, { recursive: true, force: true });
    mkdirSync(to, { recursive: true });
    let total = 0;
    for (const f of readdirSync(from)) {
      if (!statSync(join(from, f)).isFile() || /\.(gz|br)$/.test(f)) continue;
      const gz = gzipSync(readFileSync(join(from, f)), { level: 9 });
      writeFileSync(join(to, `${f}.gz`), gz);
      total += gz.byteLength;
    }
    console.log(`${slug}/${release}  ${(total / 2 ** 20).toFixed(1)} MB gzipped -> public/data/${slug}/${release}/`);
  }
}
