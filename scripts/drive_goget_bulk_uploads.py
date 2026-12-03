#!/usr/bin/env python3
"""Check the upload week's Google Drive folder against Asana; save Drive-only files.

The GOGET researchers put each bulk-upload file both on a subtask of the
upload-week Asana task (saved into data/goget_bulk_asana/ by
scripts/save_asana_bulk_files.py) and in a Drive folder. The two should hold
the same files. This script lists the folder (subfolders included), compares
file names with data/goget_bulk_asana/manifest.json, and prints every file
found in only one of the two places, so it can be raised with the GOGET team.
Files that are in Drive but not on Asana are downloaded (native Google Sheets
exported as CSV) into data/goget_bulk_drive/, which is committed like the Asana
files, so the daily build overlays them too. Files no longer Drive-only are
removed from there.

Run it after saving the Asana files. It reads Drive through the `gws` CLI with
the read-only work account config (~/.config/gws-gem); CI has no Google login,
which is why the files are committed.

    python3 scripts/drive_goget_bulk_uploads.py
    python3 scripts/drive_goget_bulk_uploads.py --folder <id>

Read-only toward Drive: it lists and downloads, nothing else.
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
    parser.add_argument('--out-dir', type=Path, default=DRIVE_CACHE_DIR)
    parser.add_argument('--folder', action='append', dest='folders', metavar='ID',
                        help='Drive folder id (repeatable); default: UPLOAD_WEEK_FOLDERS')
    args = parser.parse_args()

    asana_manifest = DEFAULT_CACHE_DIR / MANIFEST_NAME
    if not asana_manifest.is_file():
        sys.exit(f'no {asana_manifest}: save the Asana files first (scripts/save_asana_bulk_files.py)')
    asana = {same_file_key(e['name']): e for e in json.loads(asana_manifest.read_text())}

    files_dir = args.out_dir / 'files'
    files_dir.mkdir(parents=True, exist_ok=True)
    listed, entries, skipped = {}, [], []
    for folder_id in args.folders or UPLOAD_WEEK_FOLDERS:
        for item in list_folder(folder_id):
            is_csv = item['name'].lower().endswith('.csv') or item['mimeType'] in ('text/csv', SHEET_MIME)
            if not is_csv:
                skipped.append(f"{item['folder']}{item['name']}")
                continue
            name = item['name'] if item['name'].lower().endswith('.csv') else f"{item['name']}.csv"
            listed[same_file_key(name)] = name
            if same_file_key(name) in asana:
                continue
            # a changed file keeps its id, so key the saved copy on id + modified time
            stamp = item['modifiedTime'].replace(':', '').replace('-', '')[:15]
            path = f"files/{item['id']}_{stamp}.csv"
            target = args.out_dir / path
            if not (target.is_file() and target.stat().st_size > 0):
                download(item, target)
            entries.append({
                'gid': item['id'],
                'name': name,
                'created_at': item['modifiedTime'],
                'task_name': item['folder'].rstrip('/') or 'Drive folder',
                'parent_name': f"Drive folder {folder_id}",
                'path': path,
                'source': f"https://drive.google.com/file/d/{item['id']}/view",
            })

    keep = {args.out_dir / e['path'] for e in entries}
    for stale in files_dir.glob('*.csv'):
        if stale not in keep:
            stale.unlink()
    (args.out_dir / MANIFEST_NAME).write_text(json.dumps(entries, indent=1) + '\n')

    print(f'{len(listed)} csv files in Drive, {len(asana)} saved from Asana')
    if skipped:
        print('not csv, ignored: ' + ', '.join(skipped))
    only_asana = sorted(asana.keys() - listed.keys())
    if not entries and not only_asana:
        print('Drive and Asana hold the same files')
    for entry in entries:
        print(f"in Drive only, not on Asana (saved to {args.out_dir.name}): {entry['name']}")
    for key in only_asana:
        print(f"on Asana only, not in Drive: {asana[key]['task_name']} / {asana[key]['name']}")


if __name__ == '__main__':
    main()
