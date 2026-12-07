'use strict';

const { radarData: data, RadarModel: model, RadarPage } = globalThis, view = document.querySelector('#view');
const { cents, dollars, median, mins, usd } = model;
const { esc, fixed, pct, capital, small, markup, populate, badge, radarLabels, sortRows, boardHeaders, csvCell } = RadarPage;
model.use(data.tables);
const { snapshot, board: { rows: shipped }, evidence, defaults, filters } = data,
	radar = model.build(snapshot);
const ledger = RadarValue.coverageLedger(snapshot, radar);
const { fit, rows, priced, families, model: config, valueCheck } = radar,
	{ report, heldOut, plots, details, bands } = evidence;
const table = RadarPage.table.bind(null, evidence.tableLayout);
const reportTable = RadarPage.reportTable.bind(null, evidence.tableLayout);
const bySlug = new Map(rows.map(r => [r.p.slug, r])),
	familyLabels = Object.fromEntries(families), watch = snapshot.watchlist.length;
const board = model.boardRows(radar), digest = model.digest(board);
const checklist = RadarValue.watchlistChecklist(snapshot, shipped);
const covered = count(checklist, r => r.rank != null);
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
const { total, ranked, watchRanked, tokens, products, noTvl } = ledger;
const accountingOK = total === ranked + tokens + products + noTvl &&
	ranked === shipped.length && watchRanked === covered &&
	evidence.fitted === priced.reduce((n, t) => n + t.members, 0);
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
	metricCount = diagnostics.reduce((n, r) => n + r.stats.length, 0), holdoutOK = matches === metricCount;
const holdoutParity = `Holdout metric matches: ${matches}/${metricCount}`;
const scoreWins = count(diagnostics, ({ stats: [auc, brier, flat] }) => auc > .5 && brier < flat);
const checks = [
	[holdoutOK],
	[accountingOK && inside(board.length, 100, 4000), ranked + '/' + shipped.length],
	[digest === data.digest && digest === model.digest(shipped), digest],
	[covered === watch, covered + '/' + watch],
	[shipped.every((row, i) => row.rank === i + 1)],
	[values.every(v => Number.isInteger(v) && v > 0)],
	[values.every((v, i) => !i || v <= values[i - 1])],
	[new Set(shipped.map(r => r.slug)).size === shipped.length && shipped.every(r => bySlug.has(r.slug))],
	[rows.every(({ p }) => !RadarValue.hasToken(p))],
	[shipped.every(({ farm_steps: steps }) =>
		inside(steps.length, 3, 12) && steps.every(s => inside(s.trim().length, 20, 600)))],
	[!mismatches.length && data.version === config.version]
];
const passed = count(checks, ([ok]) => ok), checkCount = `${passed}/${checks.length}`;
const checkLine = populate(evidence.checkLine, { ...valueCheck, miss: fixed(valueCheck.miss, 1),
	inside: pct(valueCheck.inside, 1), rho: fixed(valueCheck.rho) });
const walk = valueCheck.walkForward;
const metrics = ({ miss, inside, rho }) => `${fixed(miss)}×/${pct(inside, 1)}/${fixed(rho)}`;
const walkLine = populate(evidence.walkLine, { n: walk.n, model: metrics(walk),
	flat: metrics(walk.baseline), holdout: metrics(valueCheck.baseline) });
const { launch } = radar;
const launchLabel = launch.fitted ? 'fitted' : 'scenario';
const splits = Object.values(launch.check);
const launchLine = populate(evidence.launchLine, {
 title: esc(splits.map(s => s?.fifths.map(b => b && `${pct(b.predicted, 1)}/${pct(b.observed, 1)} n=${b.n}`).join(', ') || '—').join(' · ')),
 results: splits.map(s => s ? `n=${s.n} ${fixed(s.brier, 3)}/${fixed(s.baseline, 3)} Brier · ${fixed(s.auc, 3)} AUC` : 'n=0').join(' · Walk-forward '),
 note: launch.fitted ? '' : evidence.launchUnavailable
});
const status = ok => ok ? badge('PASS', 'farm') : badge('FAIL', 'skip');
const signedUsd = n => `<b class="${n > 0 ? 'gain' : n < 0 ? 'loss' : ''}">${dollars(n)}</b>`;
let state, settings, highlightsOpen;
const disclosures = new Set();
const wideBoard = window.matchMedia?.('(min-width: 1360px)');
const cache = new Map();
const url = changes => '#' + (new URLSearchParams(Object.entries({ ...state, ...changes })
	.filter(([k, v]) => v && v !== defaults[k])).toString() || 'tab=board');
