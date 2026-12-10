#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
input="${1:-/input/snapshot.json}"
if [[ $# -eq 0 && ! -f "$input" ]]; then input=/work/kit/input/snapshot.json; fi
mkdir -p /work/.tmp
scratch="$(mktemp -d /work/.tmp/rw6-verify.XXXXXX)"
trap 'rm -rf -- "$scratch"' EXIT

MAKEFUN_OUTPUT_DIR="$scratch/first" node main.ts --input "$input"
MAKEFUN_OUTPUT_DIR="$scratch/second" node main.ts --input "$input"
diff -r -- "$scratch/first" "$scratch/second"
node --input-type=module - "$scratch/first" "$input" <<'JS'
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import model from './dashboard/model.js';
import accounting from './dashboard/accounting.js';
import value from './dashboard/1-value.js';
import { buildDossier, PLAIN_NAME, TEXT_FILE } from './vendor/makefun-board.ts';

const [, , output, input] = process.argv;
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const snapshot = json(input);
const boardPath = join(output, 'board.json');
const { rows } = json(boardPath);
const protocols = new Map(snapshot.protocols.map(protocol => [protocol.slug, protocol]));
const seen = new Set();
assert(lstatSync(boardPath).size <= 8 * 1024 * 1024, 'Board byte cap');
assert(rows.length >= 100 && rows.length <= 4000, 'Board row count');
for (const [index, row] of rows.entries()) {
  assert(/^[^\s]{1,128}$/u.test(row.slug) && protocols.has(row.slug) && !seen.has(row.slug), 'Invalid slug: ' + row.slug);
  seen.add(row.slug);
  assert.equal(row.name, protocols.get(row.slug).name);
  assert(row.name.trim(), 'Empty name');
  assert.equal(row.rank, index + 1, 'Rank sequence');
  const value = row.implied_value_usd;
  assert(Number.isInteger(value) && value > 0 && value <= 100_000_000_000_000, 'Invalid value: ' + row.slug);
  assert(index === 0 || value <= rows[index - 1].implied_value_usd, 'Monotone values');
  assert(Array.isArray(row.farm_steps) && row.farm_steps.length >= 3 && row.farm_steps.length <= 12, 'Step count: ' + row.slug);
  assert(row.farm_steps.every(step => typeof step === 'string' && step.trim().length >= 20 &&
    step.trim().length <= 600), 'Step length: ' + row.slug);
  const quote = row.farm_steps[1].match(/Quote entry, upkeep and exit (below|at most) \$([\d,.]+)([KMB]?)/);
  if (row.farm.verdict !== 'skip') {
    assert(quote, 'Preflight quote: ' + row.slug);
    const limit = +quote[2].replaceAll(',', '') * ({ K: 1e3, M: 1e6, B: 1e9 }[quote[3]] || 1);
    assert(limit >= row.farm.round_trip_usd, 'Preflight quote below trip estimate: ' + row.slug);
  }
}
assert(rows[0].implied_value_usd > rows.at(-1).implied_value_usd, 'Board must rank by different values');
assert(snapshot.watchlist.every(slug => seen.has(slug)), 'Watchlist coverage');
await import(pathToFileURL(join(output, 'data.js')));
const page = globalThis.radarData;
assert.deepEqual(page.snapshot, snapshot, 'Page snapshot parity');
assert.deepEqual(page.board.rows, rows, 'Shipped board parity');
assert.equal(page.digest, model.digest(rows), 'Shipped board digest');
model.use(page.tables);
const radar = model.build(snapshot);
assert.deepEqual(rows, model.boardRows(radar), 'Board model parity');
const { segments, aside } = accounting.account(page.snapshot, radar);
const [[, watch], [, outside], [, fit], [, otherTrading], [, noCap]] = segments;
assert.equal(segments.reduce((sum, [, n]) => sum + n, 0), snapshot.protocols.length, 'Snapshot accounting');
assert.equal(watch, snapshot.watchlist.length, 'Accounting watchlist count');
assert.equal(watch + outside, rows.length, 'Accounting ranked count');
assert.equal(fit, radar.live.reduce((sum, token) => sum + token.members, 0), 'Calibration protocol count');
assert.deepEqual([snapshot.protocols.length, watch, watch + outside, fit + otherTrading, noCap + aside.length],
  [758, 40, 191, 128, 439], 'Sealed snapshot partitions');
assert.equal(fit + otherTrading, snapshot.protocols.filter(p => p.mcap_usd > 0).length, 'All trading records');
assert.equal(noCap, snapshot.protocols.filter(p => accounting.hasToken(p) && !(p.mcap_usd > 0)).length, 'Token records without cap');
const { boardProduct, tokenWords } = value;
const words = tokenWords(snapshot), reasons = new Map(aside.map(({ p, kind }) => [p.slug, kind]));
assert.equal(reasons.get('kava-mint'), 'likely sibling of Kava Lend');
assert.equal(reasons.get('aera-v2'), 'versioned pool');
assert.match(boardProduct(protocols.get('mezo-earn'), words), /^likely sibling of /);
assert(seen.has('mezo-earn') && !reasons.has('mezo-earn'), 'Watchlist sibling stays ranked');
assert(rows.every(({ slug, on_watchlist }) => on_watchlist || !boardProduct(protocols.get(slug), words)), 'Ranked rows clear product screening');
const sample = (name, fields = {}) => ({ name, category: 'Lending', ...fields });
const sampleWords = tokenWords({ protocols: [sample('Acme Lending', { symbol: 'ACME' }), sample('XY Lending', { symbol: 'XY' })] });
assert.equal(boardProduct(sample('ACME-earn'), sampleWords), 'likely sibling of Acme Lending');
assert.equal(boardProduct(sample('Acme v3.1'), sampleWords), 'versioned pool');
assert.equal(boardProduct(sample('Pool 2.0'), sampleWords), 'versioned pool');
assert.equal(boardProduct(sample('Acme Trading', { mcap_usd: 1 }), sampleWords), null, 'Sibling rule applies to pre-token only');
assert.equal(boardProduct(sample('XY Earn'), sampleWords), null, 'Short first words are ignored');
assert.equal(boardProduct(sample('Acmeous Earn'), sampleWords), null, 'Prefix alone does not establish a sibling');
const { ablation, bands, pooling, scores } = page.evidence;
for (const term of ablation.slice(1)) {
  assert(term.values.every(Number.isFinite), 'Finite miss factors');
  assert.equal(term.wins, term.change.filter(delta => delta < 0).length, term.name);
  assert.equal(term.kept, term.wins >= 2, term.name);
}
assert.equal(ablation.length, 6, 'Value-only ablation');
assert.equal(ablation.find(term => term.name.startsWith('PLACEBO')).kept, false, 'Placebo verdict');
assert.equal(pooling.kept, ablation.at(-1).kept, 'Pooling verdict');
assert.equal(pooling.adopt, ablation.at(-1).wins === 3, 'Pooling adoption rule');
assert.equal(scores.length, 3, 'Odds splits');
for (const score of scores) {
  assert(score.n > 0 && Number.isFinite(score.auc) && Number.isFinite(score.brier), 'Odds metrics');
  assert.equal(score.win, score.auc > score.flatAuc && score.brier < score.flatBrier, 'Odds baseline comparison');
}
assert.deepEqual(bands.map(band => band.level), [.5, .8], 'Band levels');
for (const band of bands) {
  assert(band.counts.every(({ inside, n }) => n > 0 && inside >= 0 && inside <= n), 'Coverage counts');
  assert.equal(band.counts[0].n, radar.live.length, 'LOO coverage sample');
  assert.equal(band.counts[2].n, radar.live.length, 'Family coverage sample');
}

const dashboard = join(output, 'dashboard');
const pageView = { addEventListener() {} };
const context = createContext({
  radarData: page, URLSearchParams, location: { hash: '#tab=model' },
  document: { querySelector: () => pageView, documentElement: { dataset: {} } },
  window: { addEventListener() {} }
});
for (const name of ['1-value.js', '2-farm.js', 'model.js', 'accounting.js', 'app.js']) {
  runInContext(readFileSync(join(dashboard, name), 'utf8'), context, { filename: name });
}
const evidenceChecks = page.evidence.heldOut.reduce((n, fold) => n + fold.expected.length, 0);
assert(evidenceChecks >= 15 && pageView.innerHTML.includes(
  `recomputed in this page = build: match (${evidenceChecks}/${evidenceChecks})`), 'Live model evidence');
assert.match(pageView.innerHTML, /In-browser self-checks · 11\/11/, 'Page self-checks');
console.log('Live model evidence matches', evidenceChecks + '/' + evidenceChecks, 'build values.');

context.location.hash = '#tab=board';
runInContext('render()', context);
assert.match(pageView.innerHTML, /✓ 758\/758 counted<\/b> · 191 pre-token ranked · 128 trading kept separate · 439 excluded/);
const [auc, , , medianMiss, , inBand, , scoreSample, capSample] = page.evidence.heldOut[0].expected;
assert(pageView.innerHTML.includes(
  `Held out one at a time · ${auc.toFixed(3)} AUC on ${scoreSample} records · ${medianMiss.toFixed(2)}× median cap miss · ${capSample - inBand} of ${capSample} caps outside the 50% band`
), 'Cover shows leave-one-out metrics and sample counts');
const featured = pageView.innerHTML.match(/Top farm · <a href="([^"]+)"/)?.[1];
const firstFarm = pageView.innerHTML.match(/<section class=farms>.*?<a href="([^"]+)"/s)?.[1];
assert(featured && featured === firstFarm, 'Top farm matches first farm in net order');

