#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
input="${1:-/input/snapshot.json}"
if [[ $# -eq 0 && ! -f "$input" ]]; then input=/work/kit/input/snapshot.json; fi
build="${MAKEFUN_OUTPUT_DIR:-/work/.tmp/out-rw88}"
mkdir -p /work/.tmp
captures=$(mktemp --directory /work/.tmp/radar-captures.XXXXXX)
trap 'rm -rf -- "$captures"' EXIT

MAKEFUN_OUTPUT_DIR="$build" node main.ts --input "$input"
node tools/shoot.mjs "$build" "$captures"
for image in "$captures"/*.jpg; do cp -- "$image" screenshots/; done
MAKEFUN_OUTPUT_DIR="$build" node main.ts --input "$input"

node --input-type=module - "$build" <<'JS'
import { readFileSync, statSync } from 'node:fs';
import { join as pathJoin } from 'node:path';
const root = process.argv[2];
const file = pathJoin(root, 'dossier.json');
const { images, text } = JSON.parse(readFileSync(file, 'utf8'));
for (const { name } of images) console.log(name, statSync(pathJoin(root, 'screenshots', name)).size, 'B');
const cut = text.match(/\[Cut at \d+ bytes: (\d+) files? and (\d+) bytes left out\.\]/);
console.log('dossier.json', statSync(file).size, 'B');
console.log('Dossier text', Buffer.byteLength(text), 'B;', cut?.[1] || 0, 'files and', cut?.[2] || 0, 'B cut');
JS
