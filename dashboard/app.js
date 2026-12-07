'use strict';

const { radarData: data, RadarModel: model } = globalThis, view = document.querySelector('#view');
const { cents, dollars, median, usd } = model;
const esc = value => String(value ?? '—').replace(/[&<>"']/g, char =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fixed = (n, digits = 2) => n?.toFixed(digits) ?? '—',
	pct = (n, digits = 0) => n == null ? '—' : (100 * n).toFixed(digits) + '%',
	capital = n => '$' + n.toLocaleString('en-US');
if (!data) throw new Error('Open the completed build.');
model.use(data.tables);
const { snapshot, board: { rows: shipped }, evidence, defaults, filters } = data,
	radar = model.build(snapshot);
const ledger = RadarValue.coverageLedger(snapshot, radar);
const { fit, rows, priced, families, audit, model: config, valueCheck } = radar,
	{ report, heldOut, plots, details, bands } = evidence;
const bySlug = new Map(rows.map(r => [r.p.slug, r])),
	familyLabels = Object.fromEntries(families), watch = snapshot.watchlist.length;
const board = model.boardRows(radar), digest = model.digest(board);
const shippedSlugs = new Set(shipped.map(r => r.slug));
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
const { segments, aside } = RadarAccounting.account(snapshot, radar);
const { total, ranked, watchRanked, tokens, products, noTvl } = ledger;
const accountingOK = total === ranked + tokens + products + noTvl &&
	ranked === shipped.length && watchRanked === covered &&
	segments[2][1] === priced.reduce((n, t) => n + t.members, 0);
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
	[shippedSlugs.size === shipped.length && shipped.every(({ slug }) => bySlug.has(slug))],
	[rows.every(({ p }) => !RadarAccounting.hasToken(p))],
	[shipped.every(({ farm_steps: steps }) =>
		inside(steps.length, 3, 12) && steps.every(s => inside(s.trim().length, 20, 600)))],
	[!mismatches.length && data.version === config.version]
];
const passed = count(checks, ([ok]) => ok), checkCount = `${passed}/${checks.length}`;
const small = text => text ? `<small>${text}</small>` : '';
const markup = (items, draw) => items.map(draw).join('');
const populate = (template, values) => template.replace(/\{(\w+)\}/g, (token, key) => values[key] ?? token);
const checkLine = populate(evidence.checkLine, { ...valueCheck, miss: fixed(valueCheck.miss, 1),
	inside: pct(valueCheck.inside, 1), rho: fixed(valueCheck.rho) });
const status = ok => ok ? badge('PASS', 'farm') : badge('FAIL', 'skip');
const signedUsd = n => `<b class="${n > 0 ? 'gain' : n < 0 ? 'loss' : ''}">${dollars(n)}</b>`;
const three = n => fixed(n, 3), missFactor = n => three(n) + '×',
	coverage = (inside, n) => pct(inside / n, 1);

let state, settings, highlightsOpen;
const disclosures = new Set();
const wideBoard = window.matchMedia?.('(min-width: 1360px)');
const cache = new Map();
const url = changes => '#' + (new URLSearchParams(Object.entries({ ...state, ...changes })
	.filter(([k, v]) => v && v !== defaults[k])).toString() || 'tab=board');
const select = (key, label = data.filterLabels[key], options = filters[key]) => populate(evidence.fieldLayout, {
	key, label, options: markup(options, ([v, text]) => `<option value="${esc(v)}"${v === (state[key] || '') ? ' selected' : ''}>${esc(text)}`)
});

function planFor(row, deposit = settings.deposit, share = config.drop_share) {
	const { p, v } = row, { hour } = settings, { chain } = state;
	if (!deposit && hour === config.hour_usd && !chain && share === config.drop_share) return row.plan;
	const key = JSON.stringify([p.slug, deposit, hour, chain, share]);
	if (!cache.has(key)) cache.set(key, model.farmPlan(p, v, deposit, hour, chain, share));
	return cache.get(key);
}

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
		const { drop, band, cost, net, threshold } = farmFigures(row, planFor(row, amount || .5, fraction), fraction);
		deposit.previousElementSibling.textContent = capital(amount);
		share.previousElementSibling.textContent = share.value + '%';
		result.innerHTML = populate(report.whatIfResult, { drop, band, cost, net, threshold });
	};
	form.oninput();
}

