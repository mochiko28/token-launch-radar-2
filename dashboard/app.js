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
const ratio = value => '×' + fixed(value);
if (!data) throw new Error(view.textContent = 'Open the completed build.');
model.use(data.tables);
const { snapshot, board: { rows: shipped }, evidence } = data;
const radar = model.build(snapshot);
const { fit, rows, live, families, audit, model: config } = radar;
const { auditLine, valueEvidence, report } = evidence;
const bySlug = new Map(rows.map(r => [r.p.slug, r]));
const familyLabels = Object.fromEntries(families);
const watchCount = snapshot.watchlist.length;
const chains = [...new Set(rows.flatMap(r => r.p.chains))].sort();
const board = model.boardRows(radar);
const digest = model.digest(board);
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
const parity = exactRows + '/' + shipped.length;
const status = ok => `<b class=${ok ? 'positive' : 'negative'}>${ok ? 'PASS' : 'FAIL'}</b>`;
const cards = [
	['Is the whole watchlist ranked?', `${covered}/${watchCount}`, `${rows.length} ranked · ${evidence.below} below ${usd(snapshot.floor_usd)}`],
	...report.cards.map(row => row.map(esc)),
	['Which farms pay?', evidence.farmCount + ' FARM', esc(evidence.farmMedian)],
	['Does this page equal board.json?', parity, `${status(allPassed)} · full board · <code>${digest}</code>`]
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
const title = (heading, text) => `<header class=heading><h1>${heading}</h1>${small(text)}</header>`;
const panel = (heading, body, attrs = '') => `<section class=panel ${attrs}><h2>${heading}</h2>${body}</section>`;
const drawer = text => `<details><summary>Assumptions &amp; sensitivity</summary><p>${text}</p></details>`;

function band({ v }, peerCaps = []) {
	const tick = (tag, n) => `<${tag} style="left:${Math.min(100, 100 * n / (v.high || 1))}%"></${tag}>`;
	return `<span class=band role=img aria-label="50% value band">${tick('i', v.low)}${tick('b', v.implied)}${
		peerCaps.map(cap => tick('em', cap)).join('')}</span>`;
}

function chart({ right, bottom, xTicks, yTicks, axisX, axisY, dots }, calibration = false) {
	const label = (text, x, y, anchor = 'middle') => `<text x="${x}" y="${y}" text-anchor=${anchor}>${esc(text)}</text>`;
	const vertical = xTicks.map(([x, text]) => `<path d="M${x} 14V${bottom}"/>${label(text, x, bottom + 15)}`);
	const horizontal = yTicks.map(([y, text]) => `<path d="M60 ${y}H${right}"/>${label(text, 52, y + 3, 'end')}`);
	return `<svg class=scatter viewBox="0 0 ${right + 26} ${bottom + 40}" role=img aria-label="${axisY} by ${axisX} (log)">
		<g class=grid>${vertical.join('')}${horizontal.join('')}</g>
		${calibration ? `<path class=diagonal d="M60 ${bottom}L${right} 14"/>` : ''}
		<g class=marks>${dots.map(p => `<circle class="${p.watch ? 'watch-dot' : ''}" cx="${p.cx}" cy="${p.cy}" r="${p.r}">
			<title>${esc(p.tooltip)}</title></circle>`).join('')}</g>
		${calibration ? '' : radarLabels(dots)}${label(axisX + ' · log', (right + 60) / 2, bottom + 34)}
		<g transform="translate(12 ${bottom / 2}) rotate(-90)">${label(axisY + ' · log', 0, 0)}</g></svg>`;
}

function radarLabels(dots) {
	const labels = [];
	const occupied = dots.map(({ cx, cy, r }) => ({ x: cx - r - 2, y: cy - r - 2, w: 2 * r + 4, h: 2 * r + 4 }));
	const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
	for (const dot of dots) {
		const box = dot.labels.find(candidate => !occupied.some(other => overlap(candidate, other)));
		if (!box) continue;
		occupied.push(box);
		const { x, y, end } = box;
		labels.push(`<path class=leader d="M${dot.cx} ${dot.cy}L${end} ${y + 7}"/><text class=mark-label x="${x + 2}" y="${y + 11}">${esc(dot.name)}</text>`);
		if (labels.length === 5) break;
	}
	return labels.join('');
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

function csvLink(rows) {
	const quote = value => typeof value !== 'string' ? value ?? '' :
		'"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
	const records = rows.map(r => {
		const { p, v, rank, rlo, rhi, watch } = r, plan = planFor(r);
		return [rank, rlo, rhi, p.name, p.slug, watch, p.category, p.chains.join(', '), familyLabels[v.family],
			p.tvl_usd, p.change_7d, v.age, v.implied, v.low, v.high, v.time_factor, v.apr,
			plan.verdict, plan.stake, plan.net, plan.net_apr, plan.drop, plan.all_in, plan.mechanism, plan.risk, plan.round_trip];
	});
	const csv = [data.csvHeader, ...records.map(record => record.map(quote).join(','))].join('\r\n') + '\r\n';
	return `<a class=export download=launch-radar.csv href="data:text/csv;charset=utf-8,${encodeURIComponent(csv)}">Export CSV</a>`;
}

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
	const plot = evidence.plots.radar;
	const dots = [...filtered].sort((a, b) => a.rank - b.rank).map(({ p }) => plot.dots[p.slug]);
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
			<td class=plan-cell><div>${badge(plan.verdict)} <b class=${sign(plan.net)}>${usd(plan.net)}</b> · ${pct(plan.net_apr, 1)} net APR</div>
				<small>${usd(plan.drop)} drop / ${usd(plan.all_in)} cost · ${ratio(plan.drop / plan.all_in)}</small>
				<small>${badge(plan.mechanism)} ${esc(plan.risk)} · ${usd(plan.round_trip)} round trip</small>`;
	}).join('');
	const best = farms.slice(0, 5).map(r => {
		const plan = planFor(r);
		return protocol(r, `${esc(r.p.name)}${small(`${usd(plan.net)} net · ${pct(plan.net_apr, 1)} APR · ${capital(plan.stake)} · ${model.mins(plan.minutes)}`)}`);
	}).join('');
	const shown = `${filtered.length} of ${rows.length} shown`;
	const after = search || scope !== 'all' || verdict !== 'any' || chain || state.family;
	const proof = `${status(allPassed)} · Board = board.json ${parity} (checked on the full board)${after ?
		` · showing ${filtered.length} after filters` : ''} · digest <code>${digest}</code> ·
		${link(passed + '/' + checks.length + ' checks', { tab: 'model', section: 'checks' })}`;
	const basketNames = basket.map(r => protocol(r, `${esc(r.p.name)} · ${capital(planFor(r).stake)}`));
	const [equation, slope, factors] = evidence.equation.map(esc);
	return `<section class=metrics>${cards}</section><div class=board-lead><section class=board-controls>
		${title(rows.length + ' pre-token protocols, by implied value', `${equation}<sup>${slope}</sup>${factors}`)}
		<p class=proof>${proof}</p>${accountingBar()}
		<p>${link(esc(valueEvidence), { tab: 'model' })}
		<p>Auto baseline · ${esc(evidence.shockLine)}
		<p>${link('Top-' + audit.length + ' audit', { tab: 'audit' })} · ${esc(auditLine)}
		<div class=filters>${segmentsFor('scope', 'Scope')}${segmentsFor('verdict', 'Plan')}
			<div class=controls><label>Search protocols<input data-field=q type=search value="${esc(q ?? '')}"></label>
				${select('deposit', 'Deposit')}<label>Your hour ($)<input data-field=hour type=number min=0 step=0.01 value="${settings.hour}"></label>
				${select('chain', 'Chain', [['', 'All chains'], ...chains.map(c => [c, c])])}${select('budget', 'Basket budget')}</div>
			<p class=basket title="Highest net first within budget"><b>FARM basket</b> · ${basketNames.join(' + ') || 'No FARM fits this budget.'}
				${basket.length ? `<br>${capital(sum('stake'))} capital · ${model.mins(sum('minutes'))} hands-on · <b>${usd(sum('net'))} net if rewarded</b>` : ''}</p>
			<div class=chips>${chips}</div><div class=section-head><b>${shown}</b>${csvLink(filtered)}
			${drawer(`${pct(config.drop_share)} depositor share · ${config.farm_days} days. FARM needs 2× cover and confirmed eligibility.`)}</div></div>
		</section><figure class="panel radar"><h2>Launch radar</h2>${chart({ ...plot, dots })}
			<figcaption>Bubble size · implied value <span class=bubble-key>● <big>●</big></span> low → high · <i></i> Watchlist</figcaption>
		</figure></div><section class=farms><h2>Best farms now<small>If rewarded</small></h2>${best || 'No matching FARM plans.'}</section>
		<div class=table-wrap><table class=board-table><thead><tr>${headers}
			<tr><td colspan=10 class=proof><div class=section-head><b>${shown}</b><span>${proof}</span></div></thead>
			<tbody>${body || '<tr><td colspan=10>No matches.'}</tbody></table></div>`;
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r), name = esc(p.name);
	const { drivers, peerCaps, peerRows } = evidence.details[p.slug];
	const factors = [
		['Snapshot TVL', usd(p.tvl_usd), p.tvl_usd],
		['7d drift', fixed(v.drift, 3), v.tvl_next],
		['Peer multiple', fixed(v.fam_multiple, 3), p.tvl_usd * v.drift * v.fam_multiple],
		['Size curve', fixed(v.size_mult, 3), v.fitted],
		['Token-record score', fixed(v.time_factor, 3), v.fitted * v.time_factor],
		['Haircut', fixed(v.haircut, 3), v.implied]
	];
	const equation = factors.map(([label, value], i) =>
		(i ? '×' : '') + `<div><small>${label}</small><b>${value}</b></div>`).join('');
	const waterfall = factors.map(([label, value, total], i) => [label, i ? '×' + value : value,
		usd(total) + (i === 3 ? small('Value if launched') : i === 5 ? small('Implied value') : '')]);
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
	const decision = v.caution ? 'Verify eligibility before committing.' : {
		farm: 'Proceed if eligible. Recheck if the depositor allocation shrinks.',
		marginal: `Use eligible funds already on ${plan.chain}.`,
		skip: 'Wait for a higher depositor allocation.'
	}[plan.verdict];
	const sentences = action => action.replace(/\([^)]*\)|; ([a-z])/g, (match, start) =>
		start ? '. ' + start.toUpperCase() : match).replace(/([^.!?])$/, '$1.');
	return `<div class=detail-controls>${link('← Back to board', { selected: '', compare: '' })}
		${select('compare', 'Compare with', [['', 'Choose protocol'], ...rows.filter(row => row !== r)
			.map(row => [row.p.slug, '#' + row.rank + ' ' + row.p.name])])}</div>
		<div class=detail-head><div class=rank-box><strong>#${rank}</strong><small>of ${rows.length}</small></div>
			<div><h1>${name}</h1><p>${esc(familyLabels[v.family])} · ${esc(p.category)}</p>
			${badge('Records no token')} ${r.watch ? badge('On the watchlist') : ''}
				<p>${chainList(p)} · tracked since ${esc(p.listed_at || 'unreported')}</div>
			<div class=detail-value><small>IMPLIED VALUE</small><strong>${usd(v.implied)}</strong>
				${bandText(r)} · 50% band<small>${ratio(v.multiple)} TVL · refit ranks ${rankBand(r)}</small></div></div>
		<div class=equation>${equation} = <div><small>Implied value</small><b>${usd(v.implied)}</b></div></div>${compare}
		<div class=detail-grid><section class="panel detail-panel"><h2>How the value is built</h2>
			${table('Factor|Input|Running value', waterfall, 'waterfall')}
			<p>50% band · ${bandText(r)} · peer cap ticks${band(r, peerCaps)}</p>
			<h3>Nearest trading peers</h3>
			${reportTable(['Peer|TVL|Market cap|Cap/TVL', peerRows])}
			<h3>Token-record score drivers</h3><p>Largest inputs to log-odds · intercept ${fixed(fit.odds.w[0], 3)}
				${drivers.map(text => small(esc(text))).join('')}
				${v.age == null ? small('Imputed age ' + v.age_used + ' days') : ''}</p>
			<div class=callout><h3>What could go wrong</h3><ul class=risks>
				<li><b>${esc(plan.risk)}</b> <b>${usd(-plan.stress_usd)}</b>${small(esc(plan.stress))}
			<li><b>No reward or ineligible</b> <b>${usd(-plan.all_in)}</b>${small(v.caution && esc(v.caution))}
				<li><b>Costs double</b> <b>${usd(-plan.all_in)}</b>
				<li><b>Depositor share halves</b> <b>${usd(-plan.drop / 2)}</b></ul></div>
			<h3>Net sensitivity if rewarded</h3>
			${table(['Capital', ...[config.drop_share, config.drop_share / 2].flatMap(share =>
				[1, 2].map(cost => `${pct(share)} · ${cost}× cost`))],
				scenarios.map((s, i) => [capital(s.stake) + (i ? '' : ' (plan)'), s.net, s.drop - 2 * s.all_in,
					s.drop / 2 - s.all_in, s.drop / 2 - 2 * s.all_in]
					.map((value, j) => j ? `<b class="${sign(value)}">${usd(value)}</b>` : value)))}</section>
		<section class="panel detail-panel"><div class=section-head><h2>Farm plan</h2>${badge(plan.mechanism + ' · ' + plan.chain)}</div>
			<div class=tiles>${tiles.map(([label, value]) => metric(label, value)).join('')}</div>
			<p class=callout>Pays ${ratio(plan.drop / plan.all_in)} all-in cost · ${pct(plan.net_apr, 1)} net APR · ${esc(plan.asset)} on ${esc(plan.chain)}.</p>
			<h3>Plan assumptions</h3><dl class=inputs>${[
				['Depositor share', pct(config.drop_share)], ['Gas per transaction', usd(plan.gas)],
				['Hour value', usd(plan.hour) + ' / hour'], ['Deposit size', capital(plan.stake) + ' total']
			].map(([label, value]) => `<div><dt>${label}<dd>${value}</div>`).join('')}</dl>
			${drawer(`${usd(plan.carry)} carry over ${plan.days} days. ${pct(plan.need_share, 1)} depositor share for 2× cover.
				2× cost → ${plan.shocks.costs[2].toUpperCase()} · Half share → ${plan.shocks.share[0].toUpperCase()}.`)}
			<ol class=steps>${plan.steps.map((step, i) => `<li><div class=section-head><b>${esc(step.when)}</b>
				<small>Cost ${usd(step.usd)} · Time ${model.mins(step.min)}</small></div>
				<p>${esc(i ? sentences(step.act) : decision)}${i ? '' : ` The score-weighted drop is ${usd(plan.drop * v.time_factor)}.`}</p>`).join('')}</ol>
		</section></div>`;
}

function table(headers, rows, cls = '') {
	if (typeof headers === 'string') headers = headers.split('|');
	return `<div class=table-wrap><table class="${cls}"><thead><tr><th>${headers.join('<th>')}</thead>
		<tbody>${rows.map(row => '<tr><td>' + row.join('<td>')).join('')}</tbody></table></div>`;
}

function reportTable([headers, rows]) {
	return table(headers, rows.map(row => row.map(cell => Array.isArray(cell)
		? `<b>${esc(cell[0])}</b>${small(cell[1] && esc(cell[1]))}` : esc(cell))));
}

function modelView() {
	const { dates, plots } = evidence;
	const scatter = chart(plots.calibration, true);
	const fitted = panel('Value fit', '<p>' + report.fitNotes.map(esc).join('<p>') + reportTable(report.pooling));
	const oddsTests = panel(esc(report.oddsTitle), '<p>' + esc(report.oddsTest) + reportTable(report.odds));
	const browser = panel('In-browser self-checks · ' + passed + '/' + checks.length,
		'<ol class=checks>' + checks.map(([label, ok, info]) =>
			`<li>${status(ok)} ${label}<code>${esc(info || '')}</code>`).join('') + '</ol>', 'id=checks');
	return title('Model &amp; checks', `${live.length} trading tokens · ${dates.folds} cohorts · ${dates.first} to ${dates.last}`) +
		`<div class="evidence-grid evidence-lead"><div>${panel('Value if launched · terms added in order',
			'<p>' + esc(report.termsNote) + reportTable(report.terms))}${oddsTests}</div>
			<div>${panel('Predicted vs actual market cap', '<p>LOO · parity line' + scatter)}
			${panel('Band coverage', reportTable(report.coverage) + '<p>' + esc(report.coverageNote))}
			${panel('Rules, not fitted', '<p>' + esc(report.rules))}</div></div>
		<div class=evidence-grid>${fitted}${browser}</div>
	${panel('Token-record coefficients', '<p>' + esc(report.oddsNote) + reportTable(report.weights))}`;
}

function evidenceView() {
	const { tab } = state, [sub, headers, rows] = evidence.tables[tab];
	const cells = rows.map(row => row.map((value, i) => tab === 'audit' && i === 1 ? protocol(bySlug.get(value)) : esc(value)));
	return title(tabs[tab].slice(0, tab === 'audit' ? 2 : 1).join(' · '), esc(sub)) + table(esc(headers), cells);
}

const tabs = {
	board: ['Pre-token board', rows.length, boardView], model: ['Model & checks', checks.length, modelView],
	audit: ['Rank audit', 'top ' + audit.length, evidenceView], aside: ['Set aside', aside.length, evidenceView],
	trading: ['Trading tokens', live.length, evidenceView]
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
