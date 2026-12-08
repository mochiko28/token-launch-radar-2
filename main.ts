import { createRequire } from 'node:module';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const model = require('./dashboard/model.js');
const { LIQUID, productOf, scoreInputs: tokenFeatures, fitLogit, dot, sig } = require('./dashboard/1-value.js');
const pooling = require('./lib/pooling.js');
const accounting = require('./lib/accounting.js');
const splitCapital = require('./lib/capital.js');
const exitReading = require('./lib/exit-reading.js');
const portfolioExits = require('./lib/portfolio-exits.js');
const boardRow = require('./lib/board-row.js');
const tablePath = join(root, 'lib/tables.json');
const lookup = JSON.parse(readFileSync(tablePath, 'utf8'));
const { weeklyInputs, mechanismInputs, plan_text, act, ...tableDefaults } = lookup;
const byFamily = (records: [string, ...unknown[]][]) =>
  Object.fromEntries(records.map(([family, ...values]) => [family, values]));
const weekly = byFamily(weeklyInputs);
const mechanisms = byFamily(mechanismInputs);
const tables = Object.assign(tableDefaults, { weekly, mechanisms, plan_text, act });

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
const calibrationLabel = 'TVL ridge blend · inner median log miss';
const rows = model.boardRows(radar);
const boardMoney = (value: number) => model.usd(value).replace(/([BMK])$/, '<span class=unit>$1</span>');
const columns = [
  ['rank', 'Board rank · central 80% of refit ranks', 6.2, 'Rank'],
  ['name', 'Protocol'],
  ['family', 'Family', 12.85],
  ['tvl', 'Snapshot TVL and time tracked', 7, 'TVL'],
  ['growth', 'TVL 7d change', 7.6, '7d<br>change'],
  ['breakEven', 'Break-even launch odds for $0 expected net', 8.05, 'Odds to<br>break even'],
  ['value', 'Shortlist by implied value, then compare expected reward with all-in cost.', 11.28, 'Rank value'],
  ['score', 'Fitted token-record score', 5.2, 'Token<br>score'],
  ['apr', 'Gross drop APR if rewarded', 5.05, 'Drop<br>APR'],
  ['net', 'Plan · expected net', 16.8, 'Plan · net']
] as const;
const evidence = Object.assign(evaluate(radar, snapshot), boardEvidence(radar));
evidence.valueIntervalError = radar.valueCheck.walkForward;
const chartPlots = chartEvidence(radar, evidence);
evidence.plots = chartPlots;
Object.assign(evidence, { report: modelReport(evidence, radar) });
evidence.detailLayout = detailLayout(evidence.oddsBasis, radar.model, evidence.report.whatIf);
const holdoutGloss = 'Lower median miss means closer cap estimates. Band hits count caps inside the range. Higher Spearman means the predicted ranking is closer to the actual cap ranking.';
evidence.boardLayout = buildBoardLayout(evidence);
evidence.checkLine = `<small title="Ticker groups. Median-centered bands use inner holdouts. Miss = median of max(implied/cap, cap/implied). ${holdoutGloss}"><b>HOLDOUT CHECK</b> · 5 folds · {n} priced / {total} token records · {miss}× median miss · {inside} hit (${100 * radar.model.value_coverage}% band) · Spearman {rho} · ${calibrationLabel}</small>`;
const forecastLine = (title: string, content: string) => `<small class=walk-check tabindex=0 title="${title}">${content}</small>`;
evidence.walkLine = forecastLine(`{n} priced records ordered by DefiLlama first-tracked date. ${holdoutGloss}`,
  `<b>WALK-FORWARD</b> ({n}) · Median miss / ${100 * radar.model.value_coverage}% hit / Spearman · Model {model} · 0.25× TVL {flat} · Holdout TVL {holdout}`);
evidence.launchLine = forecastLine('Lower Brier means more accurate probabilities. Higher AUC means better separation between newly observed token records and other cases. Each fifth shows predicted/observed probabilities and count, grouped holdout then walk-forward · {title}',
  `<b>${radar.model.farm_days}D LAUNCH ODDS</b> · Grouped {results}`);
evidence.launchUnavailable = `<small class=walk-check><b>${radar.model.farm_days}D LAUNCH ODDS CHECK</b> · unavailable: 0 dated observations</small>`;
evidence.oddsInput = '<label>Launch odds scenario (%)<input data-field=odds type=number min=0 max=100 step=any value={value}></label>';
evidence.mismatchLayout = '<details><summary>{count} mismatched rows</summary>' +
  '<ul>{items}</ul></details>';
const stepLayout = {
  header: '<small><b>{cost} over {days}d · {net} expected net</b></small>',
  totals: `<small title="FARM requires expected reward at or above this cutoff and no token-status caution. The cutoff multiplies all-in cost, including fees, time and capital carry.">Eligible deposits {deposit} · FARM needs {cutoff} expected reward (${radar.model.target_cover}× cost)</small>`,
  table: '<table class=steps><thead><tr>{checkHeader}<th>Action<th>Amount<th>When<th>Fee<th>Condition</thead><tbody>{rows}</tbody></table>',
  row: '<tr>{check}<th scope=row>{action}<td>{amount}<td>{timing}<td>{fee}<td>{condition}',
  folded: '<details><summary>{preview}</summary>{condition}</details>',
  research: '<small><b>Research only</b> · {cost} fees · {time} · {all} all-in</small>'
} as const;
evidence.stepLayout = stepLayout;
evidence.fieldLayout = '<label>{label}' +
  '<select data-field={key}>{options}</select></label>';
evidence.optionsLayout = '<details data-disclosure={key}{open}><summary>{label}</summary><div class="plan-fields panel columns">{controls}</div></details>';
evidence.checksLayout = `<ol class=checks>{checks}</ol>{example}`;
evidence.tableLayout = '<div class=scroll><table class="{className}">' +
  '<thead><tr><th>{headers}</thead>{rows}</table></div>';
evidence.summaryLayout = '<div class="scope-summary wash inset" title="Expected net sums odds-adjusted reward less all-in cost.">{summary}</div>';
const checkLabels = [
  'Holdout metric parity', 'Accounting counts', 'Board digest',
  'Watchlist slugs present', 'Consecutive ranks', 'Positive whole dollars', 'Nonincreasing values',
  'Unique ranked snapshot slugs', 'No populated token fields in ranks',
  'Farm step count and length', 'Row and model version parity'
];
evidence.checkLabels = checkLabels;
evidence.tabLabels = {
  board: 'Ranked board', model: 'Model & checks', audit: 'Rank audit',
  aside: 'Screens', trading: 'Priced tokens'
};
const auditCount = evidence.tables.audit[2].length;
const tabCounts = { board: rows.length, model: evidence.checkLabels.length, audit: 'top ' + auditCount,
  aside: evidence.tables.aside[2].length, trading: radar.priced.length };
evidence.tabs = Object.entries(evidence.tabLabels).map(([tab, label]) => [
  tab, `${svgText(label)} ${tabCounts[tab]}`
]);
evidence.auditLink = `Top ${auditCount} rank audit`;
evidence.checklistLayout = `<section class=checklist><h2>WATCHLIST CHECKLIST · {covered}/{watch} on board · TVL ↓</h2><ul>{items}</ul></section>
  <style>.checklist{margin-block:4px;padding:5px 16px;line-height:16px}
    .checklist h2{margin-bottom:4px;line-height:1.25}
    .checklist ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,164px),1fr));column-gap:8px;padding:0;list-style:none}
    .checklist li{padding:1px 0;border-bottom:1px solid var(--line)}
    .checklist b{width:5.5ch;display:inline-flex;justify-content:space-between}
    @media (min-width:980px){.checklist ul{grid-template-columns:1.44fr 1.04fr 1.16fr .98fr .98fr}}</style>`;
evidence.checklistItem = `<li data-watch="{slug}" title="{verdict}"><b class=gain>{rank}</b> {name}</li>`;
evidence.exportLink = `<a class=export download=radar.csv href="data:text/csv;charset=utf-8,{csv}">Export shown rows (CSV)</a>`;
const planPreview = '<div class=preview>{steps}</div>';
evidence.featuredLayout = `<section class="panel wash inset featured{missClass}"><div><h2>Top FARM by net · {name}</h2>
  <small>{capital} capital · {chain} · {fees} fees</small>{header}{more}{verdicts}{insights}</div>${planPreview}{capChecks}</section>`;
evidence.insightsLayout = `<details class=insights><summary>FARM basket &amp; launch radar</summary><div class="detail columns">
  <div class="basket panel wash"><h2>FARM basket by net</h2><p>{basket}</p>{basketTotals}<small>Excludes cautioned rows.</small></div>
  <figure class=radar><h2>Launch radar</h2>{chart}${chartPlots.radar.legend}</figure></div></details>
  <style>.insights{margin-top:8px}
    .insights summary{color:var(--green)}
    .insights .detail{
      position:absolute;inset:100% 16px auto;z-index:1;
      padding:16px;background:var(--card);border:1px solid var(--line)
    }
    .radar{overflow-x:auto}
    .radar .legend{margin-top:8px;justify-content:center}</style>`;
const hoursField = '<label>Time ($/hour)<input data-field=hour type=number min=0 step=any value={hour}></label>';
evidence.assumptionsLayout = '<details data-disclosure=assumptions{open}>' +
  `<summary>Plan assumptions</summary>
  <div class="plan-fields panel columns"><small>Position {position} · FARM cutoff ${radar.model.target_cover}× all-in · Gas {costs} · Time \${hour}/h</small>
    {capital}${hoursField}</div></details>`;
const filterShot = { scope: 'below', verdict: 'farm', family: 'vault', sort: 'net', dir: 'desc', budget: '100000',
  farmWindow: '3', tvlMove: '200', watchOdds: '70', watchShare: '20', rules: 'verdict=FARM,odds<30,odds<=30' };
if (!radar.rows.some(({ below, v, plan }) => below && v.family === 'vault' && plan.verdict === 'farm')) {
  filterShot.verdict = 'any';
}
const detailShot = rows.filter(row => row.farm.verdict === 'farm')
  .sort((a, b) => Number(b.on_watchlist) - Number(a.on_watchlist) || b.farm.net_usd - a.farm.net_usd || a.rank - b.rank)[0] ??
  rows.find(row => row.slug === 'keyrock' && row.on_watchlist) ?? rows.find(row => row.on_watchlist);
