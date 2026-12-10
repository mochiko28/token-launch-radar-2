#!/usr/bin/env bash
# Build the output, capture the screenshots from it, then rebuild so the dossier carries the new captures.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-$here/../.tmp/out}
input=${2:-$here/../kit/input/snapshot.json}
chrome=${CHROME:-}
if [[ -z "$chrome" && -z "${FIREFOX:-}" ]]; then
  chrome="$(ls -d ~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64 | tail -1)/chrome-headless-shell"
fi
mkdir -p "$out" && find "$out" -mindepth 1 -delete
MAKEFUN_OUTPUT_DIR="$out" node "$here/main.ts" --input "$input"
node "$here/tools/shoot.mjs" "$chrome" "$out" "$here/screenshots"
find "$out/screenshots" -mindepth 1 -delete
MAKEFUN_OUTPUT_DIR="$out" node "$here/main.ts" --input "$input"
