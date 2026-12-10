#!/usr/bin/env python3
"""Save the GOGET upload week's Asana attachments into data/goget_bulk_asana/.

Asana is read only through the Asana MCP server (no personal access token
anywhere, ruling 2026-12-03), and the MCP server works only inside a Claude
session, so CI cannot reach Asana. Instead Claude lists the upload week's files
through the MCP server and this script saves them into the repo, where the
daily build overlays them on the database (scripts/goget_bulk_overlay.py).

How a refresh goes, in a Claude session:

  1. mcp__asana__get_task on each task in UPLOAD_WEEK_TASKS (subtasks included);
     skip a completed task and its completed subtasks.
  2. mcp__asana__get_attachments on the task and each open subtask.
  3. Write the .csv attachments to a JSON list, one object per file:
       {"gid", "name", "created_at", "download_url", "view_url",
        "task_gid", "task_name", "parent_gid", "parent_name"}
     Ask for opt_fields name,created_at,download_url,view_url,resource_subtype.
     Many subtasks attach the file as a Google Drive link (resource_subtype
     "gdrive"), which has no download_url: keep its view_url, and the file is
     downloaded from Drive through gws with the read-only gws-gem login. A file
     attached both ways (same name on one subtask) is saved once, preferring
     the Asana copy.
  4. python3 scripts/save_asana_bulk_files.py <that list.json>
  5. Rebuild, then commit and push data/goget_bulk_asana/ with the geojsons.

The download URLs are signed and expire within hours, so run step 4 right
after step 2. They need no token. Files not in the list are removed, so a
completed subtask stops being overlaid. Already-saved attachments are not
fetched again (a new upload is a new gid). The manifest keeps no URLs.

Read-only toward Asana: the tasks belong to the data team and are never edited.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

import re

sys.path.insert(0, str(Path(__file__).resolve().parent))
from goget_bulk_overlay import DEFAULT_CACHE_DIR, MANIFEST_NAME, same_file_key  # noqa: E402

DRIVE_ID_RE = re.compile(r'/(?:file/d|spreadsheets/d)/([A-Za-z0-9_-]+)|[?&]id=([A-Za-z0-9_-]+)')


def drive_file_id(url):
    match = DRIVE_ID_RE.search(url or '')
    return (match.group(1) or match.group(2)) if match else None


def fetch_from_drive(file_id, target):
    """Download (or export, for a Google Sheet) a Drive file through gws-gem."""
    from drive_goget_bulk_uploads import download, gws
    meta = gws('drive', 'files', 'get', '--params', json.dumps(
        {'fileId': file_id, 'fields': 'id,mimeType', 'supportsAllDrives': True}))
    download({'id': file_id, 'mimeType': meta['mimeType']}, target)

# One task per GOGET bulk-upload week, on the "Kanban board for data team
# prioritization" project. Add the next quarter's task here when it is posted.
UPLOAD_WEEK_TASKS = (
    '1221062529012648',   # GOGET BULK UPLOAD WEEK Q1 (2027); Drive folder 19tZFtDXtN6nATfQA6flHh5MRx4WhcoDR
)

FIELDS = ('gid', 'name', 'created_at', 'task_gid', 'task_name', 'parent_gid', 'parent_name')


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    parser.add_argument('attachments', type=Path, help='JSON list of attachments from the MCP server')
    parser.add_argument('--out-dir', type=Path, default=DEFAULT_CACHE_DIR)
    args = parser.parse_args()

    listed = [a for a in json.loads(args.attachments.read_text())
              if a['name'].lower().endswith('.csv')]
    # one file per name and subtask: an Asana-hosted copy beats a Drive link
    listed.sort(key=lambda a: not a.get('download_url'))
    seen, unique = set(), []
    for item in listed:
        key = (item['task_gid'], same_file_key(item['name']))
        if key not in seen:
            seen.add(key)
            unique.append(item)
    listed = unique
    files_dir = args.out_dir / 'files'
    files_dir.mkdir(parents=True, exist_ok=True)

    manifest, fetched = [], 0
    for item in listed:
        entry = {k: item[k] for k in FIELDS}
        entry['path'] = f"files/{item['gid']}.csv"
        target = args.out_dir / entry['path']
        if not (target.is_file() and target.stat().st_size > 0):
            if item.get('download_url'):
                with urllib.request.urlopen(item['download_url'], timeout=300) as response:
                    target.write_bytes(response.read())
            else:
                file_id = drive_file_id(item.get('view_url'))
                if not file_id:
                    sys.exit(f"{item['name']} ({item['gid']}): no download_url and no Drive link in view_url")
                fetch_from_drive(file_id, target)
                entry['source'] = f'https://drive.google.com/file/d/{file_id}/view'
            fetched += 1
        elif not item.get('download_url') and drive_file_id(item.get('view_url')):
            entry['source'] = f"https://drive.google.com/file/d/{drive_file_id(item.get('view_url'))}/view"
        manifest.append(entry)

    keep = {args.out_dir / e['path'] for e in manifest}
    removed = 0
    for stale in files_dir.glob('*.csv'):
        if stale not in keep:
            stale.unlink()
            removed += 1
    manifest.sort(key=lambda e: e['created_at'])
    (args.out_dir / MANIFEST_NAME).write_text(json.dumps(manifest, indent=1) + '\n')

    print(f'{len(manifest)} csv files ({fetched} downloaded, {removed} removed) -> {args.out_dir}')
    for entry in manifest:
        print(f"  {entry['created_at'][:10]}  {entry['parent_name']} / {entry['task_name']} / {entry['name']}")


if __name__ == '__main__':
    main()
