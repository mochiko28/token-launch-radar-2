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

function modelTables(diagnostics, splits, descriptions, bands, reportTable) {
	const odds = diagnostics.map(({ stats: [auc, brier, flat] }, i) =>
		[[splits[i], descriptions[i]], fixed(auc, 3) + ' / 0.500', fixed(brier, 3) + ' / ' + fixed(flat, 3)]);
	const capTests = reportTable([['Measured', ...splits], [
		['Cap miss / flat', ...diagnostics.map(({ stats }) => `${fixed(stats[3], 3) + '×'} / ${fixed(stats[4], 3) + '×'}`)],
		...bands.map(({ label }, i) => [label, ...diagnostics.map(({ stats, n }) =>
			[pct(stats[i + 5] / n, 1), `${stats[i + 5]}/${n}`])])
	]]);
	return { capTests, odds: reportTable(['Split|AUC / flat|Brier / flat', odds]) };
}

return { esc, fixed, pct, capital, small, markup, populate, badge, radarLabels, table, reportTable, bindNavigation, routeState, pageStamp, sortRows, boardParity, boardHeaders, csvCell, planAssumptions, selectField, evidenceView, renderPage, bindWhatIf, modelTables, signedUsd, farmFigures, reachableOdds, thresholdOdds };
})();
