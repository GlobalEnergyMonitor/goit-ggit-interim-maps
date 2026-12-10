#!/bin/bash
# Set up (or update) the launchd job that runs scripts/goget_drive_sync.sh every 3 hours on this Mac.
# Remove it with: launchctl bootout gui/$(id -u)/com.gem.goget-drive-sync
#   and delete ~/Library/LaunchAgents/com.gem.goget-drive-sync.plist
set -euo pipefail
label=com.gem.goget-drive-sync
clone="$HOME/.local/share/goget-drive-sync"
plist="$HOME/Library/LaunchAgents/$label.plist"
source_repo="$(cd "$(dirname "$0")/.." && pwd)"

[ -d "$clone/.git" ] || git clone -q "$(git -C "$source_repo" remote get-url origin)" "$clone"
git -C "$clone" pull -q --rebase
# commit as the same author as the checkout this is installed from
git -C "$clone" config user.name "$(git -C "$source_repo" config user.name)"
git -C "$clone" config user.email "$(git -C "$source_repo" config user.email)"

cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$clone/scripts/goget_drive_sync.sh</string></array>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$(dirname "$(command -v python3)"):$(dirname "$(command -v gws)"):$(dirname "$(command -v gh)"):/usr/bin:/bin</string>
  </dict>
  <key>StartInterval</key><integer>10800</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/goget-drive-sync.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/goget-drive-sync.log</string>
</dict></plist>
EOF
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "installed $label; log: ~/Library/Logs/goget-drive-sync.log"
