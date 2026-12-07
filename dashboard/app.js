'use strict';

const data = globalThis.radarData;
const model = globalThis.RadarModel;
const view = document.querySelector('#view');
const esc = value => String(value ?? '—').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const num = value => Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
const fixed = (value, places = 2) => Number.isFinite(value) ? value.toFixed(places) : '—';
const pct = (value, places = 0) => value == null ? '—' : fixed(value * 100, places) + '%';
const usd = value => Number.isFinite(value) ? (value < 0 ? '−' : '') + model.usd(Math.abs(value)) : '—';
const sign = n => n > 0 ? 'positive' : n < 0 ? 'negative' : '';
const ratio = value => '×' + fixed(value);
const median = values => {
  const sorted = values.slice().sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
};

function start() {
  if (!data || !model) {
    view.textContent = 'Open dashboard/index.html from a completed build.';
    return;
  }
  model.use(data.tables);
  const { snapshot, rows: shipped } = data;
  const { fit, rows, live, products, families, audit, listed_only, model: config } = model.build(snapshot);
  const bySlug = new Map(rows.map(row => [row.p.slug, row]));
  const familyLabels = Object.fromEntries(families.map(([key, label]) => [key, label]));
  const watchCount = snapshot.watchlist.length;
  const chains = [...new Set(rows.flatMap(row => row.p.chains))].sort();
  const board = model.boardRows({ rows });
  const digest = model.digest(board);
  const covered = snapshot.watchlist.filter(slug => bySlug.has(slug)).length;
  const flat = fit.tests.terms[0];
  const fitted = fit.tests.terms.find(term => term.key === (fit.k === 0 ? 'family' : 'size'));
  const sensitivity = model.farmFlips(rows);
  const count = num(rows.length);
  const validSteps = row => row.farm_steps.length >= 3 && row.farm_steps.length <= 12 &&
    row.farm_steps.every(step => step.trim().length >= 20 && step.trim().length <= 600);
  const checks = [
    ['Row count matches', board.length === shipped.length && board.length >= 100 && board.length <= 4000, count],
    ['Board digest matches', digest === data.digest && digest === model.digest(shipped), digest],
    ['Watchlist coverage', covered === watchCount, covered + '/' + watchCount],
    ['Consecutive ranks', shipped.every((row, i) => row.rank === i + 1)],
    ['Positive integer values', shipped.every(row => Number.isSafeInteger(row.implied_value_usd) && row.implied_value_usd > 0)],
    ['Descending values', shipped.every((row, i) => !i || row.implied_value_usd <= shipped[i - 1].implied_value_usd)],
    ['Unique snapshot slugs', new Set(shipped.map(row => row.slug)).size === shipped.length && shipped.every(row => bySlug.has(row.slug))],
    ['Ranked rows record no token', rows.every(({ p }) => p.gecko_id == null && p.symbol == null && p.mcap_usd == null)],
    ['Valid farm steps', shipped.every(validSteps)],
    ['Exact model recomputation', JSON.stringify(board) === JSON.stringify(shipped) && data.version === config.version, config.version]
  ];
  const passed = checks.filter(([, ok]) => ok).length;
  const tabs = [
    ['board', 'Pre-token board', count], ['model', 'Model & checks', checks.length],
    ['audit', 'Rank audit', 'top ' + audit.length], ['aside', 'Set aside', products.length],
    ['trading', 'Trading tokens', live.length]
  ];

  const metric = (label, value, detail = '') =>
    `<div class="metric"><span>${label}</span><strong>${value}</strong><small>${detail}</small></div>`;
  document.querySelector('#stamp').innerHTML =
    `<time datetime="${esc(snapshot.as_of)}">${esc(snapshot.as_of)}</time><small>${esc(config.version)}</small>`;
  document.querySelector('#metrics').innerHTML = [
    metric('Watchlist covered', covered + '/' + watchCount),
    metric('Rows ranked', count, num(rows.filter(row => row.below).length) + ' below ' + usd(snapshot.floor_usd)),
    metric('Set aside · trading fit', products.length + ' · ' + live.length),
    metric('Held-out miss', ratio(fitted.loo) + ' · ' + ratio(fitted.wf), 'LOO · WF / flat ' + ratio(flat.loo) + ' · ' + ratio(flat.wf)),
    metric('Score AUC', fixed(fit.odds.auc_loo) + ' · ' + fixed(fit.odds.auc_wf), 'LOO · walk-forward'),
    metric('Farm verdicts', num(sensitivity.base)),
    metric('Median deposit · time', usd(median(rows.map(row => row.plan.stake))) + ' · ' +
      fixed(median(rows.map(row => row.plan.minutes)) / 60, 1) + 'h')
  ].join('');

  const scopes = [['all', 'All'], ['watch', 'Watchlist'], ['outside', 'Outside it'], ['below', 'Below $50M'], ['top', 'Top 20']];
  const verdicts = [['any', 'Any'], ['farm', 'Farm'], ['marginal', 'Marginal'], ['skip', 'Skip'], ['profitable', 'Farm + net > 0']];
  const deposits = [['0', 'Auto · least that pays'], ['1000', '$1K'], ['10000', '$10K'], ['25000', '$25K'], ['100000', '$100K']];
  const defaults = { tab: 'board', scope: 'all', verdict: 'any', deposit: '0', sort: 'rank', dir: 'asc' };
  let state, settings;
  const cache = new Map();
  const url = (changes = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ ...state, ...changes })) {
      if (value != null && value !== '' && value !== defaults[key]) params.set(key, value);
    }
    return '#' + (params.toString() || 'tab=board');
  };
  const select = (key, label, options) => `<label>${esc(label)}
    <select data-field="${key}">${options.map(([value, text]) =>
      `<option value="${esc(value)}"${String(value) === String(state[key] ?? '') ? ' selected' : ''}>${esc(text)}</option>`
    ).join('')}</select></label>`;

  function planFor(row) {
    if (!settings.deposit && settings.hour === config.hour_usd && !state.chain) return row.plan;
    if (!cache.has(row)) cache.set(row, model.farmPlan(row.p, row.v, settings.deposit, settings.hour, state.chain));
    return cache.get(row);
  }

  function assumptions(plan) {
    const summary = plan
      ? `<p>${usd(plan.hour)}/hour · ${pct(config.drop_share)} to depositors · ${plan.days} days · ${esc(plan.asset)} on ${esc(plan.chain)}.</p>
         <p>Round trip ${usd(plan.round_trip)} · carry at ${pct(config.carry_rate)} annualized ${usd(plan.carry)} · stress loss ${usd(plan.stress_usd)} (${esc(plan.stress)}).</p>
         <p>Share needed for ${ratio(config.target_cover)} cost cover ${pct(plan.need_share, 1)}. Twice the costs: ${badge(plan.shocks.costs[2])} Half the depositor share: ${badge(plan.shocks.share[0])}</p>`
      : `<p>Active plans use ${usd(settings.hour)}/hour, ${pct(config.drop_share)} depositor share and a ${config.farm_days}-day window. FARM needs ${ratio(config.target_cover)} cost cover and clear eligibility.</p>
         <p>Default FARM flips: ${-sensitivity.changes.costs[2]} at 2× costs · ${-sensitivity.changes.share[0]} at ½ depositor share.</p>`;
    return `<details class="assumptions"><summary>Assumptions &amp; sensitivity</summary>${summary}</details>`;
  }

  const badge = label => `<span class="badge ${['farm', 'marginal', 'skip', 'watch'].includes(label) ? label : ''}">${esc(label)}</span>`;
  const rankBand = row => row.rlo + '–' + row.rhi;
  const category = p => esc(p.category || 'Unclassified');
  const growth = value => pct(value == null ? null : value / 100, 1);
  const chainList = p => esc(p.chains.join(', ') || 'Chain unreported');
  const bandText = row => usd(row.v.low) + ' – ' + usd(row.v.high);
  const title = (heading, text) => `<div class="heading"><h1>${heading}</h1><p>${text}</p></div>`;

  function band(row, peers = []) {
    const max = Math.max(row.v.high, 1);
    const position = value => Math.max(0, Math.min(100, 100 * value / max));
    return `<span class="band" role="img" aria-label="50% band ${esc(bandText(row))}">
      <i style="left:${position(row.v.low)}%"></i><b style="left:${position(row.v.implied)}%"></b>
      ${peers.map(peer => `<em title="${esc(peer.p.name)} ${usd(peer.actual)}" style="left:${position(peer.actual)}%"></em>`).join('')}
    </span>`;
  }

  function chart({ points, xTicks, yTicks, xLabel, yLabel, formatX, formatY, diagonal = false }) {
    const [left, top, right, bottom] = diagonal ? [70, 12, 598, 220] : [68, 15, 850, 152];
    const center = (left + right) / 2;
    const scale = (value, ticks, start, end) => start + (end - start) *
      Math.log(Math.max(value, ticks[0]) / ticks[0]) / Math.log(ticks.at(-1) / ticks[0]);
    const px = value => scale(value, xTicks, left, right);
    const py = value => scale(value, yTicks, bottom, top);
    const grid = xTicks.map(tick => `<path d="M${px(tick)} ${top}V${bottom}"/>
      <text x="${px(tick)}" y="${bottom + 19}" text-anchor="middle">${formatX(tick)}</text>`).join('') +
      yTicks.map(tick => `<path d="M${left} ${py(tick)}H${right}"/>
      <text x="${left - 9}" y="${py(tick) + 4}" text-anchor="end">${formatY(tick)}</text>`).join('');
    const marks = points.map(point => {
      const x = Math.min(right, px(point.x));
      const y = Math.max(top, py(point.y));
      const d = x > right - 110 ? -1 : 1;
      return `<circle class="${point.watch ? 'watch-dot' : ''}" cx="${x}" cy="${y}" r="${point.size || 3}">
        <title>${esc(point.name)} · ${formatX(point.x)} · ${formatY(point.y)}</title></circle>
        ${point.label ? `<text class="mark-label" x="${x + d * 9}" y="${Math.max(12, y - 8)}" text-anchor="${d < 0 ? 'end' : 'start'}">${esc(point.name)}</text>` : ''}`;
    }).join('');
    return `<svg viewBox="0 0 ${right + 20} ${bottom + 43}" class="scatter" role="img" aria-label="${yLabel} by ${xLabel}">
      <g class="grid">${grid}</g>
      ${diagonal ? `<path class="diagonal" d="M${left} ${bottom}L${right} ${top}"/>` : ''}
      <g class="marks">${marks}</g>
      <text x="${center}" y="${bottom + 37}" text-anchor="middle">${esc(xLabel)}</text>
      <text transform="translate(14 ${(top + bottom) / 2}) rotate(-90)" text-anchor="middle">${esc(yLabel)}</text>
    </svg>`;
  }

  const columns = [
    ['rank', 'Rank', row => row.rank], ['name', 'Protocol', row => row.p.name],
    ['family', 'Family', row => familyLabels[row.v.family]], ['tvl', 'TVL', row => row.p.tvl_usd],
    ['growth', '7d', row => row.p.change_7d], ['age', 'Tracked', row => row.v.age],
    ['value', 'Implied value', row => row.v.implied], ['score', 'Score s', row => row.v.time_factor],
    ['apr', 'Drop APR', row => row.v.apr], ['net', 'Farm plan · net', row => planFor(row).net]
  ];

  function boardView() {
    const query = (state.q || '').trim().toLowerCase();
    const scoped = rows.filter(row => {
      const { p, v, rank, watch } = row;
      const matchesScope = { all: true, watch, outside: !watch, below: row.below, top: rank <= 20 }[state.scope];
      const searchable = [p.name, p.slug, p.category, familyLabels[v.family], ...p.chains].join(' ').toLowerCase();
      if (!matchesScope || !searchable.includes(query) || (state.chain && !p.chains.includes(state.chain))) return false;
      if (state.verdict === 'any') return true;
      const plan = planFor(row);
      return state.verdict === 'profitable' ? plan.verdict === 'farm' && plan.net > 0 : plan.verdict === state.verdict;
    });
    const filtered = scoped.filter(row => !state.family || row.v.family === state.family);
    const get = columns.find(([key]) => key === state.sort)?.[2] || columns[0][2];
    const direction = state.dir === 'desc' ? -1 : 1;
    filtered.sort((a, b) => {
      const first = get(a), second = get(b);
      if (first == null || second == null) return (first == null) - (second == null) || a.rank - b.rank;
      const diff = typeof first === 'string' ? first.localeCompare(second, 'en-US') : first - second;
      return direction * diff || a.rank - b.rank;
    });
    const basket = filtered.filter(row => planFor(row).verdict === 'farm');
    const sum = field => basket.reduce((total, row) => total + planFor(row)[field], 0);
    const familyChips = [['', 'All families'], ...families].map(([key, label]) => {
      const count = key ? scoped.filter(row => row.v.family === key).length : scoped.length;
      const active = (state.family || '') === key;
      return `<a ${active ? 'aria-current="true"' : ''} href="${esc(url({ family: key }))}">${esc(label)} <b>${count}</b></a>`;
    }).join('');
    const labels = [];
    for (const row of filtered.slice().sort((a, b) => a.rank - b.rank)) {
      if (labels.length === 3) break;
      if (labels.every(other => Math.abs(Math.log(row.v.age_used / other.v.age_used)) > 1.6 ||
        Math.abs(Math.log(row.v.apr / other.v.apr)) > 1.5)) labels.push(row);
    }
    const radar = chart({
      points: filtered.map(row => ({
        x: row.v.age_used || 1, y: row.v.apr, name: row.p.name,
        size: Math.min(8, 2 + 6 * Math.sqrt(row.v.implied / rows[0].v.implied)),
        watch: row.watch, label: labels.includes(row)
      })), xTicks: [1, 10, 30, 100, 300, 1000, 3000, 10000], yTicks: [.001, .01, .1, 1],
      xLabel: 'Days without a token record · log', yLabel: 'Drop APR · log',
      formatX: num, formatY: value => pct(value, value < .01 ? 1 : 0)
    });
    const headers = columns.map(([key, label]) => {
      const current = state.sort === key;
      const desc = current ? state.dir === 'asc' : !['rank', 'name', 'family'].includes(key);
      return `<th scope="col"${current ? ` aria-sort="${state.dir === 'asc' ? 'ascending' : 'descending'}"` : ''}>
        <a href="${esc(url({ sort: key, dir: desc ? 'desc' : 'asc' }))}">${label}${current ? desc ? ' ↑' : ' ↓' : ''}</a></th>`;
    }).join('');
    const body = filtered.map(row => {
      const { p, v, rank } = row;
      const plan = planFor(row);
      const detailUrl = esc(url({ selected: p.slug, compare: '' }));
      return `<tr data-protocol="${esc(p.slug)}">
        <td><b>${num(rank)}</b><small>${rankBand(row)}</small></td>
        <td><a class="protocol" href="${detailUrl}">${esc(p.name)}</a> ${row.watch ? badge('watch') : ''}
          <small>${category(p)} · ${chainList(p)}</small></td>
        <td>${esc(familyLabels[v.family])}</td><td>${usd(p.tvl_usd)}</td>
        <td class="number ${sign(p.change_7d)}">${growth(p.change_7d)}</td>
        <td>${v.age == null ? '—' : num(v.age) + 'd'}</td>
        <td class="number value"><b>${usd(v.implied)}</b>${band(row)}<small>${bandText(row)}</small>
          <small>${usd(v.fitted)} × ${fixed(v.time_factor)} s${v.haircut < 1 ? ' × ' + v.haircut : ''}</small></td>
        <td>${pct(v.time_factor)}</td><td>${pct(v.apr, 1)}</td>
        <td class="plan-cell">${badge(plan.verdict)} <b class="number ${sign(plan.net)}">${usd(plan.net)}</b>
          <span>${pct(plan.net_apr, 1)} net APR</span>
          <small>${usd(plan.drop)} drop / ${usd(plan.all_in)} cost · pays ${ratio(plan.drop / plan.all_in)}</small>
          <small>${badge(plan.mechanism)} ${esc(plan.risk)} · ${usd(plan.round_trip)} round trip</small></td>
      </tr>`;
    }).join('');
    return title(count + ' pre-token protocols, by implied value',
      `TVL × 7-day drift × peer multiple (${ratio(fit.base)} pooled) × size curve (TVL^${fixed(fit.slope, 3)}) × token-record score × haircut (1 or ${config.product_haircut})`) +
      `<div class="proof"><strong>${passed}/${checks.length} checks passed</strong><span>${num(board.length)} rows · digest <code>${digest}</code> · watchlist ${covered}/${watchCount}</span>
      <a href="${esc(url({ tab: 'model', section: 'checks' }))}">See check details →</a></div>
      <div class="filters"><div class="controls">
        <label>Search protocols<input data-field="q" type="search" value="${esc(state.q || '')}" placeholder="Name, category, chain…"></label>
        ${select('scope', 'Scope', scopes)}
        ${select('verdict', 'Plan verdict', verdicts)}
        ${select('deposit', 'Deposit', deposits)}
        <label>Your hour ($)<input data-field="hour" type="number" min="0" step="0.01" value="${esc(settings.hour)}"></label>
        ${select('chain', 'Chain', [['', 'All chains'], ...chains.map(chain => [chain, chain])])}
      </div><div class="chips">${familyChips}</div>
      <div class="basket"><span><b>${num(filtered.length)}</b> matches · FARM basket <b>${num(basket.length)}</b> plans · ${usd(sum('stake'))} capital · ${usd(sum('net'))} modeled net · ${model.mins(sum('minutes'))} hands-on</span>
      ${assumptions()}</div></div>
      <figure class="chart-card radar"><figcaption><h2>Launch radar</h2><p>Conditional drop APR · bubble = value.</p>
        <span><b class="key">●</b> Ranked · <b class="key amber">●</b> Watchlist</span></figcaption>${radar}</figure>
      <div class="table-wrap"><table class="board-table"><thead><tr>${headers}</tr></thead>
        <tbody>${body || '<tr><td colspan="10">No matches.</td></tr>'}</tbody></table></div>`;
  }

  function detail(row) {
    const { p, v, rank } = row;
    const plan = planFor(row);
    const peers = live.map(peer => ({ ...peer, distance: Math.abs(Math.log(peer.tvl / p.tvl_usd)) }))
      .sort((a, b) => (a.family !== v.family) - (b.family !== v.family) || a.distance - b.distance)
      .slice(0, 4);
    const factors = [
      ['Snapshot TVL', usd(p.tvl_usd)], ['7d drift', fixed(v.drift, 3)],
      ['Peer multiple', fixed(v.fam_multiple, 3)], ['Size curve', fixed(v.size_mult, 3)],
      ['Token-record score', fixed(v.time_factor, 3)], ['Haircut', fixed(v.haircut, 3)],
      ['Implied value', usd(v.implied)]
    ];
    const equation = factors.map(([label, value], index) =>
      `${index ? `<i>${index === factors.length - 1 ? '=' : '×'}</i>` : ''}<span><small>${label}</small><strong>${value}</strong></span>`).join('');
    const breakdown = [
      factors[0], ['Momentum-adjusted TVL', usd(v.tvl_next) + ' · ' + growth(v.growth)],
      ['Peer multiple · ' + familyLabels[v.family], ratio(v.fam_multiple)],
      ['Size curve', ratio(v.size_mult) + ' · exponent ' + fixed(v.slope, 3)],
      ['Value if launched', usd(v.fitted)], ['Token-record score', pct(v.time_factor, 1)],
      factors.at(-1)
    ];
    const risks = [
      v.caution && esc(v.caution), esc(plan.risk) + ' · stress loss ' + usd(plan.stress_usd) + '.',
      'Confirm eligibility and allocation. Zero-reward cost ' + usd(plan.all_in) + '.',
      v.age == null && 'Imputed tracking age ' + num(v.age_used) + ' days.'
    ].filter(Boolean);
    const other = bySlug.get(state.compare);
    const comparison = other && other !== row ? table(['Metric', esc(p.name), esc(other.p.name)], [
      ['Rank', rank, other.rank], ['Value', usd(v.implied), usd(other.v.implied)],
      ['Score', pct(v.time_factor), pct(other.v.time_factor)], ['Net', usd(plan.net), usd(planFor(other).net)]
    ]) : '';
    const tiles = [
      metric('Capital', usd(plan.stake)), metric('Gas &amp; fees', usd(plan.cost)), metric('Hands-on', model.mins(plan.minutes)),
      metric('Drop if it launches', usd(plan.drop)), metric('Net if deployed &amp; rewarded', usd(plan.net)), metric('Verdict', badge(plan.verdict))
    ];
    return `<div class="detail-controls"><a href="${esc(url({ selected: '', compare: '' }))}">← Back to board</a>
      ${select('compare', 'Compare with', [['', 'Choose a protocol'], ...rows.filter(candidate => candidate !== row)
        .map(candidate => [candidate.p.slug, '#' + candidate.rank + ' ' + candidate.p.name])])}</div>
      <div class="detail-head"><div class="rank-box"><small>BOARD RANK</small><strong>#${rank}</strong><small>of ${count}</small></div>
        <div><h1>${esc(p.name)}</h1><p>${esc(familyLabels[v.family])} · ${category(p)}</p>
          ${badge('No token on record')} ${row.watch ? '<span class="badge watch">On the watchlist</span>' : ''}
          <p class="muted">${chainList(p)} · tracked since ${esc(p.listed_at || 'unreported')}</p></div>
        <div class="detail-value"><small>IMPLIED VALUE</small><strong>${usd(v.implied)}</strong>
          <span class="number">${bandText(row)} · 50% band</span><small>${ratio(v.multiple)} TVL · refit ranks ${rankBand(row)}</small></div>
      </div>
      <div class="equation">${equation}</div>${comparison}
      <div class="detail-grid">
        <section class="panel"><h2>How the value is built</h2>
          <dl class="breakdown">${breakdown.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>
          <div class="band-caption"><span>50% value band</span><span class="number">${bandText(row)}</span></div>
          ${band(row, peers)}<p class="muted">Ticks show peer market caps, clipped to the band scale.</p>
          <h3>Nearest trading peers</h3><p>Same family first, then nearest TVL.</p>
          ${table(['Peer', 'TVL', 'Market cap', 'Cap/TVL'], peers.map(peer =>
            [esc(peer.p.name), usd(peer.tvl), usd(peer.actual), ratio(peer.actual / peer.tvl)]))}
          <h3>Risks</h3><ul class="risks">${risks.map(risk => `<li>${risk}</li>`).join('')}</ul>
        </section>
        <section class="panel"><div class="section-head"><h2>Farm plan</h2>${badge(plan.mechanism + ' · ' + plan.chain)}</div>
          <div class="tiles">${tiles.join('')}</div>
          <div class="callout"><b>${esc(plan.risk)}</b> · Pays ${ratio(plan.drop / plan.all_in)} all-in cost · ${pct(plan.net_apr, 1)} net APR. ${esc(v.caution || '')}</div>
          ${assumptions(plan)}
          <ol class="steps">${plan.steps.map(step => `<li><div><strong>${esc(step.when)}</strong> · ${esc(step.act)}</div>
            <dl><dt>Cost</dt><dd>${usd(step.usd)}</dd><dt>Time</dt><dd>${model.mins(step.min)}</dd></dl></li>`).join('')}</ol>
        </section>
      </div>`;
  }

  function table(headers, rows) {
    return `<div class="table-wrap"><table><thead><tr>${headers.map(heading => `<th scope="col">${heading}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  function modelView() {
    const { odds, tests } = fit;
    const testsBySplit = [
      ['Leave one out', 'loo', fit.points.length, odds.auc_loo, 'loo'],
      ['Walk-forward', 'wf', tests.wf_n, odds.auc_wf, 'wf'],
      ['Family hold-out', 'lofo', fit.points.length, odds.auc_fam, 'fam']
    ];
    const stats = testsBySplit.map(([label, key, count, auc, score]) => [
      label, count, ratio(fitted[key]), ratio(flat[key]), pct(1 - fitted[key] / flat[key], 1),
      ...[auc, odds.brier[score], odds.brier[score + '_base']].map(value => fixed(value, 3))
    ]);
    const caps = live.flatMap(peer => [peer.actual, peer.fit]).map(Math.log10);
    const lower = Math.floor(Math.min(...caps));
    const upper = Math.ceil(Math.max(...caps));
    const ticks = Array.from({ length: upper - lower + 1 }, (_, index) => 10 ** (index + lower));
    const calibration = chart({
      points: live.map(peer => ({ x: peer.actual, y: peer.fit, name: peer.p.name })),
      xTicks: ticks, yTicks: ticks, xLabel: 'Actual market cap · log', yLabel: 'Fitted cap · log',
      formatX: usd, formatY: usd, diagonal: true
    });
    const scoreLabels = ['Intercept', 'log(TVL / reference)', 'log(1 + days / 365)', 'log(7d drift)',
      ...families.slice(0, -1).map(([, label]) => label)];
    return title('Model &amp; checks', 'Trading fit and token-record validation.') +
      `<section class="panel evidence"><div class="section-head"><h2>Held-out tests</h2><span class="muted">Walk-forward by listing date · ${esc(tests.wf_from)}</span></div>
        ${table(['Split', 'Trade n', 'Median miss', 'Flat miss', 'Lower miss', 'Score AUC', 'Brier', 'Flat Brier'], stats)}
        <p class="muted">Flat baselines use one spot TVL multiple and the training token-record rate.</p>
      </section>
      <div class="evidence-grid">
        <figure class="panel chart-card"><figcaption><h2>Fit vs actual market cap</h2><p>${live.length} trading tokens · dashed line at parity</p></figcaption>${calibration}</figure>
        <section class="panel" id="checks"><div class="section-head"><h2>In-browser self-checks</h2><b class="number">${passed}/${checks.length} passed</b></div>
          <ol class="checks">${checks.map(([label, ok, result]) => `<li><span class="check ${ok ? 'positive' : 'negative'}">${ok ? 'PASS' : 'FAIL'}</span><span>${label}</span><code>${esc(result || '')}</code></li>`).join('')}</ol>
        </section>
      </div>
      <div class="evidence-grid">
        <section class="panel"><h2>Value fit</h2>
          <p>Reference TVL ${usd(config.ref_tvl)} · pooled peer multiple ${ratio(fit.base)} · size exponent ${fixed(fit.slope, 3)} · TVL elasticity ${fixed(fit.elasticity, 3)}.</p>
          <p>50% trading residual band ${ratio(fit.band_low)}–${ratio(fit.band_high)}. Band coverage ${fit.band_wf.join('/')} walk-forward and ${fit.band_fam.join('/')} family hold-out.</p>
          ${table(['Family', 'Trading peers', 'Fitted multiple'], Object.values(fit.families).map(family =>
            [esc(family.label), num(family.peers), ratio(family.multiple)]))}
        </section>
        <section class="panel"><h2>Token-record score coefficients</h2><p>Logistic ridge ${config.odds_ridge}; ${num(odds.with_token)} of ${num(odds.n)} records are positive.</p>
          ${table(['Input', 'Weight'], odds.w.map((weight, index) => [esc(scoreLabels[index]), fixed(weight, 4)]))}
        </section>
      </div>`;
  }

  function auditView() {
    return title('Rank audit · top ' + audit.length, 'Growth, outliers and refit ranks.') +
      table(['Rank', 'Protocol', 'Token status', '7d input → fitted', 'Launch ratio / peer p95', 'Refit range', 'Review'], audit.map(entry => {
        const { r: row, exclusion, review, ratio: launchRatio, p95 } = entry;
        const { p, v } = row;
        const flag = [
          v.growth_imputed ? 'Growth imputed' : p.change_7d !== v.growth ? 'Growth clipped' : '',
          p95 != null && launchRatio > p95 ? 'Above peer p95' : '', review
        ].filter(Boolean).join(' · ');
        return [num(row.rank), `<a class="protocol" href="${esc(url({ tab: 'board', selected: p.slug }))}">${esc(p.name)}</a>`,
          esc(exclusion || 'Records no token'), `${growth(p.change_7d)} → ${growth(v.growth)}`,
          ratio(launchRatio) + ' / ' + (p95 == null ? '—' : ratio(p95)), rankBand(row), esc(flag || '—')];
      }));
  }

  function asideView() {
    return title('Set aside · ' + products.length, 'Wrapped, staked, bridged and exchange products.') +
      table(['Protocol', 'Category', 'TVL', 'Chains', 'Exclusion rule'], products.map(({ p, kind }) =>
        [esc(p.name), category(p), usd(p.tvl_usd), chainList(p), esc(kind)]));
  }

  function tradingView() {
    return title('Trading tokens · ' + live.length,
      `${num(listed_only)} protocols record a token without a positive cap.`) +
      table(['Protocol', 'Family', 'Combined TVL', 'Protocols', 'Market cap', 'Fitted cap', 'LOO fit', 'Fit / market'], live.map(peer =>
        [esc(peer.p.name), esc(familyLabels[peer.family]), usd(peer.tvl), peer.members, usd(peer.actual),
          usd(peer.fit), usd(peer.loo), ratio(peer.fit / peer.actual)]));
  }

  function render() {
    const params = new URLSearchParams(location.hash.slice(1));
    state = { ...defaults };
    for (const key of [...Object.keys(defaults), 'q', 'hour', 'chain', 'family', 'selected', 'compare', 'section']) {
      if (params.has(key)) state[key] = params.get(key);
    }
    for (const [key, choices] of Object.entries({ tab: tabs, scope: scopes, deposit: deposits, verdict: verdicts })) {
      if (!choices.some(([value]) => value === state[key])) state[key] = defaults[key];
    }
    const hour = Number(state.hour);
    settings = { hour: Number.isFinite(hour) && hour >= 0 ? hour : config.hour_usd, deposit: +state.deposit };
    cache.clear();
    document.querySelector('#tabs').innerHTML = tabs.map(([key, label, count]) =>
      `<a href="${esc(url({ tab: key, selected: '', compare: '', section: '' }))}"${state.tab === key ? ' aria-current="page"' : ''}>
        ${esc(label)} <span>${count}</span></a>`).join('');
    const selected = bySlug.get(state.selected);
    const views = { board: boardView, model: modelView, audit: auditView, aside: asideView, trading: tradingView };
    view.innerHTML = state.tab === 'board' && selected ? detail(selected) : views[state.tab]();
    if (state.tab === 'model' && state.section === 'checks') document.querySelector('#checks').scrollIntoView();
    document.documentElement.dataset.ready = 'true';
  }

  view.addEventListener('change', ({ target }) => {
    if (target.dataset.field && target.validity.valid) location.hash = url({ [target.dataset.field]: target.value });
  });
  view.addEventListener('keydown', ({ target, key }) => {
    if (key === 'Enter' && target.dataset.field === 'q') target.blur();
  });
  view.addEventListener('click', event => {
    if (event.target.closest('a')) return;
    const row = event.target.closest('[data-protocol]');
    if (row) location.hash = url({ selected: row.dataset.protocol, compare: '' });
  });
  window.addEventListener('hashchange', () => {
    const before = state;
    render();
    if (!state.section && (before.tab !== state.tab || before.selected !== state.selected)) scrollTo(0, 0);
  });
  render();
}

start();
