'use strict';

function closestPeers(live, { p, v }) {
	const distance = t => Math.abs(Math.log(t.tvl / p.tvl_usd));
	return [...live].sort((a, b) => (a.family !== v.family) - (b.family !== v.family) ||
		distance(a) - distance(b)).slice(0, 4);
}

function detail(r) {
	const { p, v, rank } = r, plan = planFor(r);
	const { scoreDrivers, curve, caution, header, dropFormula, metrics, equation, valueTable, peerBand, peerBasis } = details[p.slug];
	const peers = closestPeers(live, r);
	const peerRows = peers.map(({ p, tvl, actual }) =>
		[esc(p.name), esc(p.category), usd(tvl), usd(actual), '×' + (actual / tvl).toPrecision(2)]);
	const other = bySlug.get(state.compare);
	const compare = other && other !== r ? table(['', esc(p.name), esc(other.p.name)], [
		['Rank', rank, other.rank], ['Value', usd(v.implied), usd(other.v.implied)],
		['Score', pct(v.time_factor), pct(other.v.time_factor)], ['Net if rewarded', dollars(net(r)), dollars(net(other))]
	]) : '';
	const farm = farmFigures(r, plan);
	const eligible = plan.tranches.reduce((sum, [amount, day]) => sum + amount * (plan.days - day), 0);
	const flow = [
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
		${header}${compare}
		<div class="detail plan">
		<section class=closest><h3>Closest traded peers</h3>
			${table('Peer|Category|TVL|Observed cap|Cap/TVL', peerRows)}
			<small>${peerBasis}</small><small><b>Launch odds</b> ${pct(v.time_factor, 1)} · ${evidence.oddsBasis}</small></section>
		<section class=panel>
			<div class=basket>${planResult(plan)}<small>${esc(plan.chain)} · ${planCost(plan)}</small></div>
			<div class="callout farm-risk"><b>Farm risk · ${esc(plan.risk)}</b> · ${signedUsd(-plan.stress_usd, dollars)} modeled stress loss ${badge(plan.mechanism)}
			${small(`${esc(plan.stress)} · Net with no reward ${dollars(-plan.all_in)}`)}${small(caution && esc(caution))}</div>
		</section></div>
		<section class=panel id=steps><h2>Farm steps · cost and time</h2>${planSteps(plan, caution)}</section>
		<div class=detail><section class=panel><h2>How the value is built</h2>
			<div class=eq>${equation}</div>
			${plots.curveFrames[v.family]}${curve}
			<div class=build>${valueTable}${report.whatIf}</div>
			${peerBand}
			${scoreDrivers}
			<h3>Net if rewarded under stress</h3>
			${table(['Capital', ...stress.map(([share, cost]) => `${pct(share * config.drop_share)} · ${cost}× cost`)],
				scenarios.map(({ stake, drop, all_in }, i) => [capital(stake) + (i ? '' : ' (plan)'),
					...stress.map(([share, cost]) => signedUsd(drop * share - all_in * cost))]), 'stress')}
			<h3>Plan assumptions</h3><p>Gas ${dollars(plan.gas)}/tx · Time $${plan.hour}/h · Round-trip fees ${dollars(plan.round_trip)}</p>
			<p>${plan.days} days · ${usd(plan.carry)} carry outside net · ${config.target_cover}× cover at ${pct(plan.need_share, 1)} share
			${plan.pay_cap ? `or ${capital(plan.pay_cap)} capital` : ''}.</section>
		<section class=panel><h2>From value to farm decision</h2>
			<ol class=flow>${markup(flow, ([label, value]) => `<li><span>${label}</span><b>${value}</b></li>`)}</ol>
			${metrics}<p>${dropFormula.replace('{days}', eligible)} = ${farm.drop}</p><p>Cost cover <b>×${fixed(plan.drop / plan.all_in)}</b></p></details>
			${small(`Score-weighted drop ${usd(plan.drop * v.time_factor)}.`)}
		</section></div>`;
}

if (typeof module === 'object') module.exports = { closestPeers };
