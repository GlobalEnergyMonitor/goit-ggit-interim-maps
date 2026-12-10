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

Run it after saving the Asana files. In CI it reads Drive with
GDRIVE_USER_CREDENTIALS (a Drive-read-only Google login, made by
scripts/set_drive_login_secret.sh) or, without that, GDRIVE_API_CREDENTIALS (a
service account, which must have view access to the folder); otherwise it uses the `gws` CLI with the read-only
work account config (~/.config/gws-gem). The daily build runs it before the
GOGET builders and uses what it saves without committing it.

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


def api_call(verb, params, output=None):
    """The same `drive files list|get|export` calls, over the REST API with the CI credentials."""
    from google.auth.transport.requests import AuthorizedSession
    if os.environ.get('GDRIVE_USER_CREDENTIALS'):
        from google.oauth2.credentials import Credentials
        credentials = Credentials.from_authorized_user_info(json.loads(os.environ['GDRIVE_USER_CREDENTIALS']))
        who = 'the saved Google login'
    else:
        from google.oauth2 import service_account
        credentials = service_account.Credentials.from_service_account_info(
            json.loads(os.environ['GDRIVE_API_CREDENTIALS']),
            scopes=['https://www.googleapis.com/auth/drive.readonly'])
        who = credentials.service_account_email
    file_id = params.pop('fileId', None)
    url = 'https://www.googleapis.com/drive/v3/files'
    if file_id:
        url += f'/{file_id}' + ('/export' if verb == 'export' else '')
    query = {k: str(v).lower() if isinstance(v, bool) else v for k, v in params.items()}
    response = AuthorizedSession(credentials).get(url, params=query, timeout=120)
    if not response.ok:
        sys.exit(f'Drive {verb} failed ({response.status_code}) for {file_id or "a folder listing"}: '
                 f'can {who} see it?')
    if output:
        Path(output).write_bytes(response.content)
        return {}
    return response.json()


def gws(*args):
    if os.environ.get('GDRIVE_USER_CREDENTIALS') or os.environ.get('GDRIVE_API_CREDENTIALS'):
        output = args[args.index('--output') + 1] if '--output' in args else None
        return api_call(args[2], json.loads(args[args.index('--params') + 1]), output)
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
        # listing a folder the login can't see returns nothing rather than failing, which would
        # drop every saved Drive file: ask for the folder itself first
        gws('drive', 'files', 'get', '--params',
            json.dumps({'fileId': folder_id, 'fields': 'id', 'supportsAllDrives': True}))
        for item in list_folder(folder_id):
            is_csv = item['name'].lower().endswith('.csv') or item['mimeType'] in ('text/csv', SHEET_MIME)
            if not is_csv:
                skipped.append(f"{item['folder']}{item['name']}")
                continue
            name = item['name'] if item['name'].lower().endswith('.csv') else f"{item['name']}.csv"
            listed[same_file_key(name)] = name
            copy = asana.get(same_file_key(name))
            # a file saved from Asana is only looked at again when Drive's was modified after it was attached
            if copy and item['modifiedTime'] <= copy['created_at']:
                continue
            # a changed file keeps its id, so key the saved copy on id + modified time
            stamp = item['modifiedTime'].replace(':', '').replace('-', '')[:15]
            path = f"files/{item['id']}_{stamp}.csv"
            target = args.out_dir / path
            if not (target.is_file() and target.stat().st_size > 0):
                download(item, target)
            if copy and target.read_bytes() == (DEFAULT_CACHE_DIR / copy['path']).read_bytes():
                target.unlink()
                continue
            entries.append({
                **({'replaces_asana': True} if copy else {}),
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
    # same order and spelling as apps_script/goget_drive_sync writes, so the two don't rewrite each other
    entries.sort(key=lambda e: e['name'])
    (args.out_dir / MANIFEST_NAME).write_text(json.dumps(entries, indent=1, ensure_ascii=False) + '\n')

    print(f'{len(listed)} csv files in Drive, {len(asana)} saved from Asana')
    if skipped:
        print('not csv, ignored: ' + ', '.join(skipped))
    only_asana = sorted(asana.keys() - listed.keys())
    if not entries and not only_asana:
        print('Drive and Asana hold the same files')
    for entry in entries:
        what = 'newer in Drive than on Asana' if entry.get('replaces_asana') else 'in Drive only, not on Asana'
        print(f"{what} (saved to {args.out_dir.name}): {entry['name']}")
    for key in only_asana:
        print(f"on Asana only, not in Drive: {asana[key]['task_name']} / {asana[key]['name']}")


if __name__ == '__main__':
    main()
