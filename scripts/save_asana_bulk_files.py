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
       {"gid", "name", "created_at", "download_url",
        "task_gid", "task_name", "parent_gid", "parent_name"}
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

sys.path.insert(0, str(Path(__file__).resolve().parent))
from goget_bulk_overlay import DEFAULT_CACHE_DIR, MANIFEST_NAME  # noqa: E402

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
    files_dir = args.out_dir / 'files'
    files_dir.mkdir(parents=True, exist_ok=True)

    manifest, fetched = [], 0
    for item in listed:
        entry = {k: item[k] for k in FIELDS}
        entry['path'] = f"files/{item['gid']}.csv"
        target = args.out_dir / entry['path']
        if not (target.is_file() and target.stat().st_size > 0):
            with urllib.request.urlopen(item['download_url'], timeout=300) as response:
                target.write_bytes(response.read())
            fetched += 1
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
