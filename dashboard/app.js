'use strict';

const { radarData: data, RadarModel: model } = globalThis, view = document.querySelector('#view');
const { dollars, median } = model;
const esc = value => String(value ?? '—').replace(/[&<>"']/g, char =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fixed = (n, digits = 2) => n?.toFixed(digits) ?? '—',
	pct = (n, digits = 0) => n == null ? '—' : (100 * n).toFixed(digits) + '%',
	usd = value => Number.isFinite(value) ? (value < 0 ? '−' : '') + model.usd(Math.abs(value)) : '—',
	capital = n => '$' + n.toLocaleString('en-US');
if (!data) throw new Error('Open the completed build.');
model.use(data.tables);
const { snapshot, board: { rows: shipped }, evidence, defaults, filters } = data,
	radar = model.build(snapshot);
const { fit, rows, live, families, audit, model: config } = radar,
	{ report, heldOut, plots, details, bands } = evidence;
const bySlug = new Map(rows.map(r => [r.p.slug, r])),
	familyLabels = Object.fromEntries(families), watch = snapshot.watchlist.length;
const board = model.boardRows(radar), digest = model.digest(board);
const shippedSlugs = new Set(shipped.map(r => r.slug));
const covered = count(snapshot.watchlist, slug => shippedSlugs.has(slug));
const slots = Math.max(board.length, shipped.length);
const mismatches = Array.from({ length: slots }, (_, i) => {
	const a = board[i], b = shipped[i];
	if (JSON.stringify(a) === JSON.stringify(b)) return '';
	if (!a || !b) return `Row ${i + 1} (${(a || b).slug}): missing from ${a ? 'board.json' : 'rebuild'}`;
	const farm = a.farm && b.farm && changedFields(a.farm, b.farm);
	const fields = changedFields(a, b).flatMap(key => key === 'farm' && farm?.length ? farm.map(field => 'farm.' + field) : key);
	return `Row ${i + 1} (${a.slug}${a.slug === b.slug ? '' : ' / ' + b.slug}): ${fields.join(', ') || 'field order'}`;
}).filter(Boolean);
const parity = `${slots - mismatches.length}/${slots}`;
const { segments, aside } = RadarAccounting.account(snapshot, radar),
	[[, watchRanked], [, outside], [, fitted]] = segments, total = snapshot.protocols.length,
	accounted = segments.reduce((sum, [, n]) => sum + n, 0), ranked = watchRanked + outside;
const accountingOK = accounted === total && ranked === shipped.length && watchRanked === covered &&
	fitted === live.reduce((n, t) => n + t.members, 0);
const values = shipped.map(r => r.implied_value_usd);
function count(items, match) { return items.filter(match).length; }
function changedFields(a, b) {
	return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
}
function inside(n, lo, hi) { return lo <= n && n <= hi; }
const diagnostics = heldOut.map(({ score, cap, expected }) => {
	const tests = score.flatMap(({ rate, test }) => test.map(([y, s]) => ({ y, s, rate })));
	const positive = tests.filter(t => t.y), negative = tests.filter(t => !t.y);
	let wins = 0;
	for (const a of positive) for (const b of negative) wins += a.s > b.s ? 1 : a.s === b.s ? .5 : 0;
	const brier = key => tests.reduce((sum, t) => sum + (t[key] - t.y) ** 2, 0) / tests.length;
	const auc = wins / (positive.length * negative.length);
	const caps = cap.flatMap(({ bounds, test }) => test.map(([actual, prediction, flat]) =>
		[actual - prediction, actual - flat, bounds]));
	const miss = column => Math.exp(median(caps.map(t => Math.abs(t[column]))));
	const counts = bands.map((_, j) => count(caps, ([error, , bounds]) => inside(error, ...bounds[j])));
	const stats = [auc, brier('s'), brier('rate'), miss(0), miss(1), ...counts, tests.length, caps.length];
	const matches = count(stats, (value, j) => Math.abs(value - expected[j]) < 1e-12);
	return { stats, matches, n: caps.length };
});
const matches = diagnostics.reduce((n, r) => n + r.matches, 0),
	metricCount = diagnostics.reduce((n, r) => n + r.stats.length, 0), liveOK = matches === metricCount;
const liveProof = `recomputed in this page = build: ${liveOK ? 'match' : 'mismatch'} (${matches}/${metricCount})`;
const scoreWins = count(diagnostics, ({ stats: [auc, brier, flat] }) => auc > .5 && brier < flat);
const checks = [
	['Held-out evidence', liveOK],
	['Accounting counts', accountingOK && inside(board.length, 100, 4000), ranked + '/' + shipped.length],
	['Board digest', digest === data.digest && digest === model.digest(shipped), digest],
	['Watchlist', covered === watch, covered + '/' + watch],
	['Consecutive ranks', shipped.every((row, i) => row.rank === i + 1)],
	['Whole positive values', values.every(v => Number.isInteger(v) && v > 0)],
	['Descending values', values.every((v, i) => !i || v <= values[i - 1])],
	['Unique snapshot slugs', shippedSlugs.size === shipped.length && shipped.every(({ slug }) => bySlug.has(slug))],
	['Rows record no token', rows.every(({ p }) => !RadarAccounting.hasToken(p))],
	['Valid farm steps', shipped.every(({ farm_steps: steps }) =>
		inside(steps.length, 3, 12) && steps.every(s => inside(s.trim().length, 20, 600)))],
	['Exact recomputation', !mismatches.length && data.version === config.version]
];
const passed = count(checks, ([, ok]) => ok), checkCount = `${passed}/${checks.length}`;
const small = text => text ? `<small>${text}</small>` : '';
const markup = (items, draw) => items.map(draw).join('');
const populate = (template, values) => template.replace(/\{(\w+)\}/g, (token, key) => values[key] ?? token);
const status = ok => ok ? badge('PASS', 'farm') : badge('FAIL', 'skip');
const signedUsd = (n, format = usd) => `<b class="${n > 0 ? 'gain' : n < 0 ? 'loss' : ''}">${format(n)}</b>`;
const three = n => fixed(n, 3), missFactor = n => three(n) + '×',
	coverage = (inside, n) => pct(inside / n, 1);

let state, settings, highlightsOpen;
const disclosures = new Set();
const wideBoard = window.matchMedia?.('(min-width: 1360px)');
const cache = new Map();
const url = changes => '#' + (new URLSearchParams(Object.entries({ ...state, ...changes })
	.filter(([k, v]) => v && v !== defaults[k])).toString() || 'tab=board');
const select = (key, label = data.filterLabels[key], options = filters[key]) => `<label>${label}<select data-field=${key}>${markup(options, ([value, text]) =>
	`<option value="${esc(value)}"${value === (state[key] || '') ? ' selected' : ''}>${esc(text)}`)}</select></label>`;

function planFor(row, deposit = settings.deposit, share = config.drop_share) {
	const { p, v } = row, { hour } = settings, { chain } = state;
	const { caution } = details[p.slug];
	if (!deposit && hour === config.hour_usd && !chain && share === config.drop_share && (!caution || caution === v.caution)) return row.plan;
	const key = JSON.stringify([p.slug, deposit, hour, chain, share]);
	if (!cache.has(key)) cache.set(key, model.farmPlan(p, { ...v, caution }, deposit, hour, chain, share));
	return cache.get(key);
}

const cents = n => +n.toFixed(2) || 0;
const net = r => cents(planFor(r).net);
function setupWhatIf(row) {
	const form = view.querySelector('.what-if');
	const [deposit, share, result] = form.elements;
	const { stake } = planFor(row);
	deposit.max = Math.max(100000, stake * 4);
	deposit.value = stake;
	share.value = config.drop_share * 100;
	form.oninput = () => {
		const amount = +deposit.value, fraction = share.value / 100;
	// Zero selects Auto.
		const { drop, band, cost, net, threshold } = farmFigures(row, planFor(row, amount || .5, fraction), fraction);
		deposit.previousElementSibling.textContent = capital(amount);
		share.previousElementSibling.textContent = share.value + '%';
		result.innerHTML = `<b>${drop}</b> drop if rewarded${small(band)}
		${small(`${cost} all-in · ${net} net if rewarded`)}${small(`Break-even · <b>${threshold}</b>`)}`;
	};
	form.oninput();
}

function farmFigures(row, plan, share) {
	const more = planFor(row, plan.stake + 1000, share);
	const gain = (more.net - plan.net) / 1000;
	const { drop, all_in, net } = plan;
	const threshold = gain > 0 ? capital(Math.max(5, 5 * Math.ceil((plan.stake - net / gain) / 5))) : 'No deposit pays';
	return { drop: usd(drop), band: range(drop * fit.band_low, drop * fit.band_high) + ' (50% drop band)', cost: usd(all_in),
		net: signedUsd(cents(net), dollars), threshold };
}

const badge = (text, tone = text.toLowerCase()) => `<span class="badge ${esc(tone)}">${esc(text)}</span>`;
const growth = n => n == null ? '—' : (n >= .05 ? '+' : '') + n.toFixed(1) + '%';
const tracked = days => days == null ? '—' : `${days}d`;
const chainList = ({ chains }, limit = chains.length) => esc(chains.slice(0, limit).join(', ') || 'Chain unreported') +
	(chains.length > limit ? ` +${chains.length - limit}` : '');
const range = (lo, hi) => `${usd(lo)} – ${usd(hi)}`;
const title = (heading, text) => `<h1>${heading}</h1>${small(text)}`;
const panel = (heading, body, attrs = '') => `<section class=panel ${attrs}><h2>${heading}</h2>${body}</section>`;

const chart = ({ frame, dots }, labels = '') => frame + markup(dots, p => p.mark) + labels + '</svg>';

function radarLabels(dots) {
	const marks = [];
	const occupied = dots.map(dot => dot.box);
	for (const { labels } of dots) {
		const box = labels.find(a => occupied.every(b => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h));
		if (!box) continue;
		occupied.push(box);
		marks.push(box.mark);
		if (marks.length === 5) break;
	}
	return marks.join('');
}

const displayedDollars = text => Number(text.replace(/[$,KMB]/g, '')) *
	({ K: 1e3, M: 1e6, B: 1e9 }[text.at(-1)] ?? 1);
function valueTvl({ p, v }) {
	const tvl = displayedDollars(usd(p.tvl_usd));
	return tvl ? displayedDollars(usd(v.implied)) / tvl : null;
}

const sorters = {
	rank: r => r.rank, name: r => r.p.name, family: r => familyLabels[r.v.family],
	tvl: r => r.p.tvl_usd, growth: r => r.p.change_7d, age: r => r.v.age,
	ratio: valueTvl, value: r => r.v.implied,
	score: r => r.v.time_factor, apr: r => r.v.apr, net
};

const link = (text, changes, active = false) =>
	`<a href="${esc(url(changes))}"${active ? ' aria-current=true' : ''}>${text}</a>`;
const protocol = (r, text = esc(r.p.name), section = '') => link(text, { tab: 'board', selected: r.p.slug, compare: '', section });
function planSteps(plan, caution, limit) {
	const decision = report.farmDecision[caution ? 'caution' : plan.verdict].replace('{chain}', plan.chain);
	const { research } = plan;
	const totals = (cost, min, all) => `${dollars(cost)} fees · ${min} min · ${dollars(all)} all-in`;
	return `${small(`${capital(plan.eligible)} eligible · FARM cutoff ${dollars(config.target_cover * plan.all_in)} drop (${config.target_cover}× cost)`)}
	${research ? small(`<b>Research only</b> · ${totals(research.cost, research.min, research.all)}`) +
		small(`<b>If executed</b> · ${totals(plan.cost, plan.minutes, plan.all_in)}`) : ''}
	<ol class=steps>${markup(plan.steps.slice(0, limit), ({ when, usd: cost, min, act }, i) => {
		const line = `<b>${esc(when)}</b><small>Fee <b>${dollars(cost)}</b> · Hands-on <b>${min} min</b></small>`;
		const action = `<p>${i ? esc(act.replace(/; ([a-z])/g, (_, c) => '. ' + c.toUpperCase())) + '.' : esc(decision)}</p>`;
		return `<li>${limit ? `<details><summary>${line}</summary>${action}</details>` : `<div class=split>${line}</div>${action}`}</li>`;
	})}</ol>`;
}

const planResult = plan => `${badge(plan.verdict)} ${signedUsd(cents(plan.net), dollars)} net if rewarded`;
const planCost = plan => `${dollars(plan.all_in)} ${plan.research ? 'if executed' : 'all-in'} · ${model.mins(plan.minutes)}`;

const disclosure = (key, label, controls) => `<details data-disclosure=${key}${disclosures.has(key) ? ' open' : ''}>
	<summary>${label}</summary><div class=plan-fields>${controls}</div></details>`;

function assumptions(plans) {
	const { deposit, hour } = settings;
	const auto = plans.length ? ` (${capital(median(plans.map(p => p.stake)))} median)` : '';
	const gas = plans.map(p => p.gas);
	const low = Math.min(...gas), high = Math.max(...gas);
	const rate = low === high ? dollars(low) : `${dollars(low)}–${dollars(high)}`;
	const costs = gas.length ? `${rate}/tx · Round-trip fees ${dollars(median(plans.map(p => p.round_trip)))} median` : 'by chain';
	return populate(evidence.assumptionsLayout, {
		position: deposit ? capital(deposit) : 'Auto' + auto, costs, hour,
		open: disclosures.has('assumptions') ? ' open' : '', capital: select('deposit')
	});
}

function csvLink(rows) {
	const cell = value => typeof value !== 'string' ? value ?? '' :
		'"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
	const records = rows.map(r => [...evidence.csv[r.p.slug], ...data.farmColumns.map(key =>
		key === 'net' ? net(r) : planFor(r)[key])].map(cell).join(','));
	const csv = encodeURIComponent([data.csvHeader, ...records, ''].join('\r\n'));
	return `<a class=export download=radar.csv href="data:text/csv;charset=utf-8,${csv}">Export shown rows (CSV)</a>`;
}

function boardView() {
	const { q = '', scope, chain, verdict, sort, dir, family } = state;
	const scoped = model.boardScope(rows, state, details, planFor);
	const filtered = scoped.filter(r => !family || r.v.family === family);
	const unfiltered = scope === 'all' && verdict === 'any' && !family && !chain && !q.trim();
	const summary = unfiltered ? '' : `<div class=scope-summary>${model.filterSummary(filtered, planFor)} · FARM&nbsp;assumes&nbsp;a&nbsp;reward</div>`;
	const get = sorters[sort];
	filtered.sort((a, b) => {
		const x = get(a), y = get(b);
		if (x == null || y == null) return (x == null) - (y == null) || a.rank - b.rank;
		const order = typeof x === 'string' ? x.localeCompare(y, 'en-US') : x - y;
		return (dir === 'desc' ? -order : order) || a.rank - b.rank;
	});
	const isFarm = r => planFor(r).verdict === 'farm';
	const farms = filtered.filter(isFarm)
		.sort((a, b) => net(b) - net(a) || a.rank - b.rank);
	const kpiFarms = rows.filter(r => (!chain || r.p.chains.includes(chain)) && isFarm(r)).map(r => planFor(r));
	const typicalFarm = kpiFarms.length && `Median ${usd(median(kpiFarms.map(p => p.stake)))} capital · ${fixed(median(kpiFarms.map(p => p.minutes)) / 60, 1)} h hands-on`;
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
		`<i style="color:${colors[key] || '#515d63'}"></i>${esc(label)} <b>${
			key ? count(scoped, r => r.v.family === key) : scoped.length}</b>`,
		{ family: key }, key === family
	));
	const dots = [...filtered].sort((a, b) => a.rank - b.rank).map(({ p }) => plot.dots[p.slug]);
	const headers = markup(data.columns, ([key, label, width, short = label]) => {
		const active = sort === key;
		const desc = active ? dir === 'asc' : !['rank', 'name', 'family'].includes(key);
		const arrow = active ? desc ? ' ↑' : ' ↓' : '';
		return `<th title="${label}"${width ? ` style="width:${width}%"` : ''}${active ? ` aria-sort=${dir}ending` : ''}>${link(short + arrow + small(key === 'net' && 'if rewarded · risk'),
			{ sort: key, dir: desc ? 'desc' : 'asc' })}`;
	});
	const body = markup(filtered, r => {
		const { p, v } = r, plan = planFor(r);
		const { caution } = details[p.slug];
		const ratio = valueTvl(r);
		return `<tr data-row>
			<td><b>${r.rank}</b>${small(`${r.rlo}–${r.rhi}`)}
			<td class=name title="${esc(p.name)} · ${esc(p.category)} · ${chainList(p)}"><b>${protocol(r)}</b>
				<small>${r.watch ? badge('watch') + ' ' : ''}${esc(p.category)} · ${chainList(p, 1)}</small>
			<td>${esc(familyLabels[v.family])}<td>${usd(p.tvl_usd)}
			<td>${growth(p.change_7d)}<td>${tracked(v.age)}
			<td>${ratio == null ? '—' : `×${fixed(ratio)}`}
			<td class=value><b>${usd(v.implied)}</b>${model.band(v)}${small(usd(v.low) + '–' + usd(v.high).slice(1))}
			<td>${pct(v.time_factor)}<td>${pct(v.apr, 1)}
			<td title="${planCost(plan)}">${caution ? `<b class=watch title="${esc(caution)}" aria-label=Caution>⚠</b> ` : ''}${badge(plan.verdict)} ${signedUsd(net(r))}
				<small>${plan.research ? 'If run' : 'Cost'} ${usd(plan.all_in)} · ${model.mins(plan.minutes)}</small>
				<small class=risk>${esc(plan.risk)}</small>`;
	});
	const best = markup(farms.slice(0, 5), r => {
		const { net_apr, stake, minutes } = planFor(r);
		return protocol(r, `<b>${esc(r.p.name)}</b><small>${dollars(net(r))} · ${pct(net_apr, 1)} · ${capital(stake)} · ${model.mins(minutes)}</small>`);
	});
	const parityDetail = mismatches.length ? `<details><summary>${mismatches.length} mismatched rows</summary>
		<ul>${markup(mismatches, row => `<li>${esc(row)}</li>`)}</ul></details>` : small('Mismatched rows: none');
	const first = rows[0];
	const basketNames = basket.map(r => protocol(r, `${esc(r.p.name)} · ${capital(planFor(r).stake)}`));
	const featured = farms[0], plan = featured && planFor(featured);
	const controls = keys => markup(keys, key => select(key));
	return populate(evidence.boardLayout, {
		worked: unfiltered ? `<p><b>${protocol(first, '#1 ' + esc(first.p.name))}</b> · ${evidence.worked}</p>` : '',
		covered, watch, outside, parity, checkCount, typicalFarm: small(typicalFarm), farmCount: kpiFarms.length,
		status: status(passed === checks.length), checksLink: link(checkCount + ' checks', { tab: 'model', section: 'checks' }),
		digest, liveCheck: `${status(liveOK)} ${liveProof}`, parityDetail, search: esc(q),
		filters: controls(['scope', 'verdict', 'family']), moreFilters: disclosure('filters', 'More filters', controls(['chain', 'budget', 'sort', 'dir'])),
		assumptions: assumptions(filtered.map(r => planFor(r))), shown: unfiltered ? `<b>${rows.length} of ${rows.length} shown</b>` : '',
		auditLinks: link('Model fit &amp; holdout checks', { tab: 'model' }) + ' ' + link(`Top ${audit.length} rank audit`, { tab: 'audit' }),
		chips, best: best || 'No matches', csv: csvLink(filtered), open: wideBoard?.matches || highlightsOpen ? ' open' : '',
		featured: plan ? populate(evidence.featuredLayout, {
			name: protocol(featured), verdict: planResult(plan), capital: capital(plan.stake), chain: esc(plan.chain),
			fees: dollars(plan.cost), cost: planCost(plan), steps: planSteps(plan, false, 4),
			more: plan.steps.length > 4 ? protocol(featured, `+${plan.steps.length - 4} more steps`, 'steps') : ''
		}) : '',
		basket: basketNames.join(' + ') || 'No FARM fits.',
		basketTotals: basket.length ? `<br><b>${capital(sum(r => planFor(r).stake))}</b> capital · ${model.mins(sum(r => planFor(r).minutes))} hands-on · <b>${dollars(sum(net))} net if rewarded</b>` : '',
		chart: chart({ frame: plot.frame, dots }, radarLabels(dots)), summary, headers,
		body: body || `<tr><td colspan=${data.columns.length}>No matches.`
	});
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
	const odds = diagnostics.map(({ stats: [auc, brier, flat] }, i) =>
		[[report.splits[i], evidence.descriptions[i]], three(auc) + ' / 0.500', three(brier) + ' / ' + three(flat)]);
	const capTests = reportTable([['Measured', ...report.splits], [
		['Cap miss / flat', ...diagnostics.map(({ stats }) => `${missFactor(stats[3])} / ${missFactor(stats[4])}`)],
		...bands.map(({ level }, i) => [pct(level) + ' band', ...diagnostics.map(({ stats, n }) =>
			[coverage(stats[i + 5], n), `${stats[i + 5]}/${n}`])])
	]]);
	const browser = panel('In-browser self-checks · ' + checkCount,
		'<ol class=checks>' + markup(checks, ([label, ok, info]) =>
			`<li>${status(ok)} ${label}<code>${esc(info || '')}</code>`) + '</ol>' +
		(evidence.farmTrap ? `<p>${protocol(bySlug.get(evidence.farmTrap.slug))} ${badge('skip')} · ${esc(evidence.farmTrap.note)}</p>` : ''), 'id=checks');
	return populate(report.layout, {
		liveCheck: `${status(liveOK)} · ${liveProof}`, browser, capTests,
		verdict: scoreWins >= 2 ? 'KEPT' : 'SHIPPED · MISSED AUDIT',
		odds: reportTable(['Split|AUC / flat|Brier / flat', odds])
	});
}

