// Build the data for every map in trackers/ (or the ones named), one after another. A map whose build fails
// is reported and skipped, so one bad source doesn't hold back the others; the exit code says if any failed.
//
//   node scripts/prep-all.mjs [map ...]
import { readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(import.meta.dirname, '..');
const all = readdirSync(join(ROOT, 'trackers')).filter(d => existsSync(join(ROOT, 'trackers', d, 'config.ts')));
const maps = process.argv.slice(2).length ? process.argv.slice(2) : all;
const failed = [];
for (const slug of maps) {
  console.log(`\n== ${slug}`);
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts/prep.mjs'), slug], { stdio: 'inherit' });
  if (r.status !== 0) failed.push(slug);
}
if (failed.length) { console.error(`\nfailed: ${failed.join(', ')}`); process.exit(1); }
