'use strict';

function farmValue({ p, v }, { tranches, days, cost, carry }) {
	const eligibleDays = tranches.reduce((sum, [amount, day]) => sum + amount * (days - day), 0);
	const poolDays = p.tvl_usd * v.drift * (Math.min(v.age_used, config.season_days) + days);
	const rate = +(config.drop_share * eligibleDays / poolDays).toPrecision(12);
	const values = [v.low, v.implied, v.high];
	const total = cents(cents(cost) + cents(carry));
	const drops = values.map(value => cents(value * rate));
	const net = drops.map(drop => cents(drop - total));
	const breakeven = Math.ceil(total / rate);
	// Linear position between the published endpoints.
	const position = (breakeven - v.low) / (v.high - v.low);
	return { rate, total, drops, net, breakeven, position, eligibleDays };
}

function closestPeers(live, { p, v }) {
	const distance = t => Math.abs(Math.log(t.tvl / p.tvl_usd));
	return [...live].sort((a, b) => (a.family !== v.family) - (b.family !== v.family) ||
		distance(a) - distance(b)).slice(0, 4);
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r);
	const { caution, header, dropFormula, metrics, equation, valueTable, peerBand, scoreDrivers, curve, peerBasis } = details[p.slug];
	const peers = closestPeers(live, r);
	const peerRows = peers.map(({ p, tvl, actual }) =>
		[esc(p.name), esc(p.category), usd(tvl), usd(actual), '×' + (actual / tvl).toPrecision(2)]);
	const other = bySlug.get(state.compare);
	const compare = other && other !== r ? table(['', esc(p.name), esc(other.p.name)], [
		['Rank', rank, other.rank], ['Value', usd(v.implied), usd(other.v.implied)],
		['Score', pct(v.time_factor), pct(other.v.time_factor)], ['Net if rewarded', dollars(net(r)), dollars(net(other))]
	]) : '';
	const farm = farmFigures(r, plan);
	const ev = farmValue(r, plan);
	const position = Math.round(100 * ev.position);
	const ordinal = new Intl.PluralRules('en', { type: 'ordinal' }).select(position);
	const within = ev.breakeven < v.low ? 'below' : ev.breakeven > v.high ? 'above' : v.low === v.high ? 'at' :
		`${position}${{ one: 'st', two: 'nd', few: 'rd', other: 'th' }[ordinal]} percentile of`;
	const scenarios = [plan, ...[10000, 25000, 100000].filter(d => d !== plan.stake).slice(0, 2)
		.map(d => planFor(r, d))];
	const stress = [1, .5].flatMap(share => [1, 2].map(cost => [share, cost]));
	const stressTable = table(['Capital', ...stress.map(([share, cost]) => `${pct(share * config.drop_share)} · ${cost}× cost`)],
		scenarios.map(({ stake, drop, all_in }, i) => [capital(stake) + (i ? '' : ' (plan)'),
			...stress.map(([share, cost]) => signedUsd(drop * share - all_in * cost))]), 'stress');
	return populate(evidence.detailLayout, {
		back: link('← Back to board', { selected: '', compare: '', section: '' }),
		comparePicker: select('compare', 'Compare with', evidence.compare.filter(([slug]) => slug !== p.slug)),
		header, checkLine, compare, peers: table('Peer|Category|TVL|Observed cap|Cap/TVL', peerRows), peerBasis,
		odds: pct(v.time_factor, 1), verdict: planResult(plan), route: `${esc(plan.chain)} · ${planCost(plan)}`,
		ev: table('80% range|Low|Mid|High', [
			['Airdrop EV', ...ev.drops.map(dollars)], ['Net EV', ...ev.net.map(n => signedUsd(n, dollars))]
		], 'farm-ev'),
		evCost: dollars(ev.total), evFees: dollars(plan.cost),
		evRate: ev.rate, breakeven: `${capital(ev.breakeven)} · ${within} the 80% range`,
		risk: esc(plan.risk), loss: signedUsd(-plan.stress_usd, dollars), mechanism: badge(plan.mechanism),
		stressNote: esc(plan.stress), sunkCost: dollars(-plan.all_in), caution: small(caution && esc(caution)),
		steps: planSteps(plan, caution, undefined, !caution && plan.verdict === 'farm' && ev.net[1] < 0),
		equation, chart: plots.curveFrames[v.family] + curve, valueTable, peerBand, scoreDrivers, stressTable,
		gas: dollars(plan.gas), hour: plan.hour, fees: dollars(plan.round_trip), days: plan.days,
		carry: dollars(plan.carry), needed: pct(plan.need_share, 1), pay: plan.pay_cap ? `or ${capital(plan.pay_cap)} capital` : '',
		...farm, share: pct(config.drop_share), capital: capital(plan.stake), costLabel: plan.research ? 'If executed' : 'All-in',
		gasFees: usd(plan.cost), time: mins(plan.minutes), apr: pct(plan.net_apr, 1), tag: badge(plan.verdict), metrics,
		dropEquation: `${dropFormula.replace('{days}', ev.eligibleDays)} = ${farm.drop}`, cover: fixed(plan.drop / plan.all_in),
		weighted: usd(plan.drop * v.time_factor)
	});
}

if (typeof module === 'object') module.exports = { closestPeers };
