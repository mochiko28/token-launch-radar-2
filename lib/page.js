(() => {
'use strict';

const esc = value => String(value ?? '—').replace(/[&<>"']/g, char =>
	({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const fixed = (number, places = 2) => number?.toFixed(places) ?? '—',
	pct = (fraction, places = 0) => fraction == null ? '—' : `${(fraction * 100).toFixed(places)}%`,
	capital = amount => '$' + (amount >= 1000 && amount % 250 === 0 ? amount / 1000 + 'K' : amount.toLocaleString('en-US'));
const small = text => text ? `<small>${text}</small>` : '';
const markup = (items, draw) => items.map(draw).join('');
const populate = (template, values) => template.replace(/\{(\w+)\}/g, (placeholder, key) => values[key] ?? placeholder);
const badge = (label, tone = label.toLowerCase()) => `<span class="badge ${esc(tone)}">${esc(label)}</span>`;
function captureView(name) {
 const { documentElement: root } = document;
 return root && root.dataset && root.dataset.capture === name;
}

function barPercent(value, domain) {
  const percent = ratio => Math.round(ratio * 100);
  if (domain) {
    const [floor, ceiling] = domain;
    if (floor >= ceiling || value <= floor) return 0;
    if (ceiling <= value) return 100;
    const position = Math.log(value / floor);
    const span = Math.log(ceiling / floor);
    return Math.round(100 * position / span);
  }
  const clipped = Math.max(0, Math.min(value, 1));
  return percent(clipped);
} // The TVL and normalized score cases use different scales.
function radarLabels(points) {
	const labelsToDraw = [];
	const occupied = points.map(point => point.box);
	for (const { labels } of points) {
		const label = labels.find(a => occupied.every(b => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h));
		if (!label) continue;
		occupied.push(label);
		labelsToDraw.push(label.mark);
		if (labelsToDraw.length === 5) break;
	}
	return labelsToDraw.join('');
}

function table(layout, headers, rows, cls = '') {
	if (typeof headers === 'string') headers = headers.split('|');
	const body = markup(rows, cells => `<tr><td>${cells.join('<td>')}`);
	return populate(layout, { className: cls, headers: headers.join('<th>'), rows: body });
}

function reportTable(layout, [headers, rows]) {
	return table(layout, headers, rows.map(row => row.map(cell => Array.isArray(cell)
		? `<b>${esc(cell[0])}</b>${small(cell[1] ? esc(cell[1]) : cell[1])}` : esc(cell))));
}

const pinKey = 'radar-pins';
const pinIds = value => value ? value.split(' ') : [];
const wideMedia = window.matchMedia ? window.matchMedia('(min-width: 1360px)') : null;
const highlightsExpanded = userOpen => Boolean(wideMedia && wideMedia.matches || userOpen);

function savedPins(validPins) {
	try {
		const value = localStorage.getItem(pinKey);
		if (validPins(value)) return value;
	} catch { /* Pins are optional when browser storage is unavailable. */ }
}

const doneIds = value => value?.split(':')[1]?.split(',').filter(Boolean) ?? [];
const doneKey = slug => `radar-done:${slug}`;

function validDone(value, row) {
	if (!row || typeof value !== 'string' || !value.startsWith(row.p.slug + ':')) return false;
	const ids = doneIds(value);
	return value === `${row.p.slug}:${ids.join(',')}` && new Set(ids).size === ids.length &&
		ids.every(id => row.plan.execution.some(step => step.action === id));
}

function validViewField(state, key, value, rules, protocols) {
	if (key === 'done') return validDone(value, protocols.get(state.selected));
	if (key === 'rule') return rules.get(key)(value) && ruleIn(state.rules, value);
	return !['pins', 'rules'].includes(key) || rules.get(key)(value);
}

function checkDone(state, protocols, invalid) {
	if (Object.hasOwn(state, 'done') && !validDone(state.done, protocols.get(state.selected))) {
		invalid.add('done');
		delete state.done;
	}
}

function savedDone(row) {
	if (!row) return;
	try {
		const value = localStorage.getItem(doneKey(row.p.slug));
		if (validDone(value, row)) return value;
	} catch { /* A missing saved checklist starts with no completed steps. */ }
}

const rulesKey = 'radar-alert-rules';
const ruleDraft = value => typeof value === 'string' && value.length <= 240 && !/[\x00-\x1f\x7f]/.test(value);
const ruleTexts = value => value?.trim() ? value.split(',').map(text => text.trim()) : [];
const ruleIn = (draft, rule) => ruleDraft(draft) && ruleTexts(draft).includes(rule);

function restoreAlertRules(state) {
	try {
		if (state.rules === undefined) {
			const value = localStorage.getItem(rulesKey);
			if (ruleDraft(value)) state.rules = value;
		} else localStorage.setItem(rulesKey, state.rules);
	} catch { /* Keep the URL state when browser storage fails. */ }
}

function restoreView(state, rules, protocols) {
	state.pins ??= savedPins(rules.get('pins'));
	restoreAlertRules(state);
	state.done ??= savedDone(protocols.get(state.selected));
}

function bindAlertRules(view, rules, parseRule, url) {
	rules.set('rules', ruleDraft);
	rules.set('rule', text => ruleDraft(text) && !!parseRule(text));
	view.addEventListener('submit', event => {
		const form = event.target;
		if (form.id !== 'rule-form') return;
		event.preventDefault();
		location.hash = url({ rules: form.elements.rules.value.trim(), rule: '' });
	});
}

function ruleLabel({ field, op, value }, familyLabels) {
	if (field === 'verdict') return 'Plan: ' + value.toUpperCase();
	if (field === 'family') {
		const family = Object.entries(familyLabels).find(([id, label]) => id === value || label.toLowerCase() === value);
		return 'Family: ' + (family ? family[1] : value);
	}
	const label = { '7d': '7d TVL change', value: 'Rank value', odds: 'Break-even odds' }[field];
	const threshold = field === 'value' ? '$' + value.toLocaleString('en-US', { maximumSignificantDigits: 21 }) : value + '%';
	return label + ' ' + op + ' ' + threshold;
}

function alertRules(rows, state, parseRule, evaluateRules, planFor, familyLabels, url) {
	const entries = ruleTexts(state.rules).map(text => ({ text, rule: parseRule(text) }));
	const valid = entries.filter(entry => entry.rule);
	const inputs = valid.length ? rows.filter(({ p }) => !state.chain || p.chains.includes(state.chain))
		.map(row => {
			const { p, v } = row, plan = planFor(row);
			return { row, '7d': p.change_7d, value: v.implied, verdict: plan.verdict,
				odds: plan.break_even_odds == null ? null : 100 * plan.break_even_odds,
				family: v.family, familyLabel: familyLabels[v.family].toLowerCase() };
		}) : [];
	const matches = evaluateRules(inputs, valid.map(entry => entry.rule));
	const matched = new Set();
	let active;
	const results = markup(valid, ({ text, rule }, index) => {
		const found = matches[index].map(input => input.row);
		for (const row of found) matched.add(row);
		const current = state.rule === text;
		if (current) active = new Set(found);
		const href = url(current ? { rule: '' } : { rule: text, scope: 'all', verdict: 'any', family: '', q: '', pinnedOnly: '' });
		const names = found.length <= 4 ? found.map(({ p }) => esc(p.name)).join(', ') : '';
		return `<a href="${esc(href)}" data-expression="${esc(text)}" title="${current ? 'Clear rule filter' : 'Filter board to these matches'}"${current ? ' aria-current=true' : ''}><b>${esc(ruleLabel(rule, familyLabels))}</b> · ${found.length} ${found.length === 1 ? 'row' : 'rows'}${names ? ': ' + names : ''}${current ? ' · Clear filter' : ''}</a>`;
	});
	const errors = markup(entries.filter(entry => !entry.rule), ({ text }) =>
		`<small class=loss title="${esc(text)}">Invalid rule · ${esc(text.replace(/\s*([<>=]+)\s*/g, ' $1 ') || '(empty)')}</small>`);
	const panel = `<section id=alert-rules aria-label="Alert rules">
		<form id=rule-form><label for=rule-text>Alert rules</label>
		<input id=rule-text name=rules maxlength=240 placeholder="odds&lt;30, verdict=FARM" value="${esc(state.rules ?? '')}" title="Comma-separated rules using &lt;, &gt; or =. Fields: odds and 7d in percent, value in dollars (K/M/B), verdict and family.">
		<button>Apply</button></form>${errors ? `<div class=rule-errors>${errors}</div>` : ''}<div class=rule-results>${results}</div></section>`;
	return { active, matched, panel };
}

function pinButton({ p }, pins) {
	const id = esc(p.slug), pinned = pins.has(p.slug);
	return `<button type=button class=pin id="pin-${id}" data-pin="${id}" aria-label="Pin ${esc(p.name)}" aria-pressed=${pinned}>${pinned ? '★' : '☆'}</button>`;
}

function bindNavigation(view, { url, render, disclosures, state, open, setOpen }) {
	view.addEventListener('change', ({ target }) => {
		const step = target.dataset.stepId;
		if (step) {
			const { selected, done } = state();
			const ids = new Set(doneIds(done));
			if (target.checked) ids.add(step);
			else ids.delete(step);
			const value = `${selected}:${[...ids].join(',')}`;
			try { localStorage.setItem(doneKey(selected), value); } catch {}
			history.replaceState(null, '', url({ done: value }));
			render();
			document.getElementById(target.id)?.focus({ preventScroll: true });
			return;
		}
		if (target.dataset.field && target.validity.valid) location.hash = url({ [target.dataset.field]: target.value });
	});
	view.addEventListener('toggle', event => {
		const panel = event.target;
		const key = panel.dataset.disclosure;
		if (key) {
			if (panel.open) disclosures.add(key);
			else disclosures.delete(key);
		}
		if (panel.matches('.highlights') && !(wideMedia && wideMedia.matches)) setOpen(panel.open);
	}, { capture: true });
	if (wideMedia) wideMedia.addEventListener('change', event => {
		const disclosure = view.querySelector('.highlights');
		if (disclosure !== null) disclosure.open = event.matches || !!open();
	});
	view.addEventListener('keydown', ({ target, key }) => {
		if (key === 'Enter' && target.dataset.field && target.matches('input')) target.blur();
	});
	view.onclick = ({ target }) => {
		if (target.id === 'copy-view') return copyView(view, url({}));
		const id = target.dataset?.pin;
		if (id || target.id === 'pinned-filter') {
			let changes = { pinnedOnly: state().pinnedOnly ? '' : '1' };
			if (id) {
				const pins = [...togglePin(pinIds(state().pins), id)].join(' ');
				try { localStorage.setItem(pinKey, pins); } catch {}
				changes = { pins };
			}
			history.replaceState(null, '', url(changes));
			render();
			(document.getElementById(target.id) ?? document.getElementById('pinned-filter'))?.focus();
			return;
		}
		if (target.closest('a') === null) target.closest('[data-row]')?.querySelector('a').click();
	};
	window.addEventListener('hashchange', () => {
		const { tab, selected } = state();
		const focusedField = document.activeElement.dataset.field;
		render();
		if (focusedField) view.querySelector(`[data-field=${focusedField}]`)?.focus({ preventScroll: true });
		if (!state().section && (tab !== state().tab || selected !== state().selected)) scrollTo(0, 0);
	});
}

function viewDefaults(state, tabs, filters, protocols) {
	const choices = options => value => options.some(([key]) => key === value);
	const number = (max = Infinity) => value =>
		/^(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(+value) && +value <= max;
	const rules = new Map(Object.entries(filters).map(([key, options]) => [key, choices(options)]));
	for (const [key, , max] of radarFields) rules.set(key, value => value === '' || number(max)(value));
	rules.set('q', value => !/[\x00-\x1f\x7f]/.test(value));
	rules.set('tab', value => Object.hasOwn(tabs, value));
	for (const key of ['selected', 'compare']) rules.set(key, value => value === '' || protocols.has(value));
	rules.set('section', value => ['', 'steps', 'checks'].includes(value));
	rules.set('hour', value => value === '' || number()(value));
	rules.set('odds', value => value === '' || number(100)(value));
	rules.set('capitalBudget', value => number()(value) && +(+value).toFixed(2) === +value);
	rules.set('splitBudget', rules.get('capitalBudget'));
	rules.set('pinnedOnly', value => value === '1');
	rules.set('pins', value => {
		if (typeof value !== 'string') return false;
		const ids = pinIds(value);
		return new Set(ids).size === ids.length && ids.every(id => protocols.has(id));
	});
	return { state, rules };
}

const changedView = (defaults, state) => Object.fromEntries(Object.entries(state)
	.filter(([key, value]) => (value !== '' || key === 'pins' || key === 'rules') && value !== defaults[key]));
const planSettings = (state, hour, fitted) => ({ hour: state.hour ? +state.hour : hour,
	deposit: +state.deposit, odds: !fitted && state.odds ? +state.odds / 100 : undefined });

const copyButton = '<button type=button id=copy-view>Copy view link</button><span id=view-feedback role=status></span>';
function fragmentText(hash) {
	const start = hash.search(/&rules?=/);
	if (start < 0) return 'View link · ' + esc(hash);
	return `<span>View link · ${esc(hash.slice(0, start))}</span><span class=rule-fragment>${esc(hash.slice(start))}</span>`;
}
const fragmentCaption = () => `<small id=view-fragment>${fragmentText(location.hash)}</small>`;

async function copyView(view, hash) {
	const url = new URL(hash, location.href).href;
	const feedback = view.querySelector('#view-feedback');
	try {
		await navigator.clipboard.writeText(url);
		feedback.textContent = 'Link copied';
	} catch {
		const field = document.createElement('textarea');
		field.readOnly = true;
		field.setAttribute('aria-label', 'View link URL');
		field.value = url;
		feedback.replaceChildren(field);
		field.focus(); // The fallback lets the reader copy the selected URL.
		field.select();
	}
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

const shortFamilies = { vault: 'Vaults', lend: 'Lend.', dex: 'DEX', deriv: 'Deriv.', stable: 'Stable',
	rwa: 'RWA', stake: 'Stake', infra: 'Infra' };

function familySummaryPanel({ rows, families }, { familySummary, usd }, protocol) {
	const stats = new Map(familySummary(rows).map(summary => [summary.family, summary]));
	return `<section id=family-summary class=panel aria-labelledby=family-summary-title>
		<header><h2 id=family-summary-title>Families</h2>
		<small id=family-summary-note>${rows.length} rows use value &amp; Auto.</small></header>
		<div class=family-summary-scroll role=region aria-labelledby=family-summary-title tabindex=0>
		<table aria-describedby=family-summary-note><thead><tr><th scope=col>Family</th>
		<th scope=col title="Ranked protocols / FARM plans">n/FARM</th><th scope=col title="Median implied value">Med.</th>
		<th scope=col title="Protocol with highest implied value">Leader</th></tr></thead>
		<tbody>${markup(families, ([key, label]) => {
			const summary = stats.get(key);
			if (!summary) return '';
			const { count, farmCount, medianValue, top } = summary;
			return `<tr><th scope=row><abbr title="${esc(label)}">${esc(shortFamilies[key] ?? label)}</abbr></th>
				<td>${count} / ${farmCount}</td><td>${usd(medianValue)}</td><td>${protocol(top.slug)}</td></tr>`;
		})}</tbody></table></div></section>`;
}

function boardSortKeys(families, planFor) {
	return {
		rank: row => row.rank, name: row => row.p.name, family: row => families[row.v.family],
		tvl: row => row.p.tvl_usd, growth: row => row.p.change_7d, age: row => row.v.age,
		value: row => row.v.implied, score: row => row.v.score, apr: row => row.v.apr,
		breakEven: row => reachableOdds(planFor(row).break_even_odds)
	};
}

function boardRowChecks(shipped, rows, bySlug, inside) {
	const values = shipped.map(row => row.implied_value_usd);
	return [
		[shipped.every(({ rank }, index) => rank === index + 1)],
		[values.every(value => Number.isInteger(value) && value > 0)],
		[values.every((value, i) => !i || value <= values[i - 1])],
		[new Set(shipped.map(row => row.slug)).size === shipped.length && shipped.every(row => bySlug.has(row.slug))],
		[rows.every(({ p }) => !RadarValue.hasRecord(p))],
		[shipped.every(({ farm_steps }) => inside(farm_steps.length, 3, 12) &&
			farm_steps.every(step => inside(step.trim().length, 20, 600)))]
	];
}

function boardHeaders(columns, sort, dir, link) {
	return markup(columns, ([key, label, width, short = label]) => {
		const active = sort === key;
		const desc = active ? dir === 'asc' : !['rank', 'name', 'family', 'breakEven'].includes(key);
		const arrow = active ? (desc ? ' ↑' : ' ↓') : '';
		const heading = key !== 'breakEven' ? short + arrow : short.replace('<br>', `${arrow}<br>`);
		const qualifier = key === 'tvl' ? 'Tracked' : key === 'net' ? 'expected · risk' : '';
		return `<th title="${label}"${width ? ` style="width:${width}%"` : ''}${active ? ` aria-sort=${dir}ending` : ''}>${link(heading + small(qualifier),
			{ sort: key, dir: desc ? 'desc' : 'asc' })}`;
	});
}

function boardBody(rows, details, matched, pins, tvlRange, { planFor, protocol, signedUsd, planCost, dollars }) {
	return markup(rows, row => {
		const plan = planFor(row);
		return populate(details[row.p.slug].boardRow, {
			ruleMatch: matched.has(row) ? ' data-rule-match' : '',
			tvlBar: barPercent(row.p.tvl_usd, tvlRange), scoreBar: barPercent(row.v.score),
			protocol: protocol(row), pin: pinButton(row, pins), verdict: badge(plan.verdict),
			net: signedUsd(plan.net), risk: esc(plan.risk), trip: planCost(plan),
			breakEvenOdds: thresholdOdds(plan.break_even_odds), planCapital: dollars(plan.capital),
			decision: esc(RadarFarm.rowDecision(row, plan)).replace(/^\w+/, '<b class=decision-$&>$&</b>')
		});
	});
}

function boardParityDetail(layout, mismatches) {
	const count = mismatches.length;
	return count ? populate(layout, {
		count, items: markup(mismatches, slug => `<li>${esc(slug)}</li>`)
	}) : '';
}

function farmKpis(rows, chain, isFarm, planFor, { median, capital, mins }) {
	const plans = rows.filter(row => (!chain || row.p.chains.includes(chain)) && isFarm(row)).map(row => planFor(row));
	if (!plans.length) return { farmCount: 0, typicalFarm: 0 };
	const stake = median(plans.map(plan => plan.stake));
	const minutes = median(plans.map(plan => plan.minutes));
	return { farmCount: plans.length, typicalFarm: `Median ${capital(stake)} capital<br>${mins(minutes)} hands-on` };
}

function farmInsights(layout, { frame, dots }, rows, basket, labels) {
	const points = [...rows].sort((a, b) => a.rank - b.rank).map(({ p }) => dots[p.slug]);
	return populate(layout, { ...basket, chart: frame + markup(points, point => point.mark) + labels(points) + '</svg>' });
}

function featuredPlan(layout, featured, plan, insights, verdicts, { protocol, planHeader, planSteps, dollars }, { rank = '', bias = '', miss = '' } = {}) {
	const capChecks = miss ? `<div class=cap-holdouts role=group aria-label="Priced token group holdouts">${bias}${miss}${rank}</div>` : '';
	if (!plan) return verdicts + capChecks + insights;
	const capture = captureView('1-board');
	const extraSteps = plan.steps.length - 4;
	return populate(layout, {
		name: protocol(featured), header: planHeader(plan), capital: capital(plan.stake), chain: esc(plan.chain),
		insights, verdicts, capChecks, missClass: miss ? ' with-cap-miss' : '',
		steps: capture ? planSteps(projectedFarmPlan(plan)) : planSteps(plan, plan.steps, 4), fees: dollars(plan.cost),
		more: extraSteps > 0 ? protocol(featured, capture ? 'Full farm plan' : `+${extraSteps} more steps`, 'steps') : ''
	});
}

function projectedFarmPlan(plan) {
	const summarize = ({ action, condition, preview }) => {
		switch (action) {
			case 'Review':
				return condition.split(' Modeled drop ', 1)[0];
			case 'Preflight':
				return condition
					.replace(/^Fund only if .+? (USDC|BTC) vault has no whitelist, specifies instant or queued withdrawals, and marks deposits eligible on its points page\./,
						'$1 vault: no whitelist · Confirm exit terms and points eligibility.')
					.replace(/^Fund only if /, '')
					.replace(/\. Quote entry, upkeep and exit (below|at most) (\$[\d,.]+) \([^)]*\)\.$/,
						(_, bound, fee) => ` · Fee quote ${bound === 'below' ? '<' : '≤'} ${fee}`);
			case 'Fund':
				return `Exchange → fresh ${plan.chain} wallet · Farm funds only`;
			case 'Monitor':
				return 'Check position and points or rewards · Re-deposit claimed rewards only';
			case 'Exit':
				return condition
					.replace(/^Exit early if (TVL < \S+) \([^)]+\) or the team reports an incident\. /,
						'Early if $1 or reported incident · ')
					.replace('Redeem both shares via vault page. Queues may take 1–2 days.', 'Redeem both shares · Queue 1–2d');
			case 'Claim':
				return `Protocol app only · Sell if opening circulating cap > ${plan.exit.cap}`;
			default:
				return preview || condition;
		}
	};
	const execution = plan.execution.map(step => ({ ...step, condition: summarize(step) }));
	return { ...plan, execution };
}

function farmVerdictLine({ farm, marginal, skip }) {
	const groups = farm === 1 || marginal === 1
		? [[farm + marginal, 'FARM/MARGINAL']]
		: [[farm, 'FARM'], [marginal, 'MARGINAL']];
	groups.push([skip, 'SKIP']);
	const labels = groups.filter(([count]) => count >= 2).map(([count, label]) => `${count} ${label}`);
	return labels.length ? `<span id=farm-verdicts title="Current plan verdicts across all ranked protocols"><b>Farm verdicts</b> · ${labels.join(' · ')}</span>` : '';
}

function boardChecklist({ checklistLayout, checklistItem }, checklist, covered, watch, planForSlug) {
	return populate(checklistLayout, {
		covered, watch, items: markup(checklist, ({ slug, name, rank }) => populate(checklistItem, {
			slug: esc(slug), name: esc(name), rank: rank ? '<span>✓</span>#' + rank : '—',
			verdict: rank ? planForSlug(slug).verdict.toUpperCase() : 'Unranked'
		}))
	});
}

function csvCell(value) {
	if (typeof value !== 'string') return value ?? '';
	const prefix = /^\s*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '';
	return `"${prefix}${value.replaceAll('"', '""')}"`;
}

const selectField = (layout, key, label, options, selected) => populate(layout, {
	key, label, options: markup(options, ([v, text]) => `<option value="${esc(v)}"${v === (selected || '') ? ' selected' : ''}>${esc(text)}`)
});


const disclosure = (layout, disclosures, key, label, controls) => populate(layout, {
	label, key, open: disclosures.has(key) ? ' open' : '', controls
});

function csvLink({ evidence, farmColumns, csvMoney, csvHeader }, { cents }, planFor, rows, { farmWindow, tvlMove, watchOdds, watchShare }, rowDecision, movers, pins) {
	const bySlug = new Map(movers.map(move => [move.row.p.slug, move]));
	const records = rows.map(row => {
		const plan = planFor(row);
		const { low, high } = RadarFarm.valueInterval(row, { error: evidence.valueIntervalError.miss, plan });
		const { slug } = row.p;
		const move = bySlug.get(slug);
		return evidence.csv[slug].map(csvCell).concat(farmColumns.map(key =>
			csvMoney.includes(key) ? cents(plan[key]).toFixed(2) : csvCell(plan[key])),
			farmWindow, tvlMove, watchOdds ?? 100 * plan.launch_odds, watchShare, csvCell(rowDecision(row, plan)), low, high,
			evidence.details[slug].valueParts, [move?.zero, move?.delta, move?.percent, move?.zeroDecision, move?.changed].map(csvCell), pins.has(slug)).join(',');
	});
	const csv = encodeURIComponent([csvHeader, ...records, ''].join('\r\n'));
	return populate(evidence.exportLink, { csv });
}

function biggestMovers(entries, protocolLink, growthWeight) {
 if (!entries.length) return '';
 const changed = entries.filter(({ changed }) => changed).length;
 const signed = (number, text) => number > 0 ? '+' + text : number < 0 ? '−' + text : text;
 const pctText = number => signed(number, `${Math.abs(number).toFixed(1)}%`);
 const formatter = new Intl.NumberFormat('en-US', { currency: 'USD', style: 'currency', maximumFractionDigits: 2, notation: 'compact' });
 const weightText = (growthWeight < 0 ? '−' : '') + Math.abs(growthWeight).toFixed(2);
 const falling = growthWeight < 0 ? 'raises' : 'lowers';
 const explanation = growthWeight === 0 ? 'Growth has no effect on the token-record score' : `Falling TVL ${falling} token-record score`;
 const subtitle = 'Implied value at measured (clipped) 7d growth<br>minus value at 0%, as % of the 0% value';
 const rows = markup(entries.slice(0, 4), ({ row, delta, percent, transition }) => {
  const absolute = Math.abs(delta);
  const moneyTitle = signed(delta, `$${absolute.toLocaleString('en-US')}`);
  const amount = signed(delta, formatter.format(absolute));
  const actions = transition ? ` <b>${transition}</b>` : '';
  return `<li data-mover="${esc(row.p.slug)}">${protocolLink(row)} 7d ${pctText(row.p.change_7d)} → <span title="${moneyTitle}">${amount} (${pctText(percent)})</span>${actions}</li>`;
 });
 return `<section id=biggest-movers aria-labelledby=movers-title><h2 id=movers-title>Biggest movers</h2>
 <small title="Ranked by absolute USD change">${subtitle}</small>
 <ul>${rows}</ul>
 <small title="Fitted growth coefficient on log(1+g), with g as a clipped fraction">${explanation} (${weightText} × log(1+g))</small>
 <small>${changed} of ${entries.length} board actions change at 0% growth</small></section>`;
}

function planAssumptions(layout, plans, { deposit, hour }, open, options, { dollars, median }) {
	const stakes = plans.map(({stake}) => stake);
	const auto = stakes.length ? ` (${capital(median(stakes))} median)` : '';
	const gas = plans.map(({gas}) => gas);
	const cheapest = Math.min(...gas), priciest = Math.max(...gas);
	const rate = cheapest === priciest ? dollars(cheapest) : `${dollars(cheapest)}–${dollars(priciest)}`;
	const costs = gas.length ? `${rate}/tx · Fees before claim ${dollars(median(plans.map(p => p.round_trip)))} median` : 'by chain';
	return populate(layout, {
		position: deposit ? capital(deposit) : `Auto${auto}`,
		costs, hour,
		open, capital: options
	});
}

function boardOptions(layout, rows, settings, showRules, rulesPanel,
	{ controls, disclosure, disclosures, select, oddsInput, planFor, model }) {
	const primaryFields = ['scope', 'verdict', 'family'];
	return {
		filters: controls(primaryFields),
		moreFilters: disclosure('filters', 'More filters', controls(['chain', 'budget', 'sort', 'dir']) + (showRules ? '' : rulesPanel)),
		alertRules: showRules ? rulesPanel : '',
		assumptions: planAssumptions(layout, rows.map(row => planFor(row)), settings,
			disclosures.has('assumptions') ? ' open' : '', select('deposit') + oddsInput(100 * (settings.odds ?? .5)), model)
	};
}

function scopeSummary({ summaryLayout }, model, filtered, planFor) {
	return populate(summaryLayout, { summary: model.filterSummary(filtered, planFor) });
}

function boardSelection(rows, state, details, rules, planFor, boardScope) {
	const { q = '', scope, chain, verdict, family, rule } = state;
	const query = q.trim().toLowerCase();
	const scoped = rows.filter(row => {
		const { p } = row;
		if (!boardScope(row, scope)) return false;
		if (details[p.slug].search.indexOf(query) === -1) return false;
		if (chain && p.chains.indexOf(chain) === -1) return false;
		if (verdict === 'any') return true;
		const plan = planFor(row);
		return verdict === 'profitable' ? plan.verdict === 'farm' && plan.net > 0 : plan.verdict === verdict;
	});
	const filtered = scoped.filter(row => (!family || row.v.family === family) && (!rules.active || rules.active.has(row)));
	const unfiltered = scope === 'all' && verdict === 'any' && !family && !chain && !query && !rule;
	return { filtered, unfiltered, showRules: !unfiltered || !!state.rules };
}

function boardResults(rows, selection, state, evidence, { pinnedFirst, isFarm, net, planFor, protocol, model, radarLabels }) {
	const { filtered } = selection;
	const pins = new Set(pinIds(state.pins));
	const shown = pinnedFirst(state.pinnedOnly ? filtered.filter(row => pins.has(row.p.slug)) : filtered, pins);
	const farms = filtered.filter(isFarm).sort((a, b) => net(b) - net(a) || a.rank - b.rank);
	const kpis = farmKpis(rows, state.chain, isFarm, planFor, { median: model.median, capital, mins: model.mins });
	const basket = farmBasket(farms, +state.budget, planFor, protocol, model);
	const insights = farmInsights(evidence.insightsLayout, evidence.plots.radar, filtered, basket, radarLabels);
	return { ...selection, shown, pins, featured: farms[0], insights, ...kpis };
}

function valueMixLine(rows, families, mix) {
	var result = mix(rows);
	if (result.groups.length < 2) return '';
	var leaders = result.groups.filter(function (group) { return group.count >= 2; }).slice(0, 2);
	var rest = { count: rows.length, value: result.total };
	leaders.forEach(function (group) {
		rest.count -= group.count;
		rest.value -= group.value;
	});
	if (rest.count === 1 && leaders.length) {
		var merged = leaders.pop();
		rest.count += merged.count;
		rest.value += merged.value;
	}
	if (!leaders.length) return '';
	var names = new Map(families);
	var labels = leaders.map(function (group) {
		return esc(shortFamilies[group.family] || names.get(group.family) || group.family) + ' ' + pct(group.value / result.total);
	});
	if (rest.count >= 2) labels.push('Other ' + pct(rest.value / result.total));
	return '<span id=value-mix title="Share of total implied value across all ranked protocols, rounded to the nearest percent">' +
		'<b>Value mix</b> · ' + labels.join(' · ') + '</span>';
}

function rankStabilityLine(counts) {
	if (counts.hold < 2 || counts.challengers < 2) return '';
	return '<small id=rank-stability title="Central 80% refit bands. Hold: current top-20 ranks with bands entirely inside the cutoff. In reach: lower-ranked protocols whose bands reach the top 20.">' +
		'<b>Top 20</b> · ' + counts.hold + ' hold · ' + counts.challengers + ' in reach</small>';
}

function capHoldoutChecks(priced, { valueMetrics, median }) {
	const peers = priced.filter(({ actual, heldOut, tvl }) =>
		[actual, heldOut, tvl].every(value => Number.isFinite(value) && value > 0));
	if (!peers.length) return {};
	const estimateRatio = median(peers.map(({ actual, heldOut }) => heldOut / actual));
	const baselineRatio = median(peers.map(({ actual, tvl }) => tvl / 4 / actual));
	const bias = `<small id=cap-bias-holdout title="Median predicted-to-observed market cap ratio across priced token groups. Uses grouped out-of-fold estimates and one quarter of pooled snapshot TVL. A ratio of 1 is centered. The sample size counts priced token groups."><b>Cap bias holdout</b> · Model ${estimateRatio.toFixed(2)}×, TVL/4 ${baselineRatio.toFixed(2)}× (n=${peers.length}) · 1× is ideal</small>`;
	const medianMiss = predict => median(peers.map(peer => {
		const estimate = predict(peer);
		return Math.max(estimate / peer.actual, peer.actual / estimate);
	}));
	const modelMiss = medianMiss(peer => peer.heldOut), tvlMiss = medianMiss(peer => peer.tvl / 4);
	const miss = `<small id=cap-error-holdout title="Median of the larger of estimated cap divided by observed cap and its reciprocal. Uses grouped out-of-fold estimates and one quarter of pooled snapshot TVL. Lower miss means closer estimates. The sample size counts priced token groups."><b>Median cap miss</b> · Model ${fixed(modelMiss)}×, TVL/4 ${fixed(tvlMiss)}× (n=${peers.length}) · lower wins</small>`;
	const checks = { bias, miss, modelMiss, tvlMiss };
	if (peers.length < 10) return checks;
	const [model, tvl] = ['heldOut', 'tvl'].map(key =>
		valueMetrics(peers.map(peer => ({ actual: peer.actual, implied: peer[key] }))).rho);
	if (model === null || tvl === null || Number(model.toFixed(3)) <= Number(tvl.toFixed(3))) return checks;
	const rank = `<span id=cap-rank-holdout title="Spearman rank correlation compares held-out model estimates and pooled snapshot TVL with the actual cap order. Higher means better agreement. The sample size counts priced token groups."><b>Rank holdout</b> · ${model.toFixed(3)} vs TVL ${tvl.toFixed(3)} (n=${peers.length}) · higher wins</span>`;
	return { ...checks, rank };
}

function validationStrip({ walkForward, inside }, target, { modelMiss, tvlMiss }, evidence, total) {
	const multiple = value => Number.isFinite(value) ? fixed(value) + '×' : '—';
	const placebo = evidence.ablation.find(term => term.name.startsWith('PLACEBO'));
	return `<div id=validation-strip role=group aria-label="Model validation" tabindex=0>
		<span>Walk-forward miss <b>${multiple(walkForward.miss)}</b> vs TVL/4 ${multiple(walkForward.baseline.miss)}</span>
		<span>Token-group cap miss <b>${multiple(modelMiss)}</b> vs TVL/4 ${multiple(tvlMiss)}</span>
		<span>Band hits <b>${pct(inside, 1)}</b> vs ${pct(target)} target</span>
		<span><b>${evidence.accounted}/${total}</b> protocols accounted</span>
		<span><b>Placebo ${placebo.kept ? 'kept' : 'rejected'}</b></span>
	</div>`;
}

function filterAudit(radar, family, shown) {
	const { rows, families, model: { value_coverage }, termCheck: { after: { grouped } } } = radar;
	let index = 0, hits = 0, tested = 0;
	for (const fold of grouped.folds) {
		for (const p of fold) {
			const { hit } = grouped.tests[index++];
			if (family && RadarValue.family(p) !== family) continue;
			tested++;
			hits += Number(hit);
		}
	}
	const familyName = family ? esc(new Map(families).get(family)) : 'All families';
	const coverage = tested
		? `<b>${hits}/${tested}</b> observed caps inside the ${pct(value_coverage)} value band`
		: 'No scored caps';
	return `<div id=filter-audit class=audit-strip title="Grouped holdout on priced records in this family. Each test fold uses bands calibrated on its training records."><div>
		<span><b>Filter audit</b></span><span><b>${shown}/${rows.length}</b> ranked shown</span><span>${familyName} holdout · ${coverage}</span>
	</div></div>`;
}

function boardMarkup(data, radar, viewState, settings, results, facts, helpers) {
	const { evidence, columns, portfolioWatchOdds, snapshot, tvlRange } = data;
	const { boardLayout: layout, worked: workedExample } = evidence;
	const { fit, launch, model: config, rows, valueCheck } = radar;
	const { capitalBudget, chain, odds, pinnedOnly, q: query = '' } = viewState;
	const { unfiltered, showRules, rules, filtered, shown, pins, insights, featured,
		highlightsOpen, radarSettings, alerts, typicalFarm, farmCount } = results;
	const { covered, watch, watchRows, parity, mismatches, launchLabel, status, passed } = facts;
	const { checkCount, checks, digest, holdoutOK, holdoutParity, checkLine, walkLine, launchLine, ledger } = facts;
	const { model, link, protocol, bySlug, controls, disclosure, openPanels, select, oddsInput, planFor, planHeader, planSteps,
		signedUsd, planCost, boardHeaders } = helpers;
	const dollars = model.dollars;
	const { noTvl } = ledger;
	const leader = rows[0];
	const featuredFarm = featured && planFor(featured);
	const worked = unfiltered ? `<p><b>${protocol(leader, `#1 ${esc(leader.p.name)}`)}</b> · ${workedExample}</p>` : '';
	const checkTarget = { tab: 'model', section: 'checks' };
	const checksLink = link(checkCount + ' checks', checkTarget);
	const movers = RadarFarm.growthSensitivity(filtered, { fit, asOf: snapshot.as_of, ...settings, chain });
	const body = boardBody(shown, evidence.details, rules.matched, pins, tvlRange, { planFor, protocol, signedUsd, planCost, dollars });
	const headers = boardHeaders(columns, viewState.sort, viewState.dir, link);
	const boardTable = `<div class=scroll style="border-radius:8px"><table class=board><thead><tr>${headers}</thead><tbody>${body || `<tr><td colspan=${columns.length}>No matches.`}</tbody></table></div>`;
	const singleResult = !unfiltered && shown.length === 1;
	let radarLine = '';
	if (unfiltered) {
		const counts = model.radarSignals(rows, snapshot.as_of);
		const qualifies = count => count >= 2 && count < rows.length;
		const signals = [];
		const moves = [];
		if (qualifies(counts.recent)) signals.push(counts.recent + ' new in 30d');
		if (qualifies(counts.up)) moves.push('↑' + counts.up);
		if (qualifies(counts.down)) moves.push('↓' + counts.down);
		if (moves.length) signals.push('7d TVL move ≥25% · ' + moves.join(' '));
		if (signals.length) {
			radarLine = '<small id=radar-signals title="First-tracked dates and 7-day TVL changes across all ranked protocols"><b>Radar</b> · ' +
				signals.join(' · ') + '</small>';
		}
	}
	const verdicts = unfiltered ? farmVerdictLine(model.farmTally(rows.map(row => planFor(row)))) : '';
	const { watchOdds: userWatchOdds } = radarSettings;
	const watchOdds = userWatchOdds == null ? portfolioWatchOdds : userWatchOdds;
	const protocolForSlug = slug => protocol(bySlug.get(slug));
	const alertSettings = { ...settings, chain };
	const budget = Number(capitalBudget);
	const planForSlug = slug => planFor(bySlug.get(slug));
	const csv = csvLink(data, model, planFor, shown, radarSettings, RadarFarm.rowDecision, movers, pins);
	const options = { controls, disclosure, disclosures: openPanels, select, oddsInput, planFor, model };
	const metric = report => valueMetrics(report, ' / ');
	const auditLink = link(evidence.auditLink, { tab: 'audit' });
	const summary = unfiltered ? '' : scopeSummary(evidence, model, filtered, planFor);
	const { n, wins } = facts.capWins;
	const capComparison = !unfiltered && n ? `<span id=cap-comparison title="The numerator counts priced peers whose held-out model estimate is closer to their actual market cap than one quarter of pooled snapshot TVL."> · <b>Cap holdout</b> · ${wins}/${n} closer than 0.25× TVL</span>` : '';
	const vault = facts.vault;
	const vaultComparison = viewState.family === 'vault' && vault.n >= 10 && vault.wins > vault.n / 2
		? `<span id=vault-cap title="Vaults &amp; curators: grouped held-out cap estimates closer to actual cap than 0.25× pooled snapshot TVL."> · <b>Vault cap holdout</b> · Model closer in ${vault.wins}/${vault.n} vs 0.25× TVL</span>` : '';
	const radarStatus = captureView('3-filtered') && projectedRadarStatus(shown, alerts, radarSettings, planFor);
	const fields = {
		tradingCohort: link(`<span id=trading-cohort><b>${radar.priced.length} priced token groups</b> (cap holdouts)</span>`, { tab: 'trading' }),
		validation: unfiltered ? validationStrip(valueCheck, config.value_coverage, facts.capChecks, evidence, snapshot.protocols.length) : '',
		split: unfiltered ? capitalSplit(rows, viewState, planFor, pins, settings, watchOdds) : '',
		familySummary: familySummaryPanel(radar, model, protocolForSlug),
		worked, radarLine, capComparison, valueMix: unfiltered ? valueMixLine(rows, radar.families, model.valueMix) : '',
		rankStability: unfiltered ? rankStabilityLine(model.rankStability(rows, 20)) : '',
		covered, watch, parity, farmCount, typicalFarm: small(typicalFarm),
		launchLabel, holdout: metric(valueCheck), forward: metric(valueCheck.walkForward),
		oddsBasis: launch.fitted ? 'fitted' : `${settings.odds === undefined ? 50 : Number(odds)}% scenario`,
		checksLink, status: status(checks.length === passed),
		holdoutCheck: status(holdoutOK) + ` ${holdoutParity}`, digest,
		parityDetail: boardParityDetail(evidence.mismatchLayout, mismatches), search: esc(query),
		...ledger, checkLine, walkLine, launchLine,
		equality: mismatches.length === 0 ? '=' : '≠',
		noTvl: noTvl ? ' + ' + noTvl + ' without positive TVL' : '',
		...boardOptions(evidence.assumptionsLayout, filtered, settings, showRules, rules.panel, options),
		auditLinks: `${link('Model fit &amp; holdout checks', { tab: 'model' })} ${auditLink}`,
		csv,
		open: highlightsExpanded(highlightsOpen) ? ' open' : '', copyButton,
		pinCount: pins.size, pinsOnly: Boolean(pinnedOnly),
		filterContext: showRules || pinnedOnly ? `<aside class=filter-context>
			${unfiltered && !pinnedOnly ? '' : filterAudit(radar, viewState.family, shown.length)}
			${showRules ? `<details><summary>View URL</summary>${fragmentCaption()}</details>` : ''}</aside>` : '',
		featured: featuredPlan(evidence.featuredLayout, featured, featuredFarm, insights, verdicts, { protocol, planHeader, planSteps, dollars }, unfiltered ? facts.capChecks : undefined),
		summary,
		filteredTable: singleResult ? boardTable : '',
		boardTable: singleResult ? '' : boardTable,
		movers: !unfiltered ? '' : biggestMovers(movers, protocol, fit.score.w[3]),
		...boardAlerts(unfiltered, alerts, protocol, radarSettings, rows, alertSettings, config, budget, dollars,
			radar.priced, fit.blendWeight, vaultComparison, radarStatus),
		checklist: unfiltered ? '' : boardChecklist(evidence, watchRows, covered, watch, planForSlug),
	};
	return populate(layout, fields);
} // Board layout substitutions
// Render the evidence tabs from the shared report tables.
function evidenceView(tab, evidence, table, protocol) {
	const [description, headers, items] = evidence.tables[tab];
	const audit = tab === 'audit';
	const note = audit ? `${description} ${evidence.auditLine}` : description;
	const alignment = '<style>.trading tr>:nth-child(n+3),.aside tr>:nth-child(3),.audit tr>:not(:nth-child(2),:nth-child(3),:last-child){text-align:right}</style>';
	const cells = items.map(row => row.map((value, index) => audit && index === 1 ? protocol(value) : esc(value)));
	return `<h1>${evidence.tabLabels[tab]}</h1>${small(esc(note))}${table(headers, cells, tab)}${alignment}`;
}

function views(evidence, table, protocol, board, model) {
 return { board, model, ...Object.fromEntries(Object.keys(evidence.tables).map(tab =>
  [tab, () => evidenceView(tab, evidence, table, protocol)])) };
}

const layoutStyle = `<style>
.band{position:relative;
  height:4px;background:var(--gain);margin:4px 0;
  >*{position:absolute;background:var(--green)}
  i{right:0;height:100%;opacity:.4}
  b,em{width:2px;height:8px;top:-2px}
  em{background:var(--muted)}
}
.columns{display:grid;gap:16px;grid-template-columns:repeat(2,minmax(0,1fr))}
:is(.detail,.evidence,.build){align-items:start}
.steps{line-height:1.2;}
.steps :is(th,td){vertical-align:top}
.steps tbody th{background:none;}
@media all and (max-width: 1100px) {
  .shell{padding-inline:16px 16px}
  .stamp, nav { font-size: 13px; }
  .build,.evidence{grid-template-columns:minmax(0,1fr)}
}
@media (max-width: 800px) {
  main{padding-block:16px 16px}
  .topbar,nav{flex-wrap:wrap;}
  .topbar{padding-block:8px 8px}
  nav{width:100%;order:1;justify-content:flex-start}
  .detail>*{padding:8px}
}
@media (max-width: 640px) {
  .detail { grid-template-columns: 1fr; }
}
@media (min-width: 641px) {
  .steps tr>:nth-child(-n+4) { white-space: nowrap; }
}
.toolbar:has(#copy-view){position:relative}
:is(#copy-view,#plan-calendar){font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:4px;padding:5px 8px;cursor:pointer;white-space:nowrap}
#view-feedback{position:absolute;right:0;top:100%;z-index:3;padding:6px 8px;border:1px solid var(--line);background:var(--card)}
#view-feedback:empty{display:none}
#view-feedback:has(textarea){width:min(100%,580px)}
#view-feedback textarea{display:block;width:100%;min-height:3em;font:inherit}
#view-fragment,#view-invalid{font-size:13px;line-height:16px;overflow-wrap:anywhere}
#view-fragment:has(.rule-fragment) span{display:block}
</style>`.trimEnd();

function renderPage({ labels, state, invalid, views: tabs, view, link, getSelected, detail, setupWhatIf }) {
	document.querySelector('#tabs').innerHTML = markup(labels, ([tab, label]) =>
		link(label, { tab, selected: '', compare: '', section: '' }, state.tab === tab));
	const notice = invalid.length ? `<small id=view-invalid>Ignored link fields · ${esc(invalid.map(key => key || '(empty key)').join(', '))}</small>` : '';
	const selected = getSelected(state.selected);
	const showDetail = state.tab === 'board' && selected;
	if (showDetail) {
		view.innerHTML = layoutStyle + notice + detail(showDetail);
		setupWhatIf(showDetail);
		if (state.section === 'steps') document.getElementById('steps').scrollIntoView();
	} else view.innerHTML = layoutStyle + notice + tabs[state.tab]();
	const captureSections = { boardUnfiltered: 'validation-strip', boardMovers: 'biggest-movers',
		boardPortfolio: 'portfolio', boardComparison: 'compare' };
	const rendered = view.querySelectorAll('#validation-strip, #biggest-movers, #portfolio, #compare');
	const names = Array.from(rendered, element => element.id);
	const root = document.documentElement;
	root.dataset.boardDetail = Boolean(showDetail);
	for (const [key, id] of Object.entries(captureSections)) root.dataset[key] = names.indexOf(id) !== -1;
	if (state.tab === 'model' && state.section === 'checks') document.querySelector('#checks').scrollIntoView();
	document.documentElement.dataset.ready = 'true';
}

function signClass(value) {
  if (value < 0) return 'loss';
  return value > 0 ? 'gain' : '';
}

function moneyClass(amount) {
  return amount == null ? '' : signClass(RadarFarm.cents(amount));
}

function coloredMoney(tag, dollars, amount) {
  return `<${tag} class="${moneyClass(amount)}">${dollars(amount)}`;
}

const signedUsd = (dollars, amount) => coloredMoney('b', dollars, amount) + '</b>';
const moneyCell = (dollars, amount) => coloredMoney('td', dollars, amount);

const reachableOdds = odds => odds != null && odds <= 1 ? odds : null;
const thresholdOdds = odds => RadarFarm.thresholdOdds(odds);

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
	const controls = view.querySelector('.what-if');
	const [capitalInput, shareInput, result] = controls.elements;
	const fourPlans = 4 * stake;
	capitalInput.max = Math.max(100000, fourPlans);
	capitalInput.value = stake;
	shareInput.value = dropShare * 100;
	const renderFigures = () => {
		const amount = Number(capitalInput.value);
		const percent = shareInput.value;
		capitalInput.previousElementSibling.textContent = capital(amount);
		shareInput.previousElementSibling.textContent = `${percent}%`;
		result.innerHTML = populate(layout, figuresFor(amount, percent / 100));
	};
	controls.oninput = renderFigures;
	renderFigures();
}

function holdoutMetrics(heldOut, bands, median) {
	const inside = (x, lo, hi) => lo <= x && x <= hi;
	const diagnostics = heldOut.map(({ score, cap, expected }) => {
		const tests = score.flatMap(({ rate, test }) => test.map(([y, s]) => ({ y, s, rate })));
		const positive = tests.filter(t => t.y), negative = tests.filter(t => !t.y);
		let wins = 0;
		for (const a of positive) for (const b of negative) wins += a.s > b.s ? 1 : a.s === b.s ? .5 : 0;
		const brier = key => tests.reduce((sum, t) => sum + (t[key] - t.y) ** 2, 0) / tests.length;
		const pairs = positive.length * negative.length;
		const auc = wins / pairs;
		const caps = cap.flatMap(({ bounds, test }) => test.map(([actual, prediction, flat]) =>
			[actual - prediction, actual - flat].concat([bounds])));
		const miss = column => Math.exp(median(caps.map(errors => Math.abs(errors[column]))));
		const counts = bands.map((_, j) => caps.filter(([error, , bounds]) => inside(error, ...bounds[j])).length);
		const scoreStats = [auc, brier('s'), brier('rate')];
		const stats = scoreStats.concat(miss(0), miss(1), counts, tests.length, caps.length);
		const matches = stats.filter((metric, i) => Math.abs(metric - expected[i]) < 1e-12).length;
		return { stats, matches, n: caps.length };
	});
	const matched = diagnostics.reduce((sum, fold) => sum + fold.matches, 0);
	const measured = diagnostics.reduce((sum, fold) => sum + fold.stats.length, 0);
	return { diagnostics, holdoutOK: matched === measured, holdoutParity: `Holdout metric matches: ${matched}/${measured}` };
}

function farmStressTable(table, planFor, { drop_share }, signed, row, plan) {
	const alternatives = [10000, 25000, 100000].filter(d => d !== plan.stake).slice(0, 2);
	const scenarios = [plan, ...alternatives.map(deposit => planFor(row, { deposit }))];
	const stress = [[1, 1], [1, 2], [.5, 1], [.5, 2]];
	return table(['Capital', ...stress.map(([share, cost]) => `${pct(share * drop_share)} · ${cost}× cost`)],
		scenarios.map(({ stake, drop, all_in }, i) => [`${capital(stake)}${i === 0 ? ' (plan)' : ''}`,
			...stress.map(([share, cost]) => signed(drop * share - all_in * cost))]), 'stress');
}

function sensitivityTable(table, columns, dollars, anchorOdds, compact) {
 const { autoCap } = columns[1][0];
 const labels = ['½× Auto', 'Auto', '2× Auto'];
 const headers = [compact ? 'Odds' : 'Launch odds', ...columns.map(([{ capital }], i) =>
  `${labels[i]}${compact ? ' ' : ' · '}${dollars(capital)}${capital > autoCap ? ' †' : ''}`)];
 const scenarios = columns[0].map((_, i) => columns.map(plans => plans[i]));
 const rows = scenarios.map(plans => [pct(plans[0].launch_odds), ...plans.map(({ net, verdict }) => {
  const checkmark = net >= 0 ? ' <i>✓</i>' : '';
  const amount = signedUsd(dollars, net);
  return `<span title="${verdict.toUpperCase()}">${amount}${checkmark}</span>`;
 })]);
 const changes = plans => plans.slice(1).filter((plan, i) => plan.verdict !== plans[i].verdict).length;
 const countChanges = axis => axis.reduce((sum, plans) => sum + changes(plans), 0);
 const oddsChanges = countChanges(columns), capitalChanges = countChanges(scenarios);
 const driver = !oddsChanges && !capitalChanges ? 'Verdict holds across the grid.'
  : oddsChanges === capitalChanges ? `Both inputs change the verdict equally (${oddsChanges} each).`
  : `Most verdict changes come from ${oddsChanges > capitalChanges ? 'launch odds' : 'capital'} (${Math.max(oddsChanges, capitalChanges)} vs ${Math.min(oddsChanges, capitalChanges)}).`;
 const basis = compact ? `Auto at ${pct(anchorOdds, 2)} · cap ${dollars(autoCap)} (min of 1% TVL and $100K).`
  : `Auto picks the highest tested net at ${pct(anchorOdds, 2)} odds. Cap ${dollars(autoCap)} (lower of 1% of TVL and $100K).`;
 const capNote = columns[2][0].capital > autoCap ? (compact ? ' † Above cap.' : ' † Above Auto cap.') : '';
 return `<small id=auto-cap-note>${basis}${capNote}</small>` + table(headers, rows, 'sensitivity') +
  `<small title="Verdict changes between adjacent scenarios along each input">${compact
    ? `Verdict changes · odds ${oddsChanges}, capital ${capitalChanges} · ✓ Breaks even`
    : `${driver} ✓ At or above break-even.`}</small>`;
}

function planSteps(stepLayout, { target_cover }, { dollars, mins }, plan, steps = plan.execution, limit, progress, notes = '') {
	const { research } = plan;
	const totals = steps !== plan.execution ? populate(stepLayout.research, {
		cost: dollars(research.cost), time: mins(research.min), all: dollars(research.all)
	}) : populate(stepLayout.totals, { deposit: capital(plan.eligible), cutoff: dollars(target_cover * plan.all_in) });
	const rows = steps.slice(0, limit).map((step, index) => {
		const { preview, usd, min, when, condition: text } = step;
		const condition = esc(text);
		const duration = limit ? `${min} minutes` : mins(min);
		const timing = `${esc(when)} · ${duration}`;
		const tracked = progress?.steps[index];
		const check = tracked ? `<td class=step-check><input type=checkbox id=step-done-${index} data-step-id="${esc(tracked.id)}" aria-label="${esc(tracked.id)} completed" aria-description="${tracked.status}${tracked.date ? ' · ' + tracked.date : ''}"${tracked.status === 'done' ? ' checked' : ''}></td>` : '';
		return populate(stepLayout.row, { ...step, check, timing, fee: dollars(usd),
			condition: limit && preview ? populate(stepLayout.folded, { preview, condition }) : condition });
	}).join('');
	let status = '';
	if (progress) {
		const { done, next, remaining, overdue } = progress;
		const action = next ? `${esc(next.id)} ${next.date ? 'due ' + next.date : '(if rewarded)'}` : 'All steps complete';
		status = `<small id=step-progress role=status><b>Progress ${done}/${steps.length}</b> · ${next ? 'next: ' : ''}${action} · ${dollars(remaining)} still to deploy · ${overdue} overdue</small>`;
	}
	return totals + status + notes + populate(stepLayout.table, { rows, checkHeader: progress ? '<th scope=col class=step-check aria-label=Done></th>' : '' });
}

function exitWatch(plan, row, snapshot, usd) {
 const readings = RadarFarm.exitTriggers(plan, row, snapshot).map(({ name, current, threshold, headroom, status }) => {
  const label = name === 'tvl' ? 'TVL' : name;
  if (name === 'cap' && current == null) return 'cap n/a until token';
  if (headroom == null) return `${label} n/a`;
  const odds = name === 'odds';
  const reading = odds ? `${+(100 * current).toFixed(2)}%` : usd(current);
  const margin = Math.round(100 * (odds ? headroom : headroom / threshold));
  const gap = threshold || odds ? `${margin >= 0 ? '+' : ''}${margin}${odds ? ' pp' : '%'}` : usd(headroom);
  const limit = { tvl: 'floor', odds: 'exit', cap: 'ceiling' }[name];
  return `${label} ${reading} vs ${plan.exit[name]} ${limit} (${gap}) ${status}`;
 });
 return `<small id=exit-watch role=status><b>Exit watch</b> · ${readings.join(' · ')}</small>`;
}

function delayLine(plan, row, dollars) {
 const { scenarios, flip } = RadarFarm.delayCost(plan, row, [1, 2, 4]);
 const costs = scenarios.map(({ week, net }) => `+${week} wk ${dollars(net - plan.net)}`);
 const verdict = flip ? `${flip.verdict.toUpperCase()} at +${flip.week} wk` : 'no FARM flip';
 return `<small id=delay-cost><b>Delay cost</b> · ${costs.join(' · ')} · ${verdict}</small>`;
}

function modelView(evidence, example, planFor, protocol, {
 status, checks, checkCount, checkLine, walkLine, launchLine, holdoutOK, holdoutParity,
 diagnostics, table, termCheck, valueCheck
}) {
 const { report, bands, descriptions } = evidence;
 const { layout } = report;
 const checksPanel = populate(evidence.checksLayout, {
  checks: markup(checks, ([ok, info], i) => `<li>${status(ok)} ${evidence.checkLabels[i]}<code>${esc(info || '')}</code></li>`),
  example: example && planFor(example) === example.plan ? `<p>${protocol(example)} ${badge(example.plan.verdict)} · ${esc(evidence.farmTrap.note)}</p>` : ''
 });
 return populate(layout, {
  holdoutCheck: `${status(holdoutOK)} · ${holdoutParity}`, browser: checksPanel, checkCount, checkLine, walkLine, launchLine,
  ...modelTables(diagnostics, report.splits, descriptions, bands, reportTable.bind(null, evidence.tableLayout)),
  termEvidence: termEvidence(termCheck, valueCheck, table)
 });
}

const valueMetrics = ({ miss, inside, rho }, gap = '/') => [fixed(miss) + '×', pct(inside, 1), fixed(rho)].join(gap);

function valueEvidence(evidence, valueCheck) {
 const walk = valueCheck.walkForward;
 return {
  checkLine: populate(evidence.checkLine, { ...valueCheck, miss: fixed(valueCheck.miss, 1),
   inside: pct(valueCheck.inside, 1), rho: fixed(valueCheck.rho) }),
  walkLine: populate(evidence.walkLine, { n: walk.n, model: valueMetrics(walk),
   flat: valueMetrics(walk.baseline), holdout: valueMetrics(valueCheck.baseline) })
 };
}

function launchEvidence(launch, evidence) {
 if (!launch.n) return evidence.launchUnavailable;
 const splits = Object.values(launch.check);
 return populate(evidence.launchLine, {
  title: esc(splits.map(s => s?.fifths.map(b => b && `${pct(b.predicted, 1)}/${pct(b.observed, 1)} n=${b.n}`).join(', ') || '—').join(' · ')),
  results: splits.map(s => s ? `n=${s.n} ${fixed(s.brier, 3)}/${fixed(s.baseline, 3)} Brier · ${fixed(s.auc, 3)} AUC` : 'unavailable').join(' · Walk-forward ')
 });
}

function modelTables(diagnostics, splits, descriptions, bands, reportTable) {
	const odds = diagnostics.map(({ stats: [auc, brier, flat] }, i) =>
		[[splits[i], descriptions[i]], fixed(auc, 3) + ' / 0.500', fixed(brier, 3) + ' / ' + fixed(flat, 3)]);
	const capTests = reportTable([['Measured', ...splits], [
		['Cap miss / flat', ...diagnostics.map(({ stats }) => `${fixed(stats[3], 3) + '×'} / ${fixed(stats[4], 3) + '×'}`)],
		...bands.map(({ label }, i) => [label].concat(diagnostics.map(({ stats, n }) =>
			[pct(stats[i + 5] / n, 1), `${stats[i + 5]}/${n}`])))
	]]);
	const wins = diagnostics.filter(({ stats: [auc, brier, flat] }) => auc > .5 && brier < flat).length;
	return { capTests, verdict: wins >= 2 ? 'KEPT' : 'SHIPPED · MISSED AUDIT', odds: reportTable(['Split|AUC / flat|Brier / flat', odds]) };
}

function farmBasket(farms, remaining, planFor, protocol, { dollars, mins }) {
 const basket = [], totals = { stake: 0, minutes: 0, net: 0 };
 for (const row of farms) {
  const { stake, minutes, net } = planFor(row);
  if (stake > remaining || net <= 0) continue;
  remaining = remaining - stake;
  totals.stake += stake;
  totals.minutes += minutes;
  totals.net += net;
  basket.push(protocol(row, `${esc(row.p.name)} ${capital(stake)}`));
 }
 const basketTotals = basket.length ? `<b>${capital(totals.stake)}</b> capital · ${mins(totals.minutes)} hands-on<br><b>${dollars(totals.net)} expected net</b>` : '';
 return { basket: basket.join(' · ') || 'No FARM fits.', basketTotals };
}

const signedMove = n => `${n > 0 ? '+' : '−'}${fixed(Math.abs(n), 1)}%`;
const alertDisplay = {
  farm: {
    label: 'FARM threshold',
    trigger(change) {
      const relation = change === 0 ? 'from' : change > 0 ? 'above' : 'below';
      return [`${fixed(100 * Math.abs(change))} pp`, `${relation} FARM threshold`];
    }
  },
  watch: { label: 'Watchlist odds', trigger: odds => [pct(odds, 2), 'watchlist break-even · below launch odds'] },
  tvl: { label: '7d TVL move', trigger: move => [signedMove(move), '7d TVL · largest absolute move'] },
  age: {
    label: 'Newest tracked',
    trigger(days) { return [`${days} day${days === 1 ? '' : 's'}`, 'newest tracked']; }
  }
};
function alertText(rule, value) {
  const [metric, reason] = alertDisplay[rule].trigger(value);
  return metric + (rule === 'age' ? ' · ' : ' ') + reason;
}
// Action wording is shared by the full panel and the compact strip.
function actionText({ row, rule, value, plan, action }, dollars) {
 const { kind, gap, caution, cover } = action, { capital: amount, net, launch_odds: odds } = plan;
 if (kind === 'recheck') return rule === 'age' ? `Re-check · verify eligibility for ${dollars(amount)} capital plan` :
  `Re-check · TVL ${signedMove(value)} in 7 days · ${capital(row.v.implied)} implied value`;
 const basis = rule === 'watch' ? 'watch' : 'launch';
 const percent = rule === 'watch' ? `${+fixed(100 * odds)}%` : pct(odds, 2);
 const expectedNet = `${net > 0 ? '+' : ''}${dollars(net)} expected net at ${percent} ${basis} odds`;
 if (kind === 'farm') return `Farm · ${dollars(amount)} capital · ${expectedNet}`;
 if (gap != null) return `Watch · needs ${thresholdOdds(gap).slice(0, -1)} pp more ${basis} odds for ${net < 0 ? 'break-even' : 'FARM'} at this capital`;
 if (caution) return `Watch · caution blocks FARM · ${expectedNet}`;
 return `Watch · ${expectedNet} · reward <${cover}× cost at 100% odds`;
}

const radarFields = [
 ['farmWindow', 'FARM window (pp)', 100, 5],
 ['tvlMove', 'Min. 7d TVL move (%)', Infinity, 0],
 ['watchOdds', 'Watch launch odds (%)', 100],
 ['watchShare', 'Watch depositor share (%)', 100]
];

function radarParameters(state, share) {
 return Object.fromEntries(radarFields.map(([key, , max, fallback = key === 'watchShare' ? share : undefined]) => {
  const value = state[key]?.trim() ? +state[key] : NaN;
  return [key, Number.isFinite(value) && value >= 0 && value <= max ? value : fallback];
 }));
}

function radarNote(parameters, defaultShare) {
 const { farmWindow, tvlMove, watchOdds, watchShare } = parameters;
 if (defaultShare !== undefined) {
  const defaults = radarParameters({}, defaultShare);
  if (radarFields.every(([key]) => parameters[key] === defaults[key])) return '';
 }
 return `FARM ≤${farmWindow} pp · |7d TVL| ≥${tvlMove}% · Watch ${watchOdds == null ? 'plan odds' : watchOdds + '% launch odds'} / ${watchShare}% depositor share`;
}

function alertStrip(alerts, protocol, parameters, defaultShare, dollars) {
  if (alerts.length === 0) return '';
  const groups = new Map();
  for (const alert of alerts) {
    if (!groups.has(alert.rule)) groups.set(alert.rule, []);
    groups.get(alert.rule).push(alert);
  }
  const sections = Array.from(groups, ([rule, items]) => {
    const links = items.map(item => {
      const title = [alertText(rule, item.value), actionText(item, dollars)].join(' · ');
      return `<span title="${esc(title)}">${protocol(item.row)}</span>`;
    }).join(' / ');
    return `<span data-rule=${rule}><b>${alertDisplay[rule].label}</b> ${links}</span>`;
  });
  const aside = `<aside id=alert-strip aria-label="Radar alerts"><b>Radar alerts</b>${sections.join('')}</aside>`;
  return aside + small(radarNote(parameters, defaultShare));
} // The board places the parameter note beside the strip.
function projectedRadarStatus(shown, alerts, parameters, planFor) {
 const { farmWindow, tvlMove, watchOdds, watchShare } = parameters;
 const watchPlan = row => planFor(row, { odds: watchOdds == null ? undefined : watchOdds / 100, share: watchShare / 100 });
 const readings = markup(shown, row => {
  const { launch_odds: odds, farm_odds: cutoff } = planFor(row);
  const { change_7d: move } = row.p;
  const { age } = row.v;
  const eligible = new Set(RadarValue.radarAlerts([row], (entry, scenario) =>
   scenario ? watchPlan(entry) : planFor(entry), parameters).map(({ rule }) => rule));
  const triggered = new Set(alerts.filter(alert => alert.row === row).map(({ rule }) => rule));
  const status = (rule, miss) => triggered.has(rule) ? 'Alert' : eligible.has(rule) ? 'Outside top 2' : miss;
  const gap = odds - cutoff;
  const [farmGap] = alertDisplay.farm.trigger(gap);
  const farmReading = cutoff == null ? '—' : `${farmGap}${gap ? (gap > 0 ? ' above gate' : ' below gate') : ''}`;
  const farmDistance = `${fixed(Math.abs(gap) * 100 - farmWindow, 2)} pp to window`;
  const watch = row.watch ? watchPlan(row) : null;
  const watchBreakEven = watch && watch.break_even_odds;
  const watchGap = watchBreakEven == null ? 0 : 100 * (watchBreakEven - watch.launch_odds);
  const watchDistance = watchGap === 0 ? 'At odds gate' : `${fixed(watchGap, 2)} pp above gate`;
  const tvlDistance = `${fixed(tvlMove - Math.abs(move), 1)} pp to go`;
  const watchGate = watchOdds == null ? 'plan odds' : `${watchOdds}%`;
  const rules = [
   ['farm', 'FARM window', `≤${farmWindow} pp`, farmReading, cutoff == null ? 'Unreachable' : status('farm', farmDistance)],
   ['watch', 'Watch break-even', `<${watchGate} · ${watchShare}% share`, watchBreakEven == null ? '—' : pct(watchBreakEven, 2),
    !row.watch ? 'Off watchlist' : watchBreakEven == null ? 'No break-even' : status('watch', watchDistance)],
   ['tvl', '|7d TVL move|', `≥${tvlMove}%`, Number.isFinite(move) ? (move ? signedMove(move) : '0%') : '—',
    Number.isFinite(move) ? status('tvl', tvlMove > Math.abs(move) ? tvlDistance : 'Flat') : 'No 7d reading'],
   ['age', 'Tracked age', '2 newest', age == null ? '—' : `${age} days`, age == null ? 'No tracking date' : status('age')]
  ];
  const columns = ['Rule', 'Threshold', 'Now', 'Status'];
  return `<table class=radar-status>${shown.length === 1 ? '' : `<caption>${esc(row.p.name)}</caption>`}
   <thead><tr>${markup(columns, label => `<th scope=col>${label}</th>`)}</tr></thead>
   <tbody>${markup(rules, ([rule, label, gate, reading, state]) => `<tr data-status-rule=${rule}>
    <th scope=row>${esc(label)}</th><td>${esc(gate)}</td><td><b>${esc(reading)}</b></td>
    <td><span class="capture-chip${triggered.has(rule) ? ' active' : ''}">${esc(state)}</span></td></tr>`)}</tbody></table>`;
 });
 return {
  heading: shown.length === 1 ? ` · ${esc(shown[0].p.name)} status` : '',
  readings
 };
}

function alertPanel(alerts, protocol, parameters, dollars, vaultComparison = '', radarStatus) {
 const controls = markup(radarFields, ([key, label, max]) =>
  `<label>${label}<input data-field=${key} type=number min=0${max === Infinity ? '' : ' max=' + max} step=any value="${parameters[key] ?? ''}"${key === 'watchOdds' ? ' placeholder=Plan' : ''}></label>`);
 const counts = { farm: 0, watch: 0, recheck: 0 };
 let funding = 0;
 for (const { plan, action } of alerts) {
  counts[action.kind]++;
  if (action.kind === 'farm') funding += plan.capital;
 }
 const totals = `${counts.farm} farm / ${counts.watch} watch / ${counts.recheck} re-check alerts`;
 const alertItems = markup(alerts, alert => {
  const { rule, value, row } = alert;
  const [metric, reason] = alertDisplay[rule].trigger(value);
  const trigger = `<small class=alert-trigger><b>${metric}</b> <span>${reason}</span></small>`;
  const action = `<small class=next-action>${esc(actionText(alert, dollars))}</small>`;
  return `<li data-rule=${rule}>${protocol(row)}${trigger}${action}</li>`;
 });
 const heading = radarStatus?.heading ? `<span class=radar-status-title>${radarStatus.heading}</span>` : '';
 const thresholds = radarStatus?.readings
  ? `<div id=radar-parameters>${radarStatus.readings}${vaultComparison}</div>`
  : `<small id=radar-parameters>${radarNote(parameters)}${vaultComparison}</small>`;
 return `<aside class="panel alerts" aria-labelledby=radar-alerts><h2 id=radar-alerts>Radar alerts${heading}</h2>
 ${thresholds}
 <div class=radar-fields>${controls}</div>
 <small>Across ranked protocols · Up to 2 per rule · Ties by slug</small>
 <small id=act-now><b>Act now</b> · ${totals} · <b>${dollars(funding)}</b> total farm capital</small>
 <ol>${alertItems}</ol></aside>`;
}

const portfolioHref = 'data:text/csv;charset=utf-8,';
const stressColumns = ['stress_odds_basis', 'stress_launch_odds_pct', 'airdrop_token_price_change_pct',
 'stress_expected_net_usd', 'base_price_break_even_odds_pct'];
const blankStress = stressColumns.map(() => '');

function scheduleBlock({ actions, weeks }, dollars, workload) {
 const csv = [
  'kind,day_offset_days,week,protocol,action,amount_with_unit,cost_usd,hands_on_minutes,hands_on_hours,plan_timing,checkpoint',
  ...actions.map(a => ['action', a.day, a.week, csvCell(a.protocol), csvCell(a.action), csvCell(a.amount),
   a.cost.toFixed(2), a.minutes, '', csvCell(a.when), csvCell(a.checkpoint)].join(',')),
  ...weeks.map(w => [w.week == null ? 'claim_total' : 'week_total', '', w.week, '', '', '',
   w.cost.toFixed(2), '', w.hours.toFixed(6), '', ''].join(','))
 ].join('\r\n');
 const positions = [...Map.groupBy(actions, a => a.slug).values()];
 const preview = markup(positions.slice(0, 2), entries => {
  const timing = Map.groupBy(entries, a => a.when === 'Pre-fund' ? 'Day 0' : a.when);
  const review = entries.find(a => a.action === 'Review');
  return `<div>${small(`<b>${esc(review.protocol)}</b> · ${esc(review.checkpoint)}`)}${markup([...timing], ([when, group]) => {
   const recurring = when.startsWith('Weeks ');
   const first = group.filter(a => a.day === group[0].day);
   const work = first.map(a => a.action + (a.action === 'Fund' || when === 'Day 1' ? ' ' + a.amount : '')).join(' / ');
   const minutes = first.reduce((sum, a) => sum + a.minutes, 0);
   const checkpoint = first.find(a => a.action === 'Monitor')?.checkpoint;
   const fee = group[0].action === 'Exit' || when === 'If rewarded' ? ` · ${dollars(group[0].cost)} cost` : '';
   return small(`${esc(when)} · ${esc(work)}${fee} · ${minutes} min${recurring ? '/wk' : ''}${checkpoint ? ' · ' + esc(checkpoint) : ''}`);
  })}</div>`;
 });
 const runs = [];
 for (const { week, cost, hours } of weeks) {
  const previous = runs.at(-1);
  if (week != null && previous?.last === week - 1 && previous.cost === cost && previous.hours === hours) previous.last = week;
  else runs.push({ week, last: week, cost, hours });
 }
 const totals = runs.slice(0, 4).map(({ week, last, cost, hours }) => {
  const label = week == null ? 'If rewarded' : week === last ? `Week ${week}` : `Weeks ${week}–${last} each`;
  return `${label} ${dollars(cost)} / ${hours.toFixed(2)} h`;
 });
 const rate = workload.netPerHour === null ? '—' : dollars(workload.netPerHour);
 const summary = positions.length ? `<span id=funded-work title="Includes the conditional claim. Net uses base launch odds."><strong>Full-plan workload</strong> · ${RadarFarm.mins(workload.minutes)} hands-on · ${dollars(workload.fees)} gas &amp; fees · ${rate} expected net/h</span>` : '';
 return `<header><b>Funded schedule</b>${summary}<a download=schedule.csv href="${portfolioHref}${encodeURIComponent(csv)}">Schedule CSV</a></header>` +
  (positions.length ? `<div class=schedule-positions>${preview}</div>` +
   small(`Step cost / hands-on · ${totals.join(' · ')}${runs.length > totals.length || positions.length > 2 ? ' · More in Schedule CSV' : ''}`) : small('No funded positions'));
}

function stressBlock({ prices, odds, grid, breakEvenOdds }, dollars) {
 const pct = price => price === 0 ? 'Base (0%)' : `${price > 0 ? '+' : ''}${price}%`;
 const threshold = RadarFarm.thresholdOdds(breakEvenOdds);
 const checkpoint = threshold === 'never' ? '—' : threshold;
 const html = `<div><b>Funded budget stress</b><small>Expected net (USD) by airdrop token price</small>
  <small id=stress-break-even>Break-even launch odds at base price · <b>${checkpoint}</b></small></div>
  <div class=portfolio-scroll><table aria-label="Funded budget stress"><thead><tr><th scope=col>Launch odds</th>${markup(prices, price => `<th scope=col>${pct(price)}</th>`)}</tr></thead>
  <tbody>${markup(grid, (net, i) => `<tr><th scope=row>${odds[i] == null ? 'Base per plan' : odds[i] + '%'}</th>${
   markup(net, value => coloredMoney('td', dollars, value) + '</td>')}</tr>`)}</tbody></table></div>`;
 const csv = grid.flatMap((net, i) => net.map((value, j) =>
  ['budget_stress', ...Array(10).fill(''), odds[i] == null ? 'model_per_plan' : 'fixed',
   odds[i], prices[j], value.toFixed(2), ''].join(',')));
 csv.push(['budget_break_even', ...Array(14).fill(''), checkpoint === '—' ? '' : checkpoint.slice(0, -1)].join(','));
 return { html, csv };
}

function splitWatchNote({ name, step, net, odds }, scenario, dollars) {
 const percent = Number((100 * odds).toFixed(2)) + '%';
 const tranche = capital(step);
 const magnitude = net > -1 ? Math.abs(net) : Math.round(-net);
 const loss = dollars(magnitude).replace(/\.00$/, '');
 const caption = `First ${tranche} at ${percent} launch odds yields ${dollars(net)} expected net`;
 return `<span class=split-note title="${caption}">${esc(name)} −${loss}/${tranche} at ${percent}, funded at ${scenario}% in Portfolio.</span>`;
}

function capitalSplit(rows, budgets, planFor, pins, settings, watchOdds) {
 const { splitBudget, capitalBudget } = budgets;
 const scenario = { ...settings, scenarioOdds: watchOdds / 100 };
 const { funded } = RadarFarm.allocateBudget(rows, Number(capitalBudget), scenario);
 const explainRows = [];
 for (const { row } of funded) {
  if (RadarFarm.rowDecision(row, planFor(row)).startsWith('Watch ')) explainRows.push(row);
 }
 const split = RadarFarm.allocateCapital(rows, Number(splitBudget), { pins, planFor, explainRows });
 const { allocation, capital: invested, expectedNet, allIn } = split;
 const dollars = RadarFarm.dollars;
 const reasons = new Set(allocation.map(position => position.stop));
 const limits = { budget: 'Budget stops the next $5K.', cap: 'Next $5K exceeds the cap.', net: 'Next $5K adds no net.' };
 const exclusion = reasons.size === 1 && reasons.has('cap') && split.excluded;
 const watchNote = exclusion ? splitWatchNote(exclusion, watchOdds, dollars) : '';
 let stop = watchNote;
 if (!stop) {
  if (allocation.length === 0) stop = 'No eligible farm plans.';
  else if (reasons.has('budget')) stop = limits.budget;
  else stop = reasons.size === 1 ? limits[allocation[0].stop] : 'Caps or lower net stop the next $5K.';
 }
 const cell = (label, amount, net) => `<tr><th scope=row>${label}</th><td>${capital(amount)}</td><td>${signedUsd(dollars, net)}</td></tr>`;
 const title = +splitBudget === 100_000 ? 'Split $100K' : 'Split capital';
 const flags = [allocation.length <= 1 && ' data-compact', watchNote && ' data-watch-note'].filter(Boolean).join('');
 return `<section id=capital-split class=panel aria-labelledby=split-title${flags}>
  <header><h2 id=split-title>${title}</h2><input type=number data-field=splitBudget aria-label="Split budget in USD" min=0 step=.01 value="${esc(splitBudget)}"></header>
  <table><thead><tr><th scope=col>Protocol</th><th scope=col>Capital</th><th scope=col>Exp. net</th></tr></thead>
  <tbody>${markup(allocation, ({ name, capital, expectedNet, stop }) =>
    cell(`<span title="${esc(name)} · ${limits[stop]}">${esc(name)}</span>`, capital, expectedNet))}</tbody>
  <tfoot>${cell('Total', invested, expectedNet)}</tfoot></table>
  <small>All-in ${dollars(allIn)}<br>${stop}</small></section>`;
}

function portfolioOverview(plans, rows, settings, groups) {
 const { portfolioExitWatch, usd } = RadarFarm;
 const { counts, nearest, positions } = portfolioExitWatch(plans, rows, radarData.snapshot);
 let watch = `<b>Exit watch</b> · ${positions.length} funded ${positions.length === 1 ? 'plan' : 'plans'} · ${counts.ok} ok · ${counts.near} near · ${counts.hit} hit`;
 if (nearest) {
  const { slug, protocol, trigger: { name, current, threshold, headroom } } = nearest;
  const odds = name === 'odds';
  const label = name === 'tvl' ? 'TVL' : name;
  const limit = { tvl: 'floor', odds: 'exit', cap: 'ceiling' }[name];
  const reading = odds ? `${+(current * 100).toFixed(2)}%` : usd(current);
  const gap = odds ? `${+(Math.abs(headroom) * 100).toFixed(2)} pp`
   : threshold ? `${+(Math.abs(headroom) * 100 / threshold).toFixed(2)}%` : usd(Math.abs(headroom));
  watch += ` · nearest ${esc(protocol)} ${label} ${reading} vs ${plans.get(slug).exit[name]} ${limit} (${headroom >= 0 ? '+' : '−'}${gap})`;
 }
 const pills = groups.map(({ slugs }) => {
  const statuses = new Set(positions.filter(({ slug }) => slugs.includes(slug)).map(({ status }) => status));
  const status = ['ok', 'near', 'hit'].findLast(level => statuses.has(level));
  return status ? ` <span class="exit-pill ${status}" title="Worst exit status among funded plans in this group">${status}</span>` : '';
 });
 return { watch, pills, nextWeeks: portfolioScheduleLine(plans, radarData.snapshot.as_of),
  exposure: portfolioExposureLine(plans, rows) };
}

function portfolioExposureLine(plans, rows) {
 const { capital: funded, chains, families, protocols, largest, cap, concentrated } = RadarFarm.portfolioExposure(plans, rows);
 const label = '<b>Exposure</b>';
 if (!largest) return label + ' · No funded capital';
 const familyNames = new Map(radarData.tables.families);
 const share = (name, value) => `${esc(name)} ${+value.toFixed(1)}%`;
 const chain = chains.map(({ name, share: value }) => share(name, value)).join(', ');
 const family = families.map(({ name, share: value }) => share(shortFamilies[name] || familyNames.get(name) || name, value)).join(', ');
 const protocol = protocols.map(({ name, share: value }, i) => (i ? '' : 'largest ') + share(name, value)).join(', ');
 const flag = concentrated ? 'Concentrated' : 'Within cap';
 return `${label} · ${capital(funded)} funded · ${chain} · ${family} · ${protocol} · <span title="${cap}% single-position cap">${flag}</span>`;
}

function portfolioScheduleLine(plans, asOf) {
 const { weeks, firstExit, minutes } = RadarFarm.portfolioSchedule(plans, asOf);
 const { dollars, mins } = RadarFarm;
 const summaries = [];
 const runs = [];
 weeks.forEach((steps, i) => {
  const summary = weekSummary(steps);
  const previous = runs[runs.length - 1];
  if (previous && previous.summary === summary) previous.last = i + 1;
  else runs.push({ first: i + 1, last: i + 1, summary });
 });
 for (const { first, last, summary } of runs) {
  summaries.push(`wk${first === last ? first : `${first}–${last} each`} ${summary}`);
 }
 if (firstExit) summaries.push(`first exit ${firstExit}`);
 summaries.push(`hands-on ${mins(minutes)}`);
 return `<b>Next 4 weeks</b> · ${summaries.join(' · ')}`;

 function weekSummary(steps) {
  if (!steps.length) return 'clear';
  const funded = steps.reduce((sum, step) => sum + step.capital, 0);
  const time = mins(steps.reduce((sum, step) => sum + step.min, 0));
  const actionCounts = new Map();
  for (const { action } of steps) actionCounts.set(action, (actionCounts.get(action) || 0) + 1);
  if (funded) {
   const deposits = actionCounts.get('Deposit');
   const deposit = deposits > 1 ? ` + deposit ×${deposits}` : deposits ? ' + deposit' : '';
   return `fund ${dollars(funded).replace(/\.00$/, '')}${deposit} (${steps.length} actions, ${time})`;
  }
  const actions = [...actionCounts].map(([action, count]) => action.toLowerCase() + (count > 1 ? ` ×${count}` : ''));
  const activity = actions.length <= 2 ? actions.join(' + ') : `${steps.length} actions`;
  return `${esc(activity)} (${time})`;
 }
}

function projectedFundedActions(funded, plans, [farm], settings, dollars) {
 const { thresholdOdds } = RadarFarm;
 return `<div id=funded-actions aria-label="Funded schedule next actions">${markup(funded.slice(0, 2), ({ protocol, capital, row }) => {
  const plan = plans.get(row.p.slug);
  const preflight = plan.execution.find(({ action }) => action === 'Preflight');
  const watchScenario = farm.slugs.some(slug => slug === row.p.slug) ? '' : `<span>${pct(settings.scenarioOdds)} watch scenario</span>`;
  return `<div><p class=funded-summary><b>${esc(protocol)}</b> <strong>${dollars(capital)}</strong>
   <span>FARM launch odds <b>≥${thresholdOdds(plan.farm_odds)}</b></span>${watchScenario}</p>
   <p><b>${esc(preflight.when)} ${esc(preflight.action.toLowerCase())}</b> · ${esc(preflight.condition)}</p></div>`;
 })}</div>`;
}

function budgetResult(rows, budget, settings, dollars, groups) {
 const { allocateBudget, farmPlan, fundedWork } = RadarFarm;
 const { funded, unfunded, expectedNet, noDropLoss } = allocateBudget(rows, budget, settings);
 const capital = RadarFarm.cents(budget - unfunded);
 const projected = captureView('3-filtered') && funded.length;
 const balance = projected && !unfunded ? '' : `Unfunded ${dollars(unfunded)} · `;
 const totals = `Funded ${dollars(capital)} · ${balance}Expected net at base odds ${dollars(expectedNet)} · No-airdrop loss ${dollars(noDropLoss)}`;
 const lines = funded.slice(0, 2).map(({ protocol, capital, expectedNet }) =>
  `${esc(protocol)} · ${dollars(capital)} capital · ${dollars(expectedNet)} expected net`);
 const more = funded.length > lines.length ? ` · ${funded.length - lines.length} more protocols in CSV` : '';
 const stress = stressBlock(RadarFarm.budgetStress(funded, settings), dollars);
 const csv = [
  ['budget_total', funded.length, '', capital.toFixed(2), '', '', expectedNet.toFixed(2), noDropLoss.toFixed(2), '', budget.toFixed(2), unfunded.toFixed(2), ...blankStress].join(','),
  ...funded.map(({ protocol, capital, expectedNet }) =>
   ['budget_funded', '', '', capital.toFixed(2), '', '', expectedNet.toFixed(2), '', csvCell(protocol), '', '', ...blankStress].join(',')),
  ...stress.csv,
  ''
 ].join('\r\n');
 const plans = new Map(funded.map(({ capital, row: { p, v } }) =>
  [p.slug, farmPlan(p, v, capital, settings.hour, settings.chain)]));
 const html = small(totals + more) + (projected ? projectedFundedActions(funded, plans, groups, settings, dollars) : '') +
  `<div>${markup(lines, small)}</div>`;
 const schedule = scheduleBlock(RadarFarm.budgetSchedule(funded, settings), dollars, fundedWork(plans, expectedNet));
 return { html, csv, schedule, stress: stress.html, ...portfolioOverview(plans, rows, settings, groups) };
}

function bindPortfolio(view, rows, settings, dollars, setBudget) {
 view.addEventListener('input', ({ target }) => {
  if (target.id !== 'capital-budget' || !target.value || !target.validity.valid) return;
  const capitalBudget = +target.value;
  history.replaceState(null, '', setBudget(String(capitalBudget)));
  const caption = view.querySelector('#view-fragment');
  if (caption) caption.innerHTML = fragmentText(location.hash);
  const current = settings();
  const { farm, watch: scenario } = RadarFarm.portfolioPlan(rows, current);
  const { html, csv, schedule, stress, watch, pills, nextWeeks, exposure } = budgetResult(rows, capitalBudget, current, dollars, [farm, scenario]);
  view.querySelector('#portfolio-exit-watch').innerHTML = watch;
  view.querySelector('#portfolio-schedule').innerHTML = nextWeeks;
  view.querySelector('#portfolio-exposure').innerHTML = exposure;
  pills.forEach((pill, index) => { view.querySelector(`[data-exit-group="${index}"]`).innerHTML = pill; });
  view.querySelector('#budget-result').innerHTML = html;
  view.querySelector('#stress-result').innerHTML = stress;
  view.querySelector('#schedule-result').innerHTML = schedule;
  const link = view.querySelector('.portfolio-export');
  link.href = portfolioHref + link.dataset.base + encodeURIComponent(csv);
 });
}

function boardAlerts(unfiltered, alerts, protocol, parameters, rows, settings, config, budget, dollars, priced, blendWeight,
 vaultComparison, radarStatus) {
 if (unfiltered) return {
  alertStrip: alertStrip(alerts, protocol, parameters, config.drop_share * 100, dollars),
  alerts: ''
 };
 return {
  alertStrip: '',
  alerts: alertPanel(alerts, protocol, parameters, dollars, vaultComparison, radarStatus) +
   portfolioBlock(rows, settings, parameters.watchOdds ?? 75, dollars, config.target_cover, budget, priced, config.ref_tvl, blendWeight)
 };
}

function portfolioBlock(rows, settings, scenarioPercent, dollars, targetCover, capitalBudget, priced, refTvl, blendWeight) {
 settings = { ...settings, scenarioOdds: scenarioPercent / 100 };
 const { farm, watch } = RadarFarm.portfolioPlan(rows, settings);
 const plans = [['Farm', farm], [`Watch → Farm at ${scenarioPercent}%`, watch]];
 const metrics = ({ capital, allIn, hours, modelNet, noDropLoss }) => {
  const spend = [capital, allIn].map(amount => `<td>${dollars(amount)}</td>`).join('');
  return spend + `<td>${hours.toFixed(2)} h</td>` + moneyCell(dollars, modelNet) +
    `</td><td>${dollars(noDropLoss)}</td>`;
 };
 const csv = [
  ['group,protocols,scenario_launch_odds_pct,capital_usd,all_in_cost_usd,hands_on_hours,expected_net_at_model_odds_usd,no_airdrop_loss_usd,protocol,budget_usd,unfunded_usd', ...stressColumns].join(','),
  ...plans.map(([, plan], i) => [i ? 'watch_to_farm' : 'farm', plan.slugs.length, i ? scenarioPercent : '',
   plan.capital.toFixed(2), plan.allIn.toFixed(2), plan.hours.toFixed(6), plan.modelNet.toFixed(2), plan.noDropLoss.toFixed(2), '', '', '', ...blankStress].join(',')),
  ''
 ].join('\r\n');
 const result = budgetResult(rows, capitalBudget, settings, dollars, [farm, watch]);
 var cutoff = 20;
 var backtest = RadarValue.valueBacktest(priced, cutoff);
 var backtestLine = '';
 if (backtest) {
  backtestLine = `<small id=value-backtest title="Hits among the largest observed market caps. The model ranks grouped out-of-fold values. The baseline ranks by snapshot TVL. More hits means the ranking finds more of the largest actual caps."><b>Cap holdout</b> · Top ${cutoff} hits · ${backtest.modelHits} model vs ${backtest.tvlHits} TVL (n=${backtest.n})</small>`;
 }
 const ablations = RadarModel.factorAblation(rows, cutoff, refTvl, blendWeight);
 let ablationLine = '';
 if (ablations.length) {
  const most = ablations.reduce((a, b) => b[1] < a[1] ? b : a);
  const overlaps = ablations.map(([factor, kept]) => `${factor} ${kept}/${cutoff}`).join(', ');
  ablationLine = `<small id=factor-ablation tabindex=0 title="Top ${cutoff} kept after removing each factor without refitting: ${overlaps}. The largest change is shown. TVL removal replaces the direct TVL multiplier with the model reference TVL."><b>Drop ${most[0]}</b> · ${most[1]}/${cutoff} kept</small>`;
 }
 return `<aside class="panel" id=portfolio aria-labelledby=portfolio-title>
  <header><h2 id=portfolio-title>Portfolio plan</h2>
  <small title="Loss assumes return of principal. Watch varies launch odds only. Farm also requires no caution.">All ranked · Auto max net · Manual capped at $100,000 or 1% TVL, whichever is lower</small>${ablationLine}
  <a class=portfolio-export download=portfolio.csv href="${portfolioHref}${encodeURIComponent(csv + result.csv)}" data-base="${encodeURIComponent(csv)}">Portfolio CSV</a></header>
  <div class=portfolio-proof><small id=portfolio-exit-watch role=status title="Funded plans at base launch odds. Nearest by percentage distance from its exit threshold.">${result.watch}</small>${backtestLine}</div>
  <small id=portfolio-schedule role=status>${result.nextWeeks}</small>
  <small id=portfolio-exposure role=status>${result.exposure}</small>
  <div class=portfolio-scroll><table class=portfolio-table><thead><tr>${markup([`Decision · Farm needs expected reward ≥ ${targetCover}× all-in`, 'Capital', 'All-in cost', 'Hands-on', 'Net at base odds', 'No-airdrop loss'],
   label => `<th scope=col>${label}</th>`)}</tr></thead><tbody>${markup(plans, ([label, plan], index) =>
    `<tr><th scope=row>${label} · ${plan.slugs.length} ${plan.slugs.length === 1 ? 'protocol' : 'protocols'}<span data-exit-group=${index}>${result.pills[index]}</span></th>${metrics(plan)}</tr>`
   )}</tbody></table></div>
  <div class=budget-controls><label for=capital-budget>Capital budget (USD)<input id=capital-budget type=number min=0 step=.01 value=${capitalBudget}></label>
  <small title="Base odds use the fitted probability when available or the default 50% scenario.">Farm first, then Watch → Farm · Ranked by expected net per dollar at base odds</small></div>
  <div id=budget-result>${result.html}</div>
  <section class=stress id=stress-result aria-label="Funded budget stress">${result.stress}</section>
  <section id=schedule-result aria-label="Funded schedule">${result.schedule}</section></aside>`;
}

function intervalBlock(row, plan, { miss, n, start, end }) {
 const { low, base, high, lowDecision, highDecision } = RadarFarm.valueInterval(row, { error: miss, plan });
 if (low == null) return '<div id=value-interval><div><small>Walk-forward implied value range unavailable · no scored records</small></div></div>';
 const money = value => '$' + value.toLocaleString('en-US');
 const flips = [[lowDecision, 'low'], [highDecision, 'high']].filter(([verdict]) => verdict !== plan.verdict);
 const decision = flips.map(([verdict, end]) => `Flips to ${verdict.toUpperCase()} at the ${end} end`).join(' · ');
 return `<div id=value-interval><div><small title="Walk-forward median miss ${miss}×. Lower miss means closer cap estimates. Scale the modeled reward by endpoint divided by base at fixed capital, odds and costs.">
  <b>Low</b> ${money(low)} · <b>Base</b> ${money(base)} · <b>High</b> ${money(high)} ·
  Walk-forward ~${miss.toFixed(2)}× median miss · ${n} priced records</small></div>
  <div><small>First-tracked ${start} to ${end} · <b>${decision || 'Decision holds across the range'}</b></small></div></div>`;
}

function comparisonTable(a, b, { left, right, gaps }, dollars, target) {
 const whole = amount => dollars(amount).replace(/\.00$/, '');
 const change = (amount, format) => amount == null ? '—' : (amount > 0 ? '+' : '') + format(amount);
 const cell = (value, delta) => {
  const amount = parseFloat(delta.replace(/[$,]/g, ''));
  return `${value} <span class="delta ${signClass(amount)}">(${delta})</span>`;
 };
 const odds = RadarFarm.thresholdOdds;
 const oddsGap = odds(left.odds) === 'never' || odds(right.odds) === 'never'
  ? null : 100 * (right.odds - left.odds);
 const rows = gaps.map(([term, delta]) =>
  [esc(term), whole(left.terms[term]), cell(whole(right.terms[term]), change(delta, whole))]);
 const netChange = cell(dollars(right.net), change(right.net - left.net, dollars));
 rows.push(
  ['<b>Implied value</b>', whole(left.implied), cell(whole(right.implied), change(right.implied - left.implied, whole))],
  ['Verdict', badge(left.verdict), badge(right.verdict)],
  ['Break-even odds', odds(left.odds), cell(odds(right.odds), change(oddsGap, n => fixed(n, 2) + ' pp'))],
  ['All-in cost', dollars(left.cost), cell(dollars(right.cost), change(right.cost - left.cost, dollars))],
  ['Expected reward', dollars(left.reward), cell(dollars(right.reward), change(right.reward - left.reward, dollars))],
  ['Expected net', dollars(left.net), netChange, left.net, right.net],
  ['Token-record %', pct(a.v.score, 1), cell(pct(b.v.score, 1), change(100 * (b.v.score - a.v.score), n => fixed(n, 1) + ' pp'))]);
 const gap = right.implied - left.implied; // Compare in the order of the displayed columns.
 const terms = gaps.slice().sort((a, b) => b[1] - a[1]);
 const signed = delta => change(delta, whole).replace(/^-/, '−');
 const term = ([label, delta]) => `${esc(label)} ${signed(delta)}`;
 const gain = terms[0][1] > 0 ? term(terms[0]) : '';
 const lastTerm = terms.at(-1);
 const offset = lastTerm[1] < 0 ? term(lastTerm) : '';
 const drivers = [gain, offset].filter(Boolean).join(' against ');
 const value = gap ? `${esc(b.p.name)} is worth ${gap > 0 ? signed(gap) + ' more' : whole(-gap) + ' less'}` : 'Implied values match';
 const sentence = (drivers ? `${value}, led by ${drivers}` : value) + '.';
 const sum = gaps.reduce((total, [, delta]) => total + delta, 0);
 const verdict = comparisonVerdict(a, b, left, right, target);
 const heading = ({rank, p}) => esc(`#${rank} ${p.name}`);
 const body = markup(rows, ([label, first, second, leftNet, rightNet]) => {
  const values = [[first, leftNet], [second, rightNet]];
  const columns = markup(values, ([value, net]) => `<td class="${moneyClass(net)}">${value}`);
  return `<tr><th scope=row>${label}${columns}`;
 });
 return {
  table: `<section id=compare class="panel wash">
  <table aria-label="Protocol comparison, changes are right minus left" aria-describedby=compare-notes><thead><tr><th scope=col
    title="Apply TVL, growth and age with a neutral token score, then restore the fitted score. Base &amp; other includes the reference, family, chains and haircut.">Value &amp; plan<th scope=col>${heading(a)}<th scope=col>${heading(b)} (Δ)</thead>
  <tbody>${body}</tbody></table></section>`,
  notes: `<aside id=compare-notes class="panel wash"><small id=compare-driver>${sentence} <span id=compare-sum>Deltas sum to ${signed(sum)}.</span></small>${verdict}</aside>`
 };
}

function comparisonVerdict(first, second, left, right, target) {
 const verdicts = [left.verdict, right.verdict];
 if (verdicts[0] === verdicts[1]) return '';
 const eitherSkips = verdicts.includes('skip');
 const [row, plan] = verdicts[0] === 'farm' ? [second, right] : [first, left];
 const minimum = eitherSkips ? 1 : target;
 const belowCutoff = plan => plan.net < (minimum - 1) * plan.cost;
 const coverage = position => {
  const ratio = fixed(position.reward / position.cost);
  return (Number(ratio) === minimum && belowCutoff(position) ? `&lt;${minimum}` : ratio) + '×';
 };
 const cutoff = eitherSkips ? 'break-even 1×' : `FARM cutoff ${target}×`;
 const cautionBlocksFarm = !eitherSkips && row.v.caution && !belowCutoff(plan);
 const reason = cautionBlocksFarm ? `Caution blocks FARM for ${esc(row.p.name)}.`
  : `Expected reward is ${[left,right].map(coverage).join(' vs ')} cost (${cutoff}).`;
 return '<small id=compare-verdict>' + reason + '</small>';
}

function calibrationChart(points, peers, row, model, bounds, coverage) {
 if (!points.length) return '';
 const { implied } = row.v;
 const level = 100 * coverage;
 const names = new Set(peers.map(({ p }) => p.slug));
 const values = points.flatMap(p => [p.actual, p.implied]).concat(implied);
 const lo = Math.floor(Math.log10(Math.min(...values)));
 const hi = Math.max(lo + 1, Math.ceil(Math.log10(Math.max(...values))));
 const unit = value => (Math.log10(value) - lo) / (hi - lo);
 const x = value => 22 + 72 * unit(value);
 const y = value => 61 - 55 * unit(value);
 const ticks = [...new Set([lo, Math.round((lo + hi) / 2), hi])].map(power => 10 ** power);
 const grid = ticks.map(value => `<path stroke="var(--line)" d="M0 ${y(value) - 6}H100"/>
  <path stroke="var(--line)" d="M${100 * unit(value)} 0V55"/>`).join('');
 const labels = ticks.map((value, index) => {
  const price = model.usd(value), anchor = index ? 'middle' : 'start';
  return `<text x="20%" y="${y(value) + 5}" text-anchor=end>${price}</text>
  <text x="${x(value)}%" y="74" text-anchor="${anchor}">${price}</text>`;
 }).join('');
 const [lower, upper] = bounds;
 const offset = bound => 55 * Math.log10(bound) / (hi - lo);
 const band = `0,${55 + offset(upper)} 100,${offset(upper)} 100,${offset(lower)} 0,${55 + offset(lower)}`;
 const sorted = points.slice().sort((a, b) => Number(names.has(a.slug)) - Number(names.has(b.slug)));
 const marks = sorted.map(p => {
  const peer = names.has(p.slug);
  return `<circle data-token="${esc(p.slug)}"${peer ? ' data-peer' : ''} cx="${x(p.actual)}%" cy="${y(p.implied)}"
    r="${peer ? 3.7 : 2.2}" fill="${peer ? '#176247' : '#788883'}" opacity="${peer ? 1 : .7}"><title>${esc(p.name)} · ${model.usd(p.actual)} observed · ${model.usd(p.implied)} implied · ${p.basis}</title></circle>`;
 }).join('');
 const miss = model.median(points.map(p => Math.abs(Math.log10(p.implied / p.actual))));
 const hits = points.filter(p => Math.round(lower * p.implied) <= p.actual && p.actual <= Math.round(upper * p.implied)).length;
 const caption = `n=${points.length} · median |log10 miss| ${miss.toFixed(3)} · ${(100 * hits / points.length).toFixed(1)}% inside pooled ${level}% band`;
 const oof = points.filter(p => p.basis !== 'in-sample').length;
 const basis = oof === points.length ? 'Grouped 5-fold out-of-fold' :
  oof ? `Grouped 5-fold out-of-fold (${oof}) · in-sample (${points.length - oof})` : 'In-sample';
 const selected = esc(row.p.name);
 return `<figure id=value-calibration><svg id=calibration-chart width="100%" height="78" font-size="13" role=img
  aria-label="${basis} implied value by observed market cap, log-log. Dashed parity line and pooled board band. Closest peers in green. ${selected} implied value ${model.usd(implied)}. ${caption}" data-low="${10 ** lo}" data-high="${10 ** hi}">
  <title>Implied value vs observed market cap</title>
  <svg x="22%" y="6" width="72%" height="55" viewBox="0 0 100 55" preserveAspectRatio="none">
    <polygon fill="#dce8e0" points="${band}"/>${grid}
    <path stroke="#536963" stroke-dasharray="3 2" vector-effect="non-scaling-stroke" d="M0 55L100 0"/>
  </svg>
  ${labels}<text transform="translate(11 34) rotate(-90)" text-anchor=middle>Implied $</text>
  ${marks}<line data-selected x1="22%" x2="27%" y1="${y(implied)}" y2="${y(implied)}" stroke="#985610" stroke-width="3"><title>${selected} · ${model.usd(implied)} implied</title></line>
  </svg><div><b>Value calibration</b><br>${basis}<br>
  <span title="Coverage uses the pooled board band and the plotted fit tokens.">Pooled board band</span> · <span title="Equal implied and observed values">┄ parity</span><br>
  <span class=gain>● Closest peers</span> · <span class=risk>━ Selected</span><br>Observed cap →</div>
  <figcaption id=calibration-stats>${caption}</figcaption></figure>`;
}

function detail(r, { evidence, model, config, planFor, planHeader, planSteps, farmFigures, oddsInput, compareWith,
 checkLine, launchLabel, priced, valueCheck, other, table, link, select, alerts, radarSettings, snapshot, done }) {
 const { details, plots, detailLayout } = evidence;
 const { usd, dollars } = model;
 const signed = n => signedUsd(dollars, n);
 const { p, v } = r, plan = planFor(r);
 const { as_of: asOf } = snapshot;
 const startDate = RadarFarm.addDays(asOf, 1);
 const events = RadarFarm.calendarEvents(plan, startDate);
 const progress = RadarFarm.stepProgress({ ...plan, startDate }, doneIds(done), asOf);
 const first = events[0], last = events.at(-1), monitor = events.find(({action}) => action === 'Monitor');
 const cautionNote = v.caution ? small(esc(v.caution)) : small(v.caution);
 const facts = details[p.slug], { cost, labor, carry, net_per_hour } = plan;
 const peers = model.closestPeers(priced, r);
 const peerRows = peers.map(({ p: peer, tvl, actual }) => [
  esc(peer.name), esc(peer.category), usd(tvl), usd(actual), `×${(actual / tvl).toPrecision(2)}`
 ]);
 const comparison = other && other !== r ? comparisonTable(r, other, compareWith(r, other), dollars, config.target_cover) : null;
 const farm = farmFigures(plan);
 const { inside, n } = valueCheck;
 const coverage = n ? `<b>${pct(inside, 1)}</b> (${Math.round(inside * n)}/${n})` : 'unavailable';
 const rankAudit = `<div id=rank-audit class=audit-strip>
  <div><span><b>Why this rank</b></span>${facts.auditInputs}</div>
  <div><span title="Central 80% of seeded bootstrap refit ranks">Refit ranks <b>${r.rlo}–${r.rhi}</b> · ${config.rank_refits} draws</span>
  <span title="Grouped holdout on priced records with fold-specific training bands">Held-out ${pct(config.value_coverage)} band hits ${coverage}</span>
  <span>Break-even odds <b>${farm.breakEvenOdds}</b></span><span>All-in cost <b>${farm.cost}</b></span></div>
 </div>`;
 const activeAlerts = [];
 for (const alert of alerts) {
  if (alert.row !== r) continue;
  const description = alertText(alert.rule, alert.value);
  activeAlerts.push(`<span data-rule=${alert.rule}>${description}</span>`);
 }
 const charges = [cost, labor, carry].map(value => moneyCell(dollars, -value));
 return populate(detailLayout, {
  ...facts, rankAudit, interval: intervalBlock(r, plan, evidence.valueIntervalError),
  alerts: activeAlerts.length ? activeAlerts.join(' · ') : 'None for this protocol',
  radarNote: small(radarNote(radarSettings, config.drop_share * 100)),
  back: link('← Back to board', {
   selected: '', compare: '', section: ''
  }),
  comparePicker: select('compare', 'Compare with', evidence.compare.filter(([slug]) => slug !== p.slug)), copyButton,
  checkLine, compare: comparison?.table ?? '', compareNotes: comparison?.notes ?? '',
  peers: table('Peer|Category|TVL|Mkt cap|Cap/TVL', peerRows, 'peers'),
  calibration: calibrationChart(model.calibrationPoints(priced), peers, r, model, valueCheck.band, config.value_coverage),
  score: pct(v.score, 1), route: esc(plan.chain), planBadge: badge(plan.verdict),
  oddsLabel: launchLabel,
  oddsInput: oddsInput(100 * plan.launch_odds), risk: esc(plan.risk), loss: signed(-plan.stress_usd), mechanism: badge(plan.mechanism),
  stressNote: esc(plan.stress), sunkCost: signed(-plan.all_in), caution: cautionNote,
  planHeader: planHeader(plan), steps: planSteps(plan, plan.execution, undefined, progress,
   exitWatch(plan, { p, v: { launch_odds: plan.launch_odds } }, snapshot, usd) + delayLine(plan, r, dollars)),
  research: plan.research ? planSteps(plan, plan.steps) : '',
  calendar: `${events.length} events · first ${first.date} ${first.action} · last ${last.date} ${last.action} · weekly monitor ×${monitor.weeks}`,
  sensitivityTable: sensitivityTable(table, model.farmSensitivity(p, { ...v, launch_odds: plan.launch_odds }, plan.hour, plan.chain), dollars, plan.launch_odds, Boolean(comparison)),
  chart: plots.curveFrames[v.family] + facts.curve, stressTable: farmStressTable(table, planFor, config, signed, r, plan),
  gas: dollars(plan.gas), fees: dollars(plan.round_trip),
  hour: plan.hour, days: plan.days,
  needed: pct(plan.need_share, 1), breakEvenLine: plan.research ? small(`Break-even at ${plan.days}d · ${farm.breakEven} reward for $0.00 net`) : '',
  ...farm,
  planCapital: dollars(plan.stake), planFees: charges[0], labor: charges[1], carry: charges[2],
  netHour: signed(net_per_hour),
  netApr: pct(plan.conditional_apr, 1),
  dropFormula: `${facts.poolValue} × ${(100 * config.drop_share).toFixed(0)}% × (${Math.round(plan.eligibleDays)} ÷ ${Math.round(plan.tvlDays + plan.eligibleDays)}) ≈ ${farm.drop}`
 });
}

function bindCalendar(view, selectedRow, planFor, asOf) {
 view.addEventListener('click', ({ target }) => {
  if (target.id !== 'plan-calendar') return;
  const row = selectedRow();
  downloadCalendar(planFor(row), row.p, asOf);
 });
}

function downloadCalendar(plan, protocol, asOf) {
 const ics = RadarFarm.planToIcs(plan, protocol, RadarFarm.addDays(asOf, 1));
 const href = URL.createObjectURL(new Blob([ics], {type: 'text/calendar;charset=utf-8'}));
 const link = document.createElement('a');
 link.href = href;
 link.download = `${protocol.slug}-farm-plan.ics`;
 link.click();
 setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function termEvidence({ terms }, grouped, table) {
 const forward = grouped.walkForward;
 const signed = (n, digits) => n == null ? '—' : (n > 0 ? '+' : '') + fixed(n, digits);
 const rows = terms.map(({ label, deltas }) => [label, ...deltas.map(([miss, rho]) =>
  `${signed(miss, 3)}× / ${signed(rho, 3)}`)]);
 const figures = ({ miss, inside, rho }) => `${fixed(miss, 3)}× / ${pct(inside, 1)} / ${fixed(rho, 4)}`;
 return '<section class=panel><h2>Implied value · held-out term checks</h2>' +
  '<small>Δ subtracts the full model from the omitted-term refit. Each refit selects its blend weight again when the blend is available. Positive miss or negative Spearman favors keeping the term.</small>' +
  table('Term|Grouped Δ miss / ρ|Walk-forward Δ miss / ρ', rows, 'term-check') +
  table('Split|Model|0.25× TVL', [
   ['Grouped', figures(grouped), figures(grouped.baseline)],
   ['Walk-forward', figures(forward), figures(forward.baseline)]
  ]) + '<small>Each cell shows median cap error (lower is better), 80% band hits (caps inside the range), and Spearman (higher means a closer rank match).</small></section>';
}

return { esc, fixed, pct, capital, small, markup, populate, badge, barPercent, radarLabels, table, bindNavigation, viewDefaults, changedView, planSettings, copyButton, fragmentCaption, pageStamp, sortRows, boardParity, boardSortKeys, boardRowChecks, boardHeaders, boardBody, boardParityDetail, scopeSummary, boardMarkup, capHoldoutChecks, farmKpis, farmInsights, featuredPlan, boardChecklist, boardOptions, boardSelection, boardResults, csvLink, biggestMovers, disclosure, planAssumptions, selectField, views, renderPage, bindWhatIf, holdoutMetrics, modelView, valueMetrics, valueEvidence, launchEvidence, planSteps, farmStressTable, farmBasket, boardAlerts, alertStrip, alertPanel, portfolioBlock, bindPortfolio, capitalSplit, radarParameters, detail, signedUsd, farmFigures, reachableOdds, thresholdOdds, pinIds, pinButton, bindCalendar, downloadCalendar, ruleIn, restoreView, bindAlertRules, alertRules, validViewField, checkDone, familySummaryPanel, wideMedia };
})();
