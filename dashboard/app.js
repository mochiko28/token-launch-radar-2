'use strict';

const data = globalThis.radarData;
const model = globalThis.RadarModel;
const view = document.getElementById('view');
const esc = value => String(value ?? '—').replace(/[&<>"']/g, char =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const num = value => Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
const fixed = (n, digits = 2) => n?.toFixed(digits) ?? '—';
const pct = (n, digits = 0) => n == null ? '—' : fixed(100 * n, digits) + '%';
const usd = value => Number.isFinite(value) ? (value < 0 ? '−' : '') + model.usd(Math.abs(value)) : '—';
const sign = n => n > 0 ? 'positive' : n < 0 ? 'negative' : '';
const ratio = value => '×' + fixed(value);
const miss = value => fixed(value, 3) + '×';
if (!data) throw new Error(view.textContent = 'Open the completed build.');
model.use(data.tables);
const { snapshot, board: { rows: shipped }, evidence } = data;
const radar = model.build(snapshot);
const { fit, rows, live, families, audit, model: config } = radar;
const { ablation, baseline, conditional, bands, scores } = evidence;
const bySlug = new Map(rows.map(r => [r.p.slug, r]));
const familyLabels = Object.fromEntries(families);
const watchCount = snapshot.watchlist.length;
const chains = [...new Set(rows.flatMap(r => r.p.chains))].sort();
const board = model.boardRows(radar);
const digest = model.digest(board);
const sensitivity = model.farmFlips(rows);
const { segments, aside } = RadarAccounting.account(snapshot, radar);
const covered = segments[0][1], total = snapshot.protocols.length;
const accounted = segments.reduce((sum, [, n]) => sum + n, 0), ranked = covered + segments[1][1];
const accountingOK = accounted === total && ranked === shipped.length &&
	segments[2][1] === live.reduce((n, t) => n + t.members, 0);
const exactRows = board.filter((row, i) => JSON.stringify(row) === JSON.stringify(shipped[i])).length;
const digestOK = digest === data.digest && digest === model.digest(shipped);
const exact = exactRows === shipped.length && board.length === shipped.length;
const valueOf = r => r.implied_value_usd;
const between = (n, a, b) => n >= a && n <= b;
const validSteps = ({ farm_steps: steps }) => between(steps.length, 3, 12) &&
	steps.every(s => between(s.trim().length, 20, 600));
const checks = [
	['Accounting counts', accountingOK && between(board.length, 100, 4000), ranked + '/' + shipped.length],
	['Board digest matches', digestOK, digest],
	['Watchlist coverage', covered === watchCount, covered + '/' + watchCount],
	['Consecutive ranks', shipped.every((row, i) => row.rank === i + 1)],
	['Whole positive values', shipped.every(row => Number.isInteger(valueOf(row)) && valueOf(row) > 0)],
	['Descending values', shipped.every((row, i) => !i || valueOf(row) <= valueOf(shipped[i - 1]))],
	['Unique snapshot slugs', new Set(shipped.map(row => row.slug)).size === shipped.length && shipped.every(row => bySlug.has(row.slug))],
	['Ranked rows record no token', rows.every(({ p }) => !RadarAccounting.hasToken(p))],
	['Valid farm steps', shipped.every(validSteps)],
	['Exact recomputation', exact && data.version === config.version]
];
const passed = checks.filter(([, ok]) => ok).length, allPassed = passed === checks.length;
const tabs = {
	board: ['Pre-token board', rows.length], model: ['Model & checks', checks.length],
	audit: ['Rank audit', 'top ' + audit.length], aside: ['Set aside', aside.length], trading: ['Trading tokens', live.length]
};

const small = text => text ? `<small>${text}</small>` : '';
const metric = (label, value, detail) => `<div class=metric>${label}<strong>${value}</strong>${small(detail)}</div>`;
document.querySelector('#stamp').innerHTML = esc(snapshot.as_of) + small(esc(config.version));
const pair = (values, format) => values.slice(0, 2).map(format).join(' / ');
const coverage = ({ inside, n }) => pct(inside / n, 1);
const scorePair = key => pair(scores, score => fixed(score[key], 3));
const parity = exactRows + '/' + shipped.length + ' rows';
const status = ok => `<b class=${ok ? 'positive' : 'negative'}>${ok ? 'PASS' : 'FAIL'}</b>`;
function farmMedian(key) {
	const values = rows.flatMap(r => r.plan.verdict === 'farm' ? [r.plan[key]] : []).sort((a, b) => a - b);
	return (values[values.length - 1 >> 1] + values[values.length >> 1]) / 2;
}

const cards = [
	metric('Does every watchlist protocol get a value?', `${covered}/${watchCount}`,
		`${rows.length} ranked · ${rows.filter(r => r.below).length} below ${usd(snapshot.floor_usd)}`),
	metric('Does the fit beat a flat guess?', pair(conditional, miss), `vs ${pair(baseline, miss)} flat · LOO / WF`),
	metric('Is the printed range honest?', pair(bands[0].counts, coverage),
		`50% above · 80%: ${pair(bands[1].counts, coverage)} · LOO / WF`),
	metric('Does the token-record score separate?', scorePair('auc'), `AUC · Brier ${scorePair('brier')} · LOO / WF`),
	metric('Which farms pay?', sensitivity.base + ' FARM',
		`$${num(farmMedian('stake'))} · ${fixed(farmMedian('minutes') / 60, 1)}h median`),
	metric('Does this page equal board.json?', parity, `${status(allPassed)} · digest <code>${digest}</code>`)
].join('');

function accountingBar() {
	const tone = i => ['#a77322', '#207456', '#486f90', '#aaa792'][i] || `hsl(${25 + (i - 4) * 32} 18% 52%)`;
	return `<section class=account><b>${accounted} of ${total} protocols accounted for</b>
		<div class=stack>${segments.map(([label, n], i) =>
			`<i style="background:${tone(i)};flex:${n}" title="${esc(label)} · ${n}"></i>`).join('')}</div>
		<div class=legend>${segments.map(([label, n], i) =>
			`<span><i style="background:${tone(i)}"></i>${esc(label)} <b>${n}</b></span>`).join('')}</div></section>`;
}

const defaults = { tab: 'board', scope: 'all', verdict: 'any', deposit: '0', sort: 'rank', dir: 'asc' };
let state, settings;
const cache = new Map();
const url = (changes = {}) => {
	const entries = Object.entries({ ...state, ...changes }).filter(([k, v]) => v && v !== defaults[k]);
	return '#' + (new URLSearchParams(entries).toString() || 'tab=board');
};
const select = (key, label, options = data.filters[key]) => `<label>${esc(label)}
	<select data-field="${key}">${options.map(([value, text]) =>
		`<option value="${esc(value)}"${value === (state[key] || '') ? ' selected' : ''}>${esc(text)}`
	).join('')}</select></label>`;

function planFor(row) {
	if (!settings.deposit && settings.hour === config.hour_usd && !state.chain) return row.plan;
	if (!cache.has(row)) cache.set(row, model.farmPlan(row.p, row.v, settings.deposit, settings.hour, state.chain));
	return cache.get(row);
}

const badge = text => `<span class="badge ${esc(text.toLowerCase())}">${esc(text)}</span>`;
const rankBand = r => r.rlo + '–' + r.rhi;
const growth = n => n == null ? '—' : fixed(n, 1) + '%';
const chainList = p => esc(p.chains.join(', ') || 'Chain unreported');
const bandText = r => usd(r.v.low) + ' – ' + usd(r.v.high);
const title = (heading, text) => `<header class=heading><h1>${heading}</h1>${text}</header>`;

function assumptions(plan) {
	const { costs, share } = plan?.shocks || sensitivity.changes;
	const stress = plan ? `${usd(plan.round_trip)} round trip · ${usd(plan.carry)} carry · ${usd(plan.stress_usd)} stress loss (${esc(plan.stress)}).
		${pct(plan.need_share, 1)} share needed for ${ratio(config.target_cover)} cover.` : 'FARM needs 2× cover and confirmed eligibility. FARM flips';
	return `<details><summary>Assumptions &amp; sensitivity</summary><p>
		${usd(settings.hour)}/hour · ${pct(config.drop_share)} depositor share · ${config.farm_days} days.
		${stress} · 2× costs ${costs[2]} · half share ${share[0]}</details>`;
}

function band({ v }, peers = []) {
	const position = value => Math.min(100, 100 * value / (v.high || 1));
	const tick = (tag, value) => `<${tag} style="left:${position(value)}%"></${tag}>`;
	return `<span class=band role=img aria-label="50% value band">${tick('i', v.low)}${tick('b', v.implied)}
		${peers.map(peer => tick('em', peer.actual)).join('')}</span>`;
}

function chart(points, xTicks, yTicks, calibration = false) {
	const right = calibration ? 590 : 850, bottom = 147;
	const scale = (v, ticks) => Math.min(1, Math.max(0, Math.log(v / ticks[0]) / Math.log(ticks.at(-1) / ticks[0])));
	const x = v => 60 + scale(v, xTicks) * (right - 60);
	const y = v => bottom - scale(v, yTicks) * 135;
	const compact = new Intl.NumberFormat('en-US', { notation: 'compact' });
	const tickUsd = v => '$' + compact.format(v);
	const formatX = calibration ? tickUsd : num;
	const formatY = calibration ? tickUsd : v => pct(v, 1);
	const dots = points.map(p => ({ ...p, cx: x(p.x), cy: y(p.y), r: p.size || 3 }));
	const grid = xTicks.map(v => `<path d="M${x(v)} 12V147"/><text x="${x(v)}" y="162" text-anchor="middle">${formatX(v)}</text>`)
		.concat(yTicks.map(v => `<path d="M60 ${y(v)}H${right}"/><text x="52" y="${y(v) + 3}" text-anchor="end">${formatY(v)}</text>`));
	const labels = calibration ? '' : radarLabels(dots, right, bottom);
	const axes = calibration ? ['Actual market cap', 'LOO prediction'] : ['Days without a token record', 'Drop APR'];
	return `<svg class=scatter viewBox="0 0 ${right + 24} 185" role="img" aria-label="${axes[1]} by ${axes[0]} (log)">
		<g class=grid>${grid.join('')}</g>
		${calibration ? `<path class=diagonal d="M60 147L${right} 12"/>` : ''}
		<g class=marks>${dots.map(p => `<circle class="${p.watch ? 'watch-dot' : ''}" cx="${p.cx}" cy="${p.cy}" r="${p.r}">
			<title>${esc(p.name)} · ${formatX(p.x)} · ${formatY(p.y)}</title></circle>`).join('')}</g>${labels}
		<text x="${right / 2}" y="181" text-anchor="middle">${axes[0]} · log</text>
		<text transform="translate(11 80) rotate(-90)" text-anchor="middle">${axes[1]} · log</text></svg>`;
}

function radarLabels(dots, right, bottom) {
	const boxes = [];
	const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
	for (const { cx, cy, name } of dots) {
		const w = name.length * 7 + 4;
		for (const [dx, dy] of [[15, -16], [-15, -16], [15, 6], [-15, 6], [25, -30], [-25, 20]]) {
			const x = cx + dx - (dx < 0 ? w : 0), y = cy + dy, box = { x, y, w, h: 15 };
			if (x < 60 || x + w > right || y < 12 || y + 15 > bottom || boxes.some(b => overlap(box, b)) ||
					dots.some(d => overlap(box, { x: d.cx - d.r - 2, y: d.cy - d.r - 2, w: 2 * d.r + 4, h: 2 * d.r + 4 }))) continue;
			boxes.push({ ...box, name, line: `M${cx} ${cy}L${dx < 0 ? x + w : x} ${y + 7}` });
			break;
		}
		if (boxes.length === 5) break;
	}
	return boxes.map(b => `<path class=leader d="${b.line}"/><text class=mark-label x="${b.x + 2}" y="${b.y + 11}">${esc(b.name)}</text>`).join('');
}

const columns = [
	['rank', 'Rank', r => r.rank], ['name', 'Protocol', r => r.p.name],
	['family', 'Family', r => familyLabels[r.v.family]], ['tvl', 'TVL', r => r.p.tvl_usd],
	['growth', '7d', r => r.p.change_7d], ['age', 'Tracked', r => r.v.age],
	['value', 'Implied value', r => r.v.implied], ['score', 'Score s', r => r.v.time_factor],
	['apr', 'Drop APR', r => r.v.apr], ['net', 'Farm plan · net', r => planFor(r).net]
];

const link = (text, changes, cls = '') => `<a href="${esc(url(changes))}"${cls ? ' class=' + cls : ''}>${text}</a>`;
const protocol = row => link(esc(row.p.name), { tab: 'board', selected: row.p.slug, compare: '' }, 'protocol');

function boardView() {
	const { q, scope, chain, verdict, sort, dir } = state;
	const search = (q || '').trim().toLowerCase();
	const scoped = rows.filter(row => {
		const { p, v, rank, watch } = row;
		const inScope = { all: true, watch, outside: !watch, below: row.below, top: rank <= 20 }[scope];
		const text = [p.name, p.slug, p.category, familyLabels[v.family], ...p.chains].join(' ').toLowerCase();
		if (!inScope || !text.includes(search) || (chain && !p.chains.includes(chain))) return false;
		if (verdict === 'any') return true;
		const plan = planFor(row);
		return verdict === 'profitable' ? plan.verdict === 'farm' && plan.net > 0 : plan.verdict === verdict;
	});
	const filtered = scoped.filter(r => !state.family || r.v.family === state.family);
	const get = columns.find(([key]) => key === sort)?.[2] || columns[0][2];
	filtered.sort((a, b) => {
		const x = get(a), y = get(b);
		if (x == null || y == null) return (x == null) - (y == null) || a.rank - b.rank;
		const order = typeof x === 'string' ? x.localeCompare(y, 'en-US') : x - y;
		return (dir === 'desc' ? -order : order) || a.rank - b.rank;
	});
	const basket = filtered.map(planFor).filter(p => p.verdict === 'farm');
	const sum = key => basket.reduce((n, p) => n + p[key], 0);
	const chips = [['', 'All families'], ...families].map(([key, label]) =>
		`<a aria-current=${key === (state.family || '')} href="${esc(url({ family: key }))}">${esc(label)}
			<b>${key ? scoped.filter(r => r.v.family === key).length : scoped.length}</b></a>`).join('');
	const dots = [...filtered].sort((a, b) => a.rank - b.rank).map(({ p, v, watch }) => ({
		x: v.age_used || 1, y: v.apr, name: p.name, watch, size: 2 + 6 * Math.sqrt(v.implied / rows[0].v.implied)
	}));
	const radar = chart(dots, [1, 10, 30, 100, 300, 1000, 3000, 10000], [.001, .01, .1, 1]);
	const headers = columns.map(([key, label]) => {
		const active = sort === key;
		const desc = active ? dir === 'asc' : !['rank', 'name', 'family'].includes(key);
		return `<th${active ? ' aria-sort=' + (desc ? 'ascending' : 'descending') : ''}>${link(
			label + (active ? desc ? ' ↑' : ' ↓' : ''), { sort: key, dir: desc ? 'desc' : 'asc' })}`;
	}).join('');
	const body = filtered.map(r => {
		const { p, v } = r, plan = planFor(r);
		return `<tr data-protocol>
			<td><b>${r.rank}</b><small>${rankBand(r)}</small>
			<td>${protocol(r)} ${r.watch ? badge('watch') : ''}<small>${esc(p.category)} · ${chainList(p)}</small>
			<td>${esc(familyLabels[v.family])}<td>${usd(p.tvl_usd)}
			<td class=${sign(p.change_7d) || 'muted'}>${growth(p.change_7d)}<td>${v.age ?? '—'}
			<td class=value><b>${usd(v.implied)}</b>${band(r)}<small>${bandText(r)}</small>
				<small>${usd(v.fitted)} × ${fixed(v.time_factor)} s${v.haircut < 1 ? ' × ' + v.haircut : ''}</small>
			<td>${pct(v.time_factor)}<td>${pct(v.apr, 1)}
			<td class=plan-cell>${badge(plan.verdict)} <b class=${sign(plan.net) || 'muted'}>${usd(plan.net)}</b> · ${pct(plan.net_apr, 1)} net APR
				<small>${usd(plan.drop)} drop / ${usd(plan.all_in)} cost · pays ${ratio(plan.drop / plan.all_in)}</small>
				<small>${badge(plan.mechanism)} ${esc(plan.risk)} · ${usd(plan.round_trip)} round trip</small>`;
	}).join('');
	const best = rows.filter(r => planFor(r).verdict === 'farm').sort((a, b) => planFor(b).net - planFor(a).net).slice(0, 5);
	const farms = best.map(r => {
		const plan = planFor(r);
		return link(`<b>${esc(r.p.name)}</b><span>${usd(plan.net)} net · ${pct(plan.net_apr, 1)} net APR</span>
			<small>$${num(plan.stake)} capital · ${model.mins(plan.minutes)}</small>`, { selected: r.p.slug, compare: '' });
	}).join('');
	const kept = ablation.filter(row => row.kept).map(row => row.name).join(', ');
	return `<section class=metrics>${cards}</section>${accountingBar()}
		${title(rows.length + ' pre-token protocols, by implied value',
			`TVL × 7d drift × peer multiple (pooled ${ratio(fit.base)}) × (carried TVL / ${usd(config.ref_tvl)})^${fixed(fit.slope, 3)} × token-record score × haircut (1 or ${config.product_haircut})`)}
		<p class=trial>${link('Terms added in order', { tab: 'model' })} · ${kept} kept · ${pair(baseline, miss)} → ${pair(ablation[1].values, miss)} LOO / WF · placebo and pooling rejected</p>
		<section class=farms><h2>Best farms now<small>If rewarded</small></h2>${farms || 'No FARM plans.'}</section>
		<div class=filters><div class=controls>
			<label>Search protocols<input data-field=q type=search value="${esc(q ?? '')}"></label>
			${select('scope', 'Scope')}${select('verdict', 'Plan verdict')}${select('deposit', 'Deposit')}
			<label>Your hour ($)<input data-field=hour type=number min=0 step=0.01 value="${settings.hour}"></label>
			${select('chain', 'Chain', [['', 'All chains'], ...chains.map(c => [c, c])])}</div>
			<div class=chips>${chips}</div>
			<div class=basket><span><b>${filtered.length}</b> matches · FARM basket <b>${basket.length}</b> plans ·
				${usd(sum('stake'))} capital · ${usd(sum('net'))} net · ${model.mins(sum('minutes'))} hands-on</span>${assumptions()}</div>
			<details${scope !== 'all' || verdict !== 'any' ? ' open' : ''}><summary>Launch radar scatter</summary>
				<figure class=radar><figcaption>Bubble = value<br>Amber = watchlist</figcaption>${radar}</figure></details>
		</div>
		<div class=table-wrap><table class=board-table><thead><tr>${headers}</thead>
			<tbody><tr><td colspan=10 class=proof>${status(allPassed)} · This table = board.json: ${parity}, ranks, values recomputed here · digest <code>${digest}</code> ·
				${link(passed + '/' + checks.length + ' checks', { tab: 'model', section: 'checks' })}</tbody>
			<tbody>${body || '<tr><td colspan=10>No matches.'}</tbody></table></div>`;
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r), name = esc(p.name);
	const distance = token => Math.abs(Math.log(token.tvl / p.tvl_usd));
	const peers = [...live].sort((a, b) => (a.family !== v.family) - (b.family !== v.family) ||
		distance(a) - distance(b)).slice(0, 4);
	const factors = [
		['Snapshot TVL', usd(p.tvl_usd)], ['7d drift', fixed(v.drift, 3)], ['Peer multiple', fixed(v.fam_multiple, 3)],
		['Size curve', fixed(v.size_mult, 3)], ['Token-record score', fixed(v.time_factor, 3)],
		['Haircut', fixed(v.haircut, 3)], ['Implied value', usd(v.implied)]
	];
	const equation = factors.map(([label, value], i) =>
		(i ? i === 6 ? '=' : '×' : '') + `<div><small>${label}</small><b>${value}</b></div>`).join('');
	const breakdown = [...factors.slice(0, 4), ['Value if launched', usd(v.fitted)], ...factors.slice(4)];
	const other = bySlug.get(state.compare);
	const compare = other && other !== r ? table(['Metric', name, esc(other.p.name)], [
		['Rank', rank, other.rank], ['Value', usd(v.implied), usd(other.v.implied)],
		['Score', pct(v.time_factor), pct(other.v.time_factor)], ['Net', usd(plan.net), usd(planFor(other).net)]
	]) : '';
	const tiles = [
		['Capital', usd(plan.stake)], ['Gas &amp; fees', usd(plan.cost)], ['Hands-on', model.mins(plan.minutes)],
		['Drop if it launches', usd(plan.drop)], ['Net if deployed &amp; rewarded', usd(plan.net)], ['Verdict', badge(plan.verdict)]
	];
	return `<div class=detail-controls>${link('← Back to board', { selected: '', compare: '' })}
		${select('compare', 'Compare with', [['', 'Choose protocol'], ...rows.filter(row => row !== r)
			.map(row => [row.p.slug, '#' + row.rank + ' ' + row.p.name])])}</div>
		<div class=detail-head><div class=rank-box><strong>#${rank}</strong><small>of ${rows.length}</small></div>
			<div><h1>${name}</h1><p>${esc(familyLabels[v.family])} · ${esc(p.category)}</p>
				${badge('No token on record')} ${r.watch ? badge('On the watchlist') : ''}
				<p>${chainList(p)} · tracked since ${esc(p.listed_at || 'unreported')}</div>
			<div class=detail-value><small>IMPLIED VALUE</small><strong>${usd(v.implied)}</strong>
				${bandText(r)} · 50% band<small>${ratio(v.multiple)} TVL · refit ranks ${rankBand(r)}</small></div></div>
		<div class=equation>${equation}</div>${compare}
		<div class=detail-grid><section class=panel><h2>How the value is built</h2>
			<dl class=breakdown>${breakdown.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
			<p>50% band · ${bandText(r)} · peer cap ticks${band(r, peers)}
			<h3>Nearest trading peers</h3>
			${table('Peer|TVL|Market cap|Cap/TVL', peers.map(t =>
				[esc(t.p.name), usd(t.tvl), usd(t.actual), ratio(t.actual / t.tvl)]))}
			<h3>Risks</h3><ul><li>${esc(plan.risk)} · ${usd(plan.stress_usd)} stress loss
				<li>Zero-reward cost ${usd(plan.all_in)} · confirm eligibility
				${v.caution ? '<li>' + esc(v.caution) : ''}${v.age == null ? '<li>Imputed age ' + v.age_used + ' days' : ''}</ul></section>
		<section class=panel><div class=section-head><h2>Farm plan</h2>${badge(plan.mechanism + ' · ' + plan.chain)}</div>
			<div class=tiles>${tiles.map(([label, value]) => metric(label, value)).join('')}</div>
			<p class=callout>Pays ${ratio(plan.drop / plan.all_in)} all-in cost · ${pct(plan.net_apr, 1)} net APR · ${esc(plan.asset)} on ${esc(plan.chain)}.
			${assumptions(plan)}
			<ol class=steps>${plan.steps.map(step => `<li><b>${esc(step.when)}</b> · ${esc(step.act)}
				<small>Cost ${usd(step.usd)} · Time ${model.mins(step.min)}</small>`).join('')}</ol>
		</section></div>`;
}

function table(headers, rows) {
	if (typeof headers === 'string') headers = headers.split('|');
	return `<div class=table-wrap><table><thead><tr><th>${headers.join('<th>')}</thead>
		<tbody>${rows.map(row => '<tr><td>' + row.join('<td>')).join('')}</tbody></table></div>`;
}

function modelView() {
	const { pooling, dates, capTicks } = evidence;
	const split = ['LOO', 'Walk-forward', 'Family hold-out'];
	const kept = pass => pass == null ? 'BASELINE' : pass ? '<b class=positive>KEPT</b>' : 'NOT KEPT';
	const signed = n => (n > 0 ? '+' : '') + fixed(n, 3);
	const terms = ablation.map(r => [
		`<b>${r.name}</b>${small(r.reference && 'vs ' + r.reference)}`,
		...r.values.map((v, i) => miss(v) + small(r.previousChange && 'Δ ' + signed(r.previousChange[i]))),
		kept(r.kept)
	]);
	const bandRows = bands.map(b => [pct(b.level), ...b.counts.map(c =>
		`<b>${coverage(c)}</b><small>${c.inside}/${c.n}</small>`)]);
	const scatter = chart(live.map(t => ({ x: t.actual, y: t.loo, name: t.p.name })), capTicks, capTicks, true);
	const { odds } = fit;
	const weights = ['Intercept', 'log(TVL / reference)', 'log(1 + days / 365)', 'log(7d drift)',
		...families.slice(0, -1).map(([, label]) => label)];
	const panel = (name, body, attrs = '') => `<section class=panel ${attrs}><h2>${name}</h2>${body}</section>`;
	const fitted = panel('Value fit', `<p>Pooled ${ratio(fit.base)} at ${usd(config.ref_tvl)} · exponent ${fixed(fit.slope, 3)} · elasticity ${fixed(fit.elasticity, 3)}.
		<p>LOO band multipliers · ${bands.map(b => pct(b.level) + ' ' + b.multipliers.map(ratio).join('–')).join(' · ')}.
		<p>Shrinkage τ ${pooling.tau ?? '∞'} · unseen families get zero adjustment.` +
		table('Family|Peers|Shrunk log residual|Verdict', pooling.families.map(f =>
			[esc(familyLabels[f.family]), f.n, signed(f.adjustment), kept(pooling.kept)])));
	const metrics = panel('Held-out tests', table(
		['Split', 'Cap miss', 'Flat', 'Score n', 'AUC', 'Brier', 'Flat Brier'], scores.map((r, i) =>
			[split[i], miss(conditional[i]), miss(baseline[i]), r.n, ...['auc', 'brier', 'flat'].map(k => fixed(r[k], 3))])) +
		'<p>Flat Brier uses the training token-record rate.');
	const browser = panel('In-browser self-checks · ' + passed + '/' + checks.length,
		'<ol class=checks>' + checks.map(([label, ok, info]) =>
			`<li>${status(ok)} ${label}<code>${esc(info || '')}</code>`).join('') + '</ol>', 'id=checks');
	return title('Model &amp; checks', `${live.length} trading tokens · ${dates.folds} cohorts · ${dates.first} to ${dates.last}`) +
		`<div class="evidence-grid evidence-lead">${panel('Terms added in order',
			'<p>Median cap miss. Δ is vs preceding row. KEPT requires a lower LOO and walk-forward miss vs the named reference. Pooling also needs a family hold-out win.' +
			table(['Term / reference', ...split, 'Verdict'], terms) +
			'<p>Shipped values use carry, score and haircut. Zero haircut cases in the cap test.')}
			<div>${panel('Predicted vs actual market cap', '<p>LOO · parity line' + scatter)}
			${panel('Band coverage', table(['Nominal', ...split], bandRows) +
				'<p>Inner LOO residuals set each band. Folds order current values by listing date.')}</div></div>
		<div class=evidence-grid>${fitted}<div>${metrics}${browser}</div></div>
	${panel('Token-record coefficients', `<p>Ridge ${config.odds_ridge} · ${odds.with_token}/${odds.n} positive.` +
		table('Input|Weight', odds.w.map((w, i) => [esc(weights[i]), fixed(w, 4)])))}`;
}

function auditView() {
	return title('Rank audit · top ' + audit.length, 'Growth, outliers and refits') +
		table('Rank|Protocol|Token status|7d input → fitted|Launch ratio / peer p95|Refit range|Review', audit.map(entry => {
			const { r: row, exclusion, review, ratio: launchRatio, p95 } = entry;
			const { p, v } = row;
			const flag = [
				v.growth_imputed ? 'Growth imputed' : p.change_7d !== v.growth ? 'Growth clipped' : '',
				p95 != null && launchRatio > p95 ? 'Above peer p95' : '', review
			].filter(Boolean).join(' · ');
			return [num(row.rank), protocol(row),
				esc(exclusion || 'Records no token'), `${growth(p.change_7d)} → ${growth(v.growth)}`,
				ratio(launchRatio) + ' / ' + (p95 == null ? '—' : ratio(p95)), rankBand(row), esc(flag || '—')];
		}));
}

function asideView() {
	return title('Set aside', aside.length + ' protocol exclusions') +
		table('Protocol|Category|TVL|Chains|Exclusion rule', aside.map(({ p, kind }) =>
			[esc(p.name), esc(p.category), usd(p.tvl_usd), chainList(p), esc(kind)]));
}

function tradingView() {
	return title('Trading tokens', live.length + ' fits · shared tokens combined') +
		table('Protocol|Family|Combined TVL|Protocols|Market cap|Fitted cap|LOO fit|Fit / market', live.map(peer =>
			[esc(peer.p.name), esc(familyLabels[peer.family]), usd(peer.tvl), peer.members, usd(peer.actual),
				usd(peer.fit), usd(peer.loo), ratio(peer.fit / peer.actual)]));
}

function render() {
	const params = new URLSearchParams(location.hash.slice(1));
	state = { ...defaults, ...Object.fromEntries(params) };
	if (!Object.hasOwn(tabs, state.tab)) state.tab = 'board';
	for (const [key, choices] of Object.entries(data.filters)) {
		if (!choices.some(([value]) => value === state[key])) state[key] = defaults[key];
	}
	const hour = +state.hour;
	settings = { hour: Number.isFinite(hour) && hour >= 0 ? hour : config.hour_usd, deposit: +state.deposit };
	cache.clear();
	document.querySelector('#tabs').innerHTML = Object.entries(tabs).map(([key, [label, count]]) =>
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
view.onclick = ({ target }) => {
	if (!target.closest('a')) target.closest('[data-protocol]')?.querySelector('a').click();
};
window.addEventListener('hashchange', () => {
	const { tab, selected } = state;
	render();
	if (!state.section && (tab !== state.tab || selected !== state.selected)) scrollTo(0, 0);
});
render();
