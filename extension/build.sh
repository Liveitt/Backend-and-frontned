#!/usr/bin/env bash
# Builds both distributable zips into frontend/public/:
#   liveit-browser-extension.zip  Chrome/Edge (MV3 service worker)
#   liveit-firefox.zip            Firefox (MV3 background scripts)
set -euo pipefail
cd "$(dirname "$0")"
OUT="$PWD/../frontend/public"
EXCLUDES=(-x '*.DS_Store' -x 'build.sh' -x 'STORE_LISTING.md')

rm -f "$OUT/liveit-browser-extension.zip" "$OUT/liveit-firefox.zip"
zip -qr "$OUT/liveit-browser-extension.zip" . "${EXCLUDES[@]}"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cp -r . "$TMP/ext"
python3 - "$TMP/ext/manifest.json" <<'EOF'
import json, sys
path = sys.argv[1]
with open(path) as f:
    manifest = json.load(f)
background = manifest.get("background", {})
background.pop("service_worker", None)
background["scripts"] = ["background.js"]
manifest["background"] = background
with open(path, "w") as f:
    json.dump(manifest, f, indent=2)
    f.write("\n")
EOF
(cd "$TMP/ext" && zip -qr "$OUT/liveit-firefox.zip" . "${EXCLUDES[@]}")
echo "built: $OUT/liveit-browser-extension.zip $OUT/liveit-firefox.zip"
