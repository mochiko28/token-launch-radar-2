'use strict';

const { radarData: data, RadarModel: model } = globalThis, view = document.querySelector('#view');
const esc = value => String(value ?? '—').replace(/[&<>"']/g, char =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fixed = (n, digits = 2) => n?.toFixed(digits) ?? '—',
	pct = (n, digits = 0) => n == null ? '—' : (100 * n).toFixed(digits) + '%',
	usd = value => Number.isFinite(value) ? (value < 0 ? '−' : '') + model.usd(Math.abs(value)) : '—',
	capital = n => '$' + n.toLocaleString('en-US');
model.use(data.tables);
const { snapshot, board: { rows: shipped }, evidence, defaults, filters } = data,
	radar = model.build(snapshot);
const { fit, rows, live, families, audit, model: config } = radar,
	{ report, heldOut, plots, details, bands } = evidence;
const bySlug = new Map(rows.map(r => [r.p.slug, r])),
	familyLabels = Object.fromEntries(families), watch = snapshot.watchlist.length;
const board = model.boardRows(radar), digest = model.digest(board);
const shippedSlugs = new Set(shipped.map(row => row.slug));
const covered = count(snapshot.watchlist, slug => shippedSlugs.has(slug));
const exactRows = count(board, (row, i) => JSON.stringify(row) === JSON.stringify(shipped[i]));
const parity = `${exactRows}/${shipped.length}`;
const boardProof = `full board = board.json ${parity}`;
const { segments, aside } = RadarAccounting.account(snapshot, radar),
	[[, watchRanked], [, outside], [, fitted], [, otherTrading], [, noCap]] = segments, total = snapshot.protocols.length,
	accounted = segments.reduce((sum, [, n]) => sum + n, 0), ranked = watchRanked + outside;
const accountingOK = accounted === total && new Set(snapshot.protocols.map(p => p.slug)).size === total &&
	ranked === shipped.length && watchRanked === covered &&
	fitted === live.reduce((n, t) => n + t.members, 0);
const values = shipped.map(r => r.implied_value_usd);
function count(items, match) { return items.filter(match).length; }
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
	const miss = column => {
		const errors = caps.map(t => Math.abs(t[column])).sort((a, b) => a - b);
		const mid = errors.length / 2;
		return Math.exp((errors[Math.floor(mid)] + errors[Math.ceil(mid) - 1]) / 2);
	};
	const counts = bands.map((_, j) => count(caps, ([error, , bounds]) => inside(error, ...bounds[j])));
	const stats = [auc, brier('s'), brier('rate'), miss(0), miss(1), ...counts, tests.length, caps.length];
	const matches = count(stats, (value, j) => Math.abs(value - expected[j]) < 1e-12);
	return { stats, matches, n: caps.length };
});
const matches = diagnostics.reduce((n, r) => n + r.matches, 0),
	metricCount = diagnostics.reduce((n, r) => n + r.stats.length, 0), liveOK = matches === metricCount;
const liveResult = `${liveOK ? 'match' : 'mismatch'} (${matches}/${metricCount})`;
const liveProof = 'recomputed in this page = build: ' + liveResult;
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
	['Exact recomputation', exactRows === shipped.length && board.length === shipped.length && data.version === config.version]
];
const passed = count(checks, ([, ok]) => ok), allPassed = passed === checks.length;
const small = text => text ? `<small>${text}</small>` : '',
	markup = (items, draw) => items.map(draw).join(''),
	swatch = color => `<i style="color:${color}"></i>`;
const status = ok => ok ? badge('PASS', 'farm') : badge('FAIL', 'skip');
const signedUsd = (n, format = usd) => `<b class="${n > 0 ? 'gain' : n < 0 ? 'loss' : ''}">${format(n)}</b>`;
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format;
const three = n => fixed(n, 3), missFactor = n => three(n) + '×',
	coverage = (inside, n) => pct(inside / n, 1);

const accountingBar = `<div class=account aria-label="Snapshot accounting">
	<b class=${accountingOK ? 'gain' : 'loss'}>${accountingOK ? '✓' : '✗'} ${accounted}/${total} counted</b> · ${ranked} pre-token ranked · ${fitted + otherTrading} trading kept separate · ${noCap + aside.length} excluded
	<div class=stack>${markup(segments, ([, n], i) => `<i style="background:${data.accountColors[i]};flex:${n}"></i>`)}</div>
	<div class=legend>${markup(segments, ([label, n], i) => `<span>${swatch(data.accountColors[i])}${esc(label)} <b>${n}</b></span>`)}</div></div>`;

