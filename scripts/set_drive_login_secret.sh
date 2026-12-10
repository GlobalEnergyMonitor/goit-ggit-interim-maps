#!/bin/bash
# Sign in to Google with Drive read access only, and save that login as the GDRIVE_USER_CREDENTIALS secret the
# daily build uses to read the upload week's folder. Run it yourself in a terminal: it opens a browser.
# The login is built in a temporary folder that is deleted, and is never printed.
set -euo pipefail
umask 077
client="$HOME/.config/gws-gem/client_secret.json"
[ -f "$client" ] || { echo "no $client: gws has no OAuth client file to sign in with"; exit 1; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp "$client" "$tmp/client_secret.json"
export GOOGLE_WORKSPACE_CLI_CONFIG_DIR="$tmp" GOOGLE_WORKSPACE_CLI_KEYRING_BACKEND=file

echo "Sign in with your work account. The consent screen should ask only to see and download Drive files."
gws auth login --scopes https://www.googleapis.com/auth/drive.readonly
gws auth export --unmasked > "$tmp/export"

# refuse to upload a login that can do more than read Drive (Google can add back scopes granted earlier)
python3 - "$tmp/export" "$tmp/login.json" <<'PY'
import json, sys, urllib.parse, urllib.request
text = open(sys.argv[1]).read()
login = json.loads(text[text.index('{'):text.rindex('}') + 1])
keep = {k: login[k] for k in ('client_id', 'client_secret', 'refresh_token')}
body = urllib.parse.urlencode({**keep, 'grant_type': 'refresh_token'}).encode()
with urllib.request.urlopen('https://oauth2.googleapis.com/token', body, timeout=60) as response:
    granted = set(json.load(response)['scope'].split())
allowed = {'https://www.googleapis.com/auth/drive.readonly', 'openid', 'email', 'profile',
           'https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/userinfo.profile'}
if granted - allowed:
    sys.exit('not saved: this login can also use ' + ', '.join(sorted(granted - allowed)))
json.dump({'type': 'authorized_user', **keep}, open(sys.argv[2], 'w'))
PY

gh secret set GDRIVE_USER_CREDENTIALS -R GlobalEnergyMonitor/oil-and-gas-maps < "$tmp/login.json"
gh workflow run build-map-data.yml -R GlobalEnergyMonitor/oil-and-gas-maps
echo "saved, and started a data build: check its Drive step for a warning"
