import { createRequire } from 'node:module';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const root = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const model = require('./dashboard/model.js');
const pooling = require('./lib/pooling.js');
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
const columns = boardColumns();
const evidence = { ...evaluate(radar, snapshot), ...boardEvidence(radar) };
evidence.report = modelReport(evidence, radar);
const { calibration, ...plots } = chartEvidence(radar, evidence);
evidence.plots = plots;
const backtest = backtestReport(evidence.backtest, calibration, radar.model);
evidence.backtest.panel = backtest.panel;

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
  writeFileSync(join(stage, 'dashboard', '0-backtest.md'), backtest.markdown);
  const boardJson = JSON.stringify({ rows });
  writeFileSync(join(stage, 'board.json'), boardJson + '\n');
  // Classic script data works when index.html is opened directly from disk.
  const defaults = { tab: 'board', scope: 'all', verdict: 'any', deposit: '0', budget: '50000', sort: 'rank', dir: 'asc' };
  const data = { snapshot, tables, evidence, defaults, filters: boardFilters(radar.rows), csvHeader: csvColumns(), digest: model.digest(rows),
    columns, farmColumns: ['verdict', 'stake', 'net', 'net_apr', 'drop', 'all_in', 'mechanism', 'risk', 'round_trip', 'chain', 'hour'],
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
  return [
    ['rank', 'Rank', 8], ['name', 'Protocol'], ['family', 'Family', 10], ['tvl', 'TVL', 7],
    ['growth', 'TVL 7d change', 8, '7d growth'], ['age', 'Time tracked', 6.5, 'Tracked'],
    ['value', 'Implied value', 14, 'Implied'], ['score', 'Token score', 6, 'Score'],
    ['apr', 'Launch drop APR', 7, 'Drop APR'], ['net', 'Plan · net if rewarded', 19.5, 'Plan · net']
  ];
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
    family: [['', 'All families'], ...radar.families],
    sort: columns, dir: [['asc', 'Ascending'], ['desc', 'Descending']],
    budget: [['10000', '$10K'], ['25000', '$25K'], ['50000', '$50K'], ['100000', '$100K']]
  };
}

function svgText(value) {
  return String(value ?? '—').replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
}

