import { createRequire } from 'node:module';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const model = require('./dashboard/model.js');
const pooling = require('./dashboard/pooling.js');
const accounting = require('./dashboard/accounting.js');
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
const evidence = { ...evaluate(radar, snapshot), ...boardEvidence(radar) };
evidence.report = modelReport(evidence, radar);
evidence.plots = chartEvidence(radar, evidence.capTicks);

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
  const boardJson = JSON.stringify({ rows });
  writeFileSync(join(stage, 'board.json'), boardJson + '\n');
  // Classic script data works when index.html is opened directly from disk.
  const data = { snapshot, tables, evidence, filters: boardFilters(), csvHeader: csvColumns(), digest: model.digest(rows),
    version: radar.model.version };
  writeFileSync(join(stage, 'data.js'), 'globalThis.radarData = ' + JSON.stringify(data) + ';\n' +
    'globalThis.radarData.board = ' + boardJson + ';\n');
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

function csvColumns() {
  return [
    'rank', 'rank_band_low', 'rank_band_high', 'protocol', 'slug', 'on_watchlist', 'category', 'chains', 'family',
    'tvl_usd', 'tvl_change_7d_pct', 'tracked_days', 'implied_value_usd', 'value_band_low_usd', 'value_band_high_usd',
    'token_record_score', 'drop_apr_fraction', 'verdict', 'capital_usd', 'net_if_rewarded_usd', 'net_apr_fraction',
    'drop_if_launched_usd', 'all_in_cost_usd', 'mechanism', 'risk', 'round_trip_usd'
  ].join(',');
}

function boardFilters() {
  return {
    scope: [['all', 'All'], ['watch', 'Watchlist'], ['outside', 'Outside watchlist'],
      ['below', `Below ${model.usd(snapshot.floor_usd).replace('.0M', 'M')}`], ['top', 'Top 20']],
    verdict: [['any', 'Any'], ['farm', 'Farm'], ['marginal', 'Marginal'], ['skip', 'Skip'],
      ['profitable', 'Farm + net > 0']],
    deposit: [['0', 'Auto · target cover'], ['1000', '$1K'], ['10000', '$10K'],
      ['25000', '$25K'], ['100000', '$100K']],
    budget: [['10000', '$10K'], ['25000', '$25K'], ['50000', '$50K'], ['100000', '$100K']]
  };
}

function chartEvidence({ rows, live }, capTicks) {
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact' });
  const days = new Intl.NumberFormat('en-US');
  const percent = value => (value * 100).toFixed(1) + '%';
  const scale = (v, ticks) => Math.min(1, Math.max(0, Math.log(v / ticks[0]) / Math.log(ticks.at(-1) / ticks[0])));
  function plot(right, bottom, xTicks, yTicks, axisX, axisY, formatX, formatY) {
    const x = value => 60 + scale(value, xTicks) * (right - 60);
    const y = value => bottom - scale(value, yTicks) * (bottom - 14);
    const axes = { right, bottom, axisX, axisY,
      xTicks: xTicks.map(value => [x(value), formatX(value)]),
      yTicks: yTicks.map(value => [y(value), formatY(value)]) };
    const dot = (name, days, value, r, watch) => ({ name, cx: x(days), cy: y(value), r, watch,
      tooltip: `${name} · ${formatX(days)} · ${formatY(value)}` });
    return { axes, dot };
  }
  const radar = plot(446, 302, [1, 10, 100, 1000, 10000], [.001, .003, .01, .03, .1, .3, 1],
    'Days tracked (imputed if missing)', 'Drop APR if launched', days.format, percent);
  function labelOptions({ cx, cy, name }) {
    const w = name.length * 7 + 4, h = 15;
    return [[15, -16], [-15, -16], [15, 6], [-15, 6], [25, -30], [-25, 20]].map(([dx, dy]) => {
      const x = cx + dx - (dx < 0 ? w : 0), y = cy + dy;
      return { x, y, w, h, end: dx < 0 ? x + w : x };
    }).filter(({ x, y }) => x >= 60 && x + w <= radar.axes.right && y >= 12 && y + h <= radar.axes.bottom);
  }
  const calibration = plot(590, 137, capTicks, capTicks, 'Actual market cap', 'LOO prediction', dollars.format, dollars.format);
  return {
    radar: { ...radar.axes, dots: Object.fromEntries(rows.map(({ p, v, watch }) => {
      const dot = radar.dot(p.name, v.age_used || 1, v.apr, 2 + 6 * Math.sqrt(v.implied / rows[0].v.implied), watch);
      return [p.slug, { ...dot, labels: labelOptions(dot) }];
    })) },
    calibration: { ...calibration.axes, dots: live.map(t => calibration.dot(t.p.name, t.actual, t.loo, 3, false)) }
  };
}

