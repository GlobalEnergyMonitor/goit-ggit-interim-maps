// Is the data baked into the deployed v2 maps older than its sources? The hourly Pages run asks this and
// skips the build when nothing has changed.
//
// For every map: the time its source last changed (the GitHub API's last commit for the file) against the
// `sourceUpdated` in the manifest the live site serves. Prints `stale=true|false` (for $GITHUB_OUTPUT).
// Anything it can't find out counts as stale, so a broken check rebuilds rather than going quiet.
//
//   node scripts/stale.mjs <live site base URL, e.g. https://globalenergymonitor.github.io/oil-and-gas-maps/v2/>
import { readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const ROOT = resolve(import.meta.dirname, '..');
const base = process.argv[2];
if (!base) { console.error('usage: node scripts/stale.mjs <live site base URL>'); process.exit(2); }
const headers = process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {};

async function sourceUpdated(src) {
  const m = src.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/);
  if (!m) return null;
  const [, owner, repo, branch, path] = m;
  const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(branch)}&path=${encodeURIComponent(path)}&per_page=1`, { headers });
  if (!r.ok) throw new Error(`GitHub API ${r.status} for ${path}`);
  return new Date((await r.json())[0].commit.committer.date).toISOString();
}

async function liveUpdated(slug, release) {
  const r = await fetch(new URL(`data/${slug}/${release}/manifest.json.gz`, base));
  if (!r.ok) throw new Error(`${r.status} for the live ${slug} manifest`);
  const buf = Buffer.from(await r.arrayBuffer());
  // Pages serves the .gz as plain bytes, but a proxy may have unzipped it
  const text = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf).toString() : buf.toString();
  return JSON.parse(text).sourceUpdated ?? null;
}

let stale = false;
for (const slug of readdirSync(join(ROOT, 'maps')).filter(d => existsSync(join(ROOT, 'maps', d, 'config.ts')))) {
  try {
    const { config } = await import(join(ROOT, 'maps', slug, 'config.ts'));
    // several sources: as fresh as the newest, the same rule prep uses
    const newest = async () => (await Promise.all([].concat(config.prep.source).map(sourceUpdated))).filter(Boolean).sort().pop() ?? null;
    const [now, live] = await Promise.all([newest(), liveUpdated(slug, config.release)]);
    const changed = !now || now !== live;
    console.error(`${slug}: source ${now ?? 'unknown'}, live ${live ?? 'unknown'}${changed ? '  -> rebuild' : ''}`);
    if (changed) stale = true;
  } catch (e) {
    console.error(`${slug}: ${e?.message ?? e}  -> rebuild`);
    stale = true;
  }
}
console.log(`stale=${stale}`);