function farmFigures(row, plan, share) {
	const more = planFor(row, plan.stake + 1000, share);
	const gain = (more.net - plan.net) / 1000;
	const { drop, all_in, net } = plan;
	const threshold = gain > 0 ? capital(Math.max(5, 5 * Math.ceil((plan.stake - net / gain) / 5))) : 'No break-even estimate';
	return { drop: dollars(drop), band: `${dollars(drop * fit.band_low)} – ${dollars(drop * fit.band_high)}${report.dropBand}`, cost: dollars(all_in),
		net: signedUsd(cents(net)), threshold };
}

const badge = (text, tone = text.toLowerCase()) => `<span class="badge ${esc(tone)}">${esc(text)}</span>`;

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
	value: r => r.v.implied,
	score: r => r.v.score, apr: r => r.v.apr, net
};

const link = (text, changes, active = false) =>
	`<a href="${esc(url(changes))}"${active ? ' aria-current=true' : ''}>${text}</a>`;
const protocol = (r, text = esc(r.p.name), section = '') => link(text, { tab: 'board', selected: r.p.slug, compare: '', section });
function planSteps(plan, caution, limit) {
	const decision = report.farmDecision[plan.verdict].replace('{chain}', plan.chain) + (caution ? ' ' + report.farmDecision.caution : '');
	const { stepLayout } = evidence, { research } = plan;
	const totals = (cost, min, all) => `${dollars(cost)} fees · ${min} min · ${dollars(all)} all-in`;
	return `${populate(stepLayout.totals, {
		deposit: capital(plan.eligible), cutoff: dollars(config.target_cover * plan.all_in)
	})}
	${research ? populate(stepLayout.research, { research: totals(research.cost, research.min, research.all),
		execution: totals(plan.cost, plan.minutes, plan.all_in) }) : ''}
	<ol class=steps>${markup(plan.steps.slice(0, limit), ({ when, usd: cost, min, act }, i) => {
		const title = populate(stepLayout.title, { when: esc(when), fee: dollars(cost), min });
		const text = i ? act.replace(/; ([a-z])/g, (_, c) => '. ' + c.toUpperCase())
			.replace('$0 modeled fees', '$0\u00a0modeled\u00a0fees') + '.' : decision;
		const action = `<p${i ? '' : ` title="${esc(act)}"`}>${esc(text)}</p>`;
		return populate(limit ? stepLayout.folded : stepLayout.full, { title, action });
	})}</ol>`;
}

const planResult = plan => `${badge(plan.verdict)} ${signedUsd(cents(plan.net))} net if rewarded`;
const planCost = plan => `${dollars(plan.all_in)} ${plan.research ? 'if executed' : 'all-in'} · ${model.mins(plan.minutes)}`;

const disclosure = (key, label, controls) => populate(evidence.optionsLayout, {
	key, label, controls, open: disclosures.has(key) ? ' open' : ''
});

function assumptions(plans) {
	const { deposit, hour } = settings;
	const auto = plans.length ? ` (${capital(median(plans.map(p => p.stake)))} median)` : '';
	const gas = plans.map(p => p.gas);
	const low = Math.min(...gas), high = Math.max(...gas);
	const rate = low === high ? dollars(low) : `${dollars(low)}–${dollars(high)}`;
	const costs = gas.length ? `${rate}/tx · Fees before claim ${dollars(median(plans.map(p => p.round_trip)))} median` : 'by chain';
	return populate(evidence.assumptionsLayout, {
		position: deposit ? capital(deposit) : 'Auto' + auto, costs, hour,
		open: disclosures.has('assumptions') ? ' open' : '', capital: select('deposit')
	});
}

