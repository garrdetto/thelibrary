#!/usr/bin/env bash
# Copy a built Quarry Works into the site: page scripts, the engine (quarry.js / quarry.wasm) and the full data
# set, split byte-exact into parts under the host's 25 MiB per-file cap (web/boot.js stitches them back).
#   usage: modules-src/quarry/tools/publish.sh <built web dir with quarry.js, quarry.wasm and data/>
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
site="$(cd "$here/../.." && pwd)/public/modules/quarry"
built="${1:?built web directory}"
rm -rf "$site"
mkdir -p "$site"
cp "$here"/web/index.html "$here"/web/boot.js "$here"/web/ui.js "$here"/web/net.js "$here"/web/loading.js "$here"/web/icons.js "$here"/web/ops.js "$site"/
cp -r "$here"/web/fonts "$site"/fonts
cp -r "$here"/web/img "$site"/img
cp "$built"/quarry.js "$built"/quarry.wasm "$site"/
python3 "$here/tools/split_assets.py" "$built/data" "$site/data" --max-mib 20
echo "published to $site"
