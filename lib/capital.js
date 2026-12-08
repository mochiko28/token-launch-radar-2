'use strict';

module.exports = function splitCapital(rows, budget = 100_000, opts) {
  const { farmPlan, cents, pins = new Set(), planFor = row => row.plan, explainRows: explanations = [],
    price = ({ p, v }, capital, plan) => farmPlan(p, { ...v, launch_odds: plan.launch_odds }, capital, plan.hour, plan.chain) } = opts;
  const step = 5_000;
  const limit = Number.isFinite(budget) ? Math.max(0, budget) : 0;
  const ranked = rows.map(row => ({ row, plan: planFor(row) }));
  const pinned = ranked.filter(({ row, plan }) => pins.has(row.p.slug) && ['farm', 'marginal'].includes(plan.verdict));
  const farms = ranked.filter(({ row, plan }) => !pins.has(row.p.slug) && plan.verdict === 'farm');
  const positions = [...pinned, ...farms].slice(0, 5).map(({ row, plan }) => ({ row, plan,
    cap: plan.autoCap, capital: 0, expectedNet: 0, allIn: 0, next: null }));

  let totalCapital = 0;
  while (totalCapital + step <= limit) {
    let best, gain = 0;
    for (const position of positions) {
      const next = position.capital + step;
      if (next > position.cap) continue;
      position.next ??= price(position.row, next, position.plan);
      const delta = cents(position.next.net - position.expectedNet);
      if (delta > gain) {
        best = position;
        gain = delta;
      }
    }
    if (!best) break;
    best.capital += step;
    best.expectedNet = best.next.net;
    best.allIn = best.next.all_in;
    best.next = null;
    totalCapital += step;
  }

  const allocation = positions.map(({ row: { p }, cap, capital, expectedNet, allIn }) => ({
    slug: p.slug, name: p.name, cap, capital, expectedNet, allIn,
    stop: capital + step > cap ? 'cap' : totalCapital + step > limit ? 'budget' : 'net'
  }));
  const invested = new Set(allocation.filter(position => position.capital > 0).map(position => position.slug));
  function firstLoss() {
    for (const candidate of explanations) {
      if (invested.has(candidate.p.slug)) continue;
      const baseline = planFor(candidate);
      if (baseline.autoCap < step || limit < step) continue;
      const outcome = price(candidate, step, baseline);
      if (!(outcome.net < 0)) continue;
      return { name: candidate.p.name, step, net: outcome.net, odds: baseline.launch_odds };
    } // Return the first candidate in funding order.
  } // The explanation is absent when all eligible first steps cover costs.
  const excluded = firstLoss();
  const sum = field => cents(allocation.reduce((total, position) => total + position[field], 0));
  return Object.assign({ allocation, capital: totalCapital }, {
    expectedNet: sum('expectedNet'), allIn: sum('allIn'), excluded
  });
};
