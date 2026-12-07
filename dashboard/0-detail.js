'use strict';

const millions = new Intl.NumberFormat('en-US', {
	minimumFractionDigits: 3, maximumFractionDigits: 3
});
const usdMillions = n => millions.format(n / 1e6);

function closestPeers(priced, { p, v }) {
	const distance = t => Math.abs(Math.log(t.tvl / p.tvl_usd));
	return [...priced].sort((a, b) => (a.family !== v.family) - (b.family !== v.family) ||
		distance(a) - distance(b)).slice(0, 4);
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r);
	const { caution } = v;
	const { header, dropFormula, metrics, equation, valueTable, peerBand, scoreDrivers, curve, peerBasis } = details[p.slug];
	const peers = closestPeers(priced, r);
	const peerRows = peers.map(({ p, tvl, actual }) =>
		[esc(p.name), esc(p.category), usdMillions(tvl), usdMillions(actual), '×' + fixed(actual / tvl, 4)]);
	const other = bySlug.get(state.compare);
	const compare = other && other !== r ? table(['', esc(p.name), esc(other.p.name)], [
		['Rank', rank, other.rank], ['Implied rank value', usd(v.implied), usd(other.v.implied)],
		['Token-record score', pct(v.score, 1), pct(other.v.score, 1)], ['Net if rewarded', dollars(net(r)), dollars(net(other))]
	]) : '';
	const farm = farmFigures(r, plan);
	const eligible = plan.tranches.reduce((sum, [amount, day]) => sum + amount * (plan.days - day), 0);
	const flow = [
		[`${pct(config.drop_share)} depositor share · ${capital(plan.stake)} capital${small(farm.band)}`, `${farm.drop} drop if rewarded`],
		[`${plan.research ? 'If run' : 'All-in'} · ${dollars(plan.cost)} fees + ${model.mins(plan.minutes)} time`, farm.cost],
		[`Net if rewarded · ${pct(plan.net_apr, 1)} net APR`, `${badge(plan.verdict)} ${farm.net}`],
		['Est. break-even capital if rewarded', farm.threshold]
	];
	const scenarios = [plan, ...[10000, 25000, 100000].filter(d => d !== plan.stake).slice(0, 2)
		.map(d => planFor(r, d))];
	const stress = [1, .5].flatMap(share => [1, 2].map(cost => [share, cost]));
	const stressTable = table(['Capital', ...stress.map(([share, cost]) => `${pct(share * config.drop_share)} · ${cost}× cost`)],
		scenarios.map(({ stake, drop, all_in }, i) => [capital(stake) + (i ? '' : ' (plan)'),
			...stress.map(([share, cost], j) => i === 0 && j === 0 ? farm.net : signedUsd(drop * share - all_in * cost))]), 'stress');
	return populate(evidence.detailLayout, {
		back: link('← Back to board', { selected: '', compare: '', section: '' }),
		comparePicker: select('compare', 'Compare with', evidence.compare.filter(([slug]) => slug !== p.slug)),
		header, checkLine, compare, peers: table('Peer|Category|TVL $M|Cap $M|Cap/TVL', peerRows), peerBasis,
		score: pct(v.score, 1), verdict: planResult(plan), route: `${esc(plan.chain)} · ${planCost(plan)}`,
		risk: esc(plan.risk), loss: signedUsd(-plan.stress_usd), mechanism: badge(plan.mechanism),
		stressNote: esc(plan.stress), sunkCost: signedUsd(-plan.all_in), caution: small(caution && esc(caution)),
		steps: planSteps(plan, caution), equation, chart: plots.curveFrames[v.family] + curve, valueTable, peerBand, scoreDrivers, stressTable,
		gas: dollars(plan.gas), hour: plan.hour, fees: dollars(plan.round_trip), days: plan.days,
		carry: dollars(plan.carry), needed: pct(plan.need_share, 1), pay: plan.pay_cap ? `or ${capital(plan.pay_cap)} capital` : '',
		flow: markup(flow, ([label, value]) => `<li><span>${label}</span><b>${value}</b></li>`), metrics,
		drop: `${dropFormula.replace('{days}', eligible)} = ${farm.drop}`, cover: fixed(plan.drop / plan.all_in),
		weighted: dollars(plan.drop * v.score)
	});
}

if (typeof module === 'object') module.exports = { closestPeers, usdMillions };
