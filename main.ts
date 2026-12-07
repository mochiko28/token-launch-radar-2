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
// The seeded bootstrap in RadarModel.build uses this many draws.
const rankRefits = 40;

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
evidence.plots = chartEvidence(radar, evidence);
const trace = evidenceTrace(radar, rows, evidence);
evidence.cases = trace.cases;
evidence.falsification = trace.checks;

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
  writeEvidence(join(stage, 'dashboard'), trace);
  const boardJson = JSON.stringify({ rows });
  writeFileSync(join(stage, 'board.json'), boardJson + '\n');
  // Classic script data works when index.html is opened directly from disk.
  const defaults = { tab: 'board', scope: 'all', verdict: 'any', deposit: '0', budget: '50000', sort: 'rank', dir: 'asc' };
  const data = { snapshot, tables, evidence, defaults, filters: boardFilters(radar.rows), csvHeader: csvColumns(), digest: model.digest(rows),
    columns: boardColumns(), farmColumns: ['verdict', 'stake', 'net', 'net_apr', 'drop', 'all_in', 'mechanism', 'risk', 'round_trip', 'chain', 'hour'],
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
    'drop_if_launched_usd', 'all_in_cost_usd', 'mechanism', 'risk', 'round_trip_usd', 'plan_chain', 'hour_value_usd_per_hour'
  ].join(',');
}

function boardColumns() {
  return [['rank', 'Rank'], ['name', 'Protocol'], ['family', 'Family'], ['tvl', 'TVL'], ['growth', 'TVL 7d change'],
    ['age', 'Time tracked'], ['value', 'Implied value'], ['score', 'Token score'], ['apr', 'Launch drop APR'], ['net', 'Plan · net if rewarded']];
}

function boardFilters(rows) {
  const chains = [...new Set(rows.flatMap(r => r.p.chains))].sort().map(chain => [chain, chain]);
  return {
    scope: [['all', 'All ranked'], ['watch', 'Watchlist'], ['outside', 'Outside watchlist'],
      ['below', `TVL below $${snapshot.floor_usd.toLocaleString('en-US')}`], ['top', 'Ranks 1–20']],
    verdict: [['any', 'Any verdict'], ['farm', 'Farm'], ['marginal', 'Marginal'], ['skip', 'Skip'],
      ['profitable', 'Farm + net if rewarded > $0']],
    deposit: [['0', `Auto · ${radar.model.target_cover}× cover or $25K`], ['1000', '$1K'], ['10000', '$10K'],
      ['25000', '$25K'], ['100000', '$100K']],
    chain: [['', 'Any · auto plan chain'], ...chains],
    budget: [['10000', '$10K'], ['25000', '$25K'], ['50000', '$50K'], ['100000', '$100K']]
  };
}

function dashboardText(value) {
  return String(value ?? '—').replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
}