context.location.hash = '#verdict=farm';
runInContext('render()', context);
const farmCount = runInContext(`rows.filter(row => planFor(row).verdict === 'farm').length`, context);
assert(pageView.innerHTML.includes(`<strong>${farmCount} FARM</strong>`), 'FARM KPI counts page verdicts');
assert.equal((pageView.innerHTML.match(/<tr data-row>/g) || []).length, farmCount, 'FARM filter counts page verdicts');
assert(runInContext(`rows.every(row => !details[row.p.slug].caution || planFor(row).verdict !== 'farm')`, context),
  'Cautioned plans never receive a FARM recommendation');
const cacheInputs = runInContext(`(() => {
  const row = rows.find(r => r.p.chains.length > 1 && !details[r.p.slug].caution);
  const base = planFor(row, 10000, .1);
  return [
    planFor(row, 25000, .1).stake === 25000,
    planFor(row, 10000, .05).drop === base.drop / 2,
    (settings.hour += 10, planFor(row, 10000, .1).hour === base.hour + 10),
    (state.chain = row.p.chains.find(chain => chain !== base.chain), planFor(row, 10000, .1).chain === state.chain)
  ];
})()`, context);
assert(cacheInputs.every(Boolean), 'Plan cache distinguishes deposit, time, chain and share');

