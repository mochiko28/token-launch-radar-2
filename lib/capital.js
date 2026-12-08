'use strict';

module.exports = function splitCapital(rows, budget = 100_000, opts) {
  const { farmPlan, cents, pins = new Set(), explain = [], planFor = row => row.plan,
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
  const sum = field => cents(allocation.reduce((total, position) => total + position[field], 0));
  const idle = cents(limit - totalCapital);
  let firstStep = null;
  if (totalCapital + step <= limit) {
    for (const row of explain) {
      const candidate = ranked.find(item => item.row === row);
      if (!candidate || candidate.plan.autoCap < step) continue;
      const position = positions.find(item => item.row === row);
      if (position?.capital) continue;
      const { plan } = candidate;
      const net = (position?.next ?? price(row, step, plan)).net;
      const reason = position ? 'net' : pinned.includes(candidate) || farms.includes(candidate) ? 'shortlist'
        : plan.verdict === 'marginal' ? 'pin' : 'verdict';
      firstStep = { name: row.p.name, amount: step, net, reason };
      break;
    }
  }
  return { allocation, capital: totalCapital, expectedNet: sum('expectedNet'), allIn: sum('allIn'), idle, firstStep };
};