function boardEvidence(radar) {
  const { rows, audit, live, model: config, families, fit } = radar;
  const farms = rows.filter(row => row.plan.verdict === 'farm');
  const median = key => farms.length ? quantile(farms.map(row => row.plan[key]), .5) : null;
  const scoreInputs = ['Intercept', 'ln(spot TVL / reference TVL)', 'ln(1 + days tracked / 365)', 'ln(7d drift)',
    ...families.slice(0, -1).map(([, label]) => label)];
  const details = Object.fromEntries(rows.map(({ p, v }) => {
    const features = [1, Math.log(p.tvl_usd / config.ref_tvl), Math.log(1 + v.age_used / 365), Math.log(v.drift),
      ...families.slice(0, -1).map(([key]) => Number(v.family === key))];
    const contributions = fit.odds.w.map((weight, i) => [scoreInputs[i], weight * features[i]]).slice(1);
    const drivers = contributions.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3)
      .map(([label, n]) => `${label} ${n > 0 ? '+' : ''}${n.toFixed(3)}`);
    const peers = [...live].sort((a, b) => (a.family !== v.family) - (b.family !== v.family) ||
      Math.abs(Math.log(a.tvl / p.tvl_usd)) - Math.abs(Math.log(b.tvl / p.tvl_usd))).slice(0, 4);
    return [p.slug, { drivers, peerCaps: peers.map(t => t.actual), peerRows: peers.map(t =>
      [t.p.name, model.usd(t.tvl), model.usd(t.actual), '×' + (t.actual / t.tvl).toPrecision(2)]) }];
  }));
  const auditFlags = audit.map(({ r: { p, v }, exclusion, p95, ratio }) => ({
    token: accounting.hasToken(p), excluded: Boolean(exclusion),
    clipped: p.change_7d != null && p.change_7d !== v.growth, outlier: p95 != null && ratio > p95
  }));
  const growth = value => value == null ? '—' : value.toFixed(1) + '%';
  const multiple = value => value == null ? '—' : '×' + value.toFixed(2);
  const auditRows = audit.map(({ r: { p, v, rank, rlo, rhi }, exclusion, review, ratio, p95 }, i) => {
    const { clipped, outlier } = auditFlags[i];
    const flags = [v.growth_imputed && 'Growth imputed', clipped && 'Growth clipped', outlier && 'Above peer p95', review];
    return [rank, p.slug, auditFlags[i].token ? 'Token recorded' : 'Records no token', `${growth(p.change_7d)} → ${growth(v.growth)}`,
      `${multiple(ratio)} / ${multiple(p95)}`, `${rlo}–${rhi}`, [...flags, exclusion && `Board rule: ${exclusion}`].filter(Boolean).join(' · ') || '—'];
  });
  const labels = Object.fromEntries(families);
  const tradingRows = live.map(({ p, family, tvl, members, actual, fit, loo }) =>
    [p.name, labels[family], model.usd(tvl), members, model.usd(actual), model.usd(fit), model.usd(loo), multiple(fit / actual)]);
  const { aside } = accounting.account(snapshot, radar);
  const tables = {
    audit: ['Launch cap ÷ spot TVL compared with the 95th-percentile trading ratio in its spot-TVL bucket.',
      'Rank|Protocol|Token status|7d reported → used|Launch ratio / peer p95|Refit ranks|Review', auditRows],
    aside: [`${aside.length} exclusions. The board screens for CEX, bridge and Restaked BTC categories, whole words wrapped, staked or staking, and names starting with a listed exchange. Watchlist rows bypass the product screen. The trading screen for token records also applies to Liquid Staking, Liquid Restaking and version suffixes such as V2 or 2.0.`,
      'Protocol|Category|TVL|Chains|Screen|First rule matched', aside.map(({ p, kind }) =>
        [p.name, p.category, model.usd(p.tvl_usd), p.chains.join(', ') || 'Chain unreported',
          accounting.hasToken(p) ? 'Trading screen' : 'Board', kind])],
    trading: [`${live.length} tokens with positive market caps and TVL after product screening. Per shared token, TVL is summed and the largest market cap is used.`,
      'Protocol|Family|Combined TVL|Protocols|Market cap|Fitted cap|LOO fit|Fit / market', tradingRows]
  };
  const auditLine = Object.entries({ token: 'token records', excluded: 'product-rule matches',
    clipped: 'growth clips', outlier: 'ratio outliers' }).map(([key, label]) => `${auditFlags.filter(f => f[key]).length} ${label}`).join(' · ');
  const peerFactor = fit.k === Infinity ? fit.base.toFixed(3) : 'family multiple';
  const ref = model.usd(config.ref_tvl).replace('.0M', 'M');
  const equation = [`Implied $ = max(1, round(C × ${peerFactor} × (C / ${ref})`,
    fit.slope.toFixed(3), ` × score × haircut)) · C = TVL × 7d drift`];
  const below = rows.filter(r => r.below).length;
  const farmMedian = farms.length ? `Default · medians ${model.usd(median('stake'))} / ${(median('minutes') / 60).toFixed(1)} h` : 'Default settings';
  const { base, changes } = model.farmFlips(rows);
  const shockLine = `2× costs: ${base + changes.costs[2]}/${base} FARM survive · half depositor share: ${base + changes.share[0]}/${base} survive`;
  return { below, farmCount: farms.length, farmMedian, shockLine, scoreInputs, details, auditLine, tables, equation };
}

