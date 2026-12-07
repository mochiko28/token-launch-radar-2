import { createRequire } from 'node:module';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const model = require('./dashboard/model.js');
const tables = JSON.parse(readFileSync(join(root, 'lib', 'tables.json'), 'utf8'));

let input = '/input/snapshot.json';
const args = process.argv.slice(2);
if (args.length) {
  if (args.length !== 2 || args[0] !== '--input' || !args[1]) {
    throw new Error('Usage: node main.ts [--input path]');
  }
  input = args[1];
}

const directories = ['dashboard', 'screenshots'];
function checkDestination(path) {
  const insideAssetTree = directories.some(name => {
    const source = join(root, name);
    return path === source || path.startsWith(source + sep);
  });
  if (path === root || insideAssetTree) {
    throw new Error('Build output must be separate from dashboard and screenshot sources');
  }
}

const destination = resolve(process.env.MAKEFUN_OUTPUT_DIR || '/output');
checkDestination(destination);
mkdirSync(destination, { recursive: true });
const out = realpathSync(destination);
checkDestination(out);
const snapshot = JSON.parse(readFileSync(input, 'utf8'));
model.use(tables);
const radar = model.build(snapshot);
const rows = model.boardRows(radar);

const stage = mkdtempSync(join(out, '.radar-'));
try {
  for (const directory of directories) {
    const source = join(root, directory);
    const target = join(stage, directory);
    mkdirSync(target);
    for (const entry of readdirSync(source).sort()) {
      cpSync(join(source, entry), join(target, entry), { recursive: true });
    }
  }
  writeFileSync(join(stage, 'board.json'), JSON.stringify({ rows }) + '\n');
  // Classic script data works when index.html is opened directly from disk.
  const data = { snapshot, tables, rows, digest: model.digest(rows), version: radar.model.version };
  writeFileSync(join(stage, 'data.js'), 'globalThis.radarData = ' + JSON.stringify(data) + ';\n');
  writeFileSync(join(stage, 'dossier.json'), buildDossier(stage, { text_max_bytes: 65536 }));

  for (const directory of directories) {
    rmSync(join(out, directory), { recursive: true, force: true });
  }
  for (const file of [...directories, 'board.json', 'data.js', 'dossier.json']) {
    renameSync(join(stage, file), join(out, file));
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
