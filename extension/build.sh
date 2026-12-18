#!/usr/bin/env bash
# Builds both distributable zips into frontend/public/:
#   liveit-browser-extension.zip  Chrome/Edge (MV3 service worker)
#   liveit-firefox.zip            Firefox (MV3 background scripts)
#
# The manifests inside those zips are generated from extension/manifest.json
# with the local-development origins removed. Installed users never need
# localhost/127.0.0.1, and shipping them makes the store permission list show
# four extra hosts — which looks invasive to reviewers and users. Load the
# source tree unpacked (Load unpacked / Load Temporary Add-on) when developing
# against a local backend; those dev origins stay in the source manifest.
set -euo pipefail
cd "$(dirname "$0")"
OUT="$PWD/../frontend/public"
EXCLUDES=(-x '*.DS_Store' -x 'build.sh' -x 'STORE_LISTING.md' -x 'tests/*' -x 'README.md')

# The AMO source archive contains only extension/; create the output directory
# so `bash extension/build.sh` works there too.
mkdir -p "$OUT"
rm -f "$OUT/liveit-browser-extension.zip" "$OUT/liveit-firefox.zip" "$OUT/liveit-chrome-extension.zip"

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cp -r . "$TMP/ext"
# Fixed timestamps keep the zips byte-identical when the sources have not
# changed: a fresh mtime on every build made the tracked .zip files show as
# modified in git, so every local deploy was stamped "<sha>-dirty".
find "$TMP/ext" -exec touch -t 202001010000 {} +

# Store build: only the hosted Liveit frontend/backend origin. Keep the
# optional wildcards — a self-hosted backend is requested at runtime from the
# options page, after an explicit user action.
python3 - "$TMP/ext/manifest.json" <<'EOF'
import json, sys

path = sys.argv[1]
with open(path) as f:
    manifest = json.load(f)

DEV_PREFIXES = ("http://localhost:", "http://127.0.0.1:")


def release_origins(origins):
    kept = []
    for origin in origins:
        if origin.startswith(DEV_PREFIXES):
            continue
        if origin == "https://*.fastapicloud.dev/*":
            origin = "https://liveit.fastapicloud.dev/*"
        if origin == "https://*.liveit.site/*":
            origin = "https://liveit.site/*"
        if origin not in kept:
            kept.append(origin)
    return kept


manifest["host_permissions"] = release_origins(
    manifest.get("host_permissions", [])
)
for script in manifest.get("content_scripts", []):
    if "matches" in script:
        script["matches"] = release_origins(script["matches"])

with open(path, "w") as f:
    json.dump(manifest, f, indent=2)
    f.write("\n")
EOF

# Keep the pre-Firefox manifest so the Chrome package can be generated from the
# same clean base without the Gecko-only keys.
cp "$TMP/ext/manifest.json" "$TMP/manifest.release.json"

# Firefox needs background.scripts instead of a service worker. Keep the
# browser_specific_settings block (id + data-collection declaration).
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

(cd "$TMP/ext" && find . -exec touch -t 202001010000 {} + \
  && zip -q -X -r "$OUT/liveit-firefox.zip" . "${EXCLUDES[@]}")

# Chrome/Edge package: service worker, and no Firefox-only manifest keys.
cp "$TMP/manifest.release.json" "$TMP/ext/manifest.json"
touch -t 202001010000 "$TMP/ext/manifest.json"
python3 - "$TMP/ext/manifest.json" <<'EOF'
import json, sys

path = sys.argv[1]
with open(path) as f:
    manifest = json.load(f)
manifest.pop("browser_specific_settings", None)
with open(path, "w") as f:
    json.dump(manifest, f, indent=2)
    f.write("\n")
EOF

(cd "$TMP/ext" && find . -exec touch -t 202001010000 {} + \
  && zip -q -X -r "$OUT/liveit-browser-extension.zip" . "${EXCLUDES[@]}")
cp "$OUT/liveit-browser-extension.zip" "$OUT/liveit-chrome-extension.zip"

# Never let a development origin slip into a published package.
for zip in \
  "$OUT/liveit-browser-extension.zip" \
  "$OUT/liveit-firefox.zip" \
  "$OUT/liveit-chrome-extension.zip"; do
  if unzip -p "$zip" manifest.json | grep -qE 'localhost|127\.0\.0\.1'; then
    echo "error: $zip still declares a development origin" >&2
    exit 1
  fi
done

echo "built: $OUT/liveit-browser-extension.zip $OUT/liveit-firefox.zip $OUT/liveit-chrome-extension.zip"
