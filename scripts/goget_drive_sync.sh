#!/bin/bash
# Pick up new GOGET bulk-upload files from the upload week's Drive folder, commit and push them, and start
# the data build. Run on a Mac by launchd (scripts/install_goget_drive_sync.sh), in its own clone so it
# never touches a working checkout. Reads Drive with the read-only gws-gem login.
set -euo pipefail

main() {
    cd "$(dirname "$0")/.."
    echo "== $(date)"
    trap 'osascript -e "display notification \"See ~/Library/Logs/goget-drive-sync.log\" with title \"GOGET Drive sync failed\"" || true' ERR
    git pull -q --rebase
    python3 scripts/drive_goget_bulk_uploads.py
    git add data/goget_bulk_drive
    if ! git diff --cached --quiet; then
        git commit -q -m "goget: add new bulk upload files from drive"
    fi
    # also retries a commit an earlier run could not push
    if [ -n "$(git log '@{u}..' --oneline)" ]; then
        git pull -q --rebase
        git push -q
        gh workflow run build-map-data.yml
        echo "pushed new files and started the data build"
    fi
}
main
exit