function modelReport({ ablation, baseline, conditional, bands, scores, pooling, scoreInputs }, { families, fit, model: config }) {
  const splits = ['LOO', 'Walk-forward', 'Family hold-out'];
  const three = value => value.toFixed(3);
  const signed = value => (value > 0 ? '+' : '') + three(value);
  const verdict = term => term.kept == null ? 'BASELINE' : term.kept ? 'KEPT' : 'NOT KEPT';
  const termStatus = term => {
    if (!term.shipped) return verdict(term);
    return term.kept ? 'SHIPPED · KEPT' : 'Shipped, but missed the audit rule';
  };
  const header = first => [first, ...splits];
  const labels = Object.fromEntries(families);
  const multiple = value => '×' + value.toFixed(2);
  const bandMultipliers = bands.map(b => 100 * b.level + '% ' + b.multipliers.map(multiple).join('–'));
  const pair = (values, format) => values.slice(0, 2).map(format).join(' / ');
  const miss = value => three(value) + '×';
  const coverage = ({ inside, n }) => (100 * inside / n).toFixed(1) + '%';
  return {
    cards: [
      ['Does the fit beat a flat guess?', pair(conditional, miss), `vs ${pair(baseline, miss)} flat · LOO / WF`],
      ['How often do cap bands cover?', pair(bands[0].counts, coverage), `50% band · 80%: ${pair(bands[1].counts, coverage)} · LOO / WF`],
      ['Does the score separate records?', pair(scores, r => three(r.auc)), `AUC · Brier ${pair(scores, r => three(r.brier))} · LOO / WF`]
    ],
    termsNote: 'Miss = exp(median absolute log cap error). Keep on lower miss in ≥2 of 3 splits. Δ is vs the named reference. Shrunk pooling needs 3 wins to ship.',
    coverageNote: 'Inner LOO residuals set bands for conditional caps. The board applies the full-fit central 50% multipliers to implied value.',
    oddsTitle: 'Token-record score · ' + (scores.filter(r => r.win).length >= 2 ? 'SHIPPED · KEPT' : 'Shipped, but missed the audit rule'),
    oddsTest: 'Tests refit the classifier for snapshot token records. Keep on higher AUC and lower Brier in ≥2 splits. Flat AUC is 0.5. Flat Brier uses each fold’s training rate.',
    fitNotes: [
      `${fit.k === Infinity ? 'Pooled ' + multiple(fit.base) : 'Family multiples'} at ${model.usd(config.ref_tvl)} · exponent ${three(fit.slope)} · elasticity ${three(fit.elasticity)}.`,
      `Cap/TVL ratios used for fitting are clipped to ${config.ratio_floor}×…${config.ratio_cap}×. The shipped fit selects family multiples only if they improve all three internal tests, which use one fixed listing-date split.`,
      `Full-fit LOO band multipliers · ${bandMultipliers.join(' · ')} (80% audit only).`,
      `Shrinkage τ ${pooling.tau ?? '∞'} · unseen families get zero adjustment.`
    ],
    rules: `Haircut ${multiple(config.product_haircut)} for Liquid Staking, Liquid Restaking or version-suffixed names, ${multiple(1)} otherwise. Receipt tokens can obscure governance token status, and versions can share a token. The dollar output is rounded and floored at $1.`,
    scoreNote: `7d drift = 1 + TVL change ÷ 100. The model clips change to ${config.growth_floor}%…${config.growth_cap}% and uses 0% if missing. Fitted coefficients shown rounded. The score estimates token-record status in this snapshot.`,
    terms: [[...header('Term / reference'), 'Verdict'], ablation.map(term => [
      [term.name, term.reference && 'vs ' + term.reference],
      ...term.values.map((v, i) => [three(v) + '×', term.change && 'Δ ' + signed(term.change[i])]),
      [termStatus(term), term.wins == null ? '' : `${term.wins}/3 improve`]
    ])],
    coverage: [header('Nominal'), bands.map(({ level, counts }) => [100 * level + '%', ...counts.map(({ inside, n }) =>
      [(100 * inside / n).toFixed(1) + '%', inside + '/' + n])])],
    odds: ['Split|n|AUC / flat|Brier / flat', scores.map((r, i) => [splits[i], r.n,
      [r.auc, r.flatAuc].map(three).join(' / '), [r.brier, r.flatBrier].map(three).join(' / ')])],
    pooling: ['Family|Peers|Shrunk log residual|Verdict', pooling.families.map(f =>
      [labels[f.family], f.n, signed(f.adjustment), verdict(pooling)])],
    weights: ['Input|Weight', fit.odds.w.map((weight, i) => [scoreInputs[i], weight.toFixed(4)])],
    oddsNote: `Ridge ${config.odds_ridge} · ${fit.odds.with_token}/${fit.odds.n} record a token. A record means any token ID, symbol or market cap is present. The omitted family is ${families.at(-1)[1]}. Walk-forward groups snapshot observations by the date tracking began.`,
    farmNote: `Auto tests total capital from $500 to $25K in $500 increments for ${config.target_cover}× cover and falls back to $25K. All-in cost includes gas, fees and time. FARM also requires no caution flag. MARGINAL covers all-in cost but falls short of FARM. SKIP falls below cost.`,
    farmDecision: {
      caution: 'Verify depositor eligibility before committing.',
      farm: 'Proceed if eligible. Reassess if depositor share falls.',
      marginal: 'Proceed only with eligible funds already on {chain}.',
      skip: 'Research only. Revisit if depositor rewards rise.'
    },
    aprNote: `Drop APR uses the conditional cap, ${config.drop_share * 100}% depositor share, carried TVL and tracked days capped at ${config.season_days}, plus the ${config.farm_days}-day plan.`
  };
}

