(() => {
'use strict';

const esc = value => String(value ?? '—').replace(/[&<>"']/g, char =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fixed = (n, digits = 2) => n?.toFixed(digits) ?? '—',
	pct = (n, digits = 0) => n == null ? '—' : (100 * n).toFixed(digits) + '%',
	capital = n => '$' + (n >= 1000 && n % 250 === 0 ? n / 1000 + 'K' : n.toLocaleString('en-US'));
const small = text => text ? `<small>${text}</small>` : '';
const markup = (items, draw) => items.map(draw).join('');
const populate = (template, values) => template.replace(/\{(\w+)\}/g, (token, key) => values[key] ?? token);
const badge = (text, tone = text.toLowerCase()) => `<span class="badge ${esc(tone)}">${esc(text)}</span>`;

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

function table(layout, headers, rows, cls = '') {
	if (typeof headers === 'string') headers = headers.split('|');
	return populate(layout, { className: cls, headers: headers.join('<th>'),
		rows: markup(rows, row => '<tr><td>' + row.join('<td>')) });
}

function reportTable(layout, [headers, rows]) {
	return table(layout, headers, rows.map(row => row.map(cell => Array.isArray(cell)
		? `<b>${esc(cell[0])}</b>${small(cell[1] && esc(cell[1]))}` : esc(cell))));
}

function bindNavigation(view, { url, render, wideBoard, disclosures, state, open, setOpen }) {
	view.addEventListener('change', ({ target }) => {
		if (target.dataset.field && target.validity.valid) location.hash = url({ [target.dataset.field]: target.value });
	});
	view.addEventListener('toggle', ({ target }) => {
		const { disclosure } = target.dataset;
		if (disclosure) target.open ? disclosures.add(disclosure) : disclosures.delete(disclosure);
		if (target.matches('.highlights') && !wideBoard?.matches) setOpen(target.open);
	}, true);
	wideBoard?.addEventListener('change', ({ matches }) => {
		const highlights = view.querySelector('.highlights');
		if (highlights) highlights.open = matches || !!open();
	});
	view.addEventListener('keydown', ({ target, key }) => {
		if (key === 'Enter' && target.dataset.field === 'q') target.blur();
	});
	view.onclick = ({ target }) => {
		if (!target.closest('a')) target.closest('[data-row]')?.querySelector('a').click();
	};
	window.addEventListener('hashchange', () => {
		const { tab, selected } = state();
		const field = document.activeElement.dataset.field;
		render();
		if (field) view.querySelector(`[data-field=${field}]`)?.focus({ preventScroll: true });
		if (!state().section && (tab !== state().tab || selected !== state().selected)) scrollTo(0, 0);
	});
}

function routeState(defaults, tabs, filters) {
	const state = { ...defaults, ...Object.fromEntries(new URLSearchParams(location.hash.slice(1))) };
	if (!Object.hasOwn(tabs, state.tab)) state.tab = 'board';
	for (const [key, options] of Object.entries(filters)) {
		if (!options.some(([value]) => value === state[key])) state[key] = defaults[key];
	}
	return state;
}

function pageStamp(snapshot, version) {
	return `<time datetime="${esc(snapshot.as_of)}" title="${esc(snapshot.source)}">Snapshot ${esc(snapshot.as_of)}</time>` + small(esc(version));
}

function sortRows(items, get, dir) {
	items.sort((a, b) => {
		const x = get(a), y = get(b);
		if (x == null || y == null) return (x == null) - (y == null) || a.rank - b.rank;
		const order = typeof x === 'string' ? x.localeCompare(y, 'en-US') : x - y;
		return (dir === 'desc' ? -order : order) || a.rank - b.rank;
	});
}

function changedFields(a, b) {
	return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
}

function boardParity(board, shipped) {
	const slots = Math.max(board.length, shipped.length);
	const mismatches = Array.from({ length: slots }, (_, i) => {
		const a = board[i], b = shipped[i];
		if (JSON.stringify(a) === JSON.stringify(b)) return '';
		if (!a || !b) return `Row ${i + 1} (${(a || b).slug}): missing from ${a ? 'board.json' : 'rebuild'}`;
		const farm = a.farm && b.farm && changedFields(a.farm, b.farm);
		const fields = changedFields(a, b).flatMap(key => key === 'farm' && farm?.length ? farm.map(field => 'farm.' + field) : key);
		return `Row ${i + 1} (${a.slug}${a.slug === b.slug ? '' : ' / ' + b.slug}): ${fields.join(', ') || 'field order'}`;
	}).filter(Boolean);
	return { mismatches, parity: `${slots - mismatches.length}/${slots}` };
}

function boardHeaders(columns, sort, dir, link) {
	return markup(columns, ([key, label, width, short = label]) => {
		const active = sort === key;
		const desc = active ? dir === 'asc' : !['rank', 'name', 'family', 'breakEven'].includes(key);
		const arrow = active ? desc ? ' ↑' : ' ↓' : '';
		const heading = key === 'breakEven' ? short.replace('<br>', arrow + '<br>') : short + arrow;
		return `<th title="${label}"${width ? ` style="width:${width}%"` : ''}${active ? ` aria-sort=${dir}ending` : ''}>${link(heading + small(key === 'tvl' ? 'Tracked' : key === 'net' && 'expected · risk'),
			{ sort: key, dir: desc ? 'desc' : 'asc' })}`;
	});
}

const csvCell = value => typeof value !== 'string' ? value ?? '' :
		'"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';

const selectField = (layout, key, label, options, selected) => populate(layout, {
	key, label, options: markup(options, ([v, text]) => `<option value="${esc(v)}"${v === (selected || '') ? ' selected' : ''}>${esc(text)}`)
});


const disclosure = (layout, disclosures, key, label, controls) => populate(layout, {
	key, label, controls, open: disclosures.has(key) ? ' open' : ''
});

function csvLink({ evidence, farmColumns, csvMoney, csvHeader }, { cents }, planFor, rows) {
	const records = rows.map(r => {
		const plan = planFor(r);
		return evidence.csv[r.p.slug].map(csvCell).concat(farmColumns.map(key =>
			csvMoney.includes(key) ? cents(plan[key]).toFixed(2) : csvCell(plan[key]))).join(',');
	});
	const csv = encodeURIComponent([csvHeader, ...records, ''].join('\r\n'));
	return populate(evidence.exportLink, { csv });
}

function planAssumptions(layout, plans, { deposit, hour }, open, options, { dollars, median }) {
	const auto = plans.length ? ` (${capital(median(plans.map(p => p.stake)))} median)` : '';
	const gas = plans.map(p => p.gas);
	const low = Math.min(...gas), high = Math.max(...gas);
	const rate = low === high ? dollars(low) : `${dollars(low)}–${dollars(high)}`;
	const costs = gas.length ? `${rate}/tx · Fees before claim ${dollars(median(plans.map(p => p.round_trip)))} median` : 'by chain';
	return populate(layout, {
		position: deposit ? capital(deposit) : 'Auto' + auto, costs, hour,
		open, capital: options
	});
}

function evidenceView(tab, evidence, table, protocol) {
	const [sub, headers, items] = evidence.tables[tab];
	const note = tab === 'audit' ? sub + ' ' + evidence.auditLine : sub;
	return `<h1>${evidence.tabLabels[tab]}</h1>${small(esc(note))}` + table(headers, items.map(row => row.map((v, i) =>
		tab === 'audit' && i === 1 ? protocol(v) : esc(v))), tab);
}

function renderPage({ labels, state, views: tabs, view, link, getSelected, detail, setupWhatIf }) {
	document.querySelector('#tabs').innerHTML = markup(labels, ([tab, label]) =>
		link(label, { tab, selected: '', compare: '', section: '' }, state.tab === tab));
	const selected = getSelected(state.selected);
	if (state.tab === 'board' && selected) {
		view.innerHTML = detail(selected);
		setupWhatIf(selected);
		if (state.section === 'steps') document.querySelector('#steps').scrollIntoView();
	} else view.innerHTML = tabs[state.tab]();
	if (state.tab === 'model' && state.section === 'checks') document.querySelector('#checks').scrollIntoView();
	document.documentElement.dataset.ready = 'true';
}

const signedUsd = (dollars, n) => `<b class="${n > 0 ? 'gain' : n < 0 ? 'loss' : ''}">${dollars(n)}</b>`;

const reachableOdds = odds => odds != null && odds <= 1 ? odds : null;
function thresholdOdds(odds) {
	if (reachableOdds(odds) == null) return 'never';
	const percent = (100 * odds).toFixed(2);
	return (+percent / 100 < odds ? (+percent + .01).toFixed(2) : percent) + '%';
}

function farmFigures({ dollars, cents }, fit, dropBand, plan) {
	const { drop, all_in, net, net_if_rewarded, launch_odds, break_even_odds, farm_odds } = plan;
	const threshold = thresholdOdds(break_even_odds), farm = thresholdOdds(farm_odds);
	const sensitivity = [.25, .5, .75].map(odds => `${pct(odds)} ${signedUsd(dollars, cents(odds * drop) - all_in)}`).join(' / ');
	return { drop: dollars(drop), band: `${dollars(drop * fit.band_low)} – ${dollars(drop * fit.band_high)}${dropBand}`, cost: dollars(all_in),
		net: signedUsd(dollars, net), conditionalNet: signedUsd(dollars, net_if_rewarded), launchOdds: pct(launch_odds, 2),
		breakEvenOdds: threshold, breakEvenRule: threshold === 'never' ? 'Breaks even · never' : `Breaks even at launch odds ≥ ${threshold}`,
		farmRule: farm === 'never' ? 'FARM · never' : `FARM at launch odds ≥ ${farm}`, sensitivity,
		expectedReward: dollars(plan.expected_reward), breakEven: launch_odds ? dollars(all_in / launch_odds) : 'unreachable' };
}

function bindWhatIf(view, stake, dropShare, layout, figuresFor) {
	const form = view.querySelector('.what-if');
	const [deposit, share, result] = form.elements;
	deposit.max = Math.max(100000, stake * 4);
	deposit.value = stake;
	share.value = dropShare * 100;
	form.oninput = () => {
		const amount = +deposit.value, fraction = share.value / 100;
		const figures = figuresFor(amount, fraction);
		deposit.previousElementSibling.textContent = capital(amount);
		share.previousElementSibling.textContent = share.value + '%';
		result.innerHTML = populate(layout, figures);
	};
	form.oninput();
}

function holdoutMetrics(heldOut, bands, median) {
	const inside = (x, lo, hi) => lo <= x && x <= hi;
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
		const counts = bands.map((_, j) => caps.filter(([error, , bounds]) => inside(error, ...bounds[j])).length);
		const stats = [auc, brier('s'), brier('rate'), miss(0), miss(1), ...counts, tests.length, caps.length];
		const matches = stats.filter((metric, i) => Math.abs(metric - expected[i]) < 1e-12).length;
		return { stats, matches, n: caps.length };
	});
	return { diagnostics, matches: diagnostics.reduce((n, r) => n + r.matches, 0),
		metricCount: diagnostics.reduce((n, r) => n + r.stats.length, 0) };
}

function farmStressTable(table, planFor, { drop_share }, signed, row, plan) {
	const alternatives = [10000, 25000, 100000].filter(d => d !== plan.stake).slice(0, 2);
	const scenarios = [plan, ...alternatives.map(d => planFor(row, d))];
	const stress = [1, .5].flatMap(share => [1, 2].map(cost => [share, cost]));
	return table(['Capital', ...stress.map(([share, cost]) => `${pct(share * drop_share)} · ${cost}× cost`)],
		scenarios.map(({ stake, drop, all_in }, i) => [capital(stake) + (i ? '' : ' (plan)'),
			...stress.map(([share, cost]) => signed(drop * share - all_in * cost))]), 'stress');
}

function planSteps(stepLayout, { target_cover }, { dollars, mins }, plan, steps = plan.execution, limit) {
	const { research } = plan;
	const totals = steps !== plan.execution ? populate(stepLayout.research, {
		cost: dollars(research.cost), time: mins(research.min), all: dollars(research.all)
	}) : populate(stepLayout.totals, { deposit: capital(plan.eligible), cutoff: dollars(target_cover * plan.all_in) });
	const rows = markup(steps.slice(0, limit), step => {
		const { preview, usd, min, when } = step, condition = esc(step.condition);
		const timing = esc(when) + (limit ? `<br>${min} minutes` : ` · ${mins(min)}`);
		return populate(stepLayout.row, { ...step, timing, fee: dollars(usd),
			condition: limit && preview ? populate(stepLayout.folded, { preview, condition }) : condition });
	});
	return totals + populate(stepLayout.table, { rows });
}

function modelTables(diagnostics, splits, descriptions, bands, reportTable) {
	const odds = diagnostics.map(({ stats: [auc, brier, flat] }, i) =>
		[[splits[i], descriptions[i]], fixed(auc, 3) + ' / 0.500', fixed(brier, 3) + ' / ' + fixed(flat, 3)]);
	const capTests = reportTable([['Measured', ...splits], [
		['Cap miss / flat', ...diagnostics.map(({ stats }) => `${fixed(stats[3], 3) + '×'} / ${fixed(stats[4], 3) + '×'}`)],
		...bands.map(({ label }, i) => [label, ...diagnostics.map(({ stats, n }) =>
			[pct(stats[i + 5] / n, 1), `${stats[i + 5]}/${n}`])])
	]]);
	const wins = diagnostics.filter(({ stats: [auc, brier, flat] }) => auc > .5 && brier < flat).length;
	return { capTests, verdict: wins >= 2 ? 'KEPT' : 'SHIPPED · MISSED AUDIT', odds: reportTable(['Split|AUC / flat|Brier / flat', odds]) };
}

function termEvidence({ terms, dropped, before, after }, table) {
	const delta = n => n == null ? '—' : (n > 0 ? '+' : '') + fixed(n, 3) + '×';
	const outcome = ({ removed, wins, deltas, round }) => removed ? 'Removed · pass ' + round :
		deltas.some(n => n == null) ? 'Kept · incomplete' : wins === 2 ? 'Kept · both' : 'Kept · mixed';
	const rows = terms.map(term => [term.label, ...term.deltas.map(delta), outcome(term)]);
	const figures = ({ miss, inside, rho }) => `${fixed(miss)}× / ${pct(inside, 1)} / ${fixed(rho)}`;
	const metrics = dropped.length ? '<small>Before → after (miss / hit / Spearman) · ' +
		`Grouped ${figures(before.grouped)} → ${figures(after.grouped)} · Walk-forward ${figures(before.forward)} → ${figures(after.forward)}</small>` : '';
	const { forward } = after, { baseline } = forward;
	const comparison = (a, b) => a < b ? 'lower' : a > b ? 'higher' : 'equal';
	const tradeoff = forward.rho != null && baseline.rho != null && forward.rho < baseline.rho ?
		`<small>Versus 0.25× TVL, walk-forward has ${comparison(forward.miss, baseline.miss)} median miss (${fixed(forward.miss)}× vs ${fixed(baseline.miss)}×), ${comparison(forward.inside, baseline.inside)} band coverage with hit rates of ${pct(forward.inside, 1)} vs ${pct(baseline.inside, 1)}, and lower rank correlation.</small>` : '';
	return '<section class=panel><h2>Implied value · held-out term checks</h2>' +
		'<small>Δ median miss = refit without term − refit with term. Positive helps the term. Two wins pass, one retains with mixed evidence, and zero removes. Ties earn zero wins. Removed terms show their removal pass. Kept terms use the final model. Fit intercepts are refit in each split. These splits guide selection within one snapshot.</small>' +
		table('Term|Grouped Δ|Walk-forward Δ|Decision', rows, 'term-check') + metrics + tradeoff + '</section>';
}

return { esc, fixed, pct, capital, small, markup, populate, badge, radarLabels, table, reportTable, bindNavigation, routeState, pageStamp, sortRows, boardParity, boardHeaders, csvLink, disclosure, planAssumptions, selectField, evidenceView, renderPage, bindWhatIf, holdoutMetrics, modelTables, planSteps, farmStressTable, termEvidence, signedUsd, farmFigures, reachableOdds, thresholdOdds };
})();