function rangeInput(form, name) {
  const tag = form.match(new RegExp(`<input name=${name} type=range [^>]+>`))?.[0];
  assert(tag, 'Missing ' + name + ' slider');
  const number = key => Number(tag.match(new RegExp(` ${key}=([.\\d]+)`))?.[1]);
  const min = number('min'), step = number('step');
  let value;
  return {
    max: number('max'), previousElementSibling: {},
    get value() { return value; },
    set value(input) {
      // Mirror range input clamping and step snapping for programmatic assignments.
      const lastStep = Math.floor((Number(this.max) - min) / step + 1e-9);
      const offset = Math.min(lastStep, Math.max(0, Math.round((input - min) / step)));
      value = String(Number((min + offset * step).toPrecision(15)));
    }
  };
}

let whatIf;
pageView.querySelector = selector => {
  assert.equal(selector, '.what-if');
  const form = pageView.innerHTML.match(/<form class=what-if>[\s\S]*?<\/form>/)?.[0];
  assert(form, 'Missing what-if form');
  whatIf = { elements: [rangeInput(form, 'deposit'), rangeInput(form, 'share'), {}] };
  return whatIf;
};
const plain = html => html.replace(/<[^>]+>/g, '').trim();
for (const [i, { slug, implied_value_usd }] of rows.entries()) {
  context.location.hash = '#' + new URLSearchParams({ selected: slug });
  runInContext('render()', context);
  const { v } = radar.rows[i], { base, raw_fitted: fitted } = v;
  const growth = fitted / base, scored = fitted * v.time_factor, adjusted = scored * v.haircut;
  const implied = Math.max(1, Math.round(base * growth * v.time_factor * v.haircut));
  assert.equal(implied, implied_value_usd, slug + ': value trace reconciles to the board');
  const waterfall = pageView.innerHTML.match(/How the value is built<\/h2>\s*<table class=waterfall>.*?<tbody>(.*?)<\/tbody>/s)?.[1];
  assert(waterfall, 'Missing value trace for ' + slug);
  const steps = [...waterfall.matchAll(/<tr><td>[^<]+<td>([^<]+)<td>([^<]+)/g)];
  assert.deepEqual(steps.map(([, input]) => input),
    [model.usd(radar.rows[i].p.tvl_usd), ...[growth, v.time_factor, v.haircut].map(n => '×' + n.toFixed(4)), 'Round ≥ $1'],
    slug + ': visible inputs');
  assert.deepEqual(steps.map(([, , amount]) => amount),
    [base, fitted, scored, adjusted, implied].map(n => '$' + Math.round(n).toLocaleString('en-US')), slug + ': visible values');
  const peers = pageView.innerHTML.match(/Nearest trading peers<\/h2>\s*<table>.*?<tbody>(.*?)<\/tbody>/s)?.[1];
  const ratios = [...(peers ?? '').matchAll(/<td>×([^<]+)<td>×([^<]+)/g)];
  assert(ratios.length === 3 && ratios.every(([, cap, miss]) => Number.isFinite(+cap) && Number.isFinite(+miss)),
    slug + ': three priced peers with finite ratios');
  const [deposit, share, result] = whatIf.elements;
  const flow = pageView.innerHTML.match(/<ol class=flow>(.*?)<\/ol>/s)?.[1];
  assert(flow, 'Missing farm decision for ' + slug);
  const entries = [...flow.matchAll(/<li[^>]*><span>(.*?)<\/span><b>(.*?)<\/b><\/li>/gs)];
  const [, dropLabel, drop] = entries[2];
  const cost = entries[3][2];
  const net = plain(entries[4][2].replace(/<span[^>]*>.*?<\/span> /, ''));
  const threshold = entries[5][2];
  const band = dropLabel.match(/<small>(.*?)<\/small>/)?.[1];
  const sizing = pageView.innerHTML.match(/<small class=sizing>(.*?)<\/small>/)?.[1];
  assert(sizing?.includes(`${deposit.previousElementSibling.textContent}</b>`) &&
    sizing.endsWith(`Break-even ${threshold}`), slug + ': deposit sizing matches the farm decision');
  assert.equal(dropLabel.split('<small>')[0],
    `${share.previousElementSibling.textContent} depositor share · ${deposit.previousElementSibling.textContent} capital`,
    slug + ': slider input defaults');
  assert.deepEqual([...result.innerHTML.matchAll(/<small>(.*?)<\/small>/g)].map(([, value]) => plain(value)),
    [band, `${cost} all-in · ${net} net if rewarded`, `Break-even · ${threshold}`], slug + ': slider default results');
  assert.equal(plain(result.innerHTML.split('<small>')[0]), drop, slug + ': slider default drop');
}
console.log('Value trace and deposit sizing match the board and detail figures for', rows.length + '/' + rows.length, 'rows.');
console.log('Slider defaults match the farm decision for', rows.length + '/' + rows.length, 'rows.');

