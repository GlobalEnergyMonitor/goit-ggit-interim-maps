// Fetch the official General Sans webfonts from Fontshare into src/lib/theme/fonts/ (gitignored).
// The ITF Free Font License allows self-hosting on our own site but not redistributing the files
// through a public repository, and forbids converting/subsetting — so we copy the official woff2s as-is.
import { existsSync, mkdirSync, mkdtempSync, copyFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const OUT = resolve(import.meta.dirname, '../src/lib/theme/fonts');
// the variable font: one file for every weight (38 KB against 72 KB for three static ones), and it
// allows in-between weights such as 450
const WEIGHTS = ['Variable'];
const URL = 'https://api.fontshare.com/v2/fonts/download/general-sans';

const want = WEIGHTS.map(w => `GeneralSans-${w}.woff2`);
if (!process.argv.includes('--force') && want.every(f => existsSync(join(OUT, f)))) process.exit(0);

const res = await fetch(URL);
if (!res.ok) throw new Error(`Fontshare download failed: ${res.status} ${res.statusText}`);
const tmp = mkdtempSync(join(tmpdir(), 'gem-fonts-'));
try {
  const zip = join(tmp, 'general-sans.zip');
  writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  const inZip = [...want.map(f => `GeneralSans_Complete/Fonts/WEB/fonts/${f}`), 'GeneralSans_Complete/License/FFL.txt'];
  execFileSync('unzip', ['-q', '-j', '-o', zip, ...inZip, '-d', tmp]);
  mkdirSync(OUT, { recursive: true });
  for (const f of [...want, 'FFL.txt']) copyFileSync(join(tmp, f), join(OUT, f));
  console.log(`fonts: ${want.join(', ')} -> ${OUT}`);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
