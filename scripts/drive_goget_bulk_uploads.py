#!/usr/bin/env python3
"""Download the GOGET bulk-upload CSVs from the upload week's Google Drive folder.

The GOGET researchers put each bulk-upload file both on a subtask of the
upload-week Asana task (saved by scripts/save_asana_bulk_files.py) and in a Drive
folder. The two should hold the same files. This script copies the folder's
CSVs (subfolders included; native Google Sheets are exported as CSV) into
`_drive_cache/`, in the same manifest format as data/goget_bulk_asana/, and the
overlay (scripts/goget_bulk_overlay.py) reads both. A file present in both
places is read once, from Asana. Any file found in only one of the two places
is listed at the end, so it can be raised with the GOGET team.

Local only: it reads Drive through the `gws` CLI with the read-only work
account config (~/.config/gws-gem). CI has no Google login, so the daily build
sees only the committed Asana files. A file that is in Drive but missing from Asana reaches the
live map only if it is copied into data/goget_bulk_static/ (see README).

    python3 scripts/drive_goget_bulk_uploads.py              # -> _drive_cache/
    python3 scripts/drive_goget_bulk_uploads.py --folder <id>

Read-only: it lists and downloads, nothing else.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from goget_bulk_overlay import (DEFAULT_CACHE_DIR, DRIVE_CACHE_DIR, MANIFEST_NAME,  # noqa: E402
                                same_file_key)

# The Drive folder of the open upload week, from the Asana task's description.
UPLOAD_WEEK_FOLDERS = (
    '19tZFtDXtN6nATfQA6flHh5MRx4WhcoDR',   # GOGET BULK UPLOAD WEEK Q1 (2027)
)

FOLDER_MIME = 'application/vnd.google-apps.folder'
SHEET_MIME = 'application/vnd.google-apps.spreadsheet'
GWS_ENV = {
    'GOOGLE_WORKSPACE_CLI_CONFIG_DIR': str(Path.home() / '.config' / 'gws-gem'),
    'GOOGLE_WORKSPACE_CLI_KEYRING_BACKEND': 'file',
}


def gws(*args):
    result = subprocess.run(['gws', *args], capture_output=True, text=True,
                            env={**os.environ, **GWS_ENV})
    if result.returncode != 0:
        sys.exit(f'gws {" ".join(args[:3])} failed: {result.stderr.strip() or result.stdout.strip()}\n'
                 'If the login has expired, run: ! gws-gem auth login')
    out = result.stdout
    return json.loads(out[out.index('{'):]) if '{' in out else {}


def list_folder(folder_id, path=''):
    """Every file under the folder, with its folder path, recursively."""
    params = {
        'q': f'"{folder_id}" in parents and trashed=false',
        'fields': 'nextPageToken,files(id,name,mimeType,createdTime,modifiedTime)',
        'supportsAllDrives': True, 'includeItemsFromAllDrives': True, 'pageSize': 200,
    }
    files = []
    while True:
        page = gws('drive', 'files', 'list', '--params', json.dumps(params))
        for item in page.get('files', []):
            if item['mimeType'] == FOLDER_MIME:
                files += list_folder(item['id'], f"{path}{item['name']}/")
            else:
                files.append({**item, 'folder': path})
        if not page.get('nextPageToken'):
            return files
        params['pageToken'] = page['nextPageToken']


def download(item, target):
    if item['mimeType'] == SHEET_MIME:
        gws('drive', 'files', 'export', '--params',
            json.dumps({'fileId': item['id'], 'mimeType': 'text/csv'}), '--output', str(target))
    else:
        gws('drive', 'files', 'get', '--params',
            json.dumps({'fileId': item['id'], 'alt': 'media', 'supportsAllDrives': True}),
            '--output', str(target))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('--cache-dir', type=Path, default=DRIVE_CACHE_DIR)
    parser.add_argument('--folder', action='append', dest='folders', metavar='ID',
                        help='Drive folder id (repeatable); default: UPLOAD_WEEK_FOLDERS')
    args = parser.parse_args()

    files_dir = args.cache_dir / 'files'
    files_dir.mkdir(parents=True, exist_ok=True)
    entries, skipped = [], []
    for folder_id in args.folders or UPLOAD_WEEK_FOLDERS:
        for item in list_folder(folder_id):
            is_csv = item['name'].lower().endswith('.csv') or item['mimeType'] in ('text/csv', SHEET_MIME)
            if not is_csv:
                skipped.append(f"{item['folder']}{item['name']}")
                continue
            # a changed file keeps its id, so key the cached copy on id + modified time
            stamp = item['modifiedTime'].replace(':', '').replace('-', '')[:15]
            path = f"files/{item['id']}_{stamp}.csv"
            target = args.cache_dir / path
            if not (target.is_file() and target.stat().st_size > 0):
                download(item, target)
            name = item['name'] if item['name'].lower().endswith('.csv') else f"{item['name']}.csv"
            entries.append({
                'gid': item['id'],
                'name': name,
                'created_at': item['modifiedTime'],
                'task_name': item['folder'].rstrip('/') or 'Drive folder',
                'parent_name': f"Drive folder {folder_id}",
                'path': path,
                'source': f"https://drive.google.com/file/d/{item['id']}/view",
            })

    keep = {args.cache_dir / e['path'] for e in entries}
    for stale in files_dir.glob('*.csv'):
        if stale not in keep:
            stale.unlink()
    (args.cache_dir / MANIFEST_NAME).write_text(json.dumps(entries, indent=1))

    print(f'{len(entries)} csv files from Drive -> {args.cache_dir}')
    for entry in entries:
        print(f"  {entry['created_at'][:10]}  {entry['task_name']} / {entry['name']}")
    if skipped:
        print('not csv, ignored: ' + ', '.join(skipped))

    # drifters: a file in only one of the two places
    asana_manifest = DEFAULT_CACHE_DIR / MANIFEST_NAME
    if not asana_manifest.is_file():
        print(f'no {asana_manifest} to compare with; save the Asana files first')
        return
    asana_names = {same_file_key(e['name']): e for e in json.loads(asana_manifest.read_text())}
    drive_names = {same_file_key(e['name']): e for e in entries}
    only_drive = sorted(drive_names.keys() - asana_names.keys())
    only_asana = sorted(asana_names.keys() - drive_names.keys())
    if not only_drive and not only_asana:
        print('Drive and Asana hold the same files')
    for key in only_drive:
        print(f"in Drive only, not on Asana: {drive_names[key]['name']}")
    for key in only_asana:
        entry = asana_names[key]
        print(f"on Asana only, not in Drive: {entry['task_name']} / {entry['name']}")


if __name__ == '__main__':
    main()