function chartEvidence({ rows, live, families, fit, model: config }, { capTicks, details }) {
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact' });
  const time = new Map([[30, '1m'], [180, '6m'], [365, '1y'], [730, '2y'], [1095, '3y'], [1825, '5y']]);
  const palette = ['#1b7561', '#3b65a7', '#ad5b26', '#8e4179', '#7c6719', '#5b5995', '#9e3f41', '#417580'];
  const colors = Object.fromEntries(families.map(([key], i) => [key, palette[i]]));
  const left = 66;
  const percent = value => (value * 100).toFixed(1) + '%';
  const scale = (v, ticks) => Math.min(1, Math.max(0, Math.log(v / ticks[0]) / Math.log(ticks.at(-1) / ticks[0])));
  function plot(right, bottom, xTicks, yTicks, axisX, axisY, formatX, formatY) {
    const x = value => left + scale(value, xTicks) * (right - left);
    const y = value => bottom - scale(value, yTicks) * (bottom - 14);
    const axes = { right, bottom, axisX, axisY,
      xTicks: xTicks.map(value => [x(value), formatX(value)]),
      yTicks: yTicks.map(value => [y(value), formatY(value)]) };
    const dot = (name, first, value, r, color = '#176549', ageNote = '') => {
      const cx = x(first), cy = y(value);
      const tooltip = `${name} · ${formatX(first)}${ageNote} · ${formatY(value)}`;
      return { name, cx, cy, r, mark: `<circle fill="${color}" opacity=".68" cx="${cx}" cy="${cy}" r="${r}"><title>${svgText(tooltip)}</title></circle>` };
    };
    return { axes, dot };
  }
  function frame({ right, bottom, axisX, axisY, xTicks, yTicks }, parity = false, width = right + 26) {
    const label = (text, x, y, anchor = 'middle') => `<text x="${x}" y="${y}" text-anchor=${anchor}>${text}</text>`;
    const vertical = xTicks.map(([x, text]) => `<path d="M${x} 14V${bottom}"/>${label(text, x, bottom + 15)}`);
    const horizontal = yTicks.map(([y, text]) => `<path d="M${left} ${y}H${right}"/>${label(text, left - 8, y + 3, 'end')}`);
    return `<svg class=scatter viewBox="0 0 ${width} ${bottom + 40}" role=img aria-label="${axisY} by ${axisX} (log)">
      <g class=grid>${vertical.join('')}${horizontal.join('')}</g>
      ${parity ? `<path class=diagonal d="M${left} ${bottom}L${right} 14"/>` : ''}
      ${label(axisX + ' · log', (right + left) / 2, bottom + 34)}
      <g transform="translate(12 ${bottom / 2}) rotate(-90)">${label(axisY + ' · log', 0, 0)}</g>`;
  }
  const svgText = dashboardText;
  const radar = plot(470, 323, [1, ...time.keys(), 2100], [.001, .003, .01, .03, .1, .3, 1],
    'Time tracked', 'Drop APR if launched', days => time.get(days) || `${days} days`, percent);
  radar.axes.xTicks = radar.axes.xTicks.slice(1, -1);
  function labelOptions({ cx, cy, name }) {
    const w = name.length * 8 + 4, h = 16;
    return [[15, -18], [-15, -18], [15, 6], [-15, 6], [25, -30], [-25, 20]].map(([dx, dy]) => {
      const x = cx + dx - (dx < 0 ? w : 0), y = cy + dy;
      const end = dx < 0 ? x + w : x;
      const text = dx < 0 ? `x="${end - 2}" text-anchor=end` : `x="${end + 2}"`;
      return { x, y, w, h, mark: `<path class=leader d="M${cx} ${cy}L${end} ${y + 8}"/><text ${text} y="${y + 12}">${svgText(name)}</text>` };
    }).filter(({ x, y }) => x >= left && x + w <= radar.axes.right && y >= 12 && y + h <= radar.axes.bottom);
  }
  const calibration = plot(590, 137, capTicks, capTicks, 'Actual market cap', 'LOO prediction', dollars.format, dollars.format);
  const familyLegend = families.map(([key, label]) =>
    `<span><i style="color:${colors[key]}"></i>${svgText(label)}</span>`).join('');
  const legend = `<figcaption><p><i></i><i></i>Implied value by bubble size</p>
    <div class=legend>${familyLegend}</div></figcaption>`;
  const trading = new Map(fit.points.map(point => [point.p.slug, point]));
  function decades(values) {
    const low = Math.floor(Math.log10(Math.min(...values)));
    const high = Math.max(low + 1, Math.ceil(Math.log10(Math.max(...values))));
    return Array.from({ length: high - low + 1 }, (_, i) => 10 ** (low + i));
  }
  const carriedTvl = ({ p, v }) => p.tvl_usd * v.drift;
  const xTicks = decades([...fit.points.map(q => q.tc), ...rows.map(carriedTvl)]);
  const curves = Object.fromEntries(families.map(([key]) => [key,
    [xTicks[0], xTicks.at(-1)].map(tvl => tvl * fit.families[key].multiple * (tvl / config.ref_tvl) ** fit.slope)]));
  const yTicks = decades([
    ...fit.points.flatMap(q => [q.mcap, q.loo]),
    ...Object.values(curves).flatMap(([start, end]) => [start * fit.band_low, end * fit.band_high]),
    // A dollar-rounded bound can be zero. The log axis shows it at the lower edge.
    ...rows.flatMap(({ v }) => [Math.max(1, v.low), v.high])
  ]);
  const size = plot(450, 246, xTicks, yTicks, 'Carried TVL', 'Market cap', dollars.format, dollars.format);
  const { axes } = size;
  const x = tvl => (left + scale(tvl, xTicks) * (axes.right - left)).toFixed(1);
  const y = cap => (axes.bottom - scale(cap, yTicks) * (axes.bottom - 14)).toFixed(1);
  const grayDots = fit.points.map(q => size.dot(q.p.name, q.tc, q.mcap, 2.4, '#8a9196').mark).join('');
  const ink = '#176247', blue = '#365f8b';
  const curveFrames = Object.fromEntries(Object.entries(curves).map(([key, [start, end]]) => {
    const right = axes.right;
    const [lowStart, lowEnd, highStart, highEnd] = [start * fit.band_low, end * fit.band_low,
      start * fit.band_high, end * fit.band_high].map(y);
    return [key, `<figure><h3>Size curve</h3>${frame(axes, false, 650)}
      <path fill="${ink}" fill-opacity=".14" d="M${left} ${lowStart}L${right} ${lowEnd}V${highEnd}L${left} ${highStart}Z"/>
      <path stroke="${ink}" stroke-width="2" d="M${left} ${y(start)}L${right} ${y(end)}"/>${grayDots}`];
  }));
  function sizeCurve({ p, v }, peers) {
    const marks = [];
    const comparisons = peers.slice(0, 5).map(slug => trading.get(slug)).sort((a, b) => b.mcap - a.mcap);
    const ticks = [];
    // The right rail preserves cap order and gives each name its own line.
    const gap = 22;
    let lastLabel = 18 - gap;
    for (const [i, q] of comparisons.entries()) {
      const actualX = +x(q.tc), actualY = +y(q.mcap), looY = +y(q.loo);
      // Shift the short mark sideways just enough to distinguish nearby peers' predictions.
      const tickX = [9, 17, -9, 25, -17, 33, -25].map(offset => actualX + offset)
        .find(tx => tx >= left && tx <= axes.right + 8 &&
          ticks.every(([px, py]) => Math.abs(tx - px) >= 8 || Math.abs(looY - py) >= 4)) ?? actualX;
      ticks.push([tickX, looY]);
      const labelY = Math.max(lastLabel + gap, Math.min(actualY, axes.bottom - gap * (comparisons.length - 1 - i)));
      lastLabel = labelY;
      const name = svgText(q.p.name);
      const fitName = q.p.name.length > 24 ? ' textLength="163" lengthAdjust="spacingAndGlyphs"' : '';
      marks.push(`<g stroke="${blue}"><title>${name} · ${dollars.format(q.mcap)} cap · ${dollars.format(q.loo)} LOO</title>
        <path opacity=".45" fill="none" d="M${actualX} ${actualY}H${axes.right + 10}L${axes.right + 26} ${labelY}"/>
        <path opacity=".6" fill="none" stroke-dasharray="2 2" d="M${actualX} ${actualY}H${tickX}V${looY}"/>
        <path stroke-width="2" d="M${tickX - 3.5} ${looY}h7"/>
        <circle fill="${blue}" cx="${actualX}" cy="${actualY}" r="3.2"/></g>
        <text fill="${blue}" font-size="13" x="${axes.right + 31}" y="${labelY + 4}"${fitName}>${name}</text>`);
    }
    const cx = x(carriedTvl({ p, v })), cy = y(v.implied);
    marks.push(`<g stroke="${ink}" stroke-width="2" fill="var(--card)">
      <title>${svgText(p.name)} · ${dollars.format(v.implied)} implied · ${dollars.format(v.low)}–${dollars.format(v.high)}</title>
      <path d="M${cx} ${y(v.low)}V${y(v.high)}"/><circle cx="${cx}" cy="${cy}" r="5"/></g>`);
    const miss = Math.exp(quantile(comparisons.map(q => q.err), .5));
    return `${marks.join('')}</svg>
      <figcaption><small><span style="color:#747d83">●</span> Fit set (${fit.points.length}) ·
      <span style="color:${ink}">▬</span> Curve + 50% band · <span style="color:${blue}">● ━</span> Peers (actual, held-out tick) ·
      <span style="color:${ink}">◯</span> This protocol + 50% band</small>
      Median miss for these peers is ${miss.toFixed(2)}× when each is held out.</figcaption></figure>`;
  }
  for (const row of rows) {
    const { p, v, rank, rlo, rhi, watch } = row;
    const detail = details[row.p.slug];
    detail.curve = sizeCurve(row, detail.peerSlugs);
    const money = model.usd;
    const band = (peers = []) => {
      const mark = (tag, n) => `<${tag} style="left:${Math.min(100, 100 * n / (v.high || 1))}%"></${tag}>`;
      return `<span class=band aria-hidden=true>${mark('i', v.low)}${mark('b', v.implied)}${peers.map(n => mark('em', n)).join('')}</span>`;
    };
    detail.peerBand = band(detail.peerCaps);
    const chainLimit = p.category?.length > 14 ? 1 : 2;
    const chains = p.chains.slice(0, chainLimit).join(', ') || 'Chain unreported';
    const chainSuffix = p.chains.length > chainLimit ? ` +${p.chains.length - chainLimit}` : '';
    const age = v.age == null ? '—' : v.age >= 365 ? `${+(v.age / 365).toFixed(1)}y` :
      v.age >= 30 ? `${Math.round(v.age / 30)}m` : `${v.age}d`;
    const growth = p.change_7d == null ? '—' : p.change_7d.toFixed(1) + '%';
    const valueRange = `${money(v.low)} – ${money(v.high)}`;
    detail.identity = `${dashboardText(p.category)} · ${dashboardText(chains)}${chainSuffix}`;
    detail.boardCells = `<td>${dashboardText(fit.families[v.family].label)}<td>${money(p.tvl_usd)}<td>${growth}<td>${age}
      <td class=value><b>${money(v.implied)}</b>${band()}<small>${valueRange}</small>
      <td>${(100 * v.time_factor).toFixed(0)}%<td>${(100 * v.apr).toFixed(1)}%`;
    const factors = [
      ['Snapshot TVL', p.tvl_usd], ['7d drift', v.drift], ['Peer multiple', v.fam_multiple],
      ['Size curve', v.size_mult], ['Token-record score', v.time_factor], ['Haircut', v.haircut]
    ];
    let running = 1;
    detail.waterfall = factors.map(([label, factor], i) => [label, i ? '×' + factor.toFixed(3) : money(factor), money(running *= factor)]);
    detail.equation = detail.waterfall.map(([label, value]) => `<div><small>${label}</small><b>${value.replace(/^×/, '')}</b></div>`).join('×');
    detail.launchValue = detail.waterfall[3][2];
    detail.weighted = detail.waterfall[4][2];
    detail.waterfall[3][2] += '<small>Value if launched</small>';
    detail.waterfall.push(['Implied value', 'Round ≥ $1', '$' + v.implied.toLocaleString('en-US')]);
    const imputation = v.age == null ? `<small>Imputed age ${v.age_used} days</small>` : '';
    detail.scoreDrivers = `<h3>Token-record score drivers</h3><small>Log-odds · intercept ${fit.odds.w[0].toFixed(3)} ·
      ${detail.drivers.map(dashboardText).join(' · ')}</small>${imputation}`;
    detail.peerTable = `<h3>Nearest trading peers</h3><small>Family, then nearest TVL</small>
      <div class=scroll><table><thead><tr><th>Peer<th>TVL<th>Market cap<th>Cap/TVL</thead>
      ${detail.peerRows.map(cells => '<tr><td>' + cells.map(dashboardText).join('<td>')).join('')}</table></div>`;
    // Snapshot identity and rank stay fixed when plan settings change.
    detail.header = `<div class=intro><div><strong>#${rank}</strong><small>of ${rows.length}</small>
      <b>Range ${rlo}–${rhi} in ${rankRefits} refits</b></div>
      <div><h1>${svgText(p.name)}</h1><p>${svgText(fit.families[v.family].label)} · ${svgText(p.category)}</p>
      <span class=badge>Records no token</span> ${watch ? '<span class="badge watch">On the watchlist</span>' : ''}
      <p><span class=wide>${svgText(p.chains.join(', ') || 'Chain unreported')} · </span>Tracked since ${svgText(p.listed_at || 'unreported')}</div>
      <div class=quote><small>IMPLIED VALUE</small><strong>${money(v.implied)}</strong>
        ${money(v.low)} – ${money(v.high)} · 50% band<small>×${v.multiple.toFixed(2)} TVL</small></div></div>`;
    delete detail.peerSlugs;
    delete detail.peerCaps;
    delete detail.peerRows;
    delete detail.drivers;
  }
  return {
    colors, curveFrames,
    radar: {
      frame: frame(radar.axes), legend,
      dots: Object.fromEntries(rows.map(({ p, v }) => {
        const dot = radar.dot(p.name, v.age_used || 1, v.apr, 2 + 6 * Math.sqrt(v.implied / rows[0].v.implied),
          colors[v.family], v.age == null ? ' (imputed)' : '');
        const { cx, cy, r, mark } = dot;
        const box = { x: cx - r - 2, y: cy - r - 2, w: 2 * r + 4, h: 2 * r + 4 };
        return [p.slug, { mark, box, labels: labelOptions(dot) }];
      }))
    },
    calibration: { frame: frame(calibration.axes, true), dots: live.map(t => calibration.dot(t.p.name, t.actual, t.loo, 3)) }
  };
}

