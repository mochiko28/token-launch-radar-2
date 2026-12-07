'use strict';

const { radarData: data, RadarModel: model } = globalThis, view = document.querySelector('#view');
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
	['Held-out evidence', liveOK, liveProof],
	['Accounting counts', accountingOK && inside(board.length, 100, 4000), ranked + '/' + shipped.length],
	['Board digest', digest === data.digest && digest === model.digest(shipped), digest],
	['Watchlist', covered === watch, covered + '/' + watch],
	['Consecutive ranks', shipped.every((row, i) => row.rank === i + 1)],
	['Whole positive values', values.every(v => Number.isInteger(v) && v > 0)],
	['Descending values', values.every((v, i) => !i || v <= values[i - 1])],
	['Unique snapshot slugs', shippedSlugs.size === shipped.length && shipped.every(row => bySlug.has(row.slug))],
	['Rows record no token', rows.every(({ p }) => !RadarAccounting.hasToken(p))],
	['Valid farm steps', shipped.every(({ farm_steps: steps }) =>
		inside(steps.length, 3, 12) && steps.every(s => inside(s.trim().length, 20, 600)))],
	['Exact recomputation', !mismatches.length && data.version === config.version]
];
const passed = count(checks, ([, ok]) => ok), checkCount = `${passed}/${checks.length}`;
const small = text => text ? `<small>${text}</small>` : '';
const markup = (items, draw) => items.map(draw).join('');
const status = ok => ok ? badge('PASS', 'farm') : badge('FAIL', 'skip');
const signedUsd = (n, format = usd) => `<b class="${n > 0 ? 'gain' : n < 0 ? 'loss' : ''}">${format(n)}</b>`;
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format;
const three = n => fixed(n, 3), missFactor = n => three(n) + '×',
	coverage = (inside, n) => pct(inside / n, 1);

let state, settings, highlightsOpen;
const disclosures = new Set();
const wideBoard = window.matchMedia?.('(min-width: 1360px)');
const cache = new Map();
const url = changes => '#' + (new URLSearchParams(Object.entries({ ...state, ...changes })
	.filter(([k, v]) => v && v !== defaults[k])).toString() || 'tab=board');