function csvLink(rows) {
	const cell = value => typeof value !== 'string' ? value ?? '' :
		'"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
	const records = rows.map(r => {
		const plan = planFor(r);
		return evidence.csv[r.p.slug].map(cell).concat(data.farmColumns.map(key =>
			data.csvMoney.includes(key) ? cents(plan[key]).toFixed(2) : cell(plan[key]))).join(',');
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
	const typicalFarm = kpiFarms.length && `Median ${capital(median(kpiFarms.map(p => p.stake)))} capital<br>${model.mins(median(kpiFarms.map(p => p.minutes)))} hands-on`;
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
		const { boardFacts } = details[p.slug], { caution } = v;
		return populate(evidence.boardRow, {
			...boardFacts, rank: r.rank, rankBand: `${r.rlo}–${r.rhi}`, protocol: protocol(r),
			watch: r.watch ? badge('watch') : '', tvl: usd(p.tvl_usd), exactBounds: `${dollars(v.low)}–${dollars(v.high)}`,
			implied: usd(v.implied), band: model.band(v), bounds: usd(v.low) + '–' + usd(v.high),
			score: pct(v.score, 1), apr: pct(v.apr, 1), cost: planCost(plan),
			caution: caution ? `<b class=watch title="${esc(caution)}" aria-label=Caution>⚠</b> ` : '',
			verdict: badge(plan.verdict), net: signedUsd(net(r)), risk: esc(plan.risk),
			trip: `${plan.research ? 'If run' : 'All-in'} ${dollars(plan.all_in)} · ${model.mins(plan.minutes)}`
		});
	});
	const best = markup(farms.slice(0, 5), r => {
		const { net_apr, stake, minutes } = planFor(r);
		return protocol(r, `<b>${esc(r.p.name)}</b><small>${dollars(net(r))} · ${pct(net_apr, 1)} · ${capital(stake)} · ${model.mins(minutes)}</small>`);
	});
	const parityDetail = mismatches.length ? populate(evidence.mismatchLayout, {
		count: mismatches.length, items: markup(mismatches, row => `<li>${esc(row)}</li>`)
	}) : '';
	const first = rows[0];
	const basketNames = markup(basket, (r, i) => `<span>${i ? '+ ' : ''}${protocol(r, `${esc(r.p.name)} · ${capital(planFor(r).stake)}`)}</span>`);
	const featured = farms[0], plan = featured && planFor(featured);
	const controls = keys => markup(keys, key => select(key));
	return populate(evidence.boardLayout, {
		worked: unfiltered ? `<p><b>${protocol(first, '#1 ' + esc(first.p.name))}</b> · ${evidence.worked}</p>` : '',
		covered, watch, parity, checkCount, typicalFarm: small(typicalFarm), farmCount: kpiFarms.length,
		status: status(passed === checks.length), checksLink: link(checkCount + ' checks', { tab: 'model', section: 'checks' }),
		digest, holdoutCheck: `${status(holdoutOK)} ${holdoutParity}`, parityDetail, checkLine, ...ledger, search: esc(q),
		equality: mismatches.length ? '≠' : '=',
		noTvl: noTvl ? ` + ${noTvl} without positive TVL` : '',
		filters: controls(['scope', 'verdict', 'family']), moreFilters: disclosure('filters', 'More filters', controls(['chain', 'budget', 'sort', 'dir'])),
		assumptions: assumptions(filtered.map(r => planFor(r))), shown: unfiltered ? `<b>${rows.length} of ${rows.length} shown</b>` : '',
		auditLinks: link('Model fit &amp; holdout checks', { tab: 'model' }) + ' ' + link(`Top ${audit.length} rank audit`, { tab: 'audit' }),
		chips, best: best || 'No matches', csv: csvLink(filtered), open: wideBoard?.matches || highlightsOpen ? ' open' : '',
		featured: plan ? populate(evidence.featuredLayout, {
			name: protocol(featured), verdict: planResult(plan), capital: capital(plan.stake), chain: esc(plan.chain),
			fees: dollars(plan.cost), cost: planCost(plan), steps: planSteps(plan, false, 4),
			more: plan.steps.length > 4 ? protocol(featured, `+${plan.steps.length - 4} more steps`, 'steps') : ''
		}) : '',
		basket: basketNames || 'No FARM fits.',
		basketTotals: basket.length ? `<b>${capital(sum(r => planFor(r).stake))}</b> capital · ${model.mins(sum(r => planFor(r).minutes))} hands-on<br><b>${dollars(sum(net))} net if rewarded</b>` : '',
		chart: chart({ frame: plot.frame, dots }, radarLabels(dots)), summary, headers,
		checklist: unfiltered ? '' : populate(evidence.checklistLayout, {
			covered, watch, items: markup(checklist, ({ slug, name, rank }) => `<li data-watch="${esc(slug)}"><b class=gain>${rank ? '<span>✓</span>#' + rank : '—'}</b> ${esc(name)}</li>`)
		}),
		body: body || `<tr><td colspan=${data.columns.length}>No matches.`
	});
}