function quantile(values, fraction) {
  const sorted = values.slice().sort((a, b) => a - b);
  const index = (sorted.length - 1) * fraction;
  const lower = Math.floor(index), upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function leastSquares(points, features, target) {
  const width = features(points[0]).length;
  const matrix = Array.from({ length: width }, () => Array(width).fill(0));
  const total = Array(width).fill(0);
  for (const point of points) {
    const x = features(point), y = target(point);
    for (let i = 0; i < width; i++) {
      total[i] += x[i] * y;
      for (let j = 0; j < width; j++) matrix[i][j] += x[i] * x[j];
    }
  }
  return solve(matrix, total);
}

function solve(matrix, values) {
  for (let i = 0; i < values.length; i++) {
    if (Math.abs(matrix[i][i]) < 1e-12) continue;
    for (let j = 0; j < values.length; j++) {
      if (j === i) continue;
      const scale = matrix[j][i] / matrix[i][i];
      for (let k = i; k < values.length; k++) matrix[j][k] -= scale * matrix[i][k];
      values[j] -= scale * values[i];
    }
  }
  return values.map((value, i) => Math.abs(matrix[i][i]) < 1e-12 ? 0 : value / matrix[i][i]);
}

function datedFolds(points) {
  const dated = points.filter(q => q.p.listed_at).sort((a, b) =>
    a.p.listed_at.localeCompare(b.p.listed_at) || a.p.slug.localeCompare(b.p.slug));
  const dates = [...new Set(dated.slice(Math.floor(dated.length * .6)).map(q => q.p.listed_at))];
  return dates.map(date => ({
    date,
    train: dated.filter(q => q.p.listed_at < date),
    test: dated.filter(q => q.p.listed_at === date)
  }));
}

function leaveOneOut(points) {
  return points.map((point, i) => ({ train: points.filter((_, j) => i !== j), test: [point] }));
}

function familyFolds(points) {
  return [...new Set(points.map(q => q.f))].map(family => ({
    family,
    train: points.filter(q => q.f !== family),
    test: points.filter(q => q.f === family)
  }));
}

function scoreFit(train, config, families, ageOf) {
  const ages = train.map(q => ageOf(q.p)).filter(age => age != null).sort((a, b) => a - b);
  const middle = ages[ages.length >> 1] ?? 365;
  const vector = q => [1, Math.log(q.p.tvl_usd / config.ref_tvl),
    Math.log1p((ageOf(q.p) ?? middle) / 365), Math.log1p(clippedGrowth(q.p, config)),
    ...families.slice(0, -1).map(([family]) => Number(q.f === family))];
  const points = train.map(q => ({ x: vector(q), y: q.y }));
  const width = families.length + 3;
  const sigmoid = n => 1 / (1 + Math.exp(-n));
  const dot = (a, b) => a.reduce((sum, x, i) => sum + x * b[i], 0);
  let weights = Array(width).fill(0);
  for (let step = 0; step < 25; step++) {
    const gradient = weights.map((weight, i) => i ? -config.odds_ridge * weight : 0);
    const hessian = weights.map((_, i) => weights.map((_, j) =>
      i === j ? (i ? config.odds_ridge : 1e-6) : 0));
    for (const { x, y } of points) {
      const s = sigmoid(dot(weights, x)), curvature = s * (1 - s);
      for (let i = 0; i < width; i++) {
        gradient[i] += (y - s) * x[i];
        for (let j = 0; j < width; j++) hessian[i][j] += curvature * x[i] * x[j];
      }
    }
    const update = solve(hessian, gradient);
    weights = weights.map((weight, i) => weight + update[i]);
    if (update.every(value => Math.abs(value) < 1e-8)) break;
  }
  return q => sigmoid(dot(weights, vector(q)));
}

function clippedGrowth(p, config) {
  return Math.max(config.growth_floor, Math.min(config.growth_cap, p.change_7d ?? 0)) / 100;
}

function scoreDiagnostics(folds, fitScore) {
  const predictions = folds.flatMap(({ train, test }) => {
    const predict = fitScore(train);
    const rate = train.reduce((sum, q) => sum + q.y, 0) / train.length;
    return test.map(q => ({ y: q.y, s: predict(q), rate }));
  });
  const positive = predictions.filter(q => q.y), negative = predictions.filter(q => !q.y);
  let wins = 0;
  for (const a of positive) for (const b of negative) wins += a.s > b.s ? 1 : a.s === b.s ? .5 : 0;
  const brier = key => predictions.reduce((sum, q) => sum + (q[key] - q.y) ** 2, 0) / predictions.length;
  const auc = wins / (positive.length * negative.length);
  const flatAuc = .5; // An intercept-only score ties within every fold.
  const brierScore = brier('s'), flatBrier = brier('rate');
  return { n: predictions.length, auc, flatAuc, brier: brierScore, flatBrier,
    win: auc > flatAuc && brierScore < flatBrier };
}

function slugHash(slug) {
  let hash = 2166136261;
  for (let i = 0; i < slug.length; i++) hash = Math.imul(hash ^ slug.charCodeAt(i), 16777619);
  return (hash >>> 0) / 2147483648 - 1;
}

function evaluate({ fit, model: config, families }, snap) {
  const points = fit.points;
  const ageOf = p => p.listed_at ? Math.max(0, (Date.parse(snap.as_of) - Date.parse(p.listed_at)) / 86400000) : null;
  const familyByCategory = new Map(families.flatMap(([family, , categories]) => categories.map(c => [c, family])));
  const scorePoints = snap.protocols.filter(p => p.tvl_usd > 0 && !accounting.exclusion(p, true))
    .map(p => ({ p, f: familyByCategory.get(p.category) || 'infra', y: Number(accounting.hasToken(p)) }));
  const fitScore = train => scoreFit(train, config, families, ageOf);
  const scoreSplits = [leaveOneOut(scorePoints), datedFolds(scorePoints), familyFolds(scorePoints)];
  const scores = scoreSplits.map(folds => scoreDiagnostics(folds, fitScore));
  const splits = [leaveOneOut(points), datedFolds(points), familyFolds(points)];
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const median = values => quantile(values, .5);
  const error = (q, prediction) => Math.log(q.mcap) - prediction;
  const miss = errors => Math.exp(median(errors.map(Math.abs)));
  const assess = make => splits.map(folds => miss(folds.flatMap(fold => {
    const predict = make(fold.train);
    return fold.test.map(q => error(q, predict(q)));
  })));

  const flat = train => {
    const logMultiple = median(train.map(q => Math.log(q.mcap / q.tvl)));
    return q => Math.log(q.tvl) + logMultiple;
  };
  function curve(carried, byFamily = false, extra = () => []) {
    return train => {
      const size = q => carried ? q.x : q.sx;
      const target = q => carried ? q.y : q.sy;
      const tvl = q => carried ? q.tc : q.tvl;
      const groups = new Map();
      for (const q of train) {
        const key = byFamily ? q.f : 'all';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(q);
      }
      const centered = new Map();
      for (const group of groups.values()) {
        const x = mean(group.map(size)), y = mean(group.map(target));
        for (const q of group) centered.set(q, [size(q) - x, target(q) - y]);
      }
      const [rawSlope, ...weights] = byFamily
        ? leastSquares(train, q => [centered.get(q)[0]], q => centered.get(q)[1])
        : leastSquares(train, q => [1, size(q), ...extra(q)], target).slice(1);
      const slope = Math.max(-.9, Math.min(.2, rawSlope));
      const effect = q => extra(q).reduce((sum, value, i) => sum + value * weights[i], 0);
      const intercept = group => mean(group.map(q => target(q) - slope * size(q) - effect(q)));
      const pooled = intercept(train);
      const intercepts = new Map([...groups].map(([key, group]) => [key, intercept(group)]));
      return q => Math.log(tvl(q)) + (intercepts.get(q.f) ?? pooled) + slope * size(q) + effect(q);
    };
  }

  const spot = curve(false);
  const carried = curve(true);
  const conditional = fit.k === 0 ? curve(true, true) : carried;
  function innerFolds(train) {
    return leaveOneOut(train).map(({ train: inner, test: [point] }) => {
      const predict = conditional(inner);
      return { point, error: error(point, predict(point)), groups: pooling.residuals(inner, predict) };
    });
  }

  const bandLevels = [.5, .8];
  const bounds = (errors, level) => [quantile(errors, (1 - level) / 2), quantile(errors, (1 + level) / 2)];
  const bands = bandLevels.map(level => ({ level, counts: splits.map(() => ({ inside: 0, n: 0 })) }));
  const pooled = splits.map((folds, split) => miss(folds.flatMap(({ train, test }) => {
    const inner = innerFolds(train);
    const pooledFit = pooling.fit(train, conditional, inner, median);
    const base = conditional(train);
    const calibration = inner.map(fold => fold.error);
    for (const band of bands) {
      const [low, high] = bounds(calibration, band.level);
      const count = band.counts[split];
      count.n += test.length;
      count.inside += test.filter(q => {
        const residual = error(q, base(q));
        return residual >= low && residual <= high;
      }).length;
    }
    return test.map(q => error(q, pooledFit.predict(q)));
  })));
  const fullInner = innerFolds(points);
  const fullPooling = pooling.fit(points, conditional, fullInner, median);
  for (const band of bands) band.multipliers = bounds(fullInner.map(fold => fold.error), band.level).map(Math.exp);

  const rows = [];
  function add(name, values, compare = rows.at(-1)) {
    const change = compare && values.map((value, i) => value - compare.values[i]);
    const wins = change?.filter(delta => delta < 0).length;
    const row = { name, values, change, reference: compare?.name, wins, kept: change ? wins >= 2 : null };
    rows.push(row);
    return row;
  }
  const baseline = add('Flat median cap / TVL', assess(flat));
  const size = add('TVL size curve', assess(spot));
  const momentum = add('7d TVL carry', assess(carried), size);
  const retained = momentum.kept ? momentum : size;
  const family = add('Family-specific peer multiple', assess(curve(momentum.kept, true)), retained);
  size.shipped = momentum.shipped = true;
  family.shipped = fit.k === 0;
  const current = fit.k === 0 ? { name: 'Shipped conditional curve', values: assess(conditional) } : momentum;
  const placebo = add('PLACEBO · slug hash', assess(curve(momentum.kept, family.kept, q => [slugHash(q.p.slug)])),
    family.kept ? family : retained);
  const shrinkage = add('Family pooling (shrunk)', pooled, current);
  const valueTerms = [size, momentum, family];
  const valueEvidence = `Value terms kept ${valueTerms.filter(r => r.kept).length} of ${valueTerms.length} + placebo ${
    placebo.kept ? 'kept' : 'rejected'} · score beats base rate ${scores.filter(r => r.win).length}/${scores.length}`;
  const caps = points.flatMap(q => [q.loo, q.mcap]).map(Math.log10);
  const low = Math.floor(Math.min(...caps)), high = Math.ceil(Math.max(...caps));
  const capTicks = Array.from({ length: high - low + 1 }, (_, i) => 10 ** (low + i));
  // A held-out family always receives a zero intercept and ties the base curve.
  return { ablation: rows, baseline: baseline.values, conditional: current.values, bands, scores, capTicks, valueEvidence,
    pooling: { tau: Number.isFinite(fullPooling.tau) ? fullPooling.tau : null,
      families: fullPooling.families, kept: shrinkage.kept, adopt: shrinkage.wins === 3 },
    dates: { first: splits[1][0]?.date, last: splits[1].at(-1)?.date, folds: splits[1].length } };
}