function chartEvidence({ rows, families, fit, model: config }, { backtest, details }) {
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
  function frame({ right, bottom, axisX, axisY, xTicks, yTicks }, band = '', width = right + 26) {
    const label = (text, x, y, anchor = 'middle') => `<text x="${x}" y="${y}" text-anchor=${anchor}>${text}</text>`;
    const vertical = xTicks.map(([x, text]) => `<path d="M${x} 14V${bottom}"/>${label(text, x, bottom + (text === '3y' ? 29 : 15))}`);
    const horizontal = yTicks.map(([y, text]) => `<path d="M${left} ${y}H${right}"/>${label(text, left - 8, y + 3, 'end')}`);
    return `<svg class=scatter viewBox="0 0 ${width} ${bottom + 40}" role=img aria-label="${axisY} by ${axisX} (log)">
      ${band}<g class=grid>${vertical.join('')}${horizontal.join('')}</g>
      ${band ? `<path class=diagonal stroke-dasharray="4 3" d="M${left} ${bottom}L${right} 14"/>` : ''}
      ${label(axisX + ' · log', (right + left) / 2, bottom + 34)}
      <g transform="translate(12 ${bottom / 2}) rotate(-90)">${label(axisY + ' · log', 0, 0)}</g>`;
  }
  const radar = plot(340, 223, [1, ...time.keys(), 2100], [.001, .003, .01, .03, .1, .3, 1],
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
  const capTicks = decades(backtest.tests.flatMap(({ actual, peer }) => [actual, peer]));
  const calibration = plot(350, 198, capTicks, capTicks, 'Observed cap', 'LOO predicted cap', dollars.format, dollars.format);
  const { right, bottom } = calibration.axes;
  const [lower, upper] = backtest.band.map(error =>
    -error * (bottom - 14) / Math.log(capTicks.at(-1) / capTicks[0]));
  const band = `<clipPath id=loo-plot><rect x="${left}" y="14" width="${right - left}" height="${bottom - 14}"/></clipPath>
    <polygon clip-path="url(#loo-plot)" fill="#dbe7ef"
      points="${left},${bottom + lower} ${right},${14 + lower} ${right},${14 + upper} ${left},${bottom + upper}"/>`;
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
    return [key, `<figure><h3>Size curve</h3>${frame(axes, '', 650)}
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
    // Snapshot identity and rank stay fixed when plan settings change.
    detail.header = `<div class=intro><div><strong>#${rank}</strong><small>of ${rows.length}</small>
      <b>Range ${rlo}–${rhi} in ${rankRefits} refits</b></div>
      <div><h1>${svgText(p.name)}</h1><p>${svgText(fit.families[v.family].label)} · ${svgText(p.category)}</p>
      <span class=badge>Records no token</span> ${watch ? '<span class="badge watch">On the watchlist</span>' : ''}
      <p><span class=wide>${svgText(p.chains.join(', ') || 'Chain unreported')} · </span>Tracked since ${svgText(p.listed_at || 'unreported')}</div>
      <div class=quote><small>IMPLIED VALUE</small><strong>${money(v.implied)}</strong>
        ${money(v.low)} – ${money(v.high)} · 50% band<small>×${v.multiple.toFixed(2)} TVL</small></div></div>`;
    delete detail.peerSlugs;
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
    calibration: { frame: frame(calibration.axes, band), dots: backtest.tests.map(t => {
      const outlier = backtest.worst.includes(t);
      return calibration.dot(t.name, t.actual, t.peer, outlier ? 5 : 3, outlier ? '#9b421e' : '#176549');
    }) }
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
    const factors = [
      ['Snapshot TVL', p.tvl_usd], ['7d drift', v.drift], ['Peer multiple', v.fam_multiple],
      ['Size curve', v.size_mult], ['Token-record score', v.time_factor], ['Haircut', v.haircut]
    ];
    let running = 1;
    const waterfall = factors.map(([label, factor], i) =>
      [label, i ? '×' + factor.toFixed(3) : model.usd(factor), model.usd(running *= factor)]);
    const equation = waterfall.map(([label, value]) => `<div><small>${label}</small><b>${value.replace(/^×/, '')}</b></div>`).join('×');
    const launchValue = waterfall[3][2], weighted = waterfall[4][2];
    waterfall[3][2] += '<small>Value if launched</small>';
    waterfall.push(['Implied value', 'Round ≥ $1', '$' + v.implied.toLocaleString('en-US')]);
    // The recommendation screen also recognizes attached version suffixes such as CommunityV3.
    const caution = v.caution || (/[Vv]\d+(?:\.\d+)?$/.test(p.name) ? 'This version may share a token.' : '');
    return [p.slug, { search, drivers, caution, dropFormula, equation, launchValue, weighted, waterfall,
      peerSlugs: peers.map(t => t.p.slug), peerCaps: peers.map(t => t.actual), peerRows: peers.map(t =>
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
  const { aside, segments } = accounting.account(snapshot, radar);
  const [[, watch], [, outside], [, fitted], [, other]] = segments;
  const accounted = segments.reduce((sum, [, count]) => sum + count, 0);
  const colors = segments.map((_, i) =>
    ['#a77322', '#207456', '#486f90', '#aaa792'][i] || `hsl(${25 + (i - 4) * 32} 18% 52%)`);
  const accountingBar = `<div class=account><b>${accounted} of ${snapshot.protocols.length} protocols accounted for</b>
    <div>${watch + outside} ranked pre-token · ${fitted} trading fit · ${other} other token records · ${aside.length} set aside</div>
    <div class=stack>${segments.map(([, n], i) => `<i style="background:${colors[i]};flex:${n}"></i>`).join('')}</div>
    <div class=legend>${segments.map(([label, n], i) =>
      `<span><i style="color:${colors[i]}"></i>${svgText(label)} <b>${n}</b></span>`).join('')}</div></div>`;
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
  const { p: first, v: value } = rows[0];
  const worked = `$${first.tvl_usd.toLocaleString('en-US')} snapshot TVL · ${value.growth}% 7d growth · ` +
    `${value.age_used} days tracked${value.age == null ? ' (imputed)' : ''} → <b>$${value.implied.toLocaleString('en-US')}</b> implied`;
  const below = rows.filter(r => r.below).length;
  const compare = [['', 'Choose protocol'], ...rows.map(({ rank, p }) => [p.slug, `#${rank} ${p.name}`])];
  const trap = rows.find(({ p, plan }) => p.slug === 'sentora-curator' && plan.verdict === 'skip' && plan.drop >= plan.cost);
  const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format;
  const farmTrap = trap && {
    slug: trap.p.slug,
    note: `At ${model.usd(trap.plan.stake)} capital, ${dollars(trap.plan.drop)} drop if rewarded covers ${dollars(trap.plan.cost)} in fees. ` +
      `With ${trap.plan.minutes} min of work, cost rises to ${dollars(trap.plan.all_in)}. Research only.`
  };
  const farms = rows.filter(({ p, plan }) => plan.verdict === 'farm' && !details[p.slug].caution);
  const coverCosts = farms.filter(({ plan }) => plan.drop >= 2 * plan.all_in).length;
  const atTarget = farms.filter(({ plan }) => plan.drop >= config.target_cover * (2 * plan.all_in)).length;
  const stress = `Stress test for default plans. With costs doubled, ${coverCosts} of ${farms.length} FARM plans still cover costs. With half the depositor share, ${coverCosts} still do. ${atTarget || 'None'} meet${atTarget === 1 ? 's' : ''} the ${config.target_cover}× FARM target in either case.`;
  return { below, stress, scoreInputs, details, auditLine, tables, equation, worked, csv, compare, rankRefits, farmTrap, accountingBar };
}

function modelReport({ ablation, bands, pooling, scoreInputs, dates, stress }, { families, fit, live, model: config }) {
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
    boardAssumptions: [controlsNote, farmNote, aprNote, stress].join(' '),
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
  ].map(([heading, notes, rows]) => [heading, '<p>' + notes.map(svgText).join('<p>'), rows]) };
}

