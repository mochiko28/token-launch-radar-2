(function (root) {
 'use strict';

 const LOT = 250;
 const MAX_TICKET = 100;
 const SHORTLIST = 12;
 const DEFAULT_CAPITAL = 1000;
 const DEFAULT_RATE = 0;

 function netEV(probability, payout, fees, hours, rate) {
  return probability * payout - fees - hours * rate;
 }

 // Each farm can contribute one ticket. Compare total EV at every feasible lot count.
 function bestSplit(groups, budget) {
  let best = Array(budget + 1).fill(null);
  best[0] = { ev: 0, picks: [] };
  for (const group of groups) {
   const next = best.slice();
   for (let used = 0; used <= budget; used++) {
    if (!best[used]) continue;
    for (const pick of group) {
     const lots = used + pick.lots;
     if (lots > budget) break;
     const ev = best[used].ev + pick.ev;
     if (ev > (next[lots]?.ev ?? -Infinity)) next[lots] = { ev, picks: [...best[used].picks, pick] };
    }
   }
   best = next;
  }
  return best.reduce((a, b) => b && b.ev > a.ev ? b : a).picks.sort((a, b) => b.ev - a.ev || a.rank - b.rank);
 }

 function allocate(farms, capital, rate, quote) {
  if (!Number.isFinite(capital) || capital < LOT || !Number.isFinite(rate) || rate < 0) return [];
  const budget = Math.min(Math.floor(capital / LOT), SHORTLIST * MAX_TICKET);
  const max = Math.min(budget, MAX_TICKET);
  const ticket = (farm, lots) => {
   const plan = quote(farm, lots * LOT);
   if (!plan) return null;
   const hours = plan.minutes / 60;
   return { rank: farm.rank, slug: farm.slug, name: farm.name, lots, hours, capital: plan.stake,
    cost: plan.cost, ev: netEV(farm.probability, plan.drop, plan.cost, hours, rate) };
  };
  const top = farms.map(farm => ({ farm, ev: ticket(farm, max)?.ev ?? -Infinity }))
   .filter(({ ev }) => ev > 0).sort((a, b) => b.ev - a.ev || a.farm.rank - b.farm.rank).slice(0, SHORTLIST);
  const groups = top.map(({ farm }) => Array.from({ length: max }, (_, i) => ticket(farm, i + 1))
   .filter(pick => pick?.ev > 0));
  return bestSplit(groups, Math.min(budget, groups.length * max));
 }

 const api = { allocate, netEV, LOT, MAX_TICKET, SHORTLIST, DEFAULT_CAPITAL, DEFAULT_RATE };
 if (typeof module === 'object' && module.exports) module.exports = api; else root.RadarAllocator = api;
})(globalThis);