function table(headers, rows, cls = '') {
	if (typeof headers === 'string') headers = headers.split('|');
	return populate(evidence.tableLayout, { className: cls, headers: headers.join('<th>'),
		rows: markup(rows, row => '<tr><td>' + row.join('<td>')) });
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
		...bands.map(({ label }, i) => [label, ...diagnostics.map(({ stats, n }) =>
			[coverage(stats[i + 5], n), `${stats[i + 5]}/${n}`])])
	]]);
	const { farmTrap } = evidence;
	const browser = populate(evidence.checksLayout, {
		checks: checks.map(([ok, info], i) => `<li>${status(ok)} ${evidence.checkLabels[i]}<code>${esc(info || '')}</code>`).join(''),
		example: farmTrap ? `<p>${protocol(bySlug.get(farmTrap.slug))} ${badge('skip')} · ${esc(farmTrap.note)}</p>` : ''
	});
	return populate(report.layout, {
		holdoutCheck: `${status(holdoutOK)} · ${holdoutParity}`, browser, checkCount, capTests,
		verdict: scoreWins >= 2 ? 'KEPT' : 'SHIPPED · MISSED AUDIT',
		odds: reportTable(['Split|AUC / flat|Brier / flat', odds])
	});
}

function evidenceView() {
	const { tab } = state, [sub, headers, items] = evidence.tables[tab];
	const note = tab === 'audit' ? sub + ' ' + evidence.auditLine : sub;
	return `<h1>${evidence.tabLabels[tab]}</h1>${small(esc(note))}` + table(headers, items.map(row => row.map((v, i) =>
		tab === 'audit' && i === 1 ? protocol(bySlug.get(v)) : esc(v))), tab);
}

const tabs = {
	board: [rows.length, boardView], model: [checks.length, modelView], audit: ['top ' + audit.length, evidenceView],
	aside: [aside.length, evidenceView], trading: [priced.length, evidenceView]
};
document.querySelector('#stamp').innerHTML = `<time datetime="${esc(snapshot.as_of)}" title="${esc(snapshot.source)}">Snapshot ${esc(snapshot.as_of)}</time>` + small(esc(config.version));

function render() {
	state = { ...defaults, ...Object.fromEntries(new URLSearchParams(location.hash.slice(1))) };
	if (!Object.hasOwn(tabs, state.tab)) state.tab = 'board';
	for (const [key, options] of Object.entries(filters)) {
		if (!options.some(([value]) => value === state[key])) state[key] = defaults[key];
	}
	const hour = state.hour?.trim() ? +state.hour : NaN;
	settings = { hour: Number.isFinite(hour) && hour >= 0 ? hour : config.hour_usd, deposit: +state.deposit };
	cache.clear();
	document.querySelector('#tabs').innerHTML = markup(Object.entries(tabs), ([key, [count]]) => link(
		`${esc(evidence.tabLabels[key])} ${count}`, { tab: key, selected: '', compare: '', section: '' }, state.tab === key));
	const selected = bySlug.get(state.selected);
	if (state.tab === 'board' && selected) {
		view.innerHTML = detail(selected);
		setupWhatIf(selected);
		if (state.section === 'steps') document.querySelector('#steps').scrollIntoView();
	} else view.innerHTML = tabs[state.tab][1]();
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
