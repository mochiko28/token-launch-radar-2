'use strict';

const data = globalThis.radarData;
const model = globalThis.RadarModel;
const view = document.getElementById('view');
const esc = value => String(value ?? '—').replace(/[&<>"']/g, char =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const num = value => value.toLocaleString('en-US');
const fixed = (n, digits = 2) => n?.toFixed(digits) ?? '—';
const pct = (n, digits = 0) => n == null ? '—' : fixed(100 * n, digits) + '%';
const usd = value => Number.isFinite(value) ? (value < 0 ? '−' : '') + model.usd(Math.abs(value)) : '—';
const capital = value => '$' + num(value);
const sign = n => n > 0 ? 'positive' : n < 0 ? 'negative' : 'muted';
const signed = n => (n > 0 ? '+' : '') + fixed(n, 3);
const ratio = value => '×' + fixed(value);
const miss = value => fixed(value, 3) + '×';
if (!data) throw new Error(view.textContent = 'Open the completed build.');
model.use(data.tables);
const { snapshot, board: { rows: shipped }, evidence } = data;
const radar = model.build(snapshot);
const { fit, rows, live, families, audit, model: config } = radar;
const { baseline, conditional, bands, scores, auditLine, valueEvidence, report } = evidence;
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
const values = shipped.map(r => r.implied_value_usd);
const inside = (n, lo, hi) => lo <= n && n <= hi;
const validSteps = ({ farm_steps: steps }) => inside(steps.length, 3, 12) &&
	steps.every(s => inside(s.trim().length, 20, 600));
const checks = [
	['Accounting counts', accountingOK && inside(board.length, 100, 4000), ranked + '/' + shipped.length],
	['Board digest matches', digest === data.digest && digest === model.digest(shipped), digest],
	['Watchlist coverage', covered === watchCount, covered + '/' + watchCount],
	['Consecutive ranks', shipped.every((row, i) => row.rank === i + 1)],
	['Whole positive values', values.every(v => Number.isInteger(v) && v > 0)],
	['Descending values', values.every((v, i) => !i || v <= values[i - 1])],
	['Unique snapshot slugs', new Set(shipped.map(row => row.slug)).size === shipped.length && shipped.every(row => bySlug.has(row.slug))],
	['Ranked rows record no token', rows.every(({ p }) => !RadarAccounting.hasToken(p))],
	['Valid farm steps', shipped.every(validSteps)],
	['Exact recomputation', exactRows === shipped.length && board.length === shipped.length && data.version === config.version]
];
const passed = checks.filter(([, ok]) => ok).length, allPassed = passed === checks.length;
const small = text => text ? `<small>${text}</small>` : '';
const metric = (label, value, detail) => `<div class=metric>${label}<strong>${value}</strong>${small(detail)}</div>`;
document.querySelector('#stamp').innerHTML = esc(snapshot.as_of) + small(esc(config.version));
const pair = (values, format) => values.slice(0, 2).map(format).join(' / ');
const coverage = ({ inside, n }) => pct(inside / n, 1);
const scorePair = key => pair(scores, score => fixed(score[key], 3));
const parity = exactRows + '/' + shipped.length + ' rows';
const status = ok => `<b class=${ok ? 'positive' : 'negative'}>${ok ? 'PASS' : 'FAIL'}</b>`;
const cards = [
	['Is the whole watchlist ranked?', `${covered}/${watchCount}`, `${rows.length} ranked · ${evidence.below} below ${usd(snapshot.floor_usd)}`],
	['Does the fit beat a flat guess?', pair(conditional, miss), `vs ${pair(baseline, miss)} flat · LOO / WF`],
	['Is the printed range honest?', pair(bands[0].counts, coverage), `50% · 80%: ${pair(bands[1].counts, coverage)} · LOO / WF`],
	['Does the score separate?', scorePair('auc'), `AUC · Brier ${scorePair('brier')} · LOO / WF`],
	['Which farms pay?', sensitivity.base + ' FARM', `${usd(evidence.medianCapital)} · ${fixed(evidence.medianMinutes / 60, 1)}h median`],
	['Does this page equal board.json?', parity, `${status(allPassed)} · digest <code>${digest}</code>`]
].map(([label, value, sub]) => metric(label, value, sub)).join('');

function accountingBar() {
	const tone = i => ['#a77322', '#207456', '#486f90', '#aaa792'][i] || `hsl(${25 + (i - 4) * 32} 18% 52%)`;
	return `<section><b>${accounted} of ${total} protocols accounted for</b>
		<div class=stack>${segments.map(([label, n], i) =>
			`<i style="background:${tone(i)};flex:${n}" title="${esc(label)} · ${n}"></i>`).join('')}</div>
		<div class=legend>${segments.map(([label, n], i) =>
			`<span><i style="background:${tone(i)}"></i>${esc(label)} <b>${n}</b></span>`).join('')}</div></section>`;
}

const defaults = { tab: 'board', scope: 'all', verdict: 'any', deposit: '0', budget: '50000', sort: 'rank', dir: 'asc' };
let state, settings;
const cache = new Map();
const url = changes => {
	const entries = Object.entries({ ...state, ...changes }).filter(([k, v]) => v && v !== defaults[k]);
	return '#' + (new URLSearchParams(entries).toString() || 'tab=board');
};
const select = (key, label, options = data.filters[key]) => `<label>${esc(label)}
	<select data-field=${key}>${options.map(([value, text]) =>
		`<option value="${esc(value)}"${value === (state[key] || '') ? ' selected' : ''}>${esc(text)}`).join('')}</select></label>`;
const segmentsFor = (key, label) => `<div class=segments role=group aria-label="${label}"><b>${label}</b>${
	data.filters[key].map(([value, text]) => link(esc(text), { [key]: value }, '', value === state[key])).join('')}</div>`;

function planFor(row) {
	if (!settings.deposit && settings.hour === config.hour_usd && !state.chain) return row.plan;
	if (!cache.has(row)) cache.set(row, model.farmPlan(row.p, row.v, settings.deposit, settings.hour, state.chain));
	return cache.get(row);
}

const badge = text => `<span class="badge ${esc(text.toLowerCase())}">${esc(text)}</span>`;
const rankBand = ({ rlo, rhi }) => `${rlo}–${rhi}`;
const growth = n => pct(n == null ? n : n / 100, 1);
function chainList({ chains }, limit = chains.length) {
	return esc(chains.slice(0, limit).join(', ') || 'Chain unreported') +
		(chains.length > limit ? ` +${chains.length - limit}` : '');
}
const bandText = ({ v }) => `${usd(v.low)} – ${usd(v.high)}`;
const title = (heading, text) => `<header class=heading><h1>${heading}</h1>${text}</header>`;
const panel = (heading, body, attrs = '') => `<section class=panel ${attrs}><h2>${heading}</h2>${body}</section>`;

function shockLine(plan) {
	return [['2× costs', 'costs', 2], ['Half depositor share', 'share', 0]].map(([label, key, i]) => {
		const { base, changes } = sensitivity;
		return `<b>${label}</b> · ${plan ? plan.shocks[key][i].toUpperCase() : `${base + changes[key][i]}/${base} FARM survive`}`;
	}).join(' · ');
}

const assumptions = plan => `<details><summary>Assumptions &amp; sensitivity</summary><p>
	${usd(settings.hour)}/hour · ${pct(config.drop_share)} depositor share · ${config.farm_days} days.
	${plan ? `${usd(plan.carry)} carry · ${pct(plan.need_share, 1)} share for 2× cover.` : 'FARM needs 2× cover and confirmed eligibility.'}
	<p>${shockLine(plan)}</details>`;

function band({ v }, peers = []) {
	const tick = (tag, n) => `<${tag} style="left:${Math.min(100, 100 * n / (v.high || 1))}%"></${tag}>`;
	return `<span class=band role=img aria-label="50% value band">${tick('i', v.low)}${tick('b', v.implied)}${
		peers.map(p => tick('em', p.actual)).join('')}</span>`;
}

function chart(points, xTicks, yTicks = xTicks) {
	const calibration = xTicks === yTicks;
	const right = calibration ? 590 : 446, bottom = calibration ? 137 : 302;
	const scale = (v, ticks) => Math.min(1, Math.max(0, Math.log(v / ticks[0]) / Math.log(ticks.at(-1) / ticks[0])));
	const x = v => 60 + scale(v, xTicks) * (right - 60);
	const y = v => bottom - scale(v, yTicks) * (bottom - 14);
	const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact' });
	const formatX = calibration ? compact.format : num;
	const formatY = calibration ? compact.format : v => pct(v, 1);
	const dots = points.map(p => ({ ...p, cx: x(p.x), cy: y(p.y), r: p.size || 3 }));
	const label = (text, x, y, anchor = 'middle') => `<text x="${x}" y="${y}" text-anchor="${anchor}">${text}</text>`;
	const vertical = xTicks.map(v => `<path d="M${x(v)} 14V${bottom}"/>${label(formatX(v), x(v), bottom + 15)}`);
	const horizontal = yTicks.map(v => `<path d="M60 ${y(v)}H${right}"/>${label(formatY(v), 52, y(v) + 3, 'end')}`);
	const [axisX, axisY] = calibration ? ['Actual market cap', 'LOO prediction'] : ['Days without a token record', 'Drop APR'];
	return `<svg class=scatter viewBox="0 0 ${right + 26} ${bottom + 40}" role=img aria-label="${axisY} by ${axisX} (log)">
		<g class=grid>${vertical.join('')}${horizontal.join('')}</g>
		${calibration ? `<path class=diagonal d="M60 ${bottom}L${right} 14"/>` : ''}
		<g class=marks>${dots.map(p => `<circle class="${p.watch ? 'watch-dot' : ''}" cx="${p.cx}" cy="${p.cy}" r="${p.r}">
			<title>${esc(p.name)} · ${formatX(p.x)} · ${formatY(p.y)}</title></circle>`).join('')}</g>
		${calibration ? '' : radarLabels(dots, right, bottom)}${label(axisX + ' · log', (right + 60) / 2, bottom + 34)}
		<g transform="translate(12 ${bottom / 2}) rotate(-90)">${label(axisY + ' · log', 0, 0)}</g></svg>`;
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

const link = (text, changes, cls = '', active = false) =>
	`<a href="${esc(url(changes))}"${cls ? ' class=' + cls : ''}${active ? ' aria-current=true' : ''}>${text}</a>`;
const protocol = (r, text = esc(r.p.name)) => link(text, { tab: 'board', selected: r.p.slug, compare: '' }, 'protocol');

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
	const byNet = (a, b) => planFor(b).net - planFor(a).net || a.rank - b.rank;
	const farms = filtered.filter(r => planFor(r).verdict === 'farm').sort(byNet);
	let remaining = +state.budget;
	const basket = farms.filter(r => {
		const { stake, net } = planFor(r);
		if (stake > remaining || net <= 0) return false;
		remaining -= stake;
		return true;
	});
	const sum = key => basket.reduce((n, r) => n + planFor(r)[key], 0);
	const chips = [['', 'All families'], ...families].map(([key, label], i) => link(
		`<i style="color:hsl(${i * 47} 38% 42%)"></i>${esc(label)} <b>${
			key ? scoped.filter(r => r.v.family === key).length : scoped.length}</b>`,
		{ family: key }, '', key === (state.family || '')
	)).join('');
	const dots = [...filtered].sort((a, b) => a.rank - b.rank).map(({ p, v, watch }) => ({
		x: v.age_used || 1, y: v.apr, name: p.name, watch, size: 2 + 6 * Math.sqrt(v.implied / rows[0].v.implied)
	}));
	const radarChart = chart(dots, [1, 10, 100, 1000, 10000], [.001, .003, .01, .03, .1, .3, 1]);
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
			<td>${protocol(r)} ${r.watch ? badge('watch') : ''}${small(esc(p.category))}
				<small class=chains title="${chainList(p)}">${chainList(p, 2)}</small>
			<td>${esc(familyLabels[v.family])}<td>${usd(p.tvl_usd)}
			<td class=${sign(p.change_7d)}>${growth(p.change_7d)}<td>${v.age ?? '—'}
			<td class=value><b>${usd(v.implied)}</b>${band(r)}<small>${bandText(r)}</small>
				<small>${usd(v.fitted)} × ${fixed(v.time_factor)} s${v.haircut < 1 ? ' × ' + v.haircut : ''}</small>
			<td>${pct(v.time_factor)}<td>${pct(v.apr, 1)}
			<td class=plan-cell>${badge(plan.verdict)} <b class=${sign(plan.net)}>${usd(plan.net)}</b> · ${pct(plan.net_apr, 1)} net APR
				<small>${usd(plan.drop)} drop / ${usd(plan.all_in)} cost · pays ${ratio(plan.drop / plan.all_in)}</small>
				<small>${badge(plan.mechanism)} ${esc(plan.risk)} · ${usd(plan.round_trip)} round trip</small>`;
	}).join('');
	const best = farms.slice(0, 5).map(r => {
		const plan = planFor(r);
		return protocol(r, `${esc(r.p.name)}${small(`${usd(plan.net)} net · ${pct(plan.net_apr, 1)} APR · ${capital(plan.stake)} · ${model.mins(plan.minutes)}`)}`);
	}).join('');
	const proof = `${status(allPassed)} · This table = board.json: ${parity}, ranks, values recomputed here · digest <code>${digest}</code> ·
		${link(passed + '/' + checks.length + ' checks', { tab: 'model', section: 'checks' })}`;
	const basketNames = basket.map(r => protocol(r, `${esc(r.p.name)} · ${capital(planFor(r).stake)}`));
	const [equation, slope, factors] = evidence.equation.map(esc);
	return `<section class=metrics>${cards}</section><div class=board-lead><section class=board-controls>
		${title(rows.length + ' pre-token protocols, by implied value', `${equation}<sup>${slope}</sup>${factors}`)}
		<p class=proof>${proof}</p>${accountingBar()}
		<p>${link(esc(valueEvidence), { tab: 'model' })}
		<p>Auto baseline · ${shockLine()}
		<p>${link('Top-' + audit.length + ' audit', { tab: 'audit' })} · ${esc(auditLine)}
		<div class=filters>${segmentsFor('scope', 'Scope')}${segmentsFor('verdict', 'Plan')}
			<div class=controls><label>Search protocols<input data-field=q type=search value="${esc(q ?? '')}"></label>
				${select('deposit', 'Deposit')}<label>Your hour ($)<input data-field=hour type=number min=0 step=0.01 value="${settings.hour}"></label>
				${select('chain', 'Chain', [['', 'All chains'], ...chains.map(c => [c, c])])}${select('budget', 'Basket budget')}</div>
			<p class=basket title="Highest net first within budget"><b>FARM basket</b> · ${basketNames.join(' + ') || 'No FARM fits this budget.'}
				${basket.length ? `<br>${capital(sum('stake'))} capital · ${model.mins(sum('minutes'))} hands-on · <b>${usd(sum('net'))} net if rewarded</b>` : ''}</p>
			<div class=chips>${chips}</div><div class=section-head><b>${filtered.length} matches</b>${assumptions()}</div></div>
		</section><figure class="panel radar"><h2>Launch radar</h2>${radarChart}
			<figcaption>Bubble size · implied value <span class=bubble-key>● <big>●</big></span> low → high · <i></i> Watchlist</figcaption>
		</figure></div><section class=farms><h2>Best farms now<small>If rewarded</small></h2>${best || 'No matching FARM plans.'}</section>
		<div class=table-wrap><table class=board-table><thead><tr>${headers}</thead>
			<tbody><tr><td colspan=10 class=proof>${proof}</tbody>
			<tbody>${body || '<tr><td colspan=10>No matches.'}</tbody></table></div>`;
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r), name = esc(p.name);
	const { drivers, peers } = evidence.details[p.slug];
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
		['Capital', capital(plan.stake)], ['Gas &amp; fees', usd(plan.cost)], ['Hands-on', model.mins(plan.minutes)],
		['Drop if it launches', usd(plan.drop)], ['Net if deployed &amp; rewarded', usd(plan.net)], ['Verdict', badge(plan.verdict)]
	];
	const scenarios = [plan, ...[10000, 25000, 100000].filter(deposit => deposit !== plan.stake)
		.map(deposit => model.farmPlan(p, v, deposit, settings.hour, state.chain))];
	return `<div class=detail-controls>${link('← Back to board', { selected: '', compare: '' })}
		${select('compare', 'Compare with', [['', 'Choose protocol'], ...rows.filter(row => row !== r)
			.map(row => [row.p.slug, '#' + row.rank + ' ' + row.p.name])])}</div>
		<div class=detail-head><div class=rank-box><strong>#${rank}</strong><small>of ${rows.length}</small></div>
			<div><h1>${name}</h1><p>${esc(familyLabels[v.family])} · ${esc(p.category)}</p>
			${badge('Records no token')} ${r.watch ? badge('On the watchlist') : ''}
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
			<h3>Token-record score drivers</h3><p>Largest inputs to log-odds · intercept ${fixed(fit.odds.w[0], 3)}
				${drivers.map(([label, value]) => small(`${esc(label)} · <b>${signed(value)}</b>`)).join('')}
				${v.age == null ? small('Imputed age ' + v.age_used + ' days') : ''}</p>
			<div class=callout><h3>What could go wrong</h3><ul class=risks>
				<li><b>${esc(plan.risk)}</b> · ${usd(plan.stress_usd)} stress loss from ${esc(plan.stress)}.
				<li><b>No reward or ineligible</b> · ${usd(plan.all_in)} lost. ${esc(v.caution || '')}
				<li><b>Costs double</b> · ${usd(plan.all_in)} extra cost.
				<li><b>Depositor share halves</b> · ${usd(plan.drop / 2)} less reward.</ul></div>
			<h3>Net sensitivity if rewarded</h3>
			${table(['Capital', ...[config.drop_share, config.drop_share / 2].flatMap(share =>
				[1, 2].map(cost => `${pct(share)} · ${cost}× cost`))],
				scenarios.map((s, i) => [capital(s.stake) + (i ? '' : ' (plan)'), s.net, s.drop - 2 * s.all_in,
					s.drop / 2 - s.all_in, s.drop / 2 - 2 * s.all_in]
					.map((value, j) => j ? `<b class="${sign(value)}">${usd(value)}</b>` : value)))}</section>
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

function reportTable([headers, rows]) {
	return table(headers, rows.map(row => row.map(cell => Array.isArray(cell)
		? `<b>${esc(cell[0])}</b>${small(cell[1] && esc(cell[1]))}` : esc(cell))));
}

function modelView() {
	const { dates, capTicks } = evidence;
	const scatter = chart(live.map(t => ({ x: t.actual, y: t.loo, name: t.p.name })), capTicks);
	const fitted = panel('Value fit', '<p>' + report.fitNotes.map(esc).join('<p>') + reportTable(report.pooling));
	const oddsTests = panel('Token-record odds · ' + (scores.filter(r => r.win).length >= 2 ? 'KEPT' : 'NOT KEPT'),
		'<p>Keep on higher AUC and lower Brier in ≥2 splits. Flat AUC scores ties at 0.5. Flat Brier uses fold training rates.' +
		reportTable(report.odds));
	const browser = panel('In-browser self-checks · ' + passed + '/' + checks.length,
		'<ol class=checks>' + checks.map(([label, ok, info]) =>
			`<li>${status(ok)} ${label}<code>${esc(info || '')}</code>`).join('') + '</ol>', 'id=checks');
	return title('Model &amp; checks', `${live.length} trading tokens · ${dates.folds} cohorts · ${dates.first} to ${dates.last}`) +
		`<div class="evidence-grid evidence-lead"><div>${panel('Value if launched · terms added in order',
			'<p>Keep a term on lower median held-out cap miss in ≥2 splits. Δ is vs the named reference. Pooling needs 3 wins to ship.' +
			reportTable(report.terms))}${oddsTests}</div>
			<div>${panel('Predicted vs actual market cap', '<p>LOO · parity line' + scatter)}
			${panel('Band coverage', reportTable(report.coverage) +
				'<p>Inner LOO residuals set bands. Walk-forward uses listing-date cohorts.')}
			${panel('Rules, not fitted', '<p>' + esc(report.rules))}</div></div>
		<div class=evidence-grid>${fitted}${browser}</div>
	${panel('Token-record coefficients', '<p>' + esc(report.oddsNote) + reportTable(report.weights))}`;
}

const auditView = () => title('Rank audit · top ' + audit.length, 'Growth, outliers and refits') +
	table('Rank|Protocol|Token status|7d → fitted|Launch ratio / peer p95|Refit range|Review',
		evidence.auditRows.map(([rank, slug, ...cells]) => [rank, protocol(bySlug.get(slug)), ...cells.map(esc)]));
const asideView = () => title('Set aside', aside.length + ' protocol exclusions') +
	table('Protocol|Category|TVL|Chains|Exclusion rule', aside.map(({ p, kind }) =>
		[esc(p.name), esc(p.category), usd(p.tvl_usd), chainList(p), esc(kind)]));
const tradingView = () => title('Trading tokens', live.length + ' fits · shared tokens combined') +
	table('Protocol|Family|Combined TVL|Protocols|Market cap|Fitted cap|LOO fit|Fit / market',
		evidence.tradingRows.map(row => row.map(esc)));

const tabs = {
	board: ['Pre-token board', rows.length, boardView], model: ['Model & checks', checks.length, modelView],
	audit: ['Rank audit', 'top ' + audit.length, auditView], aside: ['Set aside', aside.length, asideView],
	trading: ['Trading tokens', live.length, tradingView]
};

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
	document.querySelector('#tabs').innerHTML = Object.entries(tabs).map(([key, [label, count]]) => link(
		`${esc(label)} ${count}`, { tab: key, selected: '', compare: '', section: '' }, '', state.tab === key)).join('');
	const selected = bySlug.get(state.selected);
	view.innerHTML = state.tab === 'board' && selected ? detail(selected) : tabs[state.tab][2]();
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