const assets = [];
function walk(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    assert(PLAIN_NAME.test(entry.name), 'Invalid dashboard path: ' + entry.name);
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else {
      assert(entry.isFile(), 'Nonregular dashboard file: ' + path);
      assets.push(path);
    }
  }
}
walk(dashboard);
assert(assets.includes(join(dashboard, 'index.html')), 'Missing dashboard index');
for (const ext of ['.css', '.js']) assert(assets.some(path => path.endsWith(ext)), 'Missing ' + ext);
assert(assets.length <= 400, 'Dashboard file count');
const url = /https?:\/\//i;
const specifier = /\b(?:from\s*|import\s*\(?\s*|require\s*\(\s*)["'`]https?:\/\//i;
let sourceBytes = 0;
let dashboardBytes = 0;
for (const path of assets) {
  const bytes = lstatSync(path).size;
  dashboardBytes += bytes;
  if (!TEXT_FILE.test(path)) continue;
  sourceBytes += bytes;
  const text = readFileSync(path, 'utf8');
  if (path.endsWith('.css')) assert(!url.test(text), 'External CSS URL: ' + path);
  if (/\.(?:m?js|html)$/i.test(path)) assert(!specifier.test(text), 'External import: ' + path);
  if (/\.(html|svg)$/i.test(path)) {
    for (const tag of text.matchAll(/<[A-Za-z][\w:-]*(?:\s+(?:"[^"]*"|'[^']*'|[^<>"'])*)?\s*\/?>/g)) {
      assert(!url.test(tag[0]), 'External HTML attribute: ' + path);
    }
    for (const style of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
      assert(!url.test(style[1]), 'External inline CSS: ' + path);
    }
  }
}
assert(dashboardBytes <= 4 * 1024 * 1024, 'Dashboard byte cap');
assert(sourceBytes < 65_000, 'Dashboard source byte budget');

function dimensions(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    assert.equal(bytes.toString('ascii', 12, 16), 'IHDR', 'PNG header');
    assert(bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex')), 'PNG end');
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
  assert(bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9, 'JPEG framing');
  for (let offset = 2; offset + 8 < bytes.length;) {
    assert.equal(bytes[offset++], 0xff, 'JPEG marker');
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    const length = bytes.readUInt16BE(offset);
    assert(length >= 2 && offset + length < bytes.length, 'JPEG segment');
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame) return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
    offset += length;
  }
  throw new Error('Missing JPEG frame');
}

const screenshots = join(output, 'screenshots');
const pictures = readdirSync(screenshots).filter(name => !name.startsWith('.')).sort();
assert.deepEqual(pictures, ['1-board.jpg', '2-detail.jpg', '3-filtered.jpg'], 'Screenshot names and count');
for (const picture of pictures) {
  const path = join(screenshots, picture);
  assert(lstatSync(path).isFile() && PLAIN_NAME.test(picture) && /\.(jpe?g|png)$/i.test(picture), 'Screenshot file');
  const bytes = readFileSync(path);
  const [width, height] = dimensions(bytes);
  assert.equal(width, picture === '1-board.jpg' ? 1440 : 1152, 'Capture width');
  assert.equal(height, 1440, 'Capture height');
  assert(bytes.length >= 300_000 && bytes.length <= 350_000, 'Screenshot size: ' + picture);
  console.log(picture, width + '×' + height, bytes.length, 'B');
}

const dossier = readFileSync(join(output, 'dossier.json'));
assert(dossier.equals(Buffer.from(buildDossier(output, { text_max_bytes: 65536 }))), 'Canonical dossier mismatch');
assert(dossier.length <= 1.5 * 1024 * 1024, 'Dossier byte cap');
assert(!/^\[Cut at \d+ bytes:/m.test(JSON.parse(dossier).text), 'Dossier text was cut');
const constants = readFileSync(join(dashboard, '0-fit-constants.md'), 'utf8');
for (const n of [radar.fit.base, radar.fit.slope, radar.fit.band_low, radar.fit.band_high, ...radar.fit.odds.w]) {
  assert(constants.includes(String(n)), 'Fitted value missing from the constants sheet: ' + n);
}
console.log('Verified byte-identical builds,', rows.length, 'model rows,', snapshot.watchlist.length + '/' + snapshot.watchlist.length,
  'watchlist coverage,', sourceBytes, 'source bytes and', dossier.length, 'dossier bytes.');
JS