const select = (key, label = data.filterLabels[key], options = filters[key]) =>
 RadarPage.selectField(evidence.fieldLayout, key, label, options, state[key]);

function planFor(row, deposit = settings.deposit, share = config.drop_share) {
	const { p, v } = row, { hour } = settings, { chain } = state;
	if (!deposit && hour === config.hour_usd && !chain && share === config.drop_share) return row.plan;
	const key = JSON.stringify([p.slug, deposit, hour, chain, share]);
	if (!cache.has(key)) cache.set(key, model.farmPlan(p, v, deposit, hour, chain, share));
	return cache.get(key);
}

const net = r => planFor(r).net;
const setupWhatIf = row => RadarPage.bindWhatIf(view, planFor(row).stake, config.drop_share,
 report.whatIfResult, (amount, fraction) => farmFigures(planFor(row, amount, fraction)));

function farmFigures(plan) {
	const { drop, all_in, net, net_if_rewarded, launch_odds } = plan;
	return { drop: dollars(drop), band: `${dollars(drop * fit.band_low)} – ${dollars(drop * fit.band_high)}${report.dropBand}`, cost: dollars(all_in),
		net: signedUsd(net), conditionalNet: signedUsd(net_if_rewarded), launchOdds: pct(launch_odds, 2),
		expectedReward: dollars(plan.expected_reward), breakEven: launch_odds ? dollars(all_in / launch_odds) : 'unreachable' };
}

function farmStressTable(row, plan) {
	const alternatives = [10000, 25000, 100000].filter(d => d !== plan.stake).slice(0, 2);
	const scenarios = [plan, ...alternatives.map(d => planFor(row, d))];
	const stress = [1, .5].flatMap(share => [1, 2].map(cost => [share, cost]));
	return table(['Capital', ...stress.map(([share, cost]) => `${pct(share * config.drop_share)} · ${cost}× cost`)],
		scenarios.map(({ stake, drop, all_in }, i) => [capital(stake) + (i ? '' : ' (plan)'),
			...stress.map(([share, cost]) => signedUsd(drop * share - all_in * cost))]), 'stress');
}

const chart = ({ frame, dots }, labels = '') => frame + markup(dots, p => p.mark) + labels + '</svg>';

const sorters = {
	rank: r => r.rank, name: r => r.p.name, family: r => familyLabels[r.v.family],
	tvl: r => r.p.tvl_usd, growth: r => r.p.change_7d, age: r => r.v.age,
	value: r => r.v.implied,
	score: r => r.v.score, apr: r => r.v.apr, net
};

const link = (text, changes, active = false) =>
	`<a href="${esc(url(changes))}"${active ? ' aria-current=true' : ''}>${text}</a>`;
const protocol = (r, text = esc(r.p.name), section = '') => link(text, { tab: 'board', selected: r.p.slug, compare: '', section });
function planSteps(plan, steps = plan.execution, limit) {
	const { stepLayout } = evidence, { research } = plan;
	const totals = steps !== plan.execution ? populate(stepLayout.research, {
		cost: dollars(research.cost), time: mins(research.min), all: dollars(research.all)
	}) : populate(stepLayout.totals, { deposit: capital(plan.eligible), cutoff: dollars(config.target_cover * plan.all_in) });
	const rows = markup(steps.slice(0, limit), step => {
		const { preview, usd, min } = step, condition = esc(step.condition);
		return populate(stepLayout.row, { ...step, fee: dollars(usd), time: mins(min),
			condition: limit && preview ? populate(stepLayout.folded, { preview, condition }) : condition });
	});
	return totals + populate(stepLayout.table, { rows });
}

