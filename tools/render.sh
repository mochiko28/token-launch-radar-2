#!/usr/bin/env bash
# Build, capture, then build the dossier with the new images.
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-$here/out}
input=${2:-/input/snapshot.json}
if [[ ! -f "$input" && $# -lt 2 ]]; then
  input=/work/kit/input/snapshot.json
fi
node "$here/main.ts" --input "$input" --output "$out"
node "$here/tools/shoot.mjs" "${CHROME:-}" "$out" "$here/screenshots" "$input"
node "$here/main.ts" --input "$input" --output "$out"