function evidenceView() {
	const { tab } = state, [sub, headers, items] = evidence.tables[tab];
	return title(tabs[tab][0], esc(tab === 'audit' ? `${sub} ${evidence.auditLine}` : sub)) + table(headers, items.map(row => row.map((v, i) =>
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
	for (const [key, options] of Object.entries(filters)) {
		if (!options.some(([value]) => value === state[key])) state[key] = defaults[key];
	}
	const hour = state.hour?.trim() ? +state.hour : NaN;
	settings = { hour: Number.isFinite(hour) && hour >= 0 ? hour : config.hour_usd, deposit: +state.deposit };
	cache.clear();
	document.querySelector('#tabs').innerHTML = markup(Object.entries(tabs), ([key, [label, count]]) => link(
		`${esc(label)} ${count}`, { tab: key, selected: '', compare: '', section: '' }, state.tab === key));
	const selected = bySlug.get(state.selected);
	if (state.tab === 'board' && selected) {
		view.innerHTML = detail(selected);
		setupWhatIf(selected);
		if (state.section === 'steps') document.querySelector('#steps').scrollIntoView();
	} else view.innerHTML = tabs[state.tab][2]();
	if (state.tab === 'model' && state.section === 'checks') document.querySelector('#checks').scrollIntoView();
	document.documentElement.dataset.ready = 'true';
}

view.addEventListener('change', ({ target }) => {
	if (target.dataset.field && target.validity.valid) location.hash = url({ [target.dataset.field]: target.value });
});
view.addEventListener('toggle', ({ target }) => {
	const { disclosure } = target.dataset;
	if (disclosure) target.open ? disclosures.add(disclosure) : disclosures.delete(disclosure);
	if (target.matches('.highlights') && !wideBoard?.matches) highlightsOpen = target.open;
}, true);
wideBoard?.addEventListener('change', ({ matches }) => {
	const highlights = view.querySelector('.highlights');
	if (highlights) highlights.open = matches || !!highlightsOpen;
});
view.addEventListener('keydown', ({ target, key }) => {
	if (key === 'Enter' && target.dataset.field === 'q') target.blur();
});
view.onclick = ({ target }) => {
	if (!target.closest('a')) target.closest('[data-row]')?.querySelector('a').click();
};
window.addEventListener('hashchange', () => {
	const { tab, selected } = state;
	const field = document.activeElement.dataset.field;
	render();
	if (field) view.querySelector(`[data-field=${field}]`)?.focus({ preventScroll: true });
	if (!state.section && (tab !== state.tab || selected !== state.selected)) scrollTo(0, 0);
});
render();