const planCost = plan => `${plan.research ? 'If run' : 'All-in'} ${dollars(plan.all_in)} · ${mins(plan.minutes)}`;
const planHeader = plan => populate(evidence.stepLayout.header, { cost: planCost(plan), days: plan.days, net: signedUsd(plan.net) });

const disclosure = (key, label, controls) => populate(evidence.optionsLayout, {
	key, label, controls, open: disclosures.has(key) ? ' open' : ''
});

function csvLink(rows) {
	const records = rows.map(r => {
		const plan = planFor(r);
		return evidence.csv[r.p.slug].map(csvCell).concat(data.farmColumns.map(key =>
			data.csvMoney.includes(key) ? cents(plan[key]).toFixed(2) : csvCell(plan[key]))).join(',');
	});
	const csv = encodeURIComponent([data.csvHeader, ...records, ''].join('\r\n'));
	return populate(evidence.exportLink, { csv });
}

function boardView() {
	const { q = '', scope, chain, verdict, sort, dir, family } = state;
	const scoped = model.boardScope(rows, state, details, planFor);
	const filtered = scoped.filter(r => !family || r.v.family === family);
	const unfiltered = scope === 'all' && verdict === 'any' && !family && !chain && !q.trim();
	const summary = unfiltered ? '' : populate(evidence.summaryLayout, { summary: model.filterSummary(filtered, planFor) });
	const get = sorters[sort];
	sortRows(filtered, get, dir);
	const isFarm = r => planFor(r).verdict === 'farm';
	const farms = filtered.filter(isFarm)
		.sort((a, b) => net(b) - net(a) || a.rank - b.rank);
	const kpiFarms = rows.filter(r => (!chain || r.p.chains.includes(chain)) && isFarm(r)).map(r => planFor(r));
	const typicalFarm = kpiFarms.length && `Median ${capital(median(kpiFarms.map(p => p.stake)))} capital<br>${mins(median(kpiFarms.map(p => p.minutes)))} hands-on`;
	let remaining = +state.budget;
	const basket = farms.filter(r => {
		const { stake } = planFor(r);
		if (stake > remaining || net(r) <= 0) return false;
		remaining -= stake;
		return true;
	});
	const sum = get => basket.reduce((n, r) => n + get(r), 0);
	const plot = plots.radar;
	const dots = [...filtered].sort((a, b) => a.rank - b.rank).map(({ p }) => plot.dots[p.slug]);

	const body = markup(filtered, r => {
		const plan = planFor(r);
		return populate(details[r.p.slug].boardRow, {
			protocol: protocol(r), verdict: badge(plan.verdict), net: signedUsd(plan.net),
			risk: esc(plan.risk), trip: planCost(plan)
		});
	});
	const parityDetail = mismatches.length ? populate(evidence.mismatchLayout, {
		count: mismatches.length, items: markup(mismatches, row => `<li>${esc(row)}</li>`)
	}) : '';
	const first = rows[0];
	const basketNames = basket.map(r => protocol(r, `${esc(r.p.name)} ${capital(planFor(r).stake)}`)).join(' · ');
	const featured = farms[0], plan = featured && planFor(featured);
	const controls = keys => markup(keys, key => select(key));
	return populate(evidence.boardLayout, {
		worked: unfiltered ? `<p><b>${protocol(first, '#1 ' + esc(first.p.name))}</b> · ${evidence.worked}</p>` : '',
		covered, watch, parity, checkCount, typicalFarm: small(typicalFarm), farmCount: kpiFarms.length,
		status: status(passed === checks.length), checksLink: link(checkCount + ' checks', { tab: 'model', section: 'checks' }),
		digest, holdoutCheck: `${status(holdoutOK)} ${holdoutParity}`, parityDetail, checkLine, walkLine, launchLine, ...ledger, search: esc(q),
		equality: mismatches.length ? '≠' : '=',
		noTvl: noTvl ? ` + ${noTvl} without positive TVL` : '',
		filters: controls(['scope', 'verdict', 'family']), moreFilters: disclosure('filters', 'More filters', controls(['chain', 'budget', 'sort', 'dir'])),
		assumptions: RadarPage.planAssumptions(evidence.assumptionsLayout, filtered.map(r => planFor(r)), settings,
			disclosures.has('assumptions') ? ' open' : '', select('deposit'), model), shown: unfiltered ? `<b>${rows.length} of ${rows.length} shown</b>` : '',
		auditLinks: link('Model fit &amp; holdout checks', { tab: 'model' }) + ' ' + link(evidence.auditLink, { tab: 'audit' }),
		csv: csvLink(filtered), open: wideBoard?.matches || highlightsOpen ? ' open' : '',
		featured: plan ? populate(evidence.featuredLayout, {
			name: protocol(featured), header: planHeader(plan), capital: capital(plan.stake), chain: esc(plan.chain),
			fees: dollars(plan.cost), steps: planSteps(plan, plan.steps, 4),
			more: plan.steps.length > 4 ? protocol(featured, `+${plan.steps.length - 4} more steps`, 'steps') : ''
		}) : '',
		basket: basketNames || 'No FARM fits.',
		basketTotals: basket.length ? `<b>${capital(sum(r => planFor(r).stake))}</b> capital · ${mins(sum(r => planFor(r).minutes))} hands-on<br><b>${dollars(sum(net))} expected net</b>` : '',
		chart: chart({ frame: plot.frame, dots }, radarLabels(dots)), summary, headers: boardHeaders(data.columns, sort, dir, link),
		checklist: unfiltered ? '' : populate(evidence.checklistLayout, {
			covered, watch, items: markup(checklist, ({ slug, name, rank }) => populate(evidence.checklistItem, {
				slug: esc(slug), name: esc(name), rank: rank ? '<span>✓</span>#' + rank : '—',
				verdict: rank ? planFor(bySlug.get(slug)).verdict.toUpperCase() : 'Unranked'
			}))
		}),
		body: body || `<tr><td colspan=${data.columns.length}>No matches.`
	});
}