let state, settings;
const cache = new Map();
const url = changes => '#' + (new URLSearchParams(Object.entries({ ...state, ...changes })
	.filter(([k, v]) => v && v !== defaults[k])).toString() || 'tab=board');
const select = (key, label, options = filters[key]) => `<label>${label}<select data-field=${key}>${markup(options, ([value, text]) =>
	`<option value="${esc(value)}"${value === (state[key] || '') ? ' selected' : ''}>${esc(text)}`)}</select></label>`;
const segmentsFor = (key, label) => `<div class=seg><b>${label}</b><div role=group aria-label=${label}>${
	markup(filters[key], ([value, text]) => `<button name=${key} value=${value} aria-pressed=${value === state[key]}>${esc(text)}</button>`)}</div></div>`;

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
		// Pass 50¢ for zero stake because a zero argument selects Auto.
		const { drop, band, cost, net, threshold } = farmFigures(row, planFor(row, amount || .5, fraction), fraction);
		deposit.previousElementSibling.textContent = capital(amount);
		share.previousElementSibling.textContent = share.value + '%';
		result.innerHTML = `<b>${drop}</b> drop if rewarded${small(band)}
		${small(`${cost} all-in · ${net} net if rewarded`)}${small(`Break-even · <b>${threshold}</b>`)}`;
	};
	form.oninput();
}

function breakEven(row, plan, share = config.drop_share) {
	const more = planFor(row, plan.stake + 1000, share);
	const gain = (more.net - plan.net) / 1000;
	return gain > 0 ? Math.max(5, 5 * Math.ceil((plan.stake - plan.net / gain) / 5)) : null;
}

function farmFigures(row, plan, share) {
	const threshold = breakEven(row, plan, share);
	const { drop, all_in, net } = plan;
	return { drop: usd(drop), band: range(drop * fit.band_low, drop * fit.band_high) + ' (50% drop band)', cost: usd(all_in),
		net: signedUsd(cents(net), dollars), threshold: threshold ? capital(threshold) : 'No deposit pays' };
}

const badge = (text, tone = text.toLowerCase()) => `<span class="badge ${esc(tone)}">${esc(text)}</span>`;
const growth = n => pct(n == null ? n : n / 100, 1);
const tracked = days => days == null ? '—' : days >= 365 ? `${+(days / 365).toFixed(1)}y` :
	days >= 30 ? `${Math.round(days / 30)}m` : `${days}d`;
const chainList = ({ chains }, limit = chains.length) => esc(chains.slice(0, limit).join(', ') || 'Chain unreported') +
	(chains.length > limit ? ` +${chains.length - limit}` : '');
const range = (lo, hi, format = usd) => `${format(lo)} – ${format(hi)}`;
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
const protocol = (r, text = esc(r.p.name)) => link(text, { tab: 'board', selected: r.p.slug, compare: '' });
function valuation([equation, slope, factors]) {
	return `${esc(equation)}<sup>${esc(slope)}</sup>${esc(factors)}
		<span class=wide><br>C = TVL × 7-day growth factor. Days tracked without a token feed the token-record score.</span>`;
}

function planSteps(plan, caution, featured = false) {
	const decision = report.farmDecision[caution ? 'caution' : plan.verdict].replace('{chain}', plan.chain);
	return `<ol class=steps>${markup(plan.steps, ({ when, usd: cost, min, act }, i) => {
		if (featured) {
			act = act.replace(/^Kill test.*?perpetual\. Quote (.*?) \(the estimated round trip\).*$/,
				'Check region/KYC, USDC perp margin, maker/taker fees and volume/open interest points. Quote $1 (est. round trip). Stop on failure ($0 spent)')
				.replace(/^At launch claim (.*?) if launched.*? opens above/, 'Claim $1. Sell if opening cap exceeds');
		}
		const action = i ? esc(act.replace(/; ([a-z])/g, (_, c) => '. ' + c.toUpperCase())) + '.' : esc(decision);
		const price = dollars(cost), time = model.mins(min);
		return `<li><div${featured ? '' : ' class=split'}><b>${esc(when)}</b>${featured ?
			`<span>${action}</span><span>${price}</span><span>${time}</span></div>` :
			`<b>${price} · ${time}</b></div><p>${action}</p>`}</li>`;
	})}</ol>`;
}