const select = (key, label, options = filters[key]) => `<label>${label}<select data-field=${key}>${markup(options, ([value, text]) =>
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
function median(values) {
	values.sort((a, b) => a - b);
	const mid = (values.length - 1) / 2;
	return (values[Math.floor(mid)] + values[Math.ceil(mid)]) / 2;
}

function setupWhatIf(row) {
	const form = view.querySelector('.what-if');
	const [deposit, share, result] = form.elements;
	const { stake } = planFor(row);
	deposit.max = Math.max(100000, stake * 4);
	deposit.value = stake;
	share.value = config.drop_share * 100;
	form.oninput = () => {
		const amount = +deposit.value, fraction = share.value / 100;
		// Pass 50¢ for zero stake because a zero argument selects Auto.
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

function band({ v }, peerCaps = []) {
	const tick = (tag, n) => `<${tag} style="left:${Math.min(100, 100 * n / (v.high || 1))}%"></${tag}>`;
	return `<span class=band aria-hidden=true>${tick('i', v.low)}${tick('b', v.implied)}${
		markup(peerCaps, cap => tick('em', cap))}</span>`;
}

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

const sorters = {
	rank: r => r.rank, name: r => r.p.name, family: r => familyLabels[r.v.family],
	tvl: r => r.p.tvl_usd, growth: r => r.p.change_7d, age: r => r.v.age,
	value: r => r.v.implied, score: r => r.v.time_factor, apr: r => r.v.apr, net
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
	return `<div class=assumptions>${small(`<b>Assumptions</b> · Position ${deposit ? capital(deposit) : 'Auto' + auto} ·
		FARM cutoff ${config.target_cover}× all-in · Gas ${costs} · Time $${hour}/h`)}
		${disclosure('assumptions', 'Edit', select('deposit', 'Capital') +
			`<label>Time ($/hour)<input data-field=hour type=number min=0 step=any value=${hour}></label>`)}</div>`;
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
	const { q = '', scope, chain, verdict, sort, dir, family = '' } = state;
	const search = q.trim().toLowerCase();
	const scoped = rows.filter(row => {
		const { p, rank, watch } = row;
		const inScope = { all: true, watch, outside: !watch, below: row.below, top: rank <= 20 }[scope];
		if (!inScope || !details[p.slug].search.includes(search) || (chain && !p.chains.includes(chain))) return false;
		if (verdict === 'any') return true;
		const plan = planFor(row);
		return verdict === 'profitable' ? plan.verdict === 'farm' && net(row) > 0 : plan.verdict === verdict;
	});
	const filtered = scoped.filter(r => !family || r.v.family === family);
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
	const plot = plots.radar;
	const chips = markup([['', 'All families'], ...families], ([key, label]) => link(
		`${esc(label)} <b>${key ? count(scoped, r => r.v.family === key) : scoped.length}</b>`,
		{ family: key }, key === family
	));
	const dots = [...filtered].sort((a, b) => a.rank - b.rank).map(({ p }) => plot.dots[p.slug]);
	const headers = markup(data.columns, ([key, label, width, short = label]) => {
		const active = sort === key, down = dir === 'desc';
		const desc = active ? !down : !['rank', 'name', 'family'].includes(key);
		const arrow = active ? down ? ' ↓' : ' ↑' : '';
		return `<th title="${label}"${width ? ` style="width:${width}%"` : ''}${active ? ` aria-sort=${dir}ending` : ''}>${link(short + arrow + small(key === 'net' && 'if rewarded · risk'),
			{ sort: key, dir: desc ? 'desc' : 'asc' })}`;
	});
	const body = markup(filtered, r => {
		const { p, v } = r, plan = planFor(r);
		const { caution } = details[p.slug];
		return `<tr data-row>
			<td title="Refit ranks ${r.rlo}–${r.rhi}"><b>${r.rank}</b>${small(r.rlo !== r.rhi && `${r.rlo}–${r.rhi}`)}
			<td class=name title="${esc(p.name)} · ${esc(p.category)} · ${chainList(p)}"><b>${protocol(r)}</b>
				<small>${r.watch ? '<b title=Watchlist aria-label=Watchlist>★</b> ' : ''}${chainList(p, 1)}</small>
			<td>${esc(familyLabels[v.family])}<td>${usd(p.tvl_usd)}
			<td>${growth(p.change_7d)}<td>${tracked(v.age)}
			<td class=value title="50% band ${range(v.low, v.high)}"><span class=measure><i style="--fill:${100 * v.implied / values[0]}%"></i><b>${usd(v.implied)}</b></span>
			<td>${pct(v.time_factor)}<td>${pct(v.apr, 1)}
			<td title="${planCost(plan)}">${badge(plan.verdict)} ${signedUsd(net(r))}
				<small>${plan.research ? 'If run' : 'Cost'} ${usd(plan.all_in)} · ${model.mins(plan.minutes)}</small>
				<div class=risk>${caution ? `<b class=caution title="${esc(caution)}" aria-label=Caution>⚠</b> ` : ''}${esc(plan.risk)}</div>`;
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
	return `<div class=cover><section>
		${title(rows.length + ' pre-token protocols, by implied value', evidence.equation)}
		${scope === 'all' && verdict === 'any' && !family && !chain && !search ?
			`<p><b>${protocol(first, '#1 ' + esc(first.p.name))}</b> · ${evidence.worked}</p>` : ''}
		</section><section class=kpis>
		<div>Watchlist covered<strong>${covered}/${watch}</strong><small>${outside} ranked beyond the watchlist · ${evidence.below} below ${usd(snapshot.floor_usd)}</small></div>
		<div>Plan verdict<strong>${kpiFarms.length} FARM</strong>${small(typicalFarm)}</div>
		<div>Board parity<strong>${parity}</strong><small>${checkCount} checks passed</small></div>
		</section></div>
		<div class=proof>${status(passed === checks.length)} · full board = board.json · ${parity} rows matched · ${link(checkCount + ' checks', { tab: 'model', section: 'checks' })}
		<span class=wide> · digest <code>${digest}</code> · ${status(liveOK)} ${liveProof}</span>${parityDetail}</div>
		<div class=fields><label>Search<input data-field=q type=search value="${esc(q)}"></label>
			${select('scope', 'Scope')}${select('verdict', 'Plan')}
			${select('family', 'Family')}
			${disclosure('filters', 'More filters', select('chain', 'Filter &amp; plan chain') + select('budget', 'Basket cap') +
				select('sort', 'Sort by') + select('dir', 'Order'))}</div>
		${assumptions(filtered.map(r => planFor(r)))}
		<div class=board-links><b>${filtered.length} of ${rows.length} shown</b>
		<details class=context><summary>Coverage &amp; best farms</summary>
			${evidence.accountingBar}
			<div class=audits>${link('Model fit &amp; holdout checks', { tab: 'model' })}
			${link('Top ' + audit.length + ' rank audit', { tab: 'audit' })}</div>
			<div class=chips>${chips}</div>
			<section class=farms><h2>Best farms now${small('Net if rewarded · APR · capital · time')}</h2>${best || 'No matches'}</section>
		</details>
		${csvLink(filtered)}<details><summary>Model &amp; sensitivity</summary><p>${esc(report.boardAssumptions)}</details></div>
		<div class=board-grid>
		<details class=highlights${wideBoard?.matches || highlightsOpen ? ' open' : ''}><summary>Top farm, basket &amp; chart</summary>
			${plan ? `<section class="panel featured"><h2>Top farm · ${protocol(featured)}</h2>
				<div class=callout>${planResult(plan)}<small>${capital(plan.stake)} capital · ${esc(plan.chain)}<br>
				${dollars(plan.cost)} fees · ${planCost(plan)}</small></div>
				${planSteps(plan, false, 4)}${plan.steps.length > 4 ? protocol(featured, `+${plan.steps.length - 4} more steps`, 'steps') : ''}</section>` : ''}
			<div class=basket><h2>FARM basket</h2>${basketNames.join(' + ') || 'No FARM fits.'}
				${basket.length ? `<br><b>${capital(sum(r => planFor(r).stake))}</b> capital · ${model.mins(sum(r => planFor(r).minutes))} hands-on · <b>${dollars(sum(net))} net if rewarded</b>` : ''}
				${small('Excludes cautioned rows.')}</div>
			<figure class="panel radar"><h2>Launch radar</h2>${chart({ frame: plot.frame, dots }, radarLabels(dots))}${plot.legend}</figure>
		</details>
		<div class=scroll><table class=board><thead><tr>${headers}</thead>
			<tbody>${body || `<tr><td colspan=${data.columns.length}>No matches.`}</tbody></table></div></div>`;
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r);
	const { drivers, peerCaps, peerRows, curve, caution, header, dropFormula } = details[p.slug];
	const factors = [
		['Snapshot TVL', p.tvl_usd], ['7d drift', v.drift], ['Peer multiple', v.fam_multiple],
		['Size curve', v.size_mult], ['Token-record score', v.time_factor], ['Haircut', v.haircut]
	];
	let running = 1;
	const waterfall = factors.map(([label, factor], i) => [label, i ? '×' + three(factor) : usd(factor), usd(running *= factor)]);
	const equation = waterfall.map(([label, value]) => `<div>${small(label)}<b>${value.replace(/^×/, '')}</b></div>`).join('×');
	const launchValue = waterfall[3][2], weighted = waterfall[4][2];
	waterfall[3][2] += small('Value if launched');
	waterfall.push(['Implied value', 'Round ≥ $1', capital(v.implied)]);
	const other = bySlug.get(state.compare);
	const compare = other && other !== r ? table(['', esc(p.name), esc(other.p.name)], [
		['Rank', rank, other.rank], ['Value', usd(v.implied), usd(other.v.implied)],
		['Score', pct(v.time_factor), pct(other.v.time_factor)], ['Net if rewarded', dollars(net(r)), dollars(net(other))]
	]) : '';
	const farm = farmFigures(r, plan);
	const eligible = plan.tranches.reduce((sum, [amount, day]) => sum + amount * (plan.days - day), 0);
	const flow = [
		[`${launchValue} launch cap × ${pct(v.time_factor, 1)} score`, `${weighted} score-weighted`],
		[`Implied value · ${range(v.low, v.high)} (50% band)`, usd(v.implied)],
		[`${pct(config.drop_share)} depositor share · ${capital(plan.stake)} capital${small(farm.band)}`, `${farm.drop} drop if rewarded`],
		[`${plan.research ? 'If executed' : 'All-in'} · ${usd(plan.cost)} fees + ${model.mins(plan.minutes)} time`, farm.cost],
		[`Net if rewarded · ${pct(plan.net_apr, 1)} APR`, `${badge(plan.verdict)} ${farm.net}`],
		['Break-even deposit', farm.threshold]
	];
	const scenarios = [plan, ...[10000, 25000, 100000].filter(d => d !== plan.stake).slice(0, 2)
		.map(d => planFor(r, d))];
	const stress = [1, .5].flatMap(share => [1, 2].map(cost => [share, cost]));
	return `<div class=toolbar>${link('← Back to board', { selected: '', compare: '', section: '' })}
		${select('compare', 'Compare with', evidence.compare.filter(([slug]) => slug !== p.slug))}</div>
		${header}
		<div class=eq>${equation}<div class=wide><small>Implied value</small><b>${capital(v.implied)}</b></div></div>${compare}
		<div class=detail><section class=panel><h2>How the value is built</h2>
			${plots.curveFrames[v.family]}${curve}
			<div class=build>${table('Factor|Input|Running value', waterfall, 'waterfall')}${report.whatIf}</div>
			<p>50% band · peer ticks clip at upper bound${band(r, peerCaps)}
			<h3>Token-record score drivers</h3><small>Log-odds · intercept ${three(fit.odds.w[0])} · ${drivers.map(esc).join(' · ')}</small>
				${small(v.age == null && `Imputed age ${v.age_used} days`)}
			<h3>Net if rewarded under stress</h3>
			${table(['Capital', ...stress.map(([share, cost]) => `${pct(share * config.drop_share)} · ${cost}× cost`)],
				scenarios.map(({ stake, drop, all_in }, i) => [capital(stake) + (i ? '' : ' (plan)'),
					...stress.map(([share, cost]) => signedUsd(drop * share - all_in * cost))]), 'stress')}
			<h3>Plan assumptions</h3><p>Gas ${dollars(plan.gas)}/tx · Time $${plan.hour}/h · Round-trip fees ${dollars(plan.round_trip)}</p>
			<p>${plan.days} days · ${usd(plan.carry)} carry outside net. For ${config.target_cover}× cover, ${pct(plan.need_share, 1)} share
			${plan.pay_cap ? `or ${capital(plan.pay_cap)} capital` : ''}.</section>
		<section class="panel decision"><div class=narrow>${planResult(plan)}
			<small>${esc(plan.chain)} · ${planCost(plan)}</small></div>
			<div class="callout farm-risk"><b>Farm risk · ${esc(plan.risk)}</b> · ${signedUsd(-plan.stress_usd, dollars)} modeled stress loss ${badge(plan.mechanism)}
			${small(`${esc(plan.stress)} · Net with no reward ${dollars(-plan.all_in)}`)}${small(caution && esc(caution))}</div>
			<div class=split><h2>From value to farm decision</h2>${badge(plan.chain)}</div>
			<ol class=flow>${markup(flow, ([label, value]) => `<li><span>${label}</span><b>${value}</b></li>`)}</ol>
			<details><summary>More protocol metrics</summary>
			<p>TVL 7d change ${growth(p.change_7d)} · Time tracked ${tracked(v.age)} · Launch drop APR ${pct(v.apr, 1)}</p>
			<p>${dropFormula.replace('{days}', eligible)} = ${farm.drop}</p><p>Pays <b>×${fixed(plan.drop / plan.all_in)}</b> of costs · ${planCost(plan)}</p></details>
			${small(`Score-weighted drop ${usd(plan.drop * v.time_factor)}.`)}
			<h3>Nearest trading peers</h3><small>Family, then nearest TVL</small>
			${reportTable(['Peer|TVL|Market cap|Cap/TVL', peerRows])}
			<div class=farm-steps id=steps><h3>Farm steps · cost and time</h3>${planSteps(plan, caution)}</div>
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
	const [terms, rules, fit, weights] = report.panels.map(([heading, notes, rows]) =>
		panel(heading, '<p>' + notes.map(esc).join('<p>') + (rows ? reportTable(rows) : '')));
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
	return title('Model &amp; checks', esc(`${report.cohorts} · ${evidence.valueEvidence}`)) +
		`<div class=panel>${evidence.equation}${small(esc(report.scoreNote))}
			<p class=proof>${status(liveOK)} · ${liveProof}${small(esc(report.liveNote))}</div>` +
		`<div class="evidence model-grid"><div>${terms}
			${panel('Token-record score · ' + (scoreWins >= 2 ? 'KEPT' : 'SHIPPED · MISSED AUDIT'),
			'<p>' + esc(report.oddsTest) + reportTable(['Split|AUC / flat|Brier / flat', odds]))}</div>
			<div>${panel('Predicted vs actual market cap', '<p>LOO · parity line' + chart(plots.calibration))}
			${panel('Cap miss and band coverage', capTests + '<p>' + esc(report.coverageNote))}
			${rules}</div></div><div class=evidence>${fit}${browser}</div>${weights}`;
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