function modelView() {
	const { farmTrap } = evidence, example = farmTrap && bySlug.get(farmTrap.slug);
	const browser = populate(evidence.checksLayout, {
		checks: checks.map(([ok, info], i) => `<li>${status(ok)} ${evidence.checkLabels[i]}<code>${esc(info || '')}</code>`).join(''),
		example: example && planFor(example) === example.plan ? `<p>${protocol(example)} ${badge(example.plan.verdict)} · ${esc(farmTrap.note)}</p>` : ''
	});
	return populate(report.layout, {
		holdoutCheck: `${status(holdoutOK)} · ${holdoutParity}`, browser, checkCount, checkLine, walkLine, launchLine,
		...RadarPage.modelTables(diagnostics, report.splits, evidence.descriptions, bands, reportTable),
		verdict: scoreWins >= 2 ? 'KEPT' : 'SHIPPED · MISSED AUDIT'
	});
}

const evidenceView = () => RadarPage.evidenceView(state.tab, evidence, table, slug => protocol(bySlug.get(slug)));
const tabs = { board: boardView, model: modelView, audit: evidenceView, aside: evidenceView, trading: evidenceView };
document.querySelector('#stamp').innerHTML = RadarPage.pageStamp(snapshot, config.version);
function render() {
	state = RadarPage.routeState(defaults, tabs, filters);
	const hour = state.hour?.trim() ? +state.hour : NaN;
	settings = { hour: Number.isFinite(hour) && hour >= 0 ? hour : config.hour_usd, deposit: +state.deposit };
	cache.clear();
	RadarPage.renderPage({ labels: evidence.tabs, state, views: tabs, view, link,
		getSelected: slug => bySlug.get(slug), detail, setupWhatIf });

}

RadarPage.bindNavigation(view, {
 url, render, wideBoard, disclosures, state: () => state, open: () => highlightsOpen,
 setOpen: open => { highlightsOpen = open; }
});
render();