const planNet = plan => signedUsd(cents(plan.net), dollars);
const planResult = plan => `${badge(plan.verdict)} ${planNet(plan)} net if rewarded`;
const planCost = plan => `${dollars(plan.all_in)} all-in · ${model.mins(plan.minutes)}`;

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
	const get = Object.hasOwn(sorters, sort) ? sorters[sort] : sorters.rank;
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
	const median = key => {
		const values = kpiFarms.map(plan => plan[key]).sort((a, b) => a - b), mid = (values.length - 1) / 2;
		return (values[Math.floor(mid)] + values[Math.ceil(mid)]) / 2;
	};
	const typicalFarm = kpiFarms.length ? `Median ${usd(median('stake'))} capital · ${fixed(median('minutes') / 60, 1)} h` : '';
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
			key ? count(scoped, r => r.v.family === key) : scoped.length}</b>`,
		{ family: key }, key === family
	));
	const dots = [...filtered].sort((a, b) => a.rank - b.rank).map(({ p }) => plot.dots[p.slug]);
	const shown = `${filtered.length} of ${rows.length} shown`;
	const headers = markup(data.columns, ([key, label]) => {
		const active = sort === key, down = dir === 'desc';
		const desc = active ? !down : !['rank', 'name', 'family'].includes(key);
		return `<th${active ? ` aria-sort=${dir}ending` : ''}>${link(label + (active ? down ? ' ↓' : ' ↑' : ''),
			{ sort: key, dir: desc ? 'desc' : 'asc' })}${key === 'name' ? ' · ' + shown : ''}`;
	});
	const body = markup(filtered, r => {
		const { p, v } = r, plan = planFor(r), threshold = breakEven(r, plan);
		const eligible = plan.tranches.reduce((sum, [amount, day]) => sum + amount * (plan.days - day), 0);
		const drop = usd(plan.drop), formula = details[p.slug].dropFormula.replace('{days}', eligible);
		const reason = plan.verdict === 'skip' ? (plan.cost > plan.drop ? 'fees exceed drop' : 'time erases margin') : '';
		return `<tr data-row>
			<td><b>${r.rank}</b>${small(`${r.rlo}–${r.rhi}`)}
			<td class=name><b>${protocol(r)}</b> ${r.watch ? badge('watch') : ''}<small>${esc(p.category)} · ${chainList(p, p.category?.length > 14 ? 1 : 2)}</small>
			<td>${esc(familyLabels[v.family])}<td>${usd(p.tvl_usd)}
			<td>${growth(p.change_7d)}<td>${tracked(v.age)}
			<td class=value><b>${usd(v.implied)}</b>${band(r)}${small(range(v.low, v.high))}
			<td>${pct(v.time_factor)}<td>${pct(v.apr, 1)}
			<td class=plan title="${formula} = ${drop}">${planNet(plan)} ${badge(plan.verdict)} ${reason}
			<small class=wide>Pays <b>×${fixed(plan.drop / plan.all_in)}</b> of costs · ${threshold ? `break-even <b>${capital(threshold)}</b>` : 'no deposit pays'}</small>
			<small>${planCost(plan)}</small>
			<small class=wide>${badge(plan.mechanism)} ${esc(plan.risk)} · ${signedUsd(-plan.stress_usd)} stress</small>`;
	});
	const { stats: [auc, , , miss, , inBand, , records], n: caps } = diagnostics[0];
	const best = markup(farms.slice(0, 5), r => {
		const { net_apr, stake, minutes } = planFor(r);
		return protocol(r, `<b>${esc(r.p.name)}</b><small>${dollars(net(r))} · ${pct(net_apr, 1)} · ${capital(stake)} · ${model.mins(minutes)}</small>`);
	});
	const proof = `${status(allPassed)} · ${boardProof} · digest <code>${digest}</code> ·
		${link(passed + '/' + checks.length + ' checks', { tab: 'model', section: 'checks' })}`;
	const basketNames = basket.map(r => protocol(r, `${esc(r.p.name)} · ${capital(planFor(r).stake)}`));
	const featured = farms[0], plan = featured && planFor(featured), threshold = plan && breakEven(featured, plan);
	return `<section class=lead><div class=overview>
		${title(rows.length + ' pre-token protocols, by implied value', valuation(evidence.equation))}<div class=kpis>
		<div>Watchlist covered<strong>${covered}/${watch}</strong><small>${outside} beyond watchlist · ${evidence.below} below ${usd(snapshot.floor_usd)}</small></div>
		<div>Plan verdict<strong>${kpiFarms.length} FARM</strong>${small(typicalFarm)}</div>
		<div>Board parity<strong>${parity}</strong><small>${passed}/${checks.length} checks passed</small></div>
		</div></div>
		<div class=proof>${proof}<span class=wide> · ${liveProof}</span></div>${accountingBar}
		<div class="wide split audits">${link(`Held out one at a time · ${three(auc)} AUC on ${records} records · ${fixed(miss)}× median cap miss · ${caps - inBand} of ${caps} caps outside the 50% band`, { tab: 'model' })}
		${link('Top ' + audit.length + ' rank audit', { tab: 'audit' })}</div>
		<section class=farms><h2>Best farms now${small('Net if rewarded · APR · capital · time')}</h2>${best || 'No matches'}</section>
		${plan ? `<section class="panel featured"><h2>Top farm · ${protocol(featured)}</h2>
			${planSteps(plan, '', true)}
			<p>${planCost(plan)} · ${planNet(plan)} net if rewarded · ${threshold ? `break-even ${capital(threshold)}` : 'no deposit pays'}</p></section>` : ''}
		<div class=tools>
		<div class="panel filters">${segmentsFor('scope', 'Scope')}${segmentsFor('verdict', 'Plan')}
			<div class=fields><label>Search<input data-field=q type=search value="${esc(q)}"></label>
				${select('deposit', 'Capital')}<label>Time ($/hour)<input data-field=hour type=number min=0 step=any value=${settings.hour}></label>
				${select('chain', 'Filter &amp; plan chain')}${select('budget', 'Basket cap')}
				<div class=narrow>${select('family', 'Family', [['', 'All families'], ...families])}</div></div>
			<div class=basket><b>FARM basket</b> · ${basketNames.join(' + ') || 'No FARM fits.'}
				${basket.length ? `<br><b>${capital(sum(r => planFor(r).stake))}</b> capital · ${model.mins(sum(r => planFor(r).minutes))} hands-on · <b>${dollars(sum(net))} net if rewarded</b>` : ''}
				${small('Excludes cautioned rows.')}</div>
			<div class=chips>${chips}</div><div class=split><b class=narrow>${shown}</b>${csvLink(filtered)}
			${drawer(report.boardAssumptions + ' ' + evidence.stress)}</div></div>
		<figure class="panel radar"><h2>Launch radar</h2>${chart({ frame: plot.frame, dots }, radarLabels(dots))}
			${plot.legend}
		</figure></div></section>
		<div class=scroll><table class=board><thead><tr>${headers}</thead>
			<tbody>${body || '<tr><td colspan=10>No matches.'}</tbody></table></div>`;
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r), name = esc(p.name);
	const { drivers, peerCaps, curve, caution, header, trace } = details[p.slug];
	const other = bySlug.get(state.compare);
	const compare = other && other !== r ? table(['', name, esc(other.p.name)], [
		['Rank', rank, other.rank], ['Value', usd(v.implied), usd(other.v.implied)],
		['Score', pct(v.time_factor), pct(other.v.time_factor)], ['Net if rewarded', dollars(net(r)), dollars(net(other))]
	]) : '';
	const farm = farmFigures(r, plan);
	const target = config.target_cover, share = pct(config.drop_share), stake = capital(plan.stake);
	const size = settings.deposit ? 'Selected capital' : plan.verdict === 'farm' ? 'Suggested deposit' : 'Modeled capital';
	const sizing = settings.deposit ? `at ${share} depositor share` : plan.drop / plan.all_in >= target
		? `first to cover costs ${target}× at ${share} share` : `Auto cap · below ${target}× cost at ${share} share`;
	const flow = [
		[`${usd(v.fitted)} launch cap × ${pct(v.time_factor, 1)} score`, `${usd(v.raw_fitted * v.time_factor)} score-weighted`],
		[`Implied value · ${range(v.low, v.high)} (50% band)`, usd(v.implied)],
		[`${pct(config.drop_share)} depositor share · ${capital(plan.stake)} capital${small(farm.band)}`, `${farm.drop} drop if rewarded`],
		[`All-in · ${usd(plan.cost)} fees + ${model.mins(plan.minutes)} time`, farm.cost],
		[`Net if rewarded · ${pct(plan.net_apr, 1)} APR`, `${badge(plan.verdict)} ${farm.net}`],
		['Break-even deposit', farm.threshold],
		[`${badge(plan.mechanism)} ${esc(plan.risk)}`, `${signedUsd(-plan.stress_usd)} stress loss`]
	];
	const scenarios = [plan, ...[10000, 25000, 100000].filter(d => d !== plan.stake).slice(0, 2)
		.map(d => planFor(r, d))];
	const stress = [1, .5].flatMap(share => [1, 2].map(cost => [share, cost]));
	return `<div class=toolbar>${link('← Back to board', { selected: '', compare: '' })}
		${select('compare', 'Compare with', evidence.compare.filter(([slug]) => slug !== p.slug))}</div>
		${header}${trace}${compare}
		<div class=detail><section class=panel><h2>Trading calibration</h2>
			${plots.curveFrames[v.family]}${curve}
			${report.whatIf}
			<p>50% band · blue peer ticks clip at upper bound${band(r, peerCaps)}
			<h3>Token-record score drivers</h3><small>Log-odds · intercept ${three(fit.odds.w[0])} · ${drivers.map(esc).join(' · ')}</small>
				${small(v.age == null && `Imputed age ${v.age_used} days`)}
			<div class=callout><h3>What could go wrong</h3><ul class=risks>${markup([
				[esc(plan.risk), -plan.stress_usd, esc(plan.stress)],
				['No reward', -plan.drop, `Net falls to ${usd(-plan.all_in)}`],
				['Costs double', -plan.all_in], ['Depositor share halves', -plan.drop / 2]
			], ([label, loss, note]) => `<li>${label} ${signedUsd(loss)}${small(note)}`)}</ul></div>
			<h3>Net if rewarded under stress</h3>
			${table(['Capital', ...stress.map(([share, cost]) => `${pct(share * config.drop_share)} · ${cost}× cost`)],
				scenarios.map(({ stake, drop, all_in }, i) => [capital(stake) + (i ? '' : ' (plan)'),
					...stress.map(([share, cost]) => signedUsd(drop * share - all_in * cost))]))}
			<h3>Plan assumptions</h3><dl class=inputs>${markup([
				['Gas per tx', usd(plan.gas)], ['Hour value', usd(plan.hour)],
				['Eligible deposits', capital(plan.eligible)], ['Round-trip fees', usd(plan.round_trip)]
			], ([label, value]) => `<div><dt>${label}<dd>${value}</div>`)}</dl>
			<p>${plan.days} days · ${usd(plan.carry)} carry outside net. For ${config.target_cover}× cover, ${pct(plan.need_share, 1)} share
			${plan.pay_cap ? `or ${capital(plan.pay_cap)} capital` : ''}.
			${drawer(report.farmNote)}</section>
		<section class="panel decision"><div class=narrow>${planResult(plan)}
			<small>${esc(plan.chain)} · ${planCost(plan)} · ${esc(plan.risk)}</small>${small(esc(caution))}</div>
			<div class=split><h2>From value to farm decision</h2>${badge(plan.chain)}</div>
			<small class=sizing><b>${size} ${stake}</b> · ${sizing} · Break-even ${farm.threshold}</small>
			<ol class=flow>${markup(flow, ([label, value], i) => `<li style="--step:${i}"><span>${label}</span><b>${value}</b></li>`)}</ol>
			${small(`Score-weighted drop ${usd(plan.drop * v.time_factor)}.`)}
			${small(esc(caution))}
			<div class=farm-steps><h3>Farm steps · cost and time</h3>${planSteps(plan, caution)}</div>
		</section></div>`;
}

function table(headers, rows) {
	if (typeof headers === 'string') headers = headers.split('|');
	return `<div class=scroll><table><thead><tr><th>${headers.join('<th>')}</thead>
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
	const browser = panel('In-browser self-checks · ' + passed + '/' + checks.length,
		'<ol class=checks>' + markup(checks, ([label, ok, info]) =>
			`<li>${status(ok)} ${label}<code>${esc(info || '')}</code>`) + '</ol>', 'id=checks');
	return title('Model &amp; checks', esc(`${report.cohorts} · ${evidence.valueEvidence}`)) +
		`<div class=panel>${valuation(evidence.equation)}${small(esc(report.scoreNote))}
			<p class=proof>${status(liveOK)} · ${liveProof}${small(esc(report.liveNote))}</p>
			<a href="0-fit-constants.md">Fitted model constants ↗</a></div>` +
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
	const hour = state.hour?.trim() ? +state.hour : null;
	settings = { hour: Number.isFinite(hour) && hour >= 0 ? hour : config.hour_usd, deposit: +state.deposit };
	cache.clear();
	document.querySelector('#tabs').innerHTML = markup(Object.entries(tabs), ([key, [label, count]]) => link(
		`${esc(label)} ${count}`, { tab: key, selected: '', compare: '', section: '' }, state.tab === key));
	const selected = bySlug.get(state.selected);
	if (state.tab === 'board' && selected) {
		view.innerHTML = detail(selected);
		setupWhatIf(selected);
	} else view.innerHTML = tabs[state.tab][2]();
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
	const group = document.activeElement.closest('.seg button')?.name;
	render();
	if (group) view.querySelector(`[name=${group}][aria-pressed=true]`)?.focus({ preventScroll: true });
	if (!state.section && (tab !== state.tab || selected !== state.selected)) scrollTo(0, 0);
});
render();
