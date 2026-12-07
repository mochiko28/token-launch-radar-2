'use strict';

const data = globalThis.radarData;
const model = globalThis.RadarModel;
const { account, exclusion, hasToken, houseProduct } = globalThis.RadarAccounting;
const view = document.querySelector('#view');
const esc = value => String(value ?? '—').replace(/[&<>"']/g, char =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fixed = (n, digits = 2) => n?.toFixed(digits) ?? '—';
const pct = (n, digits = 0) => n == null ? '—' : (100 * n).toFixed(digits) + '%';
const usd = value => Number.isFinite(value) ? (value < 0 ? '−' : '') + model.usd(Math.abs(value)) : '—';
const capital = value => '$' + value.toLocaleString('en-US');
const ratio = value => '×' + fixed(value);
if (!data) throw new Error('Open the completed build.');
model.use(data.tables);
const { snapshot, board: { rows: shipped }, evidence, defaults } = data;
const radar = model.build(snapshot);
const { fit, rows, live, families, audit, model: config } = radar;
const { report, heldOut, plots, details } = evidence;
const bySlug = new Map(rows.map(r => [r.p.slug, r]));
const familyLabels = Object.fromEntries(families);
const watch = snapshot.watchlist.length;
const board = model.boardRows(radar);
const digest = model.digest(board);
const { segments, aside } = account(snapshot, radar);
const houseCount = aside.filter(({ p }) => houseProduct(p)).length;
const [[, covered], [, outside], [, fitted]] = segments, total = snapshot.protocols.length;
const accounted = segments.reduce((sum, [, n]) => sum + n, 0), ranked = covered + outside;
const accountingOK = accounted === total && ranked === shipped.length && fitted === live.reduce((n, t) => n + t.members, 0);
const exactRows = board.filter((row, i) => JSON.stringify(row) === JSON.stringify(shipped[i])).length;
const values = shipped.map(r => r.implied_value_usd);
const inside = (n, lo, hi) => lo <= n && n <= hi;
const validSteps = ({ farm_steps: steps }) => inside(steps.length, 3, 12) &&
	steps.every(s => inside(s.trim().length, 20, 600));
const diagnostics = heldOut.map(({ score, cap, expected }) => {
	const tests = score.flatMap(({ rate, test }) => test.map(([y, s]) => ({ y, s, rate })));
	const positive = tests.filter(t => t.y), negative = tests.filter(t => !t.y);
	let wins = 0;
	for (const a of positive) for (const b of negative) wins += a.s > b.s ? 1 : a.s === b.s ? .5 : 0;
	const brier = key => tests.reduce((sum, t) => sum + (t[key] - t.y) ** 2, 0) / tests.length;
	const auc = wins / (positive.length * negative.length);
	const caps = cap.flatMap(({ bounds, test }) => test.map(([actual, prediction, flat]) =>
		({ error: actual - prediction, flatError: actual - flat, bounds })));
	const miss = key => {
		const sorted = caps.map(t => Math.abs(t[key])).sort((a, b) => a - b);
		const mid = (sorted.length - 1) / 2;
		return Math.exp((sorted[Math.floor(mid)] + sorted[Math.ceil(mid)]) / 2);
	};
	const counts = evidence.bands.map((_, j) => caps.filter(t => inside(t.error, ...t.bounds[j])).length);
	const stats = [auc, brier('s'), brier('rate'), miss('error'), miss('flatError'), ...counts, tests.length, caps.length];
	const matches = stats.filter((value, j) => Math.abs(value - expected[j]) < 1e-12).length;
	return { stats, matches, n: caps.length };
});
const liveMatches = diagnostics.reduce((sum, r) => sum + r.matches, 0);
const liveTotal = diagnostics.reduce((sum, r) => sum + r.stats.length, 0);
const liveOK = liveMatches === liveTotal;
const liveProof = `recomputed in this page = build: ${liveOK ? 'match' : 'mismatch'} (${liveMatches}/${liveTotal})`;
const scoreWins = diagnostics.filter(({ stats: [auc, brier, flat] }) => auc > .5 && brier < flat).length;
const checks = [
	['Held-out evidence', liveOK, liveProof],
	['Accounting counts', accountingOK && inside(board.length, 100, 4000), ranked + '/' + shipped.length],
	['Board digest', digest === data.digest && digest === model.digest(shipped), digest],
	['Watchlist', covered === watch, covered + '/' + watch],
	['Consecutive ranks', shipped.every((row, i) => row.rank === i + 1)],
	['Whole positive values', values.every(v => Number.isInteger(v) && v > 0)],
	['Descending values', values.every((v, i) => !i || v <= values[i - 1])],
	['Unique snapshot slugs', new Set(shipped.map(row => row.slug)).size === shipped.length && shipped.every(row => bySlug.has(row.slug))],
	['Token and product screen', rows.every(({ p, watch }) => !hasToken(p) && (watch || !exclusion(p)))],
	['Valid farm steps', shipped.every(validSteps)],
	['Exact recomputation', exactRows === shipped.length && board.length === shipped.length && data.version === config.version]
];
const passed = checks.filter(([, ok]) => ok).length, allPassed = passed === checks.length;
const small = text => text ? `<small>${text}</small>` : '';
const markup = (items, draw) => items.map(draw).join('');
const swatch = color => `<i style="color:${color}"></i>`;
const parity = `${exactRows}/${shipped.length}`;
const status = ok => ok ? badge('PASS', 'farm') : badge('FAIL', 'skip');
const signedUsd = (n, format = usd) => `<b class=${n > 0 ? 'positive' : n < 0 ? 'negative' : ''}>${format(n)}</b>`;
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format;
const three = n => fixed(n, 3);
const missFactor = n => three(n) + '×';
const pair = (i, format = three) => diagnostics.slice(0, 2).map(({ stats, n }) => format(stats[i], n)).join(' / ');
const coverage = (inside, n) => pct(inside / n, 1);
const cards = markup([
	[`${covered}/${watch}`, `${rows.length} ranked · ${evidence.below} below ${usd(snapshot.floor_usd)}`],
	[pair(3, missFactor), `Flat ${pair(4, missFactor)} · LOO/WF`],
	[pair(5, coverage), `50% · 80% ${pair(6, coverage)}`],
	[pair(0), `AUC · Brier ${pair(1)} · LOO/WF`],
	[evidence.farmCount + ' FARM', esc(evidence.farmMedian)],
	[parity, `board.json · ${passed}/${checks.length} checks`]
], ([value, sub], i) => `<div>${data.questions[i]}<strong>${value}</strong><small>${sub}</small></div>`);

function accountingBar() {
	const tone = i => ['#a77322', '#207456', '#486f90', '#aaa792'][i] || `hsl(${25 + (i - 4) * 32} 18% 52%)`;
	return `<div class=account><b>${accounted} of ${total} protocols accounted for</b>
		<div class=stack>${markup(segments, ([, n], i) => `<i style="background:${tone(i)};flex:${n}"></i>`)}</div>
		<div class=legend>${markup(segments, ([label, n], i) => `<span>${swatch(tone(i))}${esc(label)} <b>${n}</b></span>`)}</div></div>`;
}

let state, settings;
const cache = new Map();
const url = changes => '#' + (new URLSearchParams(Object.entries({ ...state, ...changes })
	.filter(([k, v]) => v && v !== defaults[k])).toString() || 'tab=board');
const select = (key, label, options = data.filters[key]) => `<label>${label}
	<select data-field=${key}>${markup(options, ([value, text]) =>
		`<option value="${esc(value)}"${value === (state[key] || '') ? ' selected' : ''}>${esc(text)}`)}</select></label>`;
const segmentsFor = (key, label) => `<div class=segments><b>${label}</b><div role=group aria-label=${label}>${
	markup(data.filters[key], ([value, text]) => `<button name=${key} value=${value} aria-pressed=${value === state[key]}>${esc(text)}</button>`)}</div></div>`;

function planFor(row) {
	if (!settings.deposit && settings.hour === config.hour_usd && !state.chain) return row.plan;
	if (!cache.has(row)) cache.set(row, model.farmPlan(row.p, row.v, settings.deposit, settings.hour, state.chain));
	return cache.get(row);
}

const net = r => +planFor(r).net.toFixed(2) || 0;

function breakEven({ p, v }, plan) {
	// On a $5 capital grid the stake and reserve stay in the model's exact 4:1 ratio.
	const more = model.farmPlan(p, v, plan.stake + 1000, settings.hour, state.chain);
	const gain = (more.net - plan.net) / 1000;
	return gain > 0 ? Math.max(5, 5 * Math.ceil((plan.stake - plan.net / gain) / 5)) : null;
}

const badge = (text, tone = text.toLowerCase()) => `<span class="badge ${esc(tone)}">${esc(text)}</span>`;
const rankBand = ({ rlo, rhi }) => `${rlo}–${rhi}`;
const growth = n => pct(n == null ? n : n / 100, 1);
const tracked = days => days == null ? '—' : days >= 365 ? `${+(days / 365).toFixed(1)}y` :
	days >= 30 ? `${Math.round(days / 30)}m` : `${days}d`;
const chainList = ({ chains }, limit = chains.length) => esc(chains.slice(0, limit).join(', ') || 'Chain unreported') +
	(chains.length > limit ? ` +${chains.length - limit}` : '');
const bandText = ({ v }) => `${usd(v.low)} – ${usd(v.high)}`;
const title = (heading, text) => `<div class=heading><h1>${heading}</h1>${small(text)}</div>`;
const panel = (heading, body, attrs = '') => `<section class=panel ${attrs}><h2>${heading}</h2>${body}</section>`;
const drawer = text => `<details><summary>Assumptions &amp; sensitivity</summary><p>${esc(text)}</details>`;

function band({ v }, peerCaps = []) {
	const tick = (tag, n) => `<${tag} style="left:${Math.min(100, 100 * n / (v.high || 1))}%"></${tag}>`;
	return `<span class=band aria-hidden=true>${tick('i', v.low)}${tick('b', v.implied)}${
		markup(peerCaps, cap => tick('em', cap))}</span>`;
}

const chart = ({ frame, dots }, labels = '') => frame + markup(dots, p => p.mark) + labels + '</svg>';

function radarLabels(dots) {
	const labels = [];
	const occupied = dots.map(dot => dot.box);
	const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
	for (const dot of dots) {
		const box = dot.labels.find(candidate => !occupied.some(other => overlap(candidate, other)));
		if (!box) continue;
		occupied.push(box);
		labels.push(box.mark);
		if (labels.length === 5) break;
	}
	return labels.join('');
}

const sorters = {
	rank: r => r.rank, name: r => r.p.name, family: r => familyLabels[r.v.family],
	tvl: r => r.p.tvl_usd, growth: r => r.p.change_7d, age: r => r.v.age,
	value: r => r.v.implied, score: r => r.v.time_factor, apr: r => r.v.apr, net
};

const link = (text, changes, active = false) =>
	`<a href="${esc(url(changes))}"${active ? ' aria-current=true' : ''}>${text}</a>`;
const protocol = (r, text = esc(r.p.name)) => link(text, { tab: 'board', selected: r.p.slug, compare: '' });
const valuation = ([equation, slope, factors]) => `${esc(equation)}<sup>${esc(slope)}</sup>${esc(factors)}`;

function csvLink(rows) {
	const cell = value => typeof value !== 'string' ? value ?? '' :
		'"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
	const records = rows.map(r => {
		const plan = { ...planFor(r), net: net(r) };
		return [...evidence.csv[r.p.slug], ...data.farmColumns.map(key => plan[key])].map(cell).join(',');
	});
	const csv = encodeURIComponent([data.csvHeader, ...records, ''].join('\r\n'));
	return `<a class=export download=radar.csv href="data:text/csv;charset=utf-8,${csv}">Export shown rows (CSV)</a>`;
}

function boardView() {
	const { q, scope, chain, verdict, sort, dir, family } = state;
	const search = (q || '').trim().toLowerCase();
	const scoped = rows.filter(row => {
		const { p, rank, watch } = row;
		const inScope = { all: true, watch, outside: !watch, below: row.below, top: rank <= 20 }[scope];
		if (!inScope || !details[p.slug].search.includes(search) || (chain && !p.chains.includes(chain))) return false;
		if (verdict === 'any') return true;
		const profitable = verdict === 'profitable';
		return planFor(row).verdict === (profitable ? 'farm' : verdict) && (!profitable || net(row) > 0);
	});
	const filtered = scoped.filter(r => !family || r.v.family === family);
	const get = Object.hasOwn(sorters, sort) ? sorters[sort] : sorters.rank;
	filtered.sort((a, b) => {
		const x = get(a), y = get(b);
		if (x == null || y == null) return (x == null) - (y == null) || a.rank - b.rank;
		const order = typeof x === 'string' ? x.localeCompare(y, 'en-US') : x - y;
		return (dir === 'desc' ? -order : order) || a.rank - b.rank;
	});
	const farms = filtered.filter(r => planFor(r).verdict === 'farm')
		.sort((a, b) => net(b) - net(a) || a.rank - b.rank);
	let remaining = +state.budget;
	const basket = farms.filter(r => {
		const { stake } = planFor(r);
		if (stake > remaining || net(r) <= 0) return false;
		remaining -= stake;
		return true;
	});
	const sum = get => basket.reduce((n, r) => n + get(r), 0);
	const { colors, radar: plot } = plots;
	const chips = markup([['', 'All families'], ...families], ([key, label]) => link(
		`${swatch(colors[key] || '#515d63')}${esc(label)} <b>${
			key ? scoped.filter(r => r.v.family === key).length : scoped.length}</b>`,
		{ family: key }, key === (family || '')
	));
	const dots = [...filtered].sort((a, b) => a.rank - b.rank).map(({ p }) => plot.dots[p.slug]);
	const shown = `${filtered.length} of ${rows.length} shown`;
	const headers = markup(data.columns, ([key, label]) => {
		const active = sort === key, down = dir === 'desc';
		const desc = active ? !down : !['rank', 'name', 'family'].includes(key);
		return `<th${active ? ` aria-sort=${down ? 'desc' : 'asc'}ending` : ''}>${link(label + (active ? down ? ' ↓' : ' ↑' : ''),
			{ sort: key, dir: desc ? 'desc' : 'asc' })}${key === 'name' ? ` · ${shown}` : ''}`;
	});
	const body = markup(filtered, r => {
		const { p, v } = r, plan = planFor(r), threshold = breakEven(r, plan);
		return `<tr data-row>
			<td><b>${r.rank}</b><small>${rankBand(r)}</small>
			<td class=protocol><b>${protocol(r)}</b> ${r.watch ? badge('watch') : ''}<small>${esc(p.category)} · ${chainList(p, p.category?.length > 14 ? 1 : 2)}</small>
			${v.caution ? `<small class=sibling>${esc(v.caution)}</small>` : ''}
			<td>${esc(familyLabels[v.family])}<td>${usd(p.tvl_usd)}
			<td>${growth(p.change_7d)}<td>${tracked(v.age)}
			<td class=value><b>${usd(v.implied)}</b>${band(r)}<small>${bandText(r)}</small>
			<td>${pct(v.time_factor)}<td>${pct(v.apr, 1)}
			<td class=plan>${badge(plan.verdict)} ${signedUsd(net(r), dollars)}
				<small>Pays <b>${ratio(plan.drop / plan.all_in)}</b> of costs · ${threshold ? `break-even <b>${capital(threshold)}</b>` : 'no deposit pays'}</small>
				<small><b>${usd(plan.drop)}</b> drop vs <b>${usd(plan.all_in)}</b> cost</small>
				<small>${badge(plan.mechanism)} ${esc(plan.risk)} · ${signedUsd(-plan.stress_usd)} stress</small>`;
	});
	const best = markup(farms.slice(0, 5), r => {
		const plan = planFor(r);
		return protocol(r, `<b>${esc(r.p.name)}</b>${small(`${dollars(net(r))} · ${pct(plan.net_apr, 1)} · ${capital(plan.stake)} · ${model.mins(plan.minutes)}`)}`);
	});
	const proof = `${status(allPassed)} · full board = board.json ${parity} · digest <code>${digest}</code> ·
		${link(passed + '/' + checks.length + ' checks', { tab: 'model', section: 'checks' })}`;
	const basketNames = basket.map(r => protocol(r, `${esc(r.p.name)} · ${capital(planFor(r).stake)}`));
	return `<section class=metrics>${cards}</section><div class=cover><section class=lead>
		${title(rows.length + ' pre-token protocols, by implied value', valuation(evidence.equation))}
		<p><b>${ranked} ranked · ${covered}/${watch} watchlist · ${houseCount} set aside as products of traded tokens (house rule)</b>
		<div class=proof>${proof} · ${status(liveOK)} ${liveProof}</div>${accountingBar()}
		<p>${link(esc(evidence.valueEvidence), { tab: 'model' })} · score beats flat ${scoreWins}/${diagnostics.length}
		<p>${esc(evidence.stress)}
		<p>${link('Top ' + audit.length + ' audit', { tab: 'audit' })} · ${esc(evidence.auditLine)}
		<div class=filters>${segmentsFor('scope', 'Scope')}${segmentsFor('verdict', 'Plan')}
			<div class=controls><label>Search<input data-field=q type=search value="${esc(q || '')}"></label>
				${select('deposit', 'Capital')}<label>Time ($/hour)<input data-field=hour type=number min=0 step=any value=${settings.hour}></label>
				${select('chain', 'Filter &amp; plan chain')}${select('budget', 'Basket cap')}</div>
			<div class=basket><b>FARM basket</b> · ${basketNames.join(' + ') || 'No qualifying FARM fits.'}
				${basket.length ? `<br><b>${capital(sum(r => planFor(r).stake))}</b> capital · ${model.mins(sum(r => planFor(r).minutes))} hands-on · <b>${dollars(sum(net))} net if rewarded</b>` : ''}</div>
			<div class=chips>${chips}</div><div class=split><b>${shown}</b>${csvLink(filtered)}
			${drawer(report.controlsNote + ' ' + report.farmNote + ' ' + report.aprNote)}</div></div>
		</section><figure class="panel radar"><h2>Launch radar</h2>${chart({ frame: plot.frame, dots }, radarLabels(dots))}
			${plot.legend}
		</figure></div><section class=farms><h2>Best farms now<small>Net if rewarded · APR · capital · time</small></h2>${best || 'No matches.'}</section>
		<div class=scroll><table class=board><thead><tr>${headers}</thead>
			<tbody>${body || '<tr><td colspan=10>No matches.'}</tbody></table></div>`;
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r), name = esc(p.name);
	const { drivers, peerCaps, peerRows } = details[p.slug];
	const carried = p.tvl_usd * v.drift, peerValue = carried * v.fam_multiple, launchValue = peerValue * v.size_mult;
	const weighted = launchValue * v.time_factor;
	const factors = [
		['Snapshot TVL', usd(p.tvl_usd), p.tvl_usd],
		['7d drift', fixed(v.drift, 3), carried],
		['Peer multiple', fixed(v.fam_multiple, 3), peerValue],
		['Size curve', fixed(v.size_mult, 3), launchValue],
		['Token-record score', fixed(v.time_factor, 3), weighted]
	];
	const equation = markup(factors, ([label, value], i) => `${i ? '×' : ''}<div>${small(label)}<b>${value}</b></div>`);
	const waterfall = factors.map(([label, value, total], i) => [label, i ? '×' + value : value,
		usd(total) + (i === 3 ? small('Value if launched') : '')]);
	waterfall.push(['Implied value', 'Round · floor at $1', capital(v.implied)]);
	const other = bySlug.get(state.compare);
	const compare = other && other !== r ? table(['', name, esc(other.p.name)], [
		['Rank', rank, other.rank], ['Value', usd(v.implied), usd(other.v.implied)],
		['Score', pct(v.time_factor), pct(other.v.time_factor)], ['Net if rewarded', dollars(net(r)), dollars(net(other))]
	]) : '';
	const threshold = breakEven(r, plan);
	const flow = [
		[`${usd(launchValue)} launch cap × ${pct(v.time_factor, 1)} score`, `${usd(weighted)} score-weighted`],
		[`Implied value · ${bandText(r)} (50% band)`, usd(v.implied)],
		[`${pct(config.drop_share)} depositor share · ${capital(plan.stake)} capital`, `${usd(plan.drop)} drop if rewarded`],
		[`All-in · ${usd(plan.cost)} fees + ${model.mins(plan.minutes)} time`, usd(plan.all_in)],
		[`Net if rewarded · ${pct(plan.net_apr, 1)} APR`, `${badge(plan.verdict)} ${signedUsd(net(r), dollars)}`],
		['Break-even deposit', threshold ? capital(threshold) : 'No deposit pays'],
		[`${badge(plan.mechanism)} ${esc(plan.risk)}`, `${signedUsd(-plan.stress_usd)} stress loss`]
	];
	const scenarios = [plan, ...[10000, 25000, 100000].filter(deposit => deposit !== plan.stake).slice(0, 2)
		.map(deposit => model.farmPlan(p, v, deposit, settings.hour, state.chain))];
	const decision = esc(report.farmDecision[v.caution ? 'caution' : plan.verdict].replace('{chain}', plan.chain));
	const sentences = action => action.replace(/; ([a-z])/g, (_, start) => '. ' + start.toUpperCase());
	return `<div class=toolbar>${link('← Back to board', { selected: '', compare: '' })}
		${select('compare', 'Compare with', evidence.compare.filter(([slug]) => slug !== p.slug))}</div>
		<div class=detail-head><div><strong>#${rank}</strong><small>of ${rows.length}</small></div>
			<div><h1>${name}</h1><p>${esc(familyLabels[v.family])} · ${esc(p.category)}</p>
			${badge('Records no token')} ${r.watch ? badge('On the watchlist', 'watch') : ''}
				<p>${chainList(p)} · tracked since ${esc(p.listed_at || 'unreported')}
				${small(v.caution && esc(v.caution))}</div>
			<div class=detail-value><small>IMPLIED VALUE</small><strong>${usd(v.implied)}</strong>
				${bandText(r)} · 50% band<small>${ratio(v.multiple)} TVL · ranks ${rankBand(r)}</small></div></div>
		<div class=equation>${equation} → <div><small>Implied value</small><b>${capital(v.implied)}</b></div></div>${compare}
		<div class=detail><section class=panel><h2>How the value is built</h2>
			${table('Factor|Input|Running value', waterfall, 'waterfall')}
			<p>50% band · blue peer ticks clip at upper bound${band(r, peerCaps)}
			<h3>Token-record score drivers</h3><p>Log-odds · intercept ${three(fit.odds.w[0])}
				${markup(drivers, text => small(esc(text)))}
				${small(v.age == null && `Imputed age ${v.age_used} days`)}
			<div class=callout><h3>What could go wrong</h3><ul class=risks>${markup([
				[esc(plan.risk), -plan.stress_usd, esc(plan.stress)],
				['No reward', -plan.drop, `Net falls to ${usd(-plan.all_in)}`],
				['Costs double', -plan.all_in], ['Depositor share halves', -plan.drop / 2]
			], ([label, loss, note]) => `<li>${label} ${signedUsd(loss)}${small(note)}`)}</ul></div>
			<h3>Net if rewarded under stress</h3>
			${table(['Capital', ...[config.drop_share, config.drop_share / 2].flatMap(share =>
				[1, 2].map(cost => `${pct(share)} · ${cost}× cost`))],
				scenarios.map((s, i) => [capital(s.stake) + (i ? '' : ' (plan)'), s.net, s.drop - 2 * s.all_in,
					s.drop / 2 - s.all_in, s.drop / 2 - 2 * s.all_in]
					.map((value, j) => j ? signedUsd(value) : value)))}
			<h3>Plan assumptions</h3><dl class=inputs>${markup([
				['Gas per tx', usd(plan.gas)], ['Hour value', usd(plan.hour)],
				['Eligible deposits', capital(plan.eligible)], ['Round-trip fees', usd(plan.round_trip)]
			], ([label, value]) => `<div><dt>${label}<dd>${value}</div>`)}</dl>
			<p>${plan.days} days · ${usd(plan.carry)} carry outside net. For ${config.target_cover}× cover, ${pct(plan.need_share, 1)} share
			${plan.pay_cap ? `or ${capital(plan.pay_cap)} capital` : ''}.
			${drawer(report.farmNote)}</section>
		<section class=panel><div class=split><h2>From value to farm decision</h2>${badge(plan.chain)}</div>
			<ol class=flow>${markup(flow, ([label, value], i) => `<li style="--step:${i}"><span>${label}</span><b>${value}</b></li>`)}</ol>
			<small>${esc(report.dropBasis)} Score-weighted drop ${usd(plan.drop * v.time_factor)}.</small>
			<h3>Nearest trading peers</h3><small>Family first, then TVL proximity</small>
			${reportTable(['Peer|TVL|Market cap|Cap/TVL', peerRows])}
			<h3>Farm steps · cost and time</h3>
			<ol class=steps>${markup(plan.steps, (step, i) => `<li><div class=split><b>${esc(step.when)}</b>
				<small>${usd(step.usd)} · ${model.mins(step.min)}</small></div>
				<p>${i ? esc(sentences(step.act)) + '.' : decision}</p>`)}</ol>
		</section></div>`;
}

function table(headers, rows, cls = '') {
	if (typeof headers === 'string') headers = headers.split('|');
	return `<div class=scroll><table class="${cls}"><thead><tr><th>${headers.join('<th>')}</thead>
		${markup(rows, row => '<tr><td>' + row.join('<td>'))}</table></div>`;
}

function reportTable([headers, rows]) {
	return table(headers, rows.map(row => row.map(cell => Array.isArray(cell)
		? `<b>${esc(cell[0])}</b>${small(cell[1] && esc(cell[1]))}` : esc(cell))));
}

function modelView() {
	const { descriptions } = evidence;
	const fitted = panel('Value fit', '<p>' + report.fitNotes.map(esc).join('<p>') + reportTable(report.pooling));
	const odds = diagnostics.map(({ stats: [auc, brier, flat] }, i) =>
		[[report.splits[i], descriptions[i]], three(auc) + ' / 0.500', three(brier) + ' / ' + three(flat)]);
	const capTests = reportTable([['Measured', ...report.splits], [
		['Cap miss / flat', ...diagnostics.map(({ stats }) => `${missFactor(stats[3])} / ${missFactor(stats[4])}`)],
		...evidence.bands.map(({ level }, i) => [pct(level) + ' band', ...diagnostics.map(({ stats, n }) =>
			[coverage(stats[i + 5], n), `${stats[i + 5]}/${n}`])])
	]]);
	const browser = panel('In-browser self-checks · ' + passed + '/' + checks.length,
		'<ol class=checks>' + markup(checks, ([label, ok, info]) =>
			`<li>${status(ok)} ${label}<code>${esc(info || '')}</code>`) + '</ol>', 'id=checks');
	return title('Model &amp; checks', esc(report.cohorts)) +
		`<div class=panel>${valuation(evidence.equation)}${small(esc(report.scoreNote))}
			<p class=proof>${status(liveOK)} · ${liveProof}${small(esc(report.liveNote))}</div>` +
		`<div class="evidence evidence-lead"><div>${panel('Launch value · terms added in order',
			'<p>' + esc(report.termsNote) + reportTable(report.terms))}
			${panel('Token-record score · ' + (scoreWins >= 2 ? 'KEPT' : 'SHIPPED · MISSED AUDIT'),
			'<p>' + esc(report.oddsTest) + reportTable(['Split|AUC / flat|Brier / flat', odds]))}</div>
			<div>${panel('Predicted vs actual market cap', '<p>LOO · parity line' + chart(plots.calibration))}
			${panel('Cap miss and band coverage', capTests + '<p>' + esc(report.coverageNote))}
			${panel('Rules, not fitted', '<p>' + esc(report.rules))}</div></div>
		<div class=evidence>${fitted}${browser}</div>
	${panel('Token-record coefficients', '<p>' + esc(report.oddsNote) + reportTable(report.weights))}`;
}

function evidenceView() {
	const { tab } = state, [sub, headers, items] = evidence.tables[tab];
	return title(tabs[tab][0], esc(sub)) + table(headers, items.map(row => row.map((v, i) =>
		tab === 'audit' && i === 1 ? protocol(bySlug.get(v)) : esc(v))), tab);
}

const tabs = {
	board: ['Pre-token board', rows.length, boardView], model: ['Model & checks', checks.length, modelView],
	audit: ['Rank audit', 'top ' + audit.length, evidenceView], aside: ['Set aside', aside.length, evidenceView],
	trading: ['Trading tokens', live.length, evidenceView]
};
document.querySelector('#stamp').innerHTML = esc(snapshot.as_of) + small(esc(config.version));

function render() {
	state = { ...defaults, ...Object.fromEntries(new URLSearchParams(location.hash.slice(1))) };
	if (!Object.hasOwn(tabs, state.tab)) state.tab = 'board';
	for (const [key, options] of Object.entries(data.filters)) {
		if (!options.some(([value]) => value === state[key])) state[key] = defaults[key];
	}
	const hour = state.hour?.trim() ? +state.hour : NaN;
	settings = { hour: Number.isFinite(hour) && hour >= 0 ? hour : config.hour_usd, deposit: +state.deposit };
	cache.clear();
	document.querySelector('#tabs').innerHTML = markup(Object.entries(tabs), ([key, [label, count]]) => link(
		`${esc(label)} ${count}`, { tab: key, selected: '', compare: '', section: '' }, state.tab === key));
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
	if (target.matches('button')) location.hash = url({ [target.name]: target.value });
	else if (!target.closest('a')) target.closest('[data-row]')?.querySelector('a').click();
};
window.addEventListener('hashchange', () => {
	const { tab, selected } = state;
	const group = document.activeElement.closest('.segments button')?.name;
	render();
	if (group) view.querySelector(`[name=${group}][aria-pressed=true]`)?.focus({ preventScroll: true });
	if (!state.section && (tab !== state.tab || selected !== state.selected)) scrollTo(0, 0);
});
render();
