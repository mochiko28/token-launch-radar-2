'use strict';

function closestPeers(priced, { p, v }) {
	const distance = t => Math.abs(Math.log(t.tvl / p.tvl_usd));
	return [...priced].sort((a, b) => (a.family !== v.family) - (b.family !== v.family) ||
		distance(a) - distance(b)).slice(0, 4);
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r);
	const { caution } = v;
	const facts = details[p.slug], { cost, labor, carry, net_per_hour } = plan;
	const peers = closestPeers(priced, r);
	const peerRows = peers.map(({ p, tvl, actual }) =>
		[esc(p.name), esc(p.category), usd(tvl), usd(actual), '×' + (actual / tvl).toPrecision(2)]);
	const other = bySlug.get(state.compare);
	const compare = other && other !== r ? table(['', esc(p.name), esc(other.p.name)], [
		['Rank', rank, other.rank], ['Implied rank value', usd(v.implied), usd(other.v.implied)],
		['Token-record score', pct(v.score, 1), pct(other.v.score, 1)], ['Expected net', dollars(net(r)), dollars(net(other))]
	]) : '';
	const farm = farmFigures(plan);
	return populate(evidence.detailLayout, {
		...facts,
		back: link('← Back to board', { selected: '', compare: '', section: '' }),
		comparePicker: select('compare', 'Compare with', evidence.compare.filter(([slug]) => slug !== p.slug)),
		checkLine, compare, peers: table('Peer|Category|TVL|Mkt cap|Cap/TVL', peerRows),
		score: pct(v.score, 1), route: esc(plan.chain), planBadge: badge(plan.verdict),
		oddsLabel: launchLabel, risk: esc(plan.risk), loss: signedUsd(-plan.stress_usd), mechanism: badge(plan.mechanism),
		stressNote: esc(plan.stress), sunkCost: signedUsd(-plan.all_in), caution: small(caution && esc(caution)),
		planHeader: planHeader(plan), steps: planSteps(plan), research: plan.research ? planSteps(plan, plan.steps) : '',
		chart: plots.curveFrames[v.family] + facts.curve, stressTable: farmStressTable(r, plan),
		gas: dollars(plan.gas), hour: plan.hour, fees: dollars(plan.round_trip), days: plan.days,
		needed: pct(plan.need_share, 1), breakEvenLine: plan.research ? small(`Break-even at ${plan.days}d · ${farm.breakEven} reward for $0.00 net`) : '',
		...farm, planCapital: dollars(plan.stake), planFees: dollars(-cost), labor: dollars(-labor),
		carry: dollars(-carry), netHour: signedUsd(net_per_hour),
		netApr: pct(plan.conditional_apr, 1),
		dropFormula: `${facts.poolValue} × ${(100 * config.drop_share).toFixed(0)}% × (${Math.round(plan.eligibleDays)} ÷ ${Math.round(plan.tvlDays + plan.eligibleDays)}) ≈ ${farm.drop}`
	});
}

if (typeof module === 'object') module.exports = { closestPeers };
