// Push new GOGET bulk-upload files from the upload week's Drive folder into oil-and-gas-maps.
//
// Runs in Apps Script as the person who set it up, so the folder needs no extra sharing and no Google
// login leaves Google. It does what scripts/drive_goget_bulk_uploads.py does and writes the same files:
// anything in the folder that isn't a file already saved from Asana (or is newer than that copy) goes to
// data/goget_bulk_drive/ in one commit. The push starts the "build map data" workflow.
//
// Script property GITHUB_TOKEN: a fine-grained token for this one repo, "Contents: read and write".
// Setup is in README.md ("Setting up the Apps Script").

// the upload week folders; keep in step with UPLOAD_WEEK_FOLDERS in scripts/drive_goget_bulk_uploads.py
const FOLDERS = [
  '19tZFtDXtN6nATfQA6flHh5MRx4WhcoDR', // GOGET BULK UPLOAD WEEK Q1 (2027)
];
const REPO = 'GlobalEnergyMonitor/oil-and-gas-maps';
const BRANCH = 'main';
const ASANA_DIR = 'data/goget_bulk_asana';
const DRIVE_DIR = 'data/goget_bulk_drive';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';

/** Run once by hand: asks for permission and sets the timer. */
function install() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sync').timeBased().everyHours(2).create();
  sync();
}

function sync() {
  const head = github('get', `git/ref/heads/${BRANCH}`).object.sha;
  const baseTree = github('get', `git/commits/${head}`).tree.sha;
  const listing = github('get', `git/trees/${baseTree}?recursive=1`);
  if (listing.truncated) throw new Error('repo file listing was truncated');
  const shas = {};
  listing.tree.forEach((item) => { if (item.type === 'blob') shas[item.path] = item.sha; });

  const asana = {};
  readJson(shas[`${ASANA_DIR}/manifest.json`]).forEach((e) => { asana[sameFileKey(e.name)] = e; });
  const saved = shas[`${DRIVE_DIR}/manifest.json`] ? readJson(shas[`${DRIVE_DIR}/manifest.json`]) : [];

  const entries = [];
  const added = {}; // repo path -> blob sha
  FOLDERS.forEach((folder) => {
    // listing a folder you can't see returns nothing rather than failing: ask for the folder first
    drive(`files/${folder}?fields=id&supportsAllDrives=true`);
    listFolder(folder, '').forEach((item) => {
      const lower = item.name.toLowerCase();
      if (!(lower.endsWith('.csv') || item.mimeType === 'text/csv' || item.mimeType === SHEET_MIME)) return;
      const name = lower.endsWith('.csv') ? item.name : `${item.name}.csv`;
      const copy = asana[sameFileKey(name)];
      if (copy && item.modifiedTime <= copy.created_at) return;
      // a changed file keeps its id, so key the saved copy on id + modified time
      const stamp = item.modifiedTime.replace(/[:-]/g, '').slice(0, 15);
      const path = `files/${item.id}_${stamp}.csv`;
      const repoPath = `${DRIVE_DIR}/${path}`;
      let sha = shas[repoPath];
      if (!sha) {
        const bytes = download(item);
        sha = blobSha(bytes);
        if (copy && sha === shas[`${ASANA_DIR}/${copy.path}`]) return; // same file, nothing newer
        added[repoPath] = bytes;
      }
      entries.push(Object.assign(copy ? { replaces_asana: true } : {}, {
        gid: item.id,
        name: name,
        created_at: item.modifiedTime,
        task_name: item.folder.replace(/\/$/, '') || 'Drive folder',
        parent_name: `Drive folder ${folder}`,
        path: path,
        source: `https://drive.google.com/file/d/${item.id}/view`,
      }));
    });
  });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const keep = {};
  entries.forEach((e) => { keep[`${DRIVE_DIR}/${e.path}`] = true; });
  const removed = Object.keys(shas).filter((p) => p.startsWith(`${DRIVE_DIR}/files/`) && p.endsWith('.csv') && !keep[p]);
  if (!Object.keys(added).length && !removed.length && canonical(entries) === canonical(saved)) {
    console.log('no new files');
    return;
  }

  const tree = Object.keys(added).map((path) => ({
    path: path, mode: '100644', type: 'blob',
    sha: github('post', 'git/blobs', { content: Utilities.base64Encode(added[path]), encoding: 'base64' }).sha,
  }));
  removed.forEach((path) => tree.push({ path: path, mode: '100644', type: 'blob', sha: null }));
  tree.push({ path: `${DRIVE_DIR}/manifest.json`, mode: '100644', type: 'blob', content: `${JSON.stringify(entries, null, 1)}\n` });
  const newTree = github('post', 'git/trees', { base_tree: baseTree, tree: tree }).sha;
  const commit = github('post', 'git/commits', {
    message: 'goget: add new bulk upload files from drive', tree: newTree, parents: [head],
  }).sha;
  // not forced: if main moved meanwhile this fails and the next run tries again
  github('patch', `git/refs/heads/${BRANCH}`, { sha: commit });
  console.log(`committed ${Object.keys(added).length} new, ${removed.length} removed`);
}

function listFolder(folder, path) {
  let files = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`"${folder}" in parents and trashed=false`);
    const page = JSON.parse(drive(`files?q=${q}&fields=nextPageToken,files(id,name,mimeType,modifiedTime)` +
      `&supportsAllDrives=true&includeItemsFromAllDrives=true&pageSize=200${pageToken ? `&pageToken=${pageToken}` : ''}`).getContentText());
    page.files.forEach((item) => {
      if (item.mimeType === FOLDER_MIME) files = files.concat(listFolder(item.id, `${path}${item.name}/`));
      else files.push(Object.assign({ folder: path }, item));
    });
    pageToken = page.nextPageToken;
  } while (pageToken);
  return files;
}

function download(item) {
  const url = item.mimeType === SHEET_MIME
    ? `files/${item.id}/export?mimeType=text%2Fcsv`
    : `files/${item.id}?alt=media&supportsAllDrives=true`;
  return drive(url).getContent();
}

function drive(path) {
  return UrlFetchApp.fetch(`https://www.googleapis.com/drive/v3/${path}`, {
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
  });
}

function github(method, path, body) {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  if (!token) throw new Error('set the GITHUB_TOKEN script property');
  const options = {
    method: method,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
  };
  if (body) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  return JSON.parse(UrlFetchApp.fetch(`https://api.github.com/repos/${REPO}/${path}`, options).getContentText());
}

function readJson(sha) {
  const blob = github('get', `git/blobs/${sha}`);
  return JSON.parse(Utilities.newBlob(Utilities.base64Decode(blob.content.replace(/\n/g, ''))).getDataAsString('UTF-8'));
}

/** the id git gives a file with these bytes, to compare contents without downloading both */
function blobSha(bytes) {
  const header = Utilities.newBlob(`blob ${bytes.length}\0`).getBytes();
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, header.concat(bytes))
    .map((b) => (b & 0xff).toString(16).padStart(2, '0')).join('');
}

function sameFileKey(name) {
  return (name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function canonical(entries) {
  return JSON.stringify(entries.map((e) => Object.keys(e).sort().map((k) => [k, e[k]])));
}