function boardEvidence(radar) {
  const { rows, audit, live, model: config, families, fit } = radar;
  const scoreInputs = ['Intercept', 'ln(spot TVL / reference TVL)', 'ln(1 + days tracked / 365)', 'ln(7d drift)',
    ...families.slice(0, -1).map(([, label]) => label)];
  const labels = Object.fromEntries(families);
  const csv = Object.create(null);
  const details = Object.fromEntries(rows.map(({ p, v, rank, rlo, rhi, watch }) => {
    const features = [1, Math.log(p.tvl_usd / config.ref_tvl), Math.log(1 + v.age_used / 365), Math.log(v.drift),
      ...families.slice(0, -1).map(([key]) => Number(v.family === key))];
    const contributions = fit.odds.w.map((weight, i) => [scoreInputs[i], weight * features[i]]).slice(1);
    const drivers = contributions.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 3)
      .map(([label, n]) => `${label} ${n > 0 ? '+' : ''}${n.toFixed(3)}`);
    const peers = [...live].sort((a, b) => (a.family !== v.family) - (b.family !== v.family) ||
      Math.abs(Math.log(a.tvl / p.tvl_usd)) - Math.abs(Math.log(b.tvl / p.tvl_usd))).slice(0, 4);
    csv[p.slug] = [rank, rlo, rhi, p.name, p.slug, watch, p.category, p.chains.join(', '), labels[v.family],
      p.tvl_usd, p.change_7d, v.age, v.implied, v.low, v.high, v.time_factor, v.apr];
    const search = [p.name, p.slug, p.category, labels[v.family], ...p.chains].join(' ').toLowerCase();
    const poolDays = p.tvl_usd * v.drift * (Math.min(v.age_used, config.season_days) + config.farm_days);
    const dropFormula = `Drop ≈ $${v.fitted.toLocaleString('en-US')} × ${100 * config.drop_share}% × ({days} ÷ ${Math.round(poolDays)})`;
    // The recommendation screen also recognizes attached version suffixes such as CommunityV3.
    const caution = v.caution || (/[Vv]\d+(?:\.\d+)?$/.test(p.name) ? 'This version may share a token.' : '');
    return [p.slug, { search, drivers, caution, dropFormula, peerSlugs: peers.map(t => t.p.slug), peerCaps: peers.map(t => t.actual), peerRows: peers.map(t =>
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
  const tradingRows = live.map(({ p, family, tvl, members, actual, fit, loo }) =>
    [p.name, labels[family], model.usd(tvl), members, model.usd(actual), model.usd(fit), model.usd(loo), multiple(fit / actual)]);
  const { segments, aside } = accounting.account(snapshot, radar);
  const accountColors = segments.map((_, i) =>
    ['#a77322', '#207456', '#486f90', '#aaa792'][i] || `hsl(${25 + (i - 4) * 32} 18% 52%)`);
  const [[, watchRanked], [, outside], [, fitted]] = segments;
  const accounted = segments.reduce((sum, [, n]) => sum + n, 0);
  const accountingBar = `<div class=account><b>${accounted} of ${snapshot.protocols.length} protocols accounted for</b>
    <div>${watchRanked + outside} ranked pre-token · ${fitted} trading fit · ${segments[3][1]} other token records · ${aside.length} set aside</div>
    <div class=stack>${segments.map(([, n], i) => `<i style="background:${accountColors[i]};flex:${n}"></i>`).join('')}</div>
    <div class=legend>${segments.map(([label, n], i) => `<span><i style="color:${accountColors[i]}"></i>${dashboardText(label)} <b>${n}</b></span>`).join('')}</div></div>`;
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
  const equation = `Implied $ = max(1, round(C × ${peerFactor} × (C / ${ref})<sup>${fit.slope.toFixed(3)}</sup> × token-record score × haircut))
    <span class=wide><br>C = TVL × 7-day growth factor. Days tracked without a token feed the token-record score.</span>`;
  const below = rows.filter(r => r.below).length;
  const watchKpi = `<small>${outside} ranked beyond the watchlist · ${below} below ${model.usd(snapshot.floor_usd)}</small>`;
  const compare = [['', 'Choose protocol'], ...rows.map(({ rank, p }) => [p.slug, `#${rank} ${p.name}`])];
  const farms = rows.filter(({ p, plan }) => plan.verdict === 'farm' && !details[p.slug].caution);
  const coverCosts = farms.filter(({ plan }) => plan.drop >= 2 * plan.all_in).length;
  const atTarget = farms.filter(({ plan }) => plan.drop >= config.target_cover * (2 * plan.all_in)).length;
  const stress = `Stress test for default plans. With costs doubled, ${coverCosts} of ${farms.length} FARM plans still cover costs. With half the depositor share, ${coverCosts} still do. ${atTarget || 'None'} meet${atTarget === 1 ? 's' : ''} the ${config.target_cover}× FARM target in either case.`;
  return { watchKpi, stress, scoreInputs, details, auditLine, tables, equation, accountingBar, csv, compare, rankRefits };
}

function priorWeekCase({ model: config, families }) {
  const day = 86_400_000;
  const previous = Date.parse(snapshot.as_of) - 7 * day;
  const age = p => (previous - Date.parse(p.listed_at)) / day;
  const familyByCategory = new Map(families.flatMap(([key, , categories]) => categories.map(category => [category, key])));
  const dated = snapshot.protocols.flatMap(p => {
    const tvl = p.tvl_usd / (1 + p.change_7d / 100);
    if (!p.listed_at || age(p) < 0 || p.change_7d == null || !Number.isFinite(tvl) || tvl <= 0 || accounting.exclusion(p, true)) return [];
    return [{ p: { ...p, tvl_usd: tvl, change_7d: 0 }, reported: p,
      f: familyByCategory.get(p.category) || 'infra', y: Number(accounting.hasToken(p)) }];
  });
  const train = dated.filter(q => age(q.p) >= 365);
  if (new Set(train.map(q => q.y)).size < 2) return null;
  const predict = scoreFit(train, config, families, age);
  const cohort = dated.filter(q => age(q.p) < 365).map(q => ({ ...q, score: predict(q) }))
    .sort((a, b) => b.score - a.score || a.p.slug.localeCompare(b.p.slug, 'en-US'));
  const limit = Math.ceil(cohort.length / 4);
  return cohort.map(({ reported: p, score }, i) => ({ p, score, rank: i + 1, n: cohort.length, limit }))
    .filter(({ p }) => p.mcap_usd > 0 && p.change_7d > 0)
    .sort((a, b) => b.p.mcap_usd - a.p.mcap_usd || a.rank - b.rank)[0] ?? null;
}

function evidenceTrace(radar, board, evidence) {
  const { rows, model: config } = radar;
  const early = priorWeekCase(radar);
  const plans = rows.map(({ p, v, plan, rank }) => {
    const { caution } = evidence.details[p.slug];
    return { p, caution, rank, plan: caution && caution !== v.caution ? model.farmPlan(p, { ...v, caution }) : plan };
  });
  const trap = plans.filter(({ plan }) => plan.verdict === 'skip').sort((a, b) => b.p.tvl_usd - a.p.tvl_usd || a.rank - b.rank)[0];
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
  const usd = n => money.format(Math.abs(n));
  const percent = n => (n * 100).toFixed(1) + '%';
  const cover = plan => (plan.drop / plan.all_in).toFixed(2) + '×';
  const cases = [
    { label: 'Prior-week replay', name: early ? early.p.name + (early.p.symbol ? ' · ' + early.p.symbol : '') : 'No qualifying token',
      lines: early ? [`${percent(early.score)} score · #${early.rank}/${early.n}`,
        `+${early.p.change_7d.toFixed(2)}% TVL · ${compact.format(early.p.mcap_usd)} cap`] : [] },
    { label: 'High-TVL farm trap', name: trap?.p.name ?? 'No rejected plan', lines: trap ? [
      `Rank #${trap.rank} · ${compact.format(trap.p.tvl_usd)} TVL`,
      `${trap.plan.verdict.toUpperCase()} · ${usd(trap.plan.drop)} drop / ${usd(trap.plan.all_in)} cost`,
      `${cover(trap.plan)} cover · −${usd(trap.plan.net)} net`] : [] }
  ];
  const checks = [];
  const add = (claim, test, ok, observed) => checks.push([claim, test, `${ok ? 'PASS' : 'FAIL'} · ${observed}`]);
  add('Prior-week replay', 'Top-cap grower ranks outside top quartile', Boolean(early && early.rank <= early.limit),
    early ? `#${early.rank}/${early.n} · top ${early.limit} required` : '0 qualifying tokens');
  const splits = evidence.scores.length;
  const scoreWins = evidence.scores.filter(s => s.win).length;
  const capWins = evidence.conditional.filter((miss, i) => miss < evidence.baseline[i]).length;
  add('Token score beats flat', 'AUC ≤ flat or Brier ≥ flat in ≥2 splits', scoreWins >= 2, `${scoreWins}/${splits} wins`);
  add('Cap fit beats flat', 'Cap miss ≥ flat in ≥2 splits', capWins >= 2, `${capWins}/${splits} wins`);
  const placebo = evidence.ablation.find(term => term.name.startsWith('PLACEBO'));
  add('Reject slug placebo', 'Slug hash lowers miss in ≥2 splits', !placebo.kept, `${placebo.wins}/${splits} wins`);
  const floors = evidence.bands.map(band => Math.min(...band.counts.map(({ inside, n }) => inside / n)));
  add('Bands reach nominal coverage', 'Any split below its nominal rate', floors.every((min, i) => min >= evidence.bands[i].level),
    floors.map((min, i) => `${percent(evidence.bands[i].level)} → ${percent(min)}`).join(' · '));
  const badPlans = plans.filter(({ plan, caution }) => {
    const expected = !caution && plan.drop >= config.target_cover * plan.all_in ? 'farm' : plan.drop >= plan.all_in ? 'marginal' : 'skip';
    return plan.verdict !== expected;
  }).length;
  add('Default farm rules', 'Any verdict conflicts with cost cover or caution', badPlans === 0, `${badPlans}/${plans.length} conflicts`);
  add('High-TVL farm trap', 'TVL below watchlist floor or drop covers cost', Boolean(trap && trap.p.tvl_usd >= snapshot.floor_usd && trap.plan.drop < trap.plan.all_in),
    trap ? `${cover(trap.plan)} cover` : '0 rejected plans');
  const { segments } = accounting.account(snapshot, radar);
  const accounted = segments.reduce((sum, [, n]) => sum + n, 0);
  const slugs = new Set(board.map(row => row.slug));
  const covered = snapshot.watchlist.filter(slug => slugs.has(slug)).length;
  add('Snapshot coverage', 'Unaccounted protocol or missing watchlist slug', accounted === snapshot.protocols.length && covered === snapshot.watchlist.length,
    `${accounted}/${snapshot.protocols.length} protocols · ${covered}/${snapshot.watchlist.length} watchlist`);
  const badRows = board.filter((row, i) => row.rank !== i + 1 || row.slug !== rows[i].p.slug || accounting.hasToken(rows[i].p) ||
    !Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1 || (i > 0 && row.implied_value_usd > board[i - 1].implied_value_usd) ||
    row.farm_steps.length < 3 || row.farm_steps.length > 12 || row.farm_steps.some(step => step.trim().length < 20 || step.trim().length > 600)).length;
  add('Board row contract', 'Duplicate slug or bad rank, value, token status or steps', badRows === 0 && slugs.size === board.length,
    `${badRows} invalid · ${board.length - slugs.size} duplicates / ${board.length} rows`);
  return { cases, checks };
}

function writeEvidence(directory, { cases, checks }) {
  const caseText = cases.map(({ label, name, lines }) => `${label} — ${name}\n${lines.join('\n')}`).join('\n\n');
  const value = 'First-year replay uses inferred week-ago TVL, zero momentum and older protocols’ snapshot labels.';
  const farm = 'Largest-TVL SKIP at defaults. TVL measures capital locked.';
  writeFileSync(join(directory, '1-value.md'), `${caseText}\n\n${value}\n`);
  writeFileSync(join(directory, '2-farm.md'), `${caseText}\n\n${farm}\n`);
  const table = ['Claim | Falsification test | Observed', '--- | --- | ---', ...checks.map(row => row.join(' | '))];
  writeFileSync(join(directory, '3-checks.md'), `${caseText}\n\n${table.join('\n')}\n`);
  writeFileSync(join(directory, '4-board.md'), `${caseText}\n`);
}

function modelReport({ ablation, bands, pooling, scoreInputs, dates }, { families, fit, live, model: config }) {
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
  const farmNote = `Auto picks the smallest total capital that covers costs ${config.target_cover}×, checking amounts from $500 to $25K in $500 steps. It uses $25K if no amount reaches the target. All-in cost includes gas, fees and time. FARM also requires no caution flag. MARGINAL covers all-in cost but falls short of FARM. SKIP falls below cost.`;
  const controlsNote = 'Search matches name, slug, category, family and chains. Picking a chain shows protocols on that chain and uses it for plan costs. Automatic chain selection uses the cheapest gas among the first three listed chains. Best farms and the basket skip cautioned rows, including attached version suffixes like CommunityV3. The basket takes shown FARM plans with positive net, highest net first, skipping those above the remaining budget. Sort uses underlying values, puts missing values last and breaks ties by rank. Plan net is rounded to cents.';
  const aprNote = `Drop APR uses the conditional cap, ${config.drop_share * 100}% depositor share, carried TVL and tracked days capped at ${config.season_days}, plus the ${config.farm_days}-day plan.`;
  const dropBasis = 'Drop = launch cap × depositor share × (eligible dollar-days ÷ pool dollar-days).';
  const report = {
    splits,
    cohorts: `${live.length} trading tokens · ${dates.folds} cohorts · ${dates.first} to ${dates.last}`,
    termsNote: 'Miss = exp(median absolute log cap error). Keep on lower miss in ≥2 of 3 splits. Δ is vs the named reference. Shrunk pooling needs 3 wins to ship.',
    coverageNote: 'Inner LOO residuals set bands for conditional caps. The board applies the full-fit central 50% multipliers to implied value.',
    oddsTest: 'Keep on higher AUC and lower Brier in ≥2 splits. Flat AUC is 0.5 and flat Brier uses each fold’s training rate.',
    liveNote: 'This page recomputes AUC, Brier, cap miss and coverage from the held-out predictions and band bounds computed at build time. The expanding-date score audit refits each test date. The ranking model’s internal check uses one fixed date split.',
    fitNotes: [
      `${fit.k === Infinity ? 'Pooled ' + multiple(fit.base) : 'Family multiples'} at ${model.usd(config.ref_tvl)} · exponent ${three(fit.slope)} · elasticity ${three(fit.elasticity)}.`,
      `Cap/TVL ratios used for fitting are clipped to ${config.ratio_floor}×…${config.ratio_cap}×. The shipped fit selects family multiples only if they improve all three internal tests, which use one fixed listing-date split.`,
      `Full-fit LOO band multipliers · ${bandMultipliers.join(' · ')} (80% audit only).`,
      `Shrinkage τ ${pooling.tau ?? '∞'} · unseen families get zero adjustment.`,
      `The rank range shows the middle 80% of ranks across ${rankRefits} seeded refits of the size curve and token-record score on samples drawn with replacement.`
    ],
    rules: `Haircut ${multiple(config.product_haircut)} for Liquid Staking, Liquid Restaking or version-suffixed names, ${multiple(1)} otherwise. Receipt tokens can obscure governance token status, and versions can share a token. The dollar output is rounded and floored at $1.`,
    scoreNote: `7d drift = 1 + TVL change ÷ 100. The model clips change to ${config.growth_floor}%…${config.growth_cap}% and uses 0% if missing. Fitted coefficients shown rounded. The score estimates token-record status in this snapshot.`,
    terms: [[...header('Term / reference'), 'Verdict'], ablation.map(term => [
      [term.name, term.reference && 'vs ' + term.reference],
      ...term.values.map((v, i) => [three(v) + '×', term.change && 'Δ ' + signed(term.change[i])]),
      [termStatus(term), term.wins == null ? '' : `${term.wins}/3 improve`]
    ])],
    pooling: ['Family|Peers|Shrunk log residual|Verdict', pooling.families.map(f =>
      [labels[f.family], f.n, signed(f.adjustment), verdict(pooling)])],
    weights: ['Input|Weight', fit.odds.w.map((weight, i) => [scoreInputs[i], weight.toFixed(4)])],
    oddsNote: `Ridge ${config.odds_ridge} · ${fit.odds.with_token}/${fit.odds.n} record a token. A record means any token ID, symbol or market cap is present. The omitted family is ${families.at(-1)[1]}.`,
    farmNote, boardAssumptions: [controlsNote, farmNote, aprNote].join(' '),
    farmDecision: {
      caution: 'Verify depositor eligibility before committing.',
      farm: 'Proceed if eligible. Reassess if depositor share falls.',
      marginal: 'Proceed only with eligible funds already on {chain}.',
      skip: 'Research only. Revisit if depositor rewards rise.'
    },
    // Five-dollar increments preserve the farm model's 4:1 stake-to-reserve ratio.
    whatIf: `<form class=what-if><h3>Pro-rata what-if</h3>
      <label>Your deposit <b></b><input name=deposit type=range min=0 step=5></label>
      <label>Airdrop share of supply <b></b><input name=share type=range min=0 max=100 step=.1></label>
      <output></output>
      <small>${dropBasis} Net = drop − all-in cost (fixed costs plus any deposit-based fees). Break-even rounds up in $5 increments.</small>
    </form>`
  };
  const { termsNote, terms, rules, fitNotes, pooling: familyTable, oddsNote, weights, ...page } = report;
  return { ...page, panels: [
    ['Launch value · terms added in order', [termsNote], terms],
    ['Rules, not fitted', [rules]],
    ['Value fit', fitNotes, familyTable],
    ['Token-record coefficients', [oddsNote], weights]
  ] };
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
  const scoreFolds = scoreSplits.map(folds => scorePredictions(folds, fitScore));
  const scores = scoreFolds.map(scoreDiagnostics);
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
  const valueEvidence = `Value terms kept ${valueTerms.filter(r => r.kept).length}/${valueTerms.length} · placebo ${placebo.kept ? 'kept' : 'rejected'}`;
  const caps = points.flatMap(q => [q.loo, q.mcap]).map(Math.log10);
  const low = Math.floor(Math.min(...caps)), high = Math.ceil(Math.max(...caps));
  const capTicks = Array.from({ length: high - low + 1 }, (_, i) => 10 ** (low + i));
  // A held-out family always receives a zero intercept and ties the base curve.
  const descriptions = [
    `Hold out one observation at a time (${scores[0].n} score records, ${points.length} trading tokens).`,
    `From the oldest ≈60% of dated observations, expand in tracking-date order and predict each later date from strictly earlier dates (${scores[1].n} score records, ${bands[0].counts[1].n} trading tokens).`,
    `Hold out an entire family at a time (${scores[2].n} score records, ${points.length} trading tokens).`
  ];
  // The page independently derives metrics in this same display order.
  const heldOut = scoreFolds.map((score, i) => ({
    score, cap: capFolds[i].map(({ bounds, test }) => ({ bounds, test })),
    expected: [scores[i].auc, scores[i].brier, scores[i].flatBrier, current.values[i], baseline.values[i],
      ...bands.map(band => band.counts[i].inside), scores[i].n, bands[0].counts[i].n]
  }));
  return { ablation: rows, baseline: baseline.values, conditional: current.values, bands, scores, capTicks, valueEvidence, descriptions, heldOut,
    pooling: { tau: Number.isFinite(fullPooling.tau) ? fullPooling.tau : null,
      families: fullPooling.families, kept: shrinkage.kept, adopt: shrinkage.wins === 3 },
    dates: { first: splits[1][0]?.date, last: splits[1].at(-1)?.date, folds: splits[1].length } };
}