const compareShot = detailShot && (rows[detailShot.rank] ?? rows[detailShot.rank - 2]);
const captures = {
  board: '#' + new URLSearchParams({ tab: 'board', pins: rows.slice(0, 3).map(row => row.slug).join(' ') }),
  detail: new URLSearchParams(detailShot ? { selected: detailShot.slug, ...(compareShot && { compare: compareShot.slug }),
    done: `${detailShot.slug}:Review,Preflight` } : {}).toString(),
  filtered: '#' + new URLSearchParams(filterShot).toString()
};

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
  const readme = readFileSync(join(root, 'README.md'), 'utf8');
  const guideSection = readme.match(/^## Dashboard guide(?: ##)?\n([^]*?)^## Build$/m);
  if (!guideSection) throw new Error('README is missing the dashboard guide or build heading');
  const [, guide] = guideSection;
  const capturesGuide = `## Dashboard guide\n\n${guide.trim()}\n`;
  writeFileSync(join(stage, 'dashboard', '0-captures.md'), capturesGuide);
  const boardJson = JSON.stringify({ rows });
  writeFileSync(join(stage, 'board.json'), boardJson + '\n');
  const styleFile = 'base.css';
  cpSync(join(root, styleFile), join(stage, styleFile));
  // Classic script data works when index.html is opened directly from disk.
  const defaults = { tab: 'board', scope: 'all', verdict: 'any', deposit: '0', budget: '50000', capitalBudget: '100000', splitBudget: '100000', sort: 'rank', dir: 'asc' };
  const filterLabels = {
    scope: 'Scope', verdict: 'Plan', family: 'Family',
    chain: 'Filter &amp; plan chain', budget: 'Basket cap',
    sort: 'Sort by', dir: 'Order', deposit: 'Capital'
  };
  const tvlRange = radar.rows.reduce(([low, high], { p: { tvl_usd: tvl } }) =>
    [Math.min(low, tvl), Math.max(high, tvl)], [Infinity, -Infinity]);
  const farmColumns = [
    'verdict', 'stake', 'net_if_rewarded', 'conditional_apr', 'drop', 'all_in', 'mechanism', 'risk',
    'round_trip', 'chain', 'hour',
    'cost', 'labor', 'carry', 'net_per_hour', 'launch_odds', 'break_even_odds', 'expected_reward', 'net'
  ];
  const data = { snapshot, tables, evidence, defaults, filters: boardFilters(radar.rows), filterLabels, csvHeader: csvHeader(), digest: model.digest(rows),
    tvlRange, columns, captures, portfolioWatchOdds: Number(filterShot.watchOdds), farmColumns,
    csvMoney: ['net', 'net_if_rewarded', 'expected_reward', 'drop', 'all_in', 'round_trip', 'cost', 'labor', 'carry', 'net_per_hour'],
    version: radar.model.version,
  };
  writeFileSync(join(stage, 'data.js'), 'globalThis.radarData ??= {};\n' +
    'Object.assign(globalThis.radarData, ' + JSON.stringify(data) + ');\n' +
    'globalThis.radarData.board = ' + boardJson + ';\n' +
    'if (typeof document === "object") {\n' +
    'globalThis.radarData.split = ' + splitCapital.toString() + ';\n' +
    'globalThis.radarData.exitReading = ' + exitReading.toString() + ';\n' +
    'globalThis.radarData.portfolioExits = ' + portfolioExits.toString() + ';\n' +
    'globalThis.radarData.boardRow = ' + boardRow.toString() + ';\n' +
    'globalThis.radarData.page = ' + readFileSync(join(root, 'lib/page.js'), 'utf8') + '\n}\n');
  writeFileSync(join(stage, 'dossier.json'), buildDossier(stage, { text_max_bytes: 65536 }));

  for (const directory of directories) {
    rmSync(join(out, directory), { recursive: true, force: true });
  }
  const published = directories.concat('board.json', styleFile, 'data.js', 'dossier.json');
  for (const file of published) {
    renameSync(join(stage, file), join(out, file));
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}

function csvHeader() {
  const exportFields = [
    'rank', 'rank_range_low', 'rank_range_high',
    'protocol', 'slug', 'on_watchlist', 'category', 'chains', 'family',
    'tvl_usd', 'tvl_change_7d_pct', 'tracked_days',
    'implied_value_usd', 'implied_low_usd', 'implied_high_usd',
    'token_record_score', 'drop_apr_fraction', 'verdict', 'capital_usd',
    'net_if_rewarded_usd', 'net_apr_fraction',
    'drop_if_rewarded_usd', 'all_in_cost_usd', 'mechanism', 'risk', 'round_trip_usd', 'plan_chain', 'hour_value_usd_per_hour',
    'gas_and_fees_usd', 'hands_on_cost_usd', 'opportunity_cost_usd', 'net_usd_per_hands_on_hour',
    'launch_odds', 'break_even_odds', 'expected_reward_usd', 'expected_net_usd',
    'radar_farm_window_pp', 'radar_min_7d_tvl_move_pct', 'radar_watch_launch_odds_pct', 'radar_watch_depositor_share_pct', 'decision',
    'walk_forward_value_low_usd',
    'walk_forward_value_high_usd', 'value_reference_usd', 'value_tvl_delta_usd',
    'value_growth_delta_usd', 'value_age_delta_usd',
    'value_family_delta_usd', 'value_chains_delta_usd', 'value_token_separation_delta_usd', 'value_reconciled_usd',
    'implied_at_zero_growth_usd', 'observed_vs_zero_growth_usd', 'observed_vs_zero_growth_pct',
    'decision_at_zero_growth', 'decision_depends_on_7d_growth', 'pinned'
  ];
  return exportFields.join(',');
};
function boardFilters(rankedRows) {
  const chainNames = new Set(rankedRows.flatMap(({ p }) => p.chains));
  const chains = Array.from(chainNames).sort().map(chain => [chain, chain]);
  const allFamilies = ['', 'All families'];
  const filters = {
    scope: [
      ['all', 'All ranked'], ['watch', 'Watchlist'], ['outside', 'Outside watchlist'],
      ['below', `TVL below ${model.usd(snapshot.floor_usd)}`],
      ['top', 'Ranks 1–20']
    ],
    verdict: [
      ['any', 'Any verdict'], ['farm', 'Farm'], ['marginal', 'Marginal'], ['skip', 'Skip'],
      ['profitable', 'Farm + expected net > $0']],
    deposit: [['0', 'Auto · highest net'], ['1000', '$1K'], ['10000', '$10K'],
      ['25000', '$25K'],
      ['100000', '$100K']
    ],
    chain: [['', 'Any · auto plan chain']].concat(chains),
    family: [allFamilies, ...radar.families],
    sort: [...columns.map(([key, label]) => [key, label]), ['age', 'Days since snapshot listing']],
    dir: Object.entries({ asc: 'Ascending', desc: 'Descending' }),
    budget: [
      ['10000', '$10K'], ['25000', '$25K'], ['50000', '$50K'], ['100000', '$100K']
    ]
  } as const;
  return filters;
} // boardFilters
function svgText(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
  return String(value ?? '—').replace(/[&<>]/g, symbol => entities[symbol]);
}

function tableMarkup(headers, rows, cls = '') {
  const head = (Array.isArray(headers) ? headers : headers.split('|')).map(svgText).join('<th>');
  return `<div class=scroll><table class="${cls}"><thead><tr><th>${head}</thead>` +
    rows.map(row => '<tr><td>' + row.join('<td>')).join('') + '</table></div>';
}

function panelMarkup(heading, body) {
  return `<section class=panel><h2>${heading}</h2>${body}</section>`;
}

function chartEvidence(ranking, { capTicks, details }) {
  const { rows, priced, families, fit, model: config } = ranking;
  const usd = model.usd;
  const ageLabels = new Map([
    [30, '30d'], [180, '6mo'], [365, '1y'], [730, '2y'], [1095, '3y'], [1825, '5y']
  ]);
  const palette = ['#1b7561', '#3b65a7', '#ad5b26', '#8e4179', '#7c6719', '#5b5995', '#9e3f41', '#417580'];
  const colors = Object.fromEntries(families.map(([key], i) => [key, palette[i]]));
  const left = 66; // Space for the vertical axis and tick labels.
  const percent = fraction => `${Number((100 * fraction).toFixed(1))}%`;
  const scale = (value, ticks) => {
    const min = ticks[0];
    const fraction = Math.log(value / min) / Math.log(ticks.at(-1) / min);
    return Math.min(1, Math.max(0, fraction));
  };
  const plot = (right, bottom, xTicks, yTicks, axisX, axisY, formatX, formatY) => {
    const x = value => scale(value, xTicks) * (right - left) + left;
    const y = tick => bottom - scale(tick, yTicks) * (bottom - 14);
    const axes = {
      right, bottom, axisX, axisY,
      xTicks: xTicks.map(tick => [x(tick), formatX(tick)]),
      yTicks: yTicks.map(tick => [y(tick), formatY(tick)]),
    };
    const dot = (name, first, value, r, color = '#176549', ageNote = '') => {
      const cx = x(first), cy = y(value);
      const tooltip = `${name} · ${formatX(first)}${ageNote} · ${formatY(value)}`;
      const mark = `<circle fill="${color}" opacity=".68" cx="${cx}" cy="${cy}" r="${r}"><title>${svgText(tooltip)}</title></circle>`;
      return { name, cx, cy, r, mark };
    };
    return { dot, axes };
  };
  function frame(axes, parity = false, width = axes.right + 26) {
    const { right, bottom, axisX, axisY, xTicks, yTicks, minWidth } = axes;
    const label = (text, x, y, anchor = 'middle') => `<text x="${x}" y="${y}" text-anchor=${anchor}>${text}</text>`;
    const ageLabelOffsets = { '6mo': -3, '2y': -2, '3y': 5, '5y': 9 };
    const gridline = path => `<path stroke="#e9e5db" d="${path}"/>`;
    const vertical = xTicks.map(([x, text]) => gridline(`M${x} 14V${bottom}`) +
      label(text, x + (ageLabelOffsets[text] ?? 0), bottom + 15));
    const horizontal = yTicks.map(([y, text]) => gridline(`M${left} ${y}H${right}`) +
      label(text, left - 8, y + 3, 'end'));
    const grid = vertical.concat(horizontal).join('');
    const minStyle = minWidth ? `;min-width:${minWidth}px` : '';
    const diagonal = parity ? `<path stroke="#839098" d="M${left} ${bottom}L${right} 14"/>` : '';
    const xLabel = label(`${axisX} · log`, (right + left) / 2, bottom + 34);
    const yLabel = label(`${axisY} · log`, 0, 0);
    return `<svg class=scatter width="100%" style="fill:var(--muted)${minStyle}" viewBox="0 0 ${width} ${bottom + 40}" role=img aria-label="${axisY} by ${axisX} (log)">
      <g>${grid}</g>
      ${diagonal}
      ${xLabel}
      <g transform="translate(14 ${bottom / 2}) rotate(-90)">${yLabel}</g>`;
  }
  const trackedDayTicks = [1, ...ageLabels.keys(), 2100];
  const aprAxis = [1, 3, 10, 30, 100, 300, 1000].map(perMille => perMille / 1000);
  const radar = plot(340, 223, trackedDayTicks, aprAxis,
    'Time tracked', 'Drop APR if rewarded', days => ageLabels.get(days) ?? `${days}d`, percent);
  radar.axes.xTicks = radar.axes.xTicks.slice(1, -1);
  function labelOptions({ cx, cy, name: label }) {
    const w = 4 + 8 * label.length, h = 16;
    const offsets = [[15, -18], [-15, -18], [15, 6], [-15, 6], [25, -30], [-25, 20]];
    const options = offsets.map(([dx, dy]) => {
      const x = dx < 0 ? cx + dx - w : cx + dx;
      const y = cy + dy;
      const end = dx < 0 ? x + w : x;
      const anchor = dx < 0 ? ' text-anchor=end' : '';
      const textX = end + (dx < 0 ? -2 : 2);
      const mark = `<path stroke="#839098" d="M${cx} ${cy}L${end} ${y + 8}"/><text x="${textX}"${anchor} y="${y + 12}">${svgText(label)}</text>`;
      return { x, y, w, h, mark };
    });
    return options.filter(({ x, y }) => left <= x && x + w <= radar.axes.right && 12 <= y && y + h <= radar.axes.bottom);
  }
  const calibration = plot(590, 137, capTicks, capTicks,
    'Snapshot market cap', 'Held-out market cap fit', usd, usd);
  const familyLegend = families.map(([key, caption]) =>
    `<span><i style="color:${colors[key]}"></i>${svgText(caption)}</span>`).join('');
  const bubbleKey = '<p><i></i><i></i>Bubble size · implied rank value</p>';
  const legend = `<figcaption>${bubbleKey}
    <div class="legend caption">${familyLegend}</div></figcaption>`;
  const trading = new Map(fit.points.map(point => [point.p.slug, point] as const));
  const decadeTicks = (values: number[]) => {
    const minPower = Math.floor(Math.log10(Math.min(...values)));
    const maxPower = Math.max(minPower + 1, Math.ceil(Math.log10(Math.max(...values))));
    return Array.from({ length: maxPower - minPower + 1 }, (_, offset) => 10 ** (minPower + offset));
  };
  const carriedTvl = row => row.p.tvl_usd * row.v.drift;
  const xTicks = decadeTicks(fit.points.map(point => point.tc).concat(rows.map(carriedTvl)));
  const endpoints = [xTicks[0], xTicks.at(-1)];
  const curves = Object.fromEntries(families.map(([key]) => {
    const { multiple } = fit.families[key];
    const caps = endpoints.map(tvl => tvl * multiple * (tvl / config.ref_tvl) ** fit.slope);
    return [key, caps];
  }));
  const yTicks = decadeTicks(
    fit.points.flatMap(({ mcap, loo }) => [mcap, loo]).concat(
      Object.values(curves).flatMap(([start, end]) => [start * fit.band_low, end * fit.band_high]),
      // The log axis floors dollar-rounded lower bounds at $1.
      rows.flatMap(({ v }) => [Math.max(v.low, 1), v.high])
    )
  );
  const sizePlot = plot(450, 246, xTicks, yTicks, 'Carried TVL', 'USD value', usd, usd);
  const axes = sizePlot.axes;
  const x = carried => (left + scale(carried, xTicks) * (axes.right - left)).toFixed(1);
  const y = marketCap => (axes.bottom - scale(marketCap, yTicks) * (axes.bottom - 14)).toFixed(1);
  const grayDots = fit.points.map(({ p, tc, mcap }) => sizePlot.dot(p.name, tc, mcap, 2.4, '#8a9196').mark).join('');
  const ink = '#176247';
  const blue = '#365f8b';
  const frames = Object.entries(curves).map(([key, [start, end]]) => {
    const { right } = axes;
    const [lowStart, lowEnd] = [start, end].map(cap => y(cap * fit.band_low));
    const [highStart, highEnd] = [start, end].map(cap => y(cap * fit.band_high));
    const bandPath = `M${left} ${lowStart}L${right} ${lowEnd}V${highEnd}L${left} ${highStart}Z`;
    const heading = '<figure><h3>Size curve</h3>';
    return [key, `${heading}${frame(axes, false, 650)}
      <path fill="${ink}" fill-opacity=".14" d="${bandPath}"/>
      <path stroke="${ink}" stroke-width="2" d="M${left} ${y(start)}L${right} ${y(end)}"/>` + grayDots];
  });
  const curveFrames = Object.fromEntries(frames);
  function sizeCurve(row, peers) {
    const { p, v } = row;
    const peerMarks = [];
    const comparisons = peers.map(({ p }) => trading.get(p.slug)).sort((a, b) => b.mcap - a.mcap);
    const placedTicks = [];
    // Place one label per line in descending market-cap order.
    const labelSpacing = 22;
    let previousLabelY = 18 - labelSpacing;
    comparisons.forEach((peer, index) => {
      const actualX = Number(x(peer.tc));
      const actualY = Number(y(peer.mcap));
      const looY = Number(y(peer.loo));
      // Offset each predicted cap tick so it can be distinguished from ticks already placed.
      const candidates = [9, 17, -9, 25, -17, 33, -25].map(offset => actualX + offset);
      const tickX = candidates.find(candidate => candidate >= left && candidate <= axes.right + 8 &&
        placedTicks.every(([px, py]) => Math.abs(candidate - px) >= 8 || Math.abs(looY - py) >= 4)) ?? actualX;
      placedTicks.push([tickX, looY]);
      const labelY = Math.max(previousLabelY + labelSpacing, Math.min(actualY, axes.bottom - labelSpacing * (comparisons.length - 1 - index)));
      previousLabelY = labelY;
      const name = svgText(peer.p.name);
      const fitName = peer.p.name.length > 24 ? ' textLength="163" lengthAdjust="spacingAndGlyphs"' : '';
      const tooltip = `${name} · ${usd(peer.mcap)} snapshot cap · ${usd(Math.round(peer.loo))} held-out cap fit`;
      const predictionPath = `M${actualX} ${actualY}H${tickX}V${looY}`;
      const predictionTick = `M${tickX - 3.5} ${looY}h7`;
      peerMarks.push(`<g stroke="${blue}"><title>${tooltip}</title>
        <path fill="none" opacity=".45" d="M${actualX} ${actualY}H${axes.right + 10}L${axes.right + 26} ${labelY}"/>
        <path opacity=".6" fill="none" stroke-dasharray="2 2" d="${predictionPath}"/>
        <path stroke-width="2" d="${predictionTick}"/>
        <circle cx="${actualX}" cy="${actualY}" r="3.2" fill="${blue}"/></g>
        <text x="${axes.right + 31}" y="${labelY + 4}" fill="${blue}" font-size="13"${fitName}>${name}</text>`);
    });
    const cx = x(carriedTvl(row));
    const cy = y(v.implied);
    const valueBand = `${usd(v.low)}–${usd(v.high)} residual band`;
    const interval = `M${cx} ${y(v.low)}V${y(v.high)}`;
    const subject = `<g stroke="${ink}" stroke-width="2" fill="var(--card)">
      <title>${svgText(p.name)} · ${usd(v.implied)} rank value · ${valueBand}</title>
      <path d="${interval}"/><circle cx="${cx}" cy="${cy}" r="5"/></g>`;
    const medianMiss = Math.exp(quantile(comparisons.map(peer => peer.err), 0.5));
    const capBand = `Conditional market cap + ${100 * config.cap_coverage}% diagnostic cap band`;
    const rankBand = `Implied rank value + ${100 * config.value_coverage}% residual band`;
    const missNote = `Median cap miss for these peers is ${medianMiss.toFixed(2)}× when each token is held out.`;
    return `${peerMarks.join('')}${subject}</svg>
      <figcaption><small><span style="color:#747d83">●</span> ${`Fit set (${fit.points.length})`} ·
      <span style="color:${ink}">▬</span> ${capBand} · <span style="color:${blue}">● ━</span> Peers (snapshot cap, held-out tick) ·
      <span style="color:${ink}">◯</span> ${rankBand}</small>
      ${missNote}</figcaption></figure>`;
  } // sizeCurve
  for (const row of rows.values()) {
    const { p, v } = row;
    const { rank, watch } = row;
    const detail = details[p.slug];
    const peers = model.closestPeers(priced, row);
    const peerCurve = sizeCurve(row, peers);
    detail.curve = peerCurve;
    const bounds = fit.valueBand.map(multiplier => multiplier.toPrecision(4) + '×').join('–');
    const multipliers = fit.valueBand.join(' and ');
    const peerCaps = peers.map(({actual}) => actual);
    detail.peerBand = `<p title="Rank-value band = round(implied value × residual multiplier). Exact multipliers ${multipliers}.">${100 * config.value_coverage}% residual band · ${bounds} rank value · blue peer caps clip at upper bound${model.band(v, peerCaps)}`;
    const { usd: money } = model;
    const watchBadge = watch ? '<span class="badge watch">On the watchlist</span>' : '';
    const range = `${money(v.low)} – ${money(v.high)} · ${100 * config.value_coverage}% residual band`;
    const tvlMultiple = `×${v.multiple.toFixed(2)} snapshot TVL`;
    const listed = svgText(p.listed_at || 'unreported');
    const chains = svgText(p.chains.join(', ') || 'Chain unreported');
    // Plan edits leave the snapshot and original ranking intact.
    detail.header = `<div class=intro><div><strong>${`#${rank}`}</strong><small>of ${rows.length}</small></div>
      <div><h1>${svgText(p.name)}</h1><p>${[fit.families[v.family].label, p.category].map(svgText).join(' · ')}</p>
      <span class=badge>No token record</span> ${watchBadge}
      <small style="display:inline">Tracked since ${listed}</small>
      <p>${chains}</div>
      <div class=quote>${'<small>IMPLIED RANK VALUE</small>'}<strong>${money(v.implied)}</strong>
        ${range}<small>${tvlMultiple}</small></div></div>`;
  } // Attach the size curve and snapshot header for each ranked protocol.
  const radarDots = rows.map(({ p, v }) => {
    const dot = radar.dot(p.name, v.age_used || 1, v.apr, 2 + 6 * Math.sqrt(v.implied / rows[0].v.implied),
      colors[v.family], v.age == null ? ' (imputed)' : '');
    const { cx, cy, r: radius, mark } = dot;
    const extent = 2 * radius + 4;
    const box = { x: cx - radius - 2, y: cy - radius - 2, w: extent, h: extent };
    const labels = labelOptions(dot);
    return [p.slug, { mark, box, labels }];
  });
  const fittedDots = priced.map(token => calibration.dot(token.p.name, token.actual, token.loo, 3));
  const radarChart = { frame: frame({ ...radar.axes, minWidth: 366 }), legend, dots: Object.fromEntries(radarDots) };
  const capChart = { frame: frame(calibration.axes, true), dots: fittedDots };
  return { colors, curveFrames, radar: radarChart, calibration: capChart };
} // chartEvidence
function boardEvidence(ranking) {
  const { rows, priced, model: config, families, fit } = ranking;
  const baseInputs = ['Intercept', 'ln(spot TVL / reference TVL)', 'ln(1 + days tracked / 365)', 'ln(7d drift)'];
  const familyInputs = families.slice(0, -1).map(([, label]) => label);
  const scoreInputs = baseInputs.concat(familyInputs);
  const familyLabels = Object.fromEntries(families);
  const boardText = (value: string) => svgText(value).replaceAll('"', '&quot;').replaceAll('{', '&#123;');
  const boardFamily = { ...familyLabels, ['infra']: 'Chains, bridges and infrastructure' };
  const csv = Object.create(null);
  const neutralScoreFit = { ...fit, score: { F: () => 1 } };
  const driverLabels = ['Reference', 'TVL', '7d growth', 'Age',
    'Family', 'Chains', 'Token separation'];
  const shortDrivers = ['Ref.', 'TVL', '7d', 'Age', 'Family', 'Chains', 'Token'];
  const money = amount => `$${Math.abs(amount).toLocaleString('en-US')}`;
  const delta = amount => (amount < 0 ? '−' : amount > 0 ? '+' : '') + money(amount);
  const detailEntries = rows.map(row => {
    const { p, v } = row;
    const { rlo, rank, rhi, watch } = row;
    const { parts, total, positive, negative } = model.valueDrivers(row, { fit, asOf: snapshot.as_of });
    const neutral = model.valueBreakdown(row, { fit: neutralScoreFit, asOf: snapshot.as_of });
    const terms = parts.map((amount, i) => `<span>${driverLabels[i]} <b>${i ? delta(amount) : money(amount)}</b></span>`).join(' · ');
    const driverText = (driver, sign) => driver
      ? `Largest ${sign} contribution: ${driverLabels[driver.index]} ${delta(driver.amount)}`
      : `No ${sign} contribution`;
    const driverTitle = `${driverText(positive, 'positive')} · ${driverText(negative, 'negative')}`;
    const driverChip = `<small class=value-drivers><span role=img aria-label="${driverTitle}">↑${positive ? shortDrivers[positive.index] : '—'} ↓${negative ? shortDrivers[negative.index] : '—'}</span></small>`;
    const breakdownHelp = "Each input changes the preceding fit by the amount shown. Each fit rounds to whole USD with a $1 floor.";
    const breakdown = `<div id=value-breakdown title="${breakdownHelp}"><small>${terms}</small>
      <small><b>${`Parts reconcile to ${money(total)}`}</b> · Inputs applied in order from ${model.usd(config.ref_tvl)} TVL, 0% growth, 0d age, infrastructure, single-chain.</small></div>`;
    const baseFeatures = [1, Math.log(p.tvl_usd / config.ref_tvl), Math.log(1 + v.age_used / 365), Math.log(v.drift)];
    const features = baseFeatures.concat(families.slice(0, -1).map(([key]) => +(v.family === key)));
    const contributions = fit.score.w.map((weight, i) => [scoreInputs[i], weight * features[i]])
      .filter((_, i) => i && fit.score.active[i]);
    const drivers = contributions.sort(([, a], [, b]) => Math.abs(b) - Math.abs(a)).slice(0, 3)
      .map(([label, n]) => `${svgText(label)} ${n > 0 ? '+' : ''}${n.toFixed(3)}`).join(' · ');
    const intercept = fit.score.w[0].toFixed(4);
    const scoreDrivers = `<h3>Largest fitted score terms</h3><small>Log-odds of a token record · intercept ${intercept} · ${drivers}</small>` +
      (v.age != null ? '' : `<small>Imputed age ${v.age_used}d</small>`);
    csv[p.slug] = [rank, rlo, rhi, p.name, p.slug, watch, p.category,
      p.chains.join(', '), familyLabels[v.family],
      p.tvl_usd, p.change_7d, v.age, v.implied, v.low, v.high,
      v.score, v.apr];
    const search = [p.name, p.slug, p.category, familyLabels[v.family], ...p.chains].join(' ').toLowerCase();
    const poolValue = model.dollars(v.fitted);
    const growthText = p.change_7d == null ? '—' : `${p.change_7d >= .05 ? '+' : ''}${p.change_7d.toFixed(1)}%`;
    const movement = Math.sign(Number(growthText.slice(0, -1)));
    const growthTone = movement === 1 ? 'gain' : movement === -1 ? 'loss' : '';
    const chainList = (limit = p.chains.length) => {
      const remaining = p.chains.length - limit;
      const chains = p.chains.slice(0, limit).join(', ') || 'Chain unreported';
      return boardText(chains) + (remaining > 0 ? ` +${remaining}` : '');
    };
    const category = boardText(p.category), age = v.age == null ? '—' : `${v.age}d`;
    const tracked = v.age >= 365 ? `${(v.age / 365).toFixed(1)}y` : age;
    const score = (100 * v.score).toFixed(1) + '%', apr = (100 * v.apr).toFixed(1) + '%';
    const watchMark = watch ? '<span class="badge watch">watch</span>' : '';
    const caution = v.caution ? `<b class=watch title="${boardText(v.caution)}" aria-label=Caution>⚠</b> ` : '';
    const barCell = (bar: string, content: string, cellClass = '') =>
      `<td${cellClass} style="--bar:{${bar}}%">${content}`;
    const tvlContents = `${boardMoney(p.tvl_usd)}<small title="Time tracked: ${age}">${tracked}</small>`;
    const boardRow = `<tr data-row{ruleMatch}>
  <td><b>${rank}</b><small>${rlo}–${rhi}</small>{pin}
  <td class=name title="${boardText(p.name)} · ${category} · ${chainList()}"><b>{protocol}</b><small style="display:flex;align-items:baseline;gap:1px">${watchMark}<span>${category} <span style="display:inline-block">${'· ' + chainList(1)}</span></span></small>
  <td>${boardText(boardFamily[v.family])}${barCell('tvlBar', tvlContents, ' class=tvl')}<td class="${growthTone}">${growthText}<td>{breakEvenOdds}
  <td class=value title="${100 * config.value_coverage}% residual band · ${model.dollars(v.low)}–${model.dollars(v.high)} · ${driverTitle}"><b>${boardMoney(v.implied)}</b>${model.band(v)}<small>${model.usd(v.low)}–${boardMoney(v.high)}</small>${driverChip}
  ${barCell('scoreBar', score)}<td>${apr}
  <td>${caution}{verdict} {net}<small>{trip}</small><small class=risk>{risk}</small><small class=decision title="{planCapital} plan capital"><span>{decision}</span></small>`;
    const metrics = `<details><summary>More protocol metrics</summary><p>TVL 7d change ${growthText} · ` +
      `Time tracked ${age} · Drop APR if rewarded ${apr}</p>`;
    const fitType = fit.k === Infinity ? 'Pooled' : 'Family-adjusted';
    const peerBasis = `Same family first, then nearest TVL. ${fitType} fit (${fit.n} tokens) sets ${v.fam_multiple.toFixed(3)}× before size, score and haircut.`;
    const factors = [
      ['Snapshot TVL', p.tvl_usd], ['7d drift', v.drift],
      ['Fit multiple', v.fam_multiple],
      ['Size curve', v.size_mult], ['Token-record score', v.score], ['Rank calibration', v.rankScale], ['Haircut', v.haircut]
    ];
    let cumulative = 1;
    const waterfall = factors.map(([label, factor], i) => {
      const input = i === 0 ? model.usd(factor) : i === 4 ? `${(100 * factor).toFixed(1)}%` : `×${factor.toFixed(3)}`;
      return [label, input, model.usd(cumulative *= factor)];
    });
    const equation = waterfall.map(([label, input], index) => {
      const multiplier = index === 4 ? '×' : '';
      return `<div><small>${label}</small><b>${multiplier}${input}</b></div>`;
    }).join('');
    const auditLabels = ['TVL', '7d drift', 'Fit', 'Size', 'Token-record score', 'Calibration', 'Haircut'];
    const auditInputs = waterfall.map(([, input], i) => `<span>${auditLabels[i]} <b>${input}</b></span>`);
    const capRow = waterfall[3];
    capRow[2] += '<small>Conditional market cap</small>';
    if (v.anchor != null) {
      waterfall.push(['TVL ridge estimate', (100 * fit.blendWeight) + '% log weight', model.usd(v.anchor)]);
      auditInputs.push(`<span>TVL ridge <b>${model.usd(v.anchor)} at ${100 * fit.blendWeight}% log weight</b></span>`);
    }
    const rankValue = `$${v.implied.toLocaleString('en-US')}`;
    waterfall.push(['Implied rank value', 'Round, then floor at $1', rankValue]);
    const valueTable = tableMarkup('Factor|Input|Running value', waterfall, 'waterfall');
    return [p.slug, { search, scoreDrivers, poolValue, metrics, equation, auditInputs: auditInputs.join(''), valueTable, peerBasis, boardRow, breakdown,
      valueParts: [...parts, total], compareParts: [...neutral.parts, neutral.total] }];
  });
  const details = Object.fromEntries(detailEntries);
  const cuts = [0, 1e7, 3e7, 1e8, 1e15];
  const peerBands = cuts.slice(0, -1).map((lo, i) => {
    const hi = cuts[i + 1], peers = fit.points.filter(q => q.tvl >= lo && q.tvl < hi);
    const ratios = peers.map(q => q.mcap / q.tvl).sort((a, b) => a - b);
    return { lo, hi, p95: ratios.length ? model.quantile(ratios, .95) : null };
  });
  const audit = rows.slice(0, 20).map(r => {
    const { p, v } = r, band = peerBands.find(b => p.tvl_usd >= b.lo && p.tvl_usd < b.hi);
    return { r, ratio: v.fitted / p.tvl_usd, p95: band?.p95 ?? null };
  });
  const auditFlags = audit.map(({ r: { p, v }, p95, ratio }) => ({
    token: accounting.hasRecord(p), excluded: accounting.hasRecord(p) || Boolean(productOf(p, true)),
    outlier: p95 != null && p95 < ratio, clipped: p.change_7d != null && v.growth !== p.change_7d
  })); // audit flags
  const growth = value => value == null ? '—' : `${value.toFixed(1)}%`;
  const multiple = value => value == null ? '—' : `×${value.toFixed(2)}`;
  const auditRows = audit.map(({ r: { p, v, rank, rlo, rhi, flag, wordMatch, watch, below }, ratio, p95 }, i) => {
    const auditFlag = auditFlags[i];
    const exclusion = accounting.hasRecord(p) ? 'Token recorded' : productOf(p, true);
    const productNote = LIQUID.test(p.category) ? 'Liquid-staking issuer: verify token status and rewards' : flag;
    const review = wordMatch ? 'Possible link to ' + wordMatch : productNote || (!watch && !below ? 'At or above TVL floor' : '');
    const flags = [v.growth_imputed && 'Growth imputed', auditFlag.clipped && 'Growth clipped',
      auditFlag.outlier && 'Above peer p95', review];
    const record = auditFlags[i].token ? 'Token recorded' : 'No token record';
    const peerRatio = `${multiple(ratio)} / ${multiple(p95)}`;
    const refitRanks = `${rlo}–${rhi}`;
    const note = [...flags, exclusion && `Board rule: ${exclusion}`].filter(Boolean).join(' · ') || '—';
    return [rank, p.slug, record, `${growth(p.change_7d)} → ${growth(v.growth)}`, peerRatio, refitRanks, note];
  }); // audit rows
  const tradingRows = priced.map(token => {
    const { p, family, tvl, members, actual, fit, loo } = token;
    return [p.name, familyLabels[family], model.usd(tvl), members, model.usd(actual), model.usd(fit), model.usd(loo), multiple(fit / actual)];
  });
  const { aside, segments } = accounting.account(snapshot, radar);
  const [[, watch], [, outside], [, fitted], [, other]] = segments;
  const boardScreened = aside.filter(record => !accounting.hasRecord(record.p)).length;
  const tradingScreened = aside.length - boardScreened;
  const accounted = segments.reduce((sum, [, count]) => sum + count, 0);
  const primaryColors = ['#a77322', '#207456', '#486f90', '#aaa792'];
  const colors = segments.map((_, index) => primaryColors[index] ||
    `hsl(${25 + (index - primaryColors.length) * 32} 18% 52%)`);
  const counts = [`${watch + outside} ranked`, `${fitted} trading fit`,
    `${other} other unscreened token records`, `${aside.length} board or fit screens`];
  const accountingBar = `<div class="account callout wash inset"><b>${accounted} of ${snapshot.protocols.length} protocols accounted for</b>
    <div>${counts.join(' · ')}</div>
    <div class=stack>${segments.map(([, n], i) => `<i style="background:${colors[i]};flex:${n}"></i>`).join('')}</div>
    <div class="legend caption">${segments.map(([label, n], i) =>
      `<span><i style="color:${colors[i]}"></i>${svgText(label)} <b>${n}</b></span>`).join('')}</div></div>`;
  const asideNote = `${aside.length} exclusions: ${boardScreened} board exclusions and ${tradingScreened} trading-fit exclusions among token records. ` +
    'The board screens for CEX, bridge and Restaked BTC categories, whole words wrapped, staked or staking, and names starting with a listed exchange. ' +
    'Watchlist rows bypass the product screen. The trading screen for token records also applies to Liquid Staking, Liquid Restaking and version suffixes such as V2 or 2.0.';
  const asideRows = aside.map(({ p, kind }) => {
    const chains = p.chains.join(', ') || 'Chain unreported';
    const screen = accounting.hasRecord(p) ? 'Trading screen' : 'Board';
    return [p.name, p.category, model.usd(p.tvl_usd), chains, screen, kind];
  });
  const reviewTables = {
    audit: [
      'Conditional cap ÷ spot TVL compared with the 95th-percentile trading ratio in its spot-TVL bucket.',
      'Rank|Protocol|Token status|7d reported → used|Conditional ratio / peer p95|Refit ranks|Review',
      auditRows
    ],
    aside: [asideNote, 'Protocol|Category|TVL|Chains|Screen|First rule matched', asideRows],
    trading: [
      `${priced.length} token groups with positive snapshot market caps and TVL after product screening. ` +
        'Per shared token, TVL is summed and the largest market cap is used.',
      ['Protocol', 'Family', 'Combined TVL', 'Protocols', 'Snapshot cap', 'Full-fit cap', 'Held-out cap fit', 'Fit / cap'].join('|'),
      tradingRows
    ]
  } as const;
  const auditLabels = { token: 'token records', excluded: 'product-rule matches', clipped: 'growth clips', outlier: 'ratio outliers' };
  const auditLine = Object.entries(auditLabels)
    .map(([key, label]) => `${auditFlags.filter(flags => flags[key]).length} ${label}`).join(' · ');
  const usesFamilyMultiple = fit.k !== Infinity;
  const peerFactor = usesFamilyMultiple ? 'family multiple' : fit.base.toFixed(3);
  const referenceTvl = model.usd(config.ref_tvl);
  const base = `C × ${peerFactor} × (C / ${referenceTvl})<sup>${fit.slope.toFixed(3)}</sup> × token-record score × rank calibration × haircut`;
  const weight = fit.blendWeight;
  const equation = weight
    ? `Implied value = max($1, round(Base<sup>${1 - weight}</sup> × TVL ridge<sup>${weight}</sup>))<span class=wide><br>Base = ${base}. C = snapshot TVL × clipped 7d drift.</span>`
    : `Implied value = max($1, round(${base}))<span class=wide><br>C = snapshot TVL × clipped 7d drift. All-data TVL ridge weight 0%.</span>`;
  const { p: first, v: value } = rows[0];
  const tracked = `${value.age_used}d tracked${value.age == null ? ' (imputed)' : ''}`;
  const worked = `${model.usd(first.tvl_usd)} snapshot TVL · ${value.growth.toFixed(1)}% 7d change used · ${tracked} → <b>${model.usd(value.implied)}</b> implied`;
  const below = rows.filter(({ below }) => below).length;
  const compare = [['', 'Choose protocol']].concat(rows.map(({ rank, p }) => [p.slug, `#${rank} ${p.name}`]));
  const trap = rows.find(({ p, plan }) => p.slug === 'sentora-curator' && plan.verdict === 'skip' && plan.drop >= plan.cost);
  const dollars = model.dollars;
  const farmTrap = trap && {
    slug: trap.p.slug,
    note: `At ${model.usd(trap.plan.stake)} capital, ${dollars(trap.plan.drop)} drop if rewarded covers ${dollars(trap.plan.cost)} in fees. ` +
      `With ${model.mins(trap.plan.minutes)} of work and ${dollars(trap.plan.carry)} in capital carry, cost rises to ${dollars(trap.plan.all_in)}. Research only.`
  };
  const farms = rows.filter(({ plan }) => 'farm' === plan.verdict);
  const coverCosts = farms.filter(({ plan }) => plan.expected_reward >= 2 * plan.all_in).length;
  const atTarget = farms.filter(({ plan }) => plan.expected_reward >= config.target_cover * (2 * plan.all_in)).length;
  const stress = `With double costs or half the depositor share at the same launch odds, ${coverCosts} of ${farms.length} default FARM plans cover costs and ${atTarget} meet the ${config.target_cover}× target.`;
  const oddsBasis = 'Fits token records from snapshot TVL, age, ' + '7d change and family.';
  return { below, stress, scoreInputs, details, auditLine, tables: reviewTables, equation, worked, csv, compare, farmTrap, accountingBar, accounted, fitted, oddsBasis };
} // boardEvidence
// Capture state is reflected on the root element by the browser renderer.
function captureSelector(view: string) { return `html[data-board-${view}=true]`; }

function waterfallCostRows(billRate: string) {
  const fees = ['Gas &amp; fees{planFees}', 'Hands-on time{labor}'];
  const carry = `title="{planCapital} × {days} days × ${billRate} ÷ 365">Capital carry · T-bill ${billRate}/yr{carry}`;
  return fees.map(label => `<tr><th scope=row>${label}`)
    .concat(`<tr><th scope=row ${carry}`).join('\n          ');
}

function detailLayout(oddsBasis, { target_cover, drop_share, carry_rate }, whatIf) {
  const billRate = (100 * carry_rate).toFixed(2) + '%';
  const closestHeading = '<h3>Closest priced peers</h3>';
  const valueHeading = '<h2>From value to farm decision</h2>';
  const panelStart = '<section class=panel>';
  const noRewardNote = '<small>No-reward net {sunkCost}</small>';
  const stressHeading = '<h3>Net if rewarded under stress</h3>';
  const endColumns = `</section>
    </div>`;
  return `<div class=toolbar>{back}<small id=detail-alerts><b>Radar alerts</b> · {alerts}</small>{comparePicker}{copyButton}</div>{radarNote}{header}<div class=detail-checks>{rankAudit}{interval}{breakdown}</div>
    <div class="detail columns plan">
      <section class=closest>${closestHeading}{peers}
        <small>{peerBasis}</small><small><b>Token-record score</b> {score} · ${oddsBasis}</small>
        <div id=farm-risk class="callout wash inset farm-risk"><b>{risk}</b> {mechanism}<br>Modeled stress loss {loss}
          <small>{stressNote}</small>${noRewardNote}{caution}</div>
      </section>
      ${panelStart}
        <h3>Net waterfall {planBadge} · {route}</h3>
        <small>Plan capital <b>{planCapital}</b> · {days} days</small>
        <table class=net-waterfall aria-label="Net waterfall in USD"><tbody>
          <tr><th scope=row>Reward value if received<td>{drop}
          <tr><th scope=row title="New token record within {days} days. Receipt depends on depositor eligibility.">× Launch odds · {oddsLabel}<td>{launchOdds}
          <tr><th scope=row>Expected reward<td>{expectedReward}
          ${waterfallCostRows(billRate)}
          <tr><th scope=row>Net if rewarded<td>{conditionalNet}
          <tr><th scope=row>Expected net<td>{net}
          <tr><th scope=row>Expected net per hands-on hour<td>{netHour}
        </tbody></table>
        <small title="All-in cost ÷ reward if received at this capital"><b>{breakEvenRule}</b></small>
        <small><b>{farmRule}</b> · ${target_cover}× all-in, no caution</small>
        <small>Expected net · {sensitivity}</small>
        {breakEvenLine}
      ${endColumns}
    <section class=panel id=steps><h2>Farm steps</h2>{planHeader}<div class=calendar>
      <button type=button id=plan-calendar aria-describedby=calendar-preview>Add plan to calendar (.ics)</button>
      <small id=calendar-preview>{calendar}</small></div>{steps}</section>
    <div class=detail-scenarios>
      <section class="panel plan" id=sensitivity><h3 title="Auto uses the selected launch odds, chain and hourly rate">Expected net by total capital</h3>
        {sensitivityTable}</section>{calibration}{compareNotes}{compare}
    </div>
    <div class="detail columns"><section class=panel><h2>How rank value is built</h2>{checkLine}<div class=eq>{equation}</div>{chart}
      <div class="build columns">{valueTable}${whatIf}</div>{peerBand}{scoreDrivers}
      ${stressHeading}{stressTable}
      <h3>Plan assumptions</h3><p>Gas {gas}/tx · Time \${hour}/h · Fees before claim {fees}</p>{oddsInput}
      <p>Depositor share for ${target_cover}× all-in cost <b>{needed}</b></p>{research}</section>
      ${panelStart}${valueHeading}
        <p>${(100 * drop_share).toFixed(0)}% depositor share · {planCapital} capital<small>{band}</small></p>
        <p>Net APR if rewarded <b>{netApr}</b></p>
        {metrics}<p>{dropFormula}</p>
      ${endColumns}<style>
      [data-board-detail=true] .topbar { min-height: 48px; background: var(--card); }
      #detail-alerts { margin-right: auto; font-size: 13px; }
      .toolbar{flex-wrap:wrap}
      .toolbar>a{white-space:nowrap}
      .toolbar label{display:flex;align-items:center;gap:8px;white-space:nowrap;min-width:0;flex:0 1 38%}
      .toolbar select { margin: 0px; }
      @media (max-width:640px){.toolbar label{flex-basis:100%}}
      .intro,.eq{display:flex;align-items:center;gap:12px}
      .intro{justify-content:space-between;padding-bottom:3px}
      .intro p{margin-top:2px}
      .intro h1{color:var(--heading);letter-spacing:-.025em}
      .intro p,.intro .badge{color:var(--muted)}
      .intro .badge{background:none;padding-inline:0;font-weight:650}
      .intro>:first-child{padding-right:12px;border-right:1px solid var(--line)}
      .intro>:nth-child(2){flex:1}
      .intro strong{display:block;font-size:32px;line-height:1.15}
      .intro>:first-child strong{font-size:26px;color:var(--muted)}
      .quote{text-align:right}
      .intro .quote strong{color:var(--heading);font-size:36px;letter-spacing:-.025em}
      #rank-audit{padding:2px 8px;margin-bottom:2px;background:var(--gain)}
      #rank-audit>div{column-gap:8px}
      .detail-checks{line-height:15px;padding-bottom:4px}
      #value-interval,#value-breakdown{padding-inline:8px}
      #value-interval small{font-size:13px}
      #value-interval > div:last-child b{background:none;box-shadow:none;color:var(--amber)}
      #value-interval{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 12px}
      #value-breakdown small { font-size: 13px; } /* Use the capture label size for both value lines. */
      #value-breakdown span { white-space: nowrap; /* Keep each labeled term together. */ }
      .quote small>b,.closest>small>b{color:var(--ink)}
      .eq{flex-wrap:wrap}
      .build,.eq,.farm-risk,.plan,.what-if output{margin-top:8px}
      .closest,.what-if{padding:16px;border-radius:8px}
      .closest{background:var(--card)}
      .closest th,.farm-risk .loss{white-space:nowrap;}
      .closest tr>:nth-child(2){text-align:left}
      :is(.plan,.what-if) h3{margin:0 0 4px}
      .plan h3{font-size:16px;line-height:20px}
      .plan h3 .badge{box-shadow:none}
      .plan { line-height: 1.2; }
      .plan :is(td,th){padding:1px 5px}
      .plan > section > small,.farm-risk small{font-size:13px;line-height:1.2}
      .plan .net-waterfall tr:nth-child(even){background:none}
      .plan .net-waterfall tr:nth-child(n+4):nth-child(-n+6) > *{border-bottom-color:transparent}
      .plan .net-waterfall tr:nth-child(n+4):nth-child(-n+6) td{color:var(--ink)}
      .plan .net-waterfall tr:nth-child(8){background:var(--gain)}
      .plan .net-waterfall tr:nth-child(8) td{font-size:16px}
      .farm-risk{background:var(--stripe);border-left:2px solid var(--line)}
      .farm-risk .badge{background:none;font-size:13px;color:var(--muted)}
      .what-if{background:var(--wash)}
      .what-if input{margin:0;accent-color:var(--green)}
      .what-if output{display:block}
      .stress tr>*{text-align:right}
      .net-waterfall tr:nth-child(8),.waterfall tr:last-child{font-weight:700;background:var(--gain)}
      #steps{margin-top:6px;padding:6px 16px}
      #steps #plan-calendar{padding:2px 8px}
      #calendar-preview{font-size:13px;line-height:16px}
      @media (min-width:900px){
        #steps{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:6px}
        #steps h2{grid-area:1/1}
        #steps>small:first-of-type{grid-area:2/1}
        #steps .calendar{grid-area:1/2/span 2;text-align:right;display:flex;flex-direction:column;align-items:end;gap:1px}
        #steps>small:not(:first-of-type),#steps .steps{grid-column:1/-1}
      }
      @media (min-width: 900px) and (max-width: 1000px) {
        #steps>small:first-of-type { font-size: 13px; line-height: 19.6px; }
      }
      #steps .steps { line-height: 16px; }
      #steps :is(th,td){padding:2px 3px}
      #steps th[scope=row]{font-weight:650}
      #steps tbody tr:nth-child(even){background:var(--stripe)}
      #steps thead th{background:var(--gain)}
      #steps tbody tr > *{border-bottom:0}
      #steps tbody th{color:var(--heading)}
      #steps tr>:nth-last-child(3){text-align:left}
      #steps tr>:last-child{padding-inline-start:6px}
      #steps tr>:nth-last-child(n+2){width:1%}
      #steps .step-check{padding-inline:2px}
      #steps .step-check input{width:16px;height:14px;margin:0;padding:0;accent-color:var(--green)}
      #step-progress,#exit-watch,#delay-cost{font-size:13px;line-height:16px}
      @media (min-width:950px){
        main:has(#compare) #steps>small:nth-of-type(2){grid-area:1/1/2/-1;justify-self:start;align-self:center;margin-inline:112px 200px}
        main:has(#compare) #step-progress{line-height:19.6px}
      }
      @media (max-width: 800px) {
        .intro{grid-template-columns:1fr auto;display:grid}
        .intro>:nth-child(2){grid-area:1/1}
        .intro .quote{grid-area:1/2/span 2}
        .intro>:first-child :is(strong,small){margin-right:4px;display:inline}
        .intro>:nth-child(1) strong{font-size:18px}
        .detail>.closest,#steps{padding:8px}
      }
      main:has(#sensitivity){padding-block-start:10px}
      .detail.plan{margin-top:0}
      .detail.plan > section{padding-block:6px 6px}
      .net-waterfall th{background:none;text-wrap:balance}
      .net-waterfall tbody tr:nth-child(2) > th{font-size:13px;line-height:1.2}
      #steps tbody tr:nth-child(2) > td:last-child{text-wrap:balance}
      @media (max-width:1000px) { #steps tbody td:last-child { font-size: 13px; } }
      #sensitivity{padding-block:4px;margin-top:6px}
      #sensitivity h3{font-size:15px;line-height:18px;margin-bottom:2px}
      #sensitivity .sensitivity{line-height:1.12}
      #sensitivity .sensitivity tbody tr > *{border-bottom:0}
      #value-calibration{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:0 8px;margin-top:1px;padding-inline:8px;font-size:13px;line-height:15px;box-shadow:none}
      #calibration-chart{display:block;fill:var(--muted)}
      #calibration-stats{grid-column:1/-1;text-align:left}
      @media (max-width:520px){#value-calibration{grid-template-columns:1fr}}
      #compare{margin-top:6px;padding:3px 8px;font-size:13px;overflow-wrap:anywhere;background:var(--card)}
      #compare table{table-layout:fixed}
      #compare thead th:first-child{width:29%;color:var(--heading)}
      #compare thead th:nth-child(2){width:24%}
      #compare :is(th,td){padding:0 4px;line-height:15px}
      #compare td{white-space:nowrap}
      #compare thead th{line-height:1.2;background:var(--gain)}
      #compare tbody tr:nth-child(even){background:var(--card)}
      #compare tbody tr > *{border-bottom:0}
      #compare tbody tr:is(:nth-child(6),:nth-child(11)){background:var(--stripe);font-weight:650}
      #compare .badge{font-size:13px;background:none;box-shadow:none}
      #compare tr>:not(:first-child){text-align:right}
      #compare-notes{margin-top:4px;padding:4px 8px;overflow-wrap:anywhere;background:var(--stripe)}
      #compare-notes small{line-height:16px;font-size:13px}
      #compare-verdict{margin-top:4px;background:none;box-shadow:none}
      #compare .delta{color:var(--muted);white-space:nowrap}
      @media (max-width:540px){#compare table{table-layout:auto}#compare td,#compare .delta{white-space:normal}}
      @media (min-width:900px){
        .detail-scenarios:has(#compare){display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);grid-template-rows:auto 1fr auto;column-gap:8px;align-items:start}
        #compare tbody .delta{display:inline-block;min-width:9ch;text-align:right}
        #compare{grid-area:1 / 2 / span 2;}
        :is(#compare,#sensitivity){margin-top:2px}
        #value-calibration{grid-area:2/1;margin-top:0}
        #compare-notes{grid-area:3 / 1 / auto / -1;padding-block:0;margin-top:1px}
        #compare-verdict{margin-top:0}
        #compare-sum{white-space:nowrap;}
        .detail-scenarios:has(#compare) #sensitivity{padding-inline:8px}
        .detail-scenarios:has(#compare) #sensitivity :is(th,td,small){font-size:13px}
        main:has(#compare){padding-top:3px}
        main:has(#compare) .toolbar{margin-bottom:2px}
        main:has(#compare) .detail-checks{padding-bottom:0}
        main:has(#compare) .detail.plan>section{padding:1px 12px}
        ${captureSelector('comparison')} .detail.plan th,
        ${captureSelector('comparison')} .detail.plan td { padding-block: 0px; }
        main:has(#compare) .farm-risk{margin-top:4px;padding-block:3px}
        main:has(#compare) #steps{padding:3px 6px;margin-top:3px}
        main:has(#compare) #steps :is(th,td){padding-block:0}
        main:has(#compare) #steps .steps{line-height:1.2;margin-top:2px}
      }
      .sensitivity tr > * { text-align: right; }
      .sensitivity td:not(:first-child) span { display: inline-block; padding-right: 1.25em; position: relative; }
      .sensitivity span i { font-style: normal; right: 0; position: absolute; }
      .detail .band > em[style="left:100%"] { margin-left: -2px; }
      .detail svg g[transform] { translate: 1px 0; }
    </style>`.trimEnd();
} // detailLayout
// The board shares the model equation and assumptions with the detail view.
function buildBoardLayout({ equation, accountingBar, below, report }) {
  const coverage = '{total} protocols = {ranked} ranked ({watchRanked} watchlist + {outside} others)';
  const screenTypes = 'CEX {cex} · bridge {bridge} · staked/wrapped {wrapped} · Restaked BTC {restaked} · exchange product {exchange}';
  const reportAssumptions = svgText(report.boardAssumptions);
  const topFarm = '<summary>Top farm, basket &amp; chart</summary>{featured}';
  const boardParityProof = '<span>Watchlist <b>{covered}/{watch}</b></span><span>Board parity <b>{parity}</b></span>';
  const rebuildProof = '<p>{status} · rebuilt rows {equality} embedded board.json rows · {parity} rows matched · {checksLink} · digest <code>{digest}</code></p>';
  const valueChecks = '{checkLine}{walkLine}{launchLine}';
  const cover = `<header class=cover>
    <div class=cover-intro><div id=board-summary>
      <section class=board-heading><h1>{ranked} without token records, by implied value</h1>{tradingCohort}
        <small>No record ≠ no token: status is inferred from snapshot fields</small></section>
      <small class=formula>${equation}{valueMix}{capComparison}</small>{worked}
      <div class="board-proof caption">
        ${boardParityProof}
        ${[['Protocol test', 'holdout', 'Grouped by ticker and scored per protocol.'], ['Walk-forward', 'forward', 'Scored per protocol in date order.']].map(([name, field, basis]) =>
          `<span title="${basis} Median miss / ${100 * radar.model.value_coverage}% band hits / Spearman. ${holdoutGloss}">${name} <b>{${field}}</b></span>`).join('\n        ')}
        ${`<span title="{launchLabel}">${radar.model.farm_days}-day launch odds <b>{oddsBasis}</b></span>`}
      </div></div>{movers}{split}</div><div class=cover-bottom><div>{alertStrip}</div>{radarLine}</div>{rankStability}{validation}
    </header>`;
  return `${cover}
    <div class="toolbar fields"><label>Search<input data-field=q type=search value="{search}"></label>{filters}
      <button type=button id=pinned-filter aria-pressed={pinsOnly}>Pinned {pinCount}</button>{moreFilters}{assumptions}
      <details class=context><summary>Coverage &amp; audits</summary><section class="plan-fields panel columns">
        ${rebuildProof}{parityDetail}<p>{holdoutCheck}</p>
        <small id=coverage-ledger><b>COVERAGE LEDGER</b> · ${coverage}
        + {tokens} token records + {products} product screens (${screenTypes}){noTvl}</small>
        ${valueChecks}${accountingBar}
        <p>{outside} outside watchlist · ${below} with TVL below ${model.usd(snapshot.floor_usd)}</p>
        <p><strong>{farmCount} FARM</strong>{typicalFarm}</p><div class="audits legend">{auditLinks}</div>
        <details><summary>Model &amp; sensitivity</summary><p>${reportAssumptions}</p></details>
      </section></details>{csv}{copyButton}
    </div>{filterContext}{alertRules}
    <div class='board-grid'>
      <details class=highlights{open}>${topFarm}</details>
      {summary}{filteredTable}{checklist}{alerts}{boardTable}
    </div>{familySummary}
    <style type=text/css>
      .scope-summary, .board-proof, #alert-strip { display: flex; flex-wrap: wrap; column-gap: 16px; row-gap: 0; }
      #alert-strip { line-height: 16px; color: var(--muted); overflow-wrap: anywhere; }
      .cover-bottom{display:flex;flex-wrap:wrap;gap:0 8px}
      .cover-bottom>div{max-width:100%}
      #validation-strip{display:flex;gap:12px;align-items:center;overflow-x:auto;white-space:nowrap;
        padding:2px 8px;border-radius:4px;background:var(--wash);color:var(--muted);font-size:13px;line-height:16px}
      #validation-strip b{color:var(--heading)}
      #radar-signals{color:var(--ink);font-size:13px;line-height:16px}
      #value-mix{display:inline-block;margin-left:12px;color:var(--ink);font-size:13px}
      #rank-stability{display:none;color:var(--ink);font-size:13px;line-height:16px}
      #alert-strip a,.alerts a{color:var(--green);text-decoration:underline;text-underline-offset:3px}
      .board-proof { margin-block: 8px; line-height: 16px; }
      #board-summary>:is(.formula,p){margin-top:8px}
      #biggest-movers{align-self:start;padding:4px 10px;border-radius:4px;background:var(--wash);
        font-size:13px;line-height:15px;overflow-wrap:anywhere}
      #biggest-movers :is(small,h2){line-height:inherit;font-size:inherit}
      #biggest-movers ul{padding:0;list-style:none}
      #biggest-movers a{color:var(--green);text-decoration:underline;text-underline-offset:3px}
      #capital-split{grid-column:1/-1;justify-self:end;width:min(100%,440px);margin:0 0 8px auto;line-height:16px}
      #capital-split header{display:flex;align-items:center;justify-content:space-between;gap:4px}
      #capital-split h2{font-size:14px}
      #capital-split input{width:86px;height:23px;padding-inline:4px}
      #capital-split :is(th,td){padding:1px 0;font-size:13px}
      #capital-split :is(th,td):not(:first-child){text-align:right}
      #capital-split small{font-size:13px}
      #capital-split tbody span{display:block;overflow-wrap:anywhere}
      .split-note { overflow-wrap: anywhere; }
      #family-summary{width:min(100%,560px);margin-block:8px;font-size:13px;line-height:1.2}
      #family-summary header{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:0 4px}
      #family-summary h2{font-size:14px}
      #family-summary small{font-size:inherit}
      #family-summary :is(th,td){padding:2px 4px}
      #family-summary td:last-child{overflow-wrap:anywhere}
      #family-summary th[scope=row]{background:transparent}
      #family-summary tr>:is(:nth-child(2),:nth-child(3)){text-align:right}
      #family-summary a{color:var(--green);text-decoration:underline}
      @media (min-width:1024px) and (max-width:1100px){
        main:has(#portfolio){position:relative}
        main:has(#portfolio) #family-summary{
          position:absolute;top:4px;right:6px;width:242px;margin:0;padding:2px 3px;
          border:1px solid var(--line);border-radius:4px
        }
        .family-summary-scroll{max-height:62px;overflow-y:auto;scrollbar-width:thin}
        #family-summary table{table-layout:fixed}
        #family-summary thead{position:sticky;top:0}
        #family-summary :is(th,td){padding:0 2px}
        #family-summary tr>:is(:nth-child(2),:nth-child(3)){padding-inline:1px}
        #family-summary thead th:first-child{width:47px}
        #family-summary thead th:nth-child(2){width:54px}
        #family-summary thead th:nth-child(3){width:49px}
      }
      @media (min-width: 1440px) {
        ${captureSelector('movers')} .topbar { min-height: 42px; }
        #rank-stability{display:block;position:absolute;top:15px;left:159px;white-space:nowrap}
        ${captureSelector('movers')} #view { padding-top: 2px; }
        ${captureSelector('movers')} #view .fields { margin-block: 3px 2px; }
        ${captureSelector('movers')} #view .highlights { margin-bottom: 0; }
        .cover-intro:has(#biggest-movers){position:relative;display:grid;grid-template-columns:minmax(0,1fr) 374px;gap:16px}
        ${captureSelector('movers')} .board-proof{column-gap:10px;margin-block:0}
        ${captureSelector('movers')} #board-summary .formula,
        ${captureSelector('movers')} #board-summary p{margin-top:2px}
        ${captureSelector('movers')} #biggest-movers{padding-block:2px;line-height:14px}
        .cover-intro:has(#biggest-movers) #capital-split[data-compact]{position:absolute;right:390px;top:0;width:192px;padding:4px 6px;margin:0}
        .cover-intro:has(#biggest-movers) #capital-split[data-watch-note][data-compact] { top: -16px; }
        .cover-intro:has(#biggest-movers):has(#capital-split[data-compact]) #board-summary>:is(.board-heading,.formula,p){padding-right:198px}
        #capital-split[data-compact] :is(th,td){padding-block:0}
        #capital-split[data-compact] tbody span{width:70px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      } /* wide board */
      @media (max-width:1439px){#biggest-movers{margin-bottom:8px}}
      #act-now b, .scope-summary b, .board-proof b { font-weight: 650; color: var(--ink); }
      .scope-summary { column-gap: 24px; line-height: 24px; color: var(--muted); }
      #act-now b:last-child, .scope-summary b { font-size: 16px; }
      main:has(.cover) { padding-top: 16px; }
      main:has(#portfolio){padding:9px 10px}
      .fields { position: relative; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); align-items: end; margin-top: 8px; }
      .fields>details>summary,.fields .export,.fields :is(#copy-view,#pinned-filter){line-height:30px;padding:0 8px;border:1px solid var(--line);border-radius:4px;white-space:nowrap}
      :is(.pin,#pinned-filter){font:inherit;cursor:pointer;color:var(--green);background:var(--card)}
      .pin{font-size:18px;line-height:20px;padding:0 3px;border:1px solid transparent;border-radius:4px}
      :is(.pin,#pinned-filter)[aria-pressed=true]{background:var(--gain);border-color:var(--green);font-weight:700}
      :is(.pin,#pinned-filter):focus-visible{outline:2px solid var(--green);outline-offset:2px}
      .fields .export{text-align:center}
      .fields:has(+ .filter-context #view-fragment){margin-bottom:0}
      .filter-context{display:flex;flex-wrap:wrap;align-items:start;gap:0 8px;font-size:13px;line-height:15px}
      .filter-context details{max-width:100%;color:var(--muted)}
      #filter-audit{padding-block:0}
      #filter-audit span:last-child{white-space:normal}
      #alert-rules{display:grid;gap:4px 12px;margin-block:2px;padding:3px 8px;background:var(--wash);border-radius:4px}
      .plan-fields #alert-rules{grid-column:1/-1;margin:0}
      #rule-form{display:flex;align-items:center;gap:6px}
      #rule-form label{color:var(--ink);font-weight:700;white-space:nowrap}
      #rule-form input{height:24px}
      #rule-form button{font:inherit;color:var(--green);background:var(--card);border:1px solid var(--line);border-radius:4px;padding:2px 8px;cursor:pointer}
      #alert-rules small,.rule-results{line-height:16px;overflow-wrap:anywhere}
      .rule-results a{display:block;color:var(--green);text-decoration:underline;text-underline-offset:3px}
      .rule-results [aria-current]{font-weight:700}
      .board [data-rule-match] td{background:var(--gain)}
      .board [data-rule-match] td:first-child{box-shadow:inset 3px 0 var(--green)}
      @media (min-width:920px){
        #view>#alert-rules{grid-template-columns:minmax(0,400px) minmax(0,1fr);align-items:center}
        #view>#alert-rules .rule-results{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:0 16px}
      }
      @media (min-width:721px) and (max-width:919px){.fields{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @media (min-width:920px){
        .fields>label{gap:8px;display:flex;align-items:center}
        .fields > label > * { margin: 0; } }
      @media (min-width:920px) and (max-width:1439px){
        .fields{grid-template-columns:repeat(3,minmax(0,1fr)) minmax(190px,1fr) auto}
      }
      @media (min-width: 1440px) {
        .fields{column-gap:4px;grid-template-columns:minmax(109px,1fr) minmax(140px,1.25fr) minmax(140px,1fr) minmax(150px,1.3fr) repeat(6,auto)}
      } /* The compact intermediate layout reserves a wider chain picker. */
      @media all and (max-width: 1100px) {
        [data-rule=watch] > .next-action, .board td:first-child small { font-size: 13px; }
        ${captureSelector('portfolio')} .board-grid .decision{display:none}
      } /* Match the masthead width on the full board. */
      .board .decision{display:flex;justify-content:flex-end;font-size:13px;line-height:1.2}
      .board .decision b{color:var(--ink)}
      @media (max-width: 1280px) {
        html:not([data-board-portfolio=true]) .board-grid .board td.value { padding-bottom: 16px; }
        .board .value-drivers { display: none; }
      }
      @media (max-width:720px){
        .fields{grid-template-columns:repeat(2,minmax(0,1fr));}
        .fields > details > summary, .fields .export, .fields :is(#copy-view,#pinned-filter) {
          line-height: 18px; padding-block: 6px; white-space: normal;
        } }
      .radar-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,174px),1fr));gap:8px 16px;margin-block:4px}
      .radar-fields input{margin-top:2px;height:26px}
      #act-now{margin-top:4px;line-height:18px}
      .alerts{padding-block:6px}
      .alerts ol{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr));gap:2px 16px;padding:4px 0 0;list-style:none}
      .alerts li{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:baseline;gap:0 8px;border-top:1px solid var(--line);padding-top:2px;overflow-wrap:anywhere}
      .alerts a{font-weight:700}
      .alert-trigger { display: flex; flex-direction: row-reverse; text-align: right; gap: 8px; }
      .alert-trigger b { color: var(--ink); white-space: nowrap; min-width: 7ch; }
      .next-action { color: var(--ink); grid-column: 1 / -1; }
      @media (min-width:980px){.alerts ol{grid-template-columns:1.18fr 1fr}}
      #portfolio{padding-block:4px;margin-bottom:8px}
      #portfolio header{display:flex;align-items:baseline;gap:4px 12px;flex-wrap:wrap}
      #portfolio header a{margin-left:auto;color:var(--green);text-decoration:underline;text-underline-offset:3px}
      .portfolio-proof{display:flex;flex-wrap:wrap;justify-content:space-between;gap:0 8px}
      #value-backtest,#factor-ablation{color:var(--ink);font-size:13px;line-height:16px;overflow-wrap:anywhere}
      #portfolio :is(th,td){padding:2px 6px;white-space:nowrap}
      #portfolio tr>:not(:first-child){text-align:right}
      .portfolio-scroll{overflow-x:auto}
      .budget-controls,.budget-controls label,#budget-result>div{display:flex;align-items:center;flex-wrap:wrap;gap:0 12px}
      .budget-controls{margin-block:4px}
      .budget-controls input{width:112px;height:24px;margin:0}
      #budget-result{overflow-wrap:anywhere}
      #budget-result>small{font-weight:700;color:var(--ink)}
      #stress-result{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,350px),1fr));gap:4px 12px;align-items:center;
        margin-top:4px;padding-top:2px;border-top:1px solid var(--line)}
      #stress-result :is(th,td){padding-block:0}
      #stress-break-even{margin-top:4px}
      #stress-break-even b{color:var(--ink)}
      #schedule-result{margin-top:4px;padding-top:2px;border-top:1px solid var(--line);font-size:13px;line-height:16px;overflow-wrap:anywhere}
      #schedule-result small{font-size:inherit}
      #schedule-result b{color:var(--ink)}
      .schedule-positions{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,390px),1fr));gap:4px 16px}
      @media (min-width:980px) and (max-width:1100px){
        main:has(#stress-result){padding-block:5px 1px}
        #alert-rules+.board-grid:has(.highlights:not([open]) + .scope-summary){display:grid;grid-template-columns:auto minmax(0,1fr);column-gap:8px;align-items:center}
        #alert-rules+.board-grid:has(.highlights:not([open]) + .scope-summary)>:nth-child(n+3){grid-column:1/-1}
        main:has(> #alert-rules) .fields{margin-bottom:0}
        #view-fragment:has(.rule-fragment){line-height:15px}
        #view>#alert-rules{margin-block:0}
        #alert-rules+.board-grid .checklist{margin-block:1px;padding-block:4px}
        #alert-rules+.board-grid :is(.alerts,#portfolio){margin-bottom:1px}
        #alert-rules+.board-grid .alerts{padding-block:5px}
        #alert-rules+.board-grid .scope-summary{padding-block:2px}
        main:has(#stress-result) :is(.formula,.board-proof,.fields,.highlights){margin-block:4px}
        ${captureSelector('portfolio')} #view .board-proof { margin-bottom: 0; }
        ${captureSelector('portfolio')} #view .fields { margin-block: 0; }
        ${captureSelector('portfolio')} #view .highlights { margin-block: 0; }
        #portfolio #stress-result,#portfolio #schedule-result{margin-top:2px}
        main:has(#stress-result) .scope-summary{padding-block:2px}
        ${captureSelector('portfolio')} #view .radar-fields { margin-block: 2px; }
        ${captureSelector('portfolio')} #view #act-now { margin-top: 2px; }
        main:has(#stress-result) .checklist li{padding-block:0;line-height:15px}
        main:has(#stress-result) .alerts li{line-height:17px}
        #portfolio .portfolio-table :is(th,td){padding-block:1px}
        #schedule-result{line-height:15px}
        ${captureSelector('portfolio')} .board thead th{padding-block:0}
      }
      .featured{
        display: grid; align-items: start; gap: 24px; grid-template-columns: minmax(0, 32fr) minmax(0, 68fr);
        & small { line-height: 16px; }
        a[href*="section"]{display:inline-block;margin-top:2px}
      }
      .featured h2{margin-bottom:4px}
      #farm-verdicts{display:inline-block;color:var(--ink);font-size:13px}
      .featured a + #farm-verdicts{margin-left:12px}
      .cap-holdouts {
        grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 24px;
        padding: 2px 8px; border-top: 1px solid var(--line); color: var(--muted);
        font-size: 13px; line-height: 16px;
      }
      .cap-holdouts b { color: var(--ink); }
      .preview .steps{
        margin:0;line-height:16px;
        :is(th,td){padding-block:2px}
        tbody tr:last-child>*{border:0}
      }
      @media (min-width: 1360px) { .highlights > summary { display: none; } }
      @media (min-width: 1440px) {
        .featured.with-cap-miss{row-gap:2px}
      }
      @media (max-width: 800px) {
        .featured { grid-template-columns: minmax(0,1fr); }
      }</style>`;
} // buildBoardLayout
// Build the report panels and the evidence used by the browser checks.
function modelReport({ ablation, bands, pooling, scoreInputs, dates, stress, plots, equation }, { families, fit, priced, model: config }) {
  const splits = ['LOO', 'Tracking-date holdout',
    'Family hold-out'];
  const decimal = (value, digits = 3) => value.toFixed(digits);
  const signed = value => `${value > 0 ? '+' : ''}${decimal(value)}`;
  const verdict = ({ kept }) => kept == null ? 'BASELINE' : kept ? 'KEPT' : 'NOT KEPT';
  function termStatus(term) {
    if (term.shipped) return term.kept ? 'SHIPPED · KEPT' : 'Shipped, but missed the audit rule';
    return verdict(term);
  } // Shipped terms identify the audit result explicitly.
  const fitBasis = fit.k === Infinity ? `Pooled ×${decimal(fit.base)}` : 'Family multiples';
  const shrinkageTau = pooling.tau ?? '∞';
  const shareField = '<label>Depositor share of supply <b></b><input name=share type=range min=0 max=100 step=.1></label>';
  const header = first => [first].concat(splits);
  const familyLabels = new Map(families);
  const multiple = value => `×${decimal(value, 2)}`;
  const bandMultipliers = bands.map(({ label, multipliers }) => [label, multipliers.map(multiple).join('–')].join(' '));
  const farmNote = `Auto maximizes expected net across $500, $2,500 increments and the cap, the smaller of $100K and 1% of snapshot TVL. Ties choose less capital. All-in cost includes gas, fees, time and capital carry. FARM requires odds-adjusted reward ≥ ${config.target_cover}× all-in cost and no caution. MARGINAL meets all-in cost without qualifying for FARM. SKIP falls below all-in cost. Net uses cent-rounded reward and cost components.`;
  const controlsNote = 'Search covers name, slug, category, family and chains. The chain filter also sets plan costs. Auto uses the cheapest gas among the first three listed chains. The basket takes shown FARM plans with positive expected net, highest first, within budget. Best farms and the basket exclude cautions such as CommunityV3. Sorting uses underlying values, missing last and ties by rank. Plan net rounds to cents.';
  const aprNote = `Gross drop APR if rewarded uses conditional market cap, ${config.drop_share * 100}% depositor share, ` +
    `carried TVL and tracked days capped at ${config.season_days}, plus the ${config.farm_days}-day plan.`;
  const dropBasis = 'Drop if rewarded = conditional market cap × depositor share × eligible dollar-days ÷ (carried TVL dollar-days + eligible dollar-days).';
  const report = { // Evidence also used by the dashboard controls.
    splits,
    cohorts: `${priced.length} priced token groups · Cap holdouts on ${dates.folds} tracking dates · ` +
      `${dates.first} to ${dates.last}`,
    termsNote: 'Miss = exp(median absolute log cap error). Keep on lower miss in ≥2 of 3 splits. ' +
      'Δ is vs the named reference. Shrunk pooling needs 3 wins to ship.',
    dropBand: ` (${config.cap_coverage * 100}% diagnostic drop band)`,
    coverageNote: `Cap bands use leave-one-token-out errors. The rank-value band centers on median log(actual cap ÷ implied value). Its radius is the distance at rank ⌈(n + 1) × ${config.value_coverage}⌉, capped at n, among sorted distances from that median. The board uses grouped holdout residuals. Each grouped test fold uses its own inner holdouts.`,
    oddsTest: 'Keep on higher AUC and lower Brier in ≥2 splits. ' +
      'Chance-level AUC is 0.5. Baseline Brier uses each fold’s training rate.',
    holdoutNote: 'Browser checks recompute the saved diagnostic metrics.',
    fitNotes: [ // Cap fit, pooling and rank-value calibration.
      `${fitBasis} at ${model.usd(config.ref_tvl)} · exponent ${decimal(fit.slope)} · elasticity ${decimal(1 + fit.slope)}.`,
      `Cap/TVL fit clips to ${config.ratio_floor}×…${config.ratio_cap}×. Family pooling uses ${config.family_prior}/(peers + ${config.family_prior}) prior weight after three internal checks.`,
      `Conditional-cap LOO multipliers · ${bandMultipliers.join(' · ')}.`,
      `Shrinkage τ ${shrinkageTau} · unseen families get zero adjustment.`,
      `Rank calibration fits log(actual cap ÷ (conditional cap × token-record score)). Ridge is ${config.rank_ridge} for family and ${config.rank_feature_ridge} for multichain status and clipped 7d trend.`,
      `The TVL ridge estimates log(cap ÷ (0.25 × TVL)) using size, family, growth, multichain status and age. It shares the product haircut. Inner folds minimize median absolute log miss over blend weights from 0 to 1 in eighths. The all-data weight is ${100 * fit.blendWeight}%.`,
      `Refit ranks use the central 80% of ${config.rank_refits} seeded refits with the all-data blend weight fixed.`
    ], // fitNotes
    rules: `Haircut ${multiple(config.product_haircut)} for Liquid Staking, Liquid Restaking or version-suffixed names, ${multiple(1)} otherwise. ` +
      'Receipt tokens can obscure governance token status, and versions can share a token. The dollar output is rounded and floored at $1.',
    scoreNote: '7d drift = 1 + TVL change ÷ 100. ' +
      `Change is clipped to ${config.growth_floor}%…${config.growth_cap}% with 0% for missing values. Score coefficients are rounded.`,
    terms: [header('Term / reference').concat('Verdict'), ablation.map(term => [
      [term.name, term.reference && `vs ${term.reference}`],
      ...term.values.map((value, index) => [`${decimal(value)}×`, term.change && `Δ ${signed(term.change[index])}`]),
      [termStatus(term), term.wins != null ? `${term.wins}/3 improve` : '']
    ])], // terms
    pooling: ['Family|Peers|Cap log adjustment|Rank family factor', pooling.families.map(f =>
      [familyLabels.get(f.family), f.n, signed(f.adjustment), multiple(fit.rankScale(f.family))])],
    weights: ['Input|Weight', fit.score.w.flatMap((weight, i) => fit.score.active[i] ? [[scoreInputs[i], weight.toFixed(4)]] : [])],
    oddsNote: `Ridge ${fit.score.ridge} · ${fit.score.with_record}/${fit.score.n} have a token ID, symbol or market cap.`,
    boardAssumptions: `${controlsNote} ${farmNote} ${aprNote} ${stress}`,
    whatIf: `<form class=what-if>
      <h3>Pro-rata what-if</h3>
      <label>Plan capital <b></b><input name=deposit type=range min=.01 step=.01></label>
      ${shareField}
      <output></output><small>${dropBasis}</small></form>`,
    whatIfResult: '<b>{drop}</b> drop if rewarded<small>{band}</small><small>{cost} all-in · {net} expected net</small><small>Break-even reward · <b>{breakEven}</b></small><small>Break-even odds · <b>{breakEvenOdds}</b></small>'
  };
  const { termsNote, terms, rules, fitNotes, pooling: familyTable, oddsNote, weights, ...page } = report; // Panel-only fields
  const haircutNotes = [rules];
  const panelData = [
    ['Conditional-cap diagnostics', [termsNote], terms],
    ['Rule-based haircut', haircutNotes],
    ['Value fit', fitNotes, familyTable] as const,
    ['Token-record coefficients', [oddsNote], weights] as const,
  ] as const;
  const [termsPanel, rulesPanel, fitPanel, weightsPanel] = panelData.map(([heading, notes, rows]) => {
    const body = '<p>' + notes.map(svgText).join('<p>');
    const contents = rows && tableMarkup(rows[0], rows[1].map(row => row.map(cell => Array.isArray(cell)
      ? `<b>${svgText(cell[0])}</b>${cell[1] ? `<small>${svgText(cell[1])}</small>` : ''}` : svgText(cell))));
    return panelMarkup(heading, body + (contents || ''));
  });
  const { frame, dots } = plots.calibration;
  const calibrationDots = dots.map(({mark}) => mark).join('');
  const calibration = panelMarkup('Held-out fits vs snapshot market cap',
    `<p>Leave one token out · parity line${frame}${calibrationDots}</svg>`);
  const scoreNote = `<small>${svgText(report.scoreNote)}</small>`;
  const scorePanel = panelMarkup('Token-record score · {verdict}', '<p>' + svgText(report.oddsTest) + '{odds}');
  const coveragePanel = panelMarkup('Cap miss and band coverage', '{capTests}<p>' + svgText(report.coverageNote));
  const reportLayout = `<h1>Model &amp; checks</h1><small>${svgText(report.cohorts)}</small>
    <div class=panel>${equation}${scoreNote}
      <p class="proof callout wash inset">{holdoutCheck}<small>${svgText(report.holdoutNote)}</small>{checkLine}{walkLine}{launchLine}
      <small>Walk-forward orders first-tracked dates and uses strictly earlier rows for fitting, blend selection and median-centered bands. The second quarter seeds the residuals. Cap and TVL come from one snapshot. The 0.25× TVL baseline uses its own residuals.</small></div>
    {termEvidence}<div class="evidence columns model-grid"><div>${termsPanel}
      ${scorePanel}</div>
      <div>${calibration}${coveragePanel}${rulesPanel}</div>
    </div><div class="evidence columns">${fitPanel}<section class=panel id=checks><h2>In-browser self-checks · {checkCount}</h2>{browser}</section></div>${weightsPanel}
    <style>.term-check :is(th,td){padding-inline:4px}
      .checks{padding:0}
      .checks li{display:flex;gap:8px;padding-block:8px;border-bottom:1px solid var(--line)}
      .checks code{margin-left:auto}
      @media not all and (max-width: 1100px) {
        .model-grid { grid-template-columns: 3fr 2fr; }
      }</style>`;
  return { ...page, layout: reportLayout };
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

function scoreFit(train, fit, families, ageOf) {
  const ages = train.map(q => ageOf(q.p)).filter(age => age != null).sort((a, b) => a - b);
  const middle = ages[ages.length >> 1] ?? 365;
  const keys = families.slice(0, -1);
  const vector = q => tokenFeatures(q.p, ageOf(q.p) ?? middle, keys).map((x, i) => fit.active[i] ? x : 0);
  const points = train.map(q => ({ x: vector(q), y: q.y }));
  const weights = fitLogit(points, null, 25, fit.ridge);
  return q => fit.active[0] ? sig(dot(weights, vector(q))) : 1;
}

function scorePredictions(folds, fitScore) {
  return folds.map(({ train, test }) => {
    const predict = fitScore(train);
    const rate = train.reduce((sum, q) => sum + q.y, 0) / train.length;
    return { rate, test: test.map(q => [q.y, predict(q)]) };
  });
}

function scoreDiagnostics(folds) {
  const predictions = folds.flatMap(({ rate, test }) => test.map(([y, s]) => ({ y, s, rate })));
  const positive = predictions.filter(q => q.y), negative = predictions.filter(q => !q.y);
  let wins = 0;
  for (const a of positive) for (const b of negative) wins += a.s > b.s ? 1 : a.s === b.s ? .5 : 0;
  const brier = key => predictions.reduce((sum, q) => sum + (q[key] - q.y) ** 2, 0) / predictions.length;
  const comparisons = positive.length * negative.length;
  const auc = wins / comparisons;
  const flatAuc = 0.5; // With an intercept alone, every pair ties.
  const [brierScore, flatBrier] = ['s', 'rate'].map(brier);
  return { n: predictions.length, auc, flatAuc,
    brier: brierScore, flatBrier, win: flatAuc < auc && flatBrier > brierScore };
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
    .map(p => ({ p, f: familyByCategory.get(p.category) || 'infra', y: Number(accounting.hasRecord(p)) }));
  const fitScore = train => scoreFit(train, fit.score, families, ageOf);
  const scoreSplits = [leaveOneOut(scorePoints), datedFolds(scorePoints), familyFolds(scorePoints)];
  const scoreFolds = scoreSplits.map(folds => scorePredictions(folds, fitScore));
  const scores = scoreFolds.map(scoreDiagnostics);
  const splits = [leaveOneOut(points), datedFolds(points), familyFolds(points)];
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const median = values => quantile(values, .5);
  const error = (q, prediction) => Math.log(q.mcap) - prediction;
  const miss = errors => Math.exp(median(errors.map(Math.abs)));
  const assess = make => splits.map(folds => miss(folds.flatMap(fold => {
    const { train } = fold;
    const predict = make(train);
    return fold.test.map(q => error(q, predict(q)));
  })));

  const flat = train => {
    const logMultiple = median(train.map(q => Math.log(q.mcap / q.tvl)));
    return q => Math.log(q.tvl) + logMultiple;
  };
  function curve(carried, byFamily = false, extra = () => [], prior = 0) {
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
        const features = q => [size(q), ...extra(q)];
        const means = features(group[0]).map((_, i) => mean(group.map(q => features(q)[i])));
        const y = mean(group.map(target));
        for (const q of group) centered.set(q, { x: features(q).map((x, i) => x - means[i]), y: target(q) - y });
      }
      const [rawSlope, ...weights] = byFamily
        ? leastSquares(train, q => centered.get(q).x, q => centered.get(q).y)
        : leastSquares(train, q => [1, size(q), ...extra(q)], target).slice(1);
      const slope = Math.max(-.9, Math.min(.2, rawSlope));
      const effect = q => extra(q).reduce((sum, value, i) => sum + value * weights[i], 0);
      const intercept = group => mean(group.map(q => target(q) - slope * size(q) - effect(q)));
      const pooled = intercept(train);
      const intercepts = new Map([...groups].map(([key, group]) =>
        [key, (group.length * intercept(group) + prior * pooled) / (group.length + prior)]));
      return q => Math.log(tvl(q)) + (intercepts.get(q.f) ?? pooled) + slope * size(q) + effect(q);
    };
  }

  const spot = curve(false);
  const carried = curve(true);
  const conditional = Number.isFinite(fit.k) ? curve(true, true, undefined, fit.k) : carried;
  function innerFolds(train) {
    return leaveOneOut(train).map(({ train: inner, test: [point] }) => {
      const predict = conditional(inner);
      return { point, error: error(point, predict(point)), groups: pooling.residuals(inner, predict) };
    });
  }

  const bandLevels = Array.from(new Set([config.cap_coverage, config.value_coverage]));
  const bounds = (errors, level) => [quantile(errors, (1 - level) / 2), quantile(errors, (1 + level) / 2)];
  const capFolds = splits.map(folds => folds.map(({ train, test }) => {
    const inner = innerFolds(train);
    const pooledFit = pooling.fit(train, conditional, inner, median);
    const base = conditional(train);
    const flatFit = flat(train);
    const calibration = inner.map(fold => fold.error);
    return {
      bounds: bandLevels.map(level => bounds(calibration, level)),
      test: test.map(q => [Math.log(q.mcap), base(q), flatFit(q)]),
      pooledErrors: test.map(q => error(q, pooledFit.predict(q)))
    };
  }));
  const pooled = capFolds.map(folds => miss(folds.flatMap(fold => fold.pooledErrors)));
  const fullInner = innerFolds(points);
  const bands = bandLevels.map((level, i) => ({
    level,
    label: `${level * 100}% diagnostic cap band`,
    multipliers: bounds(fullInner.map(fold => fold.error), level).map(Math.exp),
    counts: capFolds.map(folds => ({
      n: folds.reduce((n, fold) => n + fold.test.length, 0),
      inside: folds.reduce((n, fold) => n + fold.test.filter(([actual, predicted]) => {
        const [low, high] = fold.bounds[i];
        return actual - predicted >= low && actual - predicted <= high;
      }).length, 0)
    }))
  }));
  const fullPooling = pooling.fit(points, conditional, fullInner, median);

  const rows = [];
  function add(name, values, compare = rows[rows.length - 1]) {
    const change = compare && values.map((value, i) => value - compare.values[i]);
    const wins = change?.reduce((total, delta) => total + Number(delta < 0), 0);
    const row = { name, values, change, reference: compare?.name, wins, kept: change ? 2 <= wins : null };
    rows.push(row);
    return row;
  }
  const baseline = add('Flat median cap / TVL', assess(flat));
  const size = add('TVL size curve', assess(spot));
  const carryMiss = assess(carried);
  const momentum = add('7d TVL carry', carryMiss, size);
  const retained = momentum.kept ? momentum : size;
  const familyValues = assess(curve(momentum.kept, true));
  const family = add('Family-specific peer multiple', familyValues, retained);
  size.shipped = true;
  momentum.shipped = true;
  const current = Number.isFinite(fit.k)
    ? { name: 'Shipped conditional cap curve', values: assess(conditional) }
    : momentum;
  add('PLACEBO · slug hash', assess(curve(momentum.kept, family.kept, q => [slugHash(q.p.slug)])),
    family.kept ? family : retained);
  const shrinkage = add('Family pooling (shrunk)', pooled, current); // Audit against the shipped curve.
  const caps = points.flatMap(q => [q.loo, q.mcap]).map(Math.log10);
  const low = Math.floor(Math.min(...caps)), high = Math.ceil(Math.max(...caps));
  const capTicks = Array.from({ length: high - low + 1 }, (_, i) => 10 ** (low + i));
  // A held-out family always receives a zero intercept and ties the base curve.
  const descriptions = [
    `Hold out one observation at a time (${scores[0].n} score records, ${points.length} priced token groups).`,
    'From the oldest ≈60% of dated observations, expand in tracking-date order and test each later tracking-date cohort using earlier cohorts ' +
      `(${scores[1].n} score records, ${bands[0].counts[1].n} priced token groups).`,
    `Hold out an entire family at a time (${scores[2].n} score records, ${points.length} priced token groups).`
  ];
  // The page independently derives metrics in this same display order.
  const heldOut = scoreFolds.map((score, i) => ({
    score, cap: capFolds[i].map(({ bounds, test }) => ({ bounds, test })),
    expected: [scores[i].auc, scores[i].brier, scores[i].flatBrier, current.values[i], baseline.values[i],
      ...bands.map(band => band.counts[i].inside), scores[i].n, bands[0].counts[i].n]
  }));
  return { ablation: rows, baseline: baseline.values, conditional: current.values, bands, scores, capTicks, descriptions, heldOut,
    pooling: { tau: Number.isFinite(fullPooling.tau) ? fullPooling.tau : null,
      families: fullPooling.families, kept: shrinkage.kept, adopt: 3 === shrinkage.wins },
    dates: { first: splits[1][0]?.date, last: splits[1].at(-1)?.date, folds: splits[1].length } };
}
