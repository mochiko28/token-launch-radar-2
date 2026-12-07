(function (root) {
'use strict';

var { M } = typeof module === 'object' ? require('./1-value.js') : root.RadarValue;
var { abs, floor, max, pow, round, sqrt } = Math;
var GAS = {}, GAS0 = 0.3, ACT = {};
function useFarm(t) { GAS = t.gas; GAS0 = t.gas_default; ACT = t.act; }
function gas(chain) { return GAS[chain] ?? GAS0; }

function usd(n) {
 var a = abs(n);
 if (a >= 1e9) return '$' + (n/1e9).toFixed(2) + 'B';
 if (a >= 1e6) return '$' + (n/1e6).toFixed(1) + 'M';
 if (a >= 1e4) return '$' + round(n/1e3) + 'K';
 if (a >= 100) return '$' + round(n).toLocaleString('en-US');
 return '$' + n.toFixed(2);
}
function mins(m) { return m < 60 ? m + ' min' : (m/60).toFixed(m % 60 ? 1 : 0) + ' h'; }

var WEEKLY = { dex: [0.0005, 1], deriv: [0.001, 2], predict: [0.01, 2], infra: [0, 2] };
var MECH = {
 vault: ['VAULT', 'Bad debt / exit haircut'], lend: ['LEND', 'Liquidation'], dex: ['LP', 'Impermanent loss'],
 deriv: ['DERIV', 'Funding / liquidation'], predict: ['PREDICT', 'Adverse outcome'], stable: ['MINT', 'Depeg'],
 rwa: ['RWA','Redemption delay'],stake: ['STAKE','Slashing / exit discount'],restake: ['RESTAKE','Operator slashing'],
 infra: ['ROUTE', 'Route interruption']
};

function stressRate(kind) {
 var rate = ACT[kind][4][1];
 if (kind === 'dex') return 1 - 2*sqrt(1 + rate)/(2 + rate);
 return kind === 'deriv' ? rate*M.farm_days : rate;
}
function farmPlan(p, v, dep, hour, on, share = M.drop_share) {
 var hr = hour ?? M.hour_usd, {target_cover: target,farm_days: days} = M;
 var { name, category, chains, tvl_usd: tvl } = p, { caution, time_factor: score } = v;
 var apr = v.apr*(share/M.drop_share);
 var main = chains[0], chain = main || 'its main chain';
 chains.slice(0, 3).forEach(c => { if (gas(c) < gas(chain)) chain = c; });
 if (on && chains.includes(on)) chain = on;
 var kind = category === 'Prediction Market' ? 'predict' : /^(Liquid )?Restaking$/.test(category) ? 'restake' : v.family;
 var [tag, risk] = MECH[kind], act = ACT[kind];
 var mechanism = category === 'Derivatives' ? 'PERP' : /bridge/i.test(category) ? 'BRIDGE' : tag;
 var preflight = act[3] + (mechanism === 'PERP' ? ' and the market is perpetual' : '');
 var asset = /^(Bitcoin|Lightning)/.test(chain) ? 'BTC' : 'USDC';
 var amt = x => '$' + x.toLocaleString('en-US'), tx0 = gas(chain), weeks = round(days/7);
 var day0 = 'Day 0', week = 'Weeks 1-' + weeks, w = WEEKLY[kind], rwa = v.family === 'rwa';
 var fill = (t,n,side) => t.replace(/USDC/g,asset).replace(/\{S\}/g,amt(n)).replace(/\{s\}/g,amt(side)).replace(/\{N\}/g,name).replace(/\{C\}/g,chain);
 function steps(stake) {
  var tx = tx0, side = round(stake/4);
  return [
   {usd: 0,min: 15,when: day0},
   {act: `Withdraw ${amt(stake+side)} of ${asset} from an exchange straight to a fresh wallet on ${chain}${tx0 < gas(main)?` (cheaper than ${main}, where it also runs)` : ''}; keep only farm funds in it`,
    usd: 1 + tx, min: 15, when: day0 },
   { act: fill(act[0], stake, side), usd: 2*tx, min: rwa ? 30 : 10, when: rwa ? 'Days 0-2' : day0 },
   {act: fill(act[1],stake,side),usd: w ? weeks*(side*w[0] + w[1]*tx) : kind === 'restake' ? 0 : 2*tx,min: w ? weeks*10 : 10,when: w ? week : 'Day 1'},
   {act: `Once a week for ${weeks} weeks, open the points or rewards page, re-check the position and re-deposit any claimed rewards in one transaction (no new principal)`,usd: weeks*tx,min: weeks*5,when: week},
   {act: `Unwind: ${act[2]}; do it early if TVL falls below ${usd(tvl*0.75)} (25% under today's ${usd(tvl)}) or the team reports an incident`,usd: 2*tx,min: 15,when: 'Day ' + days},
   {act: `At launch claim only through the protocol's own app; the model prices it near ${usd(v.fitted)} if launched, so sell the claim if its market cap opens above ${usd(v.cap_high)} (top of its 50% band; the model fits market cap, not FDV)`,usd: 2*tx,min: 15,when: 'At launch'}
  ];
 }
 function total(st) {
  var cost = 0, min = 5;
  st.forEach(s => { cost += s.usd; min += s.min; });
  return { cost, min, all: cost + min/60*hr };
 }
 // Tranches: [amount, entry day].
 function tranches(stake) {return kind === 'vault' ? [[stake,0],[round(stake/4),1]] : [[stake,kind === 'rwa' ? 2 : 0]];}
 function earn(stake) { return tranches(stake).reduce((a, [n, d]) => a + n*(days - d), 0)*apr/365; }
 // Bracket the first passing stake.
 var cov = k => earn(k)/total(steps(k)).all, cap = k => k + round(k/4), cert = null;
 var stake = dep ? round(dep/1.25) : 20000;
 for (var k = 400; !dep && k <= 20000; k += 400) if (cov(k) >= target) {stake = k; if (k > 400) cert = [cap(k - 400),cov(k - 400),cap(k),cov(k)]; break;}
 var st = steps(stake),{cost,min: minutes,all} = total(st),side = round(stake/4),capital = stake + side,drop = earn(stake);
 var trip = cost - st.at(-1).usd;
 var quote = usd(0.1*drop), tripCents = +trip.toFixed(2);
 var quoteUsd = Number(quote.slice(1).replaceAll(',', '').replace(/[KMB]$/, unit => 'e' + {K: 3, M: 6, B: 9}[unit]));
 var limit = quoteUsd < tripCents ? 'at most $' + tripCents.toFixed(2) + ' (the estimated round trip)' :
  'below ' + quote + ' (10% of the modeled drop)';
 st[0].act = `Kill test. Confirm ${fill(preflight,stake,side)}. Quote entry, upkeep and exit ${limit}. If any check fails, stop with $0 spent`;
 var verdictAt = (c, d = drop) => !caution && d >= target*c ? 'farm' : d >= c ? 'marginal' : 'skip';
 var verdict = verdictAt(all), ratio = drop/all;
 var need = share*target*all/max(drop, 1e-9);
 var pay = 0, at = c => cov(round(c/1.25));
 for (var c = 25000, lo = 0; !pay && c <= 1000000; lo = c, c = round(c*1.25)) if (at(c) >= target) {
  for (pay = floor(lo/1000)*1000 + 1000; at(pay) < target;) pay += 1000;
  cert = cert || [pay - 1000, at(pay - 1000), pay, at(pay)];
 }
 var extra = pay ? `it would pay ×${target} at ${amt(pay)} of capital` : `no deposit up to $1M pays ×${target} because its fees grow with the deposit`;
 var beforeTime = caution || verdict === 'farm' ? '' : `; before your time it nets ${drop >= cost?'+' : '−'}${usd(abs(drop-cost))}, and ${extra}`;
 var next = caution ? 'verify depositor eligibility before committing' : verdict === 'farm' ? 'farm it, and re-check if the team announces a smaller user allocation' : verdict === 'skip' ? 'skip it unless a larger user allocation is announced' : 'farm it only with funds already on ' + chain;
 st.unshift({when: 'Before you start',usd: 0,min: 5,act: `Decide: ${caution?`${verdict} — ${caution}. ` : ''}${round(score*100)}% of peers like it record a token, so the score-weighted drop is ${usd(drop*score)} (×${(drop*score/all).toFixed(2)} the costs); if it launches, at ${amt(capital)} the modeled drop of ${usd(drop)} covers the plan's ${usd(all)}` +
  ` of gas, fees and time ×${ratio.toFixed(2)}; with no reward it loses ${usd(all)}${beforeTime}; it pays ×${target} if at least ${(need*100).toFixed(1)}% of the token goes to depositors (assumed ${share*100}%; at ${share*50}% it pays ×${(ratio/2).toFixed(2)}, at ${share*200}% ×${(ratio*2).toFixed(2)}), so ${next}`});
 if (verdict === 'skip') {
  st = [st[0],
   {when: day0,usd: 0,min: 15,act: `Research only, no deposit: check whether ${fill(preflight,stake,side)}`},
   {when: day0,usd: 0,min: 15,act: `Read ${name}'s docs and announcements for a stated user or depositor allocation; note the share, if any`},
   {when: day0,usd: 0,min: 5,act: `Write down the trigger that flips this plan: an announced allocation of at least ${(need*100).toFixed(0)}% to depositors, ${pay?`capital of ${amt(pay)} to commit, ` : ''}or TVL below ${usd(tvl*pow(target*all/drop,1/v.slope))} (a deposit's drop grows as TVL^${v.slope.toFixed(2)}, other figures fixed)`},
   {when: 'Day 30',usd: 0,min: 10,act: `Look again on a new snapshot; if the plan now pays ×${target}${caution?' and rewards are confirmed' : ''}, follow the full plan (${usd(capital)} capital, about ${usd(cost)} in fees, ${mins(round(minutes))} hands-on)`}];
 }
 var carry = capital*M.carry_rate*days/365, [stress, , base] = act[4];
 var tr = tranches(stake);
 var loss = { capital, side, stake }[base || 'stake']*stressRate(kind);
 var net = drop - all;
 return {mechanism,risk,round_trip: trip,stress,stress_usd: loss,carry,hour: hr,chain,gas: tx0,stake: capital,eligible: tr.reduce((a,t) => a + t[0],0),tranches: tr,asset,steps: st,cost,minutes,all_in: all,
  days, drop, net, net_apr: net/capital*(365/days), need_share: need, pay_cap: pay, cert, verdict };
}
function stepText(s) {
 // Keep the cost and time suffix.
 var tail = `. Cost: about ${usd(s.usd)}. Time: ${mins(s.min)}.`, head = s.when + ': ' + s.act;
 var room = 600 - tail.length;
 return (head.length > room ? head.slice(0, room - 3) + '...' : head) + tail;
}

var api = { useFarm, farmPlan, stressRate, stepText, usd, mins };
if (typeof module === 'object' && module.exports) module.exports = api; else root.RadarFarm = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