function quantile(values, fraction) {
  const sorted = values.slice().sort((a, b) => a - b);
  const index = (sorted.length - 1) * fraction;
  const lower = Math.floor(index), upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

function peerBacktest(folds, flat) {
  const tests = folds.map(({ train, test: [point] }) => {
    const { p, mcap: actual, tc } = point;
    const peer = model.refitPeer(train, point);
    return { slug: p.slug, name: p.name, actual, peer, flat: Math.exp(flat(train)(point)),
      capToCarried: actual / tc, error: Math.log(peer / actual) };
  });
  const midpoint = (tests.length - 1) / 2;
  function ranks(key) {
    const sorted = tests.toSorted((a, b) => a[key] - b[key]);
    const result = new Map();
    for (let i = 0; i < sorted.length;) {
      let end = i + 1;
      while (end < sorted.length && sorted[end][key] === sorted[i][key]) end++;
      for (const point of sorted.slice(i, end)) result.set(point, (i + end - 1) / 2 - midpoint);
      i = end;
    }
    return tests.map(point => result.get(point));
  }
  const observed = ranks('actual');
  const dot = (a, b) => a.reduce((sum, rank, i) => sum + rank * b[i], 0);
  const metrics = ['peer', 'flat'].map(key => {
    const predicted = ranks(key);
    const abs = tests.map(t => Math.abs(Math.log(t[key] / t.actual)));
    return { median: quantile(abs, .5), within: abs.filter(error => error <= Math.LN2).length,
      spearman: dot(observed, predicted) / Math.sqrt(dot(observed, observed) * dot(predicted, predicted)) };
  });
  const errors = tests.map(t => t.error);
  const band = [.1, .9].map(q => quantile(errors, q));
  const worst = tests.toSorted((a, b) => Math.abs(b.error) - Math.abs(a.error)).slice(0, 2);
  return { tests, metrics, band, worst };
}

function backtestReport({ tests, metrics, worst }, { frame, dots }, { ratio_floor: floor, ratio_cap: cap }) {
  const heading = 'BACKTEST · Predicting traded market caps';
  const n = tests.length;
  const cohort = `${n} traded peers with positive caps, screened and grouped by token. The pre-token board is separate.`;
  const method = 'Snapshot LOO holds one token out for each refit. Baseline = TVL × training median cap/TVL (log scale).';
  const legend = 'y = x · shaded central 80% of LOO errors (descriptive)';
  const columns = ['Measure', 'Peer model', 'Fixed × TVL'];
  const figures = [
    ['Median absolute ln error', ...metrics.map(m => m.median.toFixed(3))],
    ['Within 2×', ...metrics.map(m => `${(100 * m.within / n).toFixed(1)}% (${m.within}/${n})`)],
    ['Spearman ρ', ...metrics.map(m => m.spearman.toFixed(3))]
  ];
  const multiple = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 3 });
  const misses = worst.map(({ name, peer, actual, error, capToCarried }) => {
    const factor = multiple.format(Math.exp(Math.abs(error)));
    const ratio = multiple.format(capToCarried) + '×';
    const reason = capToCarried > cap ? `above the ${cap}× training clip` :
      capToCarried < floor ? `below the ${floor}× training floor` :
        `vs ${multiple.format(capToCarried * peer / actual)}× modeled`;
    return [name, `${factor}× ${error < 0 ? 'low' : 'high'}. Cap/carried TVL ${ratio}, ${reason}.`];
  });
  const markdown = [
    '# ' + heading, cohort, method,
    `Order: ${columns[1]} / ${columns[2]}`,
    ...figures.map(([name, peer, flat]) => `- ${name} · ${peer} / ${flat}`),
    ...misses.map(([name, reason]) => `- ${name} · ${reason}`),
    'Log–log scatter · ' + legend
  ].join('\n') + '\n';
  const panel = `<section class="panel backtest"><h2>${heading}</h2><p>${cohort}</p>
    <div><figure class=scroll>${frame}${dots.map(p => p.mark).join('')}</svg>
    <figcaption>${legend}</figcaption></figure>
    <section><table><thead><tr>${columns.map(s => '<th scope=col>' + s).join('')}</thead>
    <tbody>${figures.map(([name, ...values]) =>
      `<tr><th scope=row>${name}${values.map(s => '<td>' + s).join('')}`).join('')}</tbody></table>
    <p><b>Largest misses by absolute log error</b></p>
    ${misses.map(([name, reason]) => `<p><b>${svgText(name)}</b> · ${reason}</p>`).join('')}
    </section></div><small>${method}</small></section>`;
  return { markdown, panel };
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
  return { ablation: rows, baseline: baseline.values, conditional: current.values, bands, scores,
    backtest: peerBacktest(splits[0], flat), valueEvidence, descriptions, heldOut,
    pooling: { tau: Number.isFinite(fullPooling.tau) ? fullPooling.tau : null,
      families: fullPooling.families, kept: shrinkage.kept, adopt: shrinkage.wins === 3 },
    dates: { first: splits[1][0]?.date, last: splits[1].at(-1)?.date, folds: splits[1].length } };
}
