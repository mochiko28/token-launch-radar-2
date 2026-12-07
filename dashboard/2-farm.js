(function (root) {
'use strict';

var { M } = typeof module === 'object' ? require('./1-value.js') : root.RadarValue;
var { abs, floor, max, pow, round, sqrt } = Math;
var GAS = {}, GAS0 = 0.3, ACT, WEEKLY, MECH, TEXT;
function useFarm(t) {
 GAS = t.gas; GAS0 = t.gas_default; ACT = t.act;
 WEEKLY = t.weekly; MECH = t.mechanisms; TEXT = t.plan_text;
}
function gas(chain) { return GAS[chain] ?? GAS0; }
function text(key, fields) { return TEXT[key].replace(/\{(\w+)\}/g, (_, field) => fields[field]); }

function usd(n) {
 const a = abs(n), sign = n < 0 ? '-$' : '$';
 if (a >= 999_950_000) return sign + round(a / 1e7) / 100 + 'B';
 if (a >= 999_500) return sign + round(a / 1e5) / 10 + 'M';
 if (a >= 1e4) return sign + round(a / 1e3) + 'K';
 return sign + (a >= 100 ? round(a).toLocaleString('en-US') : a.toFixed(2));
}
function mins(m) {
 const h = floor(m / 60), rest = m % 60;
 return h ? `${h}h${rest ? ` ${rest}m` : ''}` : `${rest}m`;
}
const cents = n => +n.toFixed(2) || 0;
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format;
const dollars = n => currency(cents(n));

function stressRate(kind) {
 var rate = ACT[kind][4][1];
 if (kind === 'dex') return 1 - 2*sqrt(1 + rate)/(2 + rate);
 return kind === 'deriv' ? rate*M.farm_days : rate;
}
function farmVerdict(drop, cost, caution) {
 return !caution && drop >= M.target_cover*cost ? 'farm' : drop >= cost ? 'marginal' : 'skip';
}
function farmPlan(p, v, dep, hour, on, share = M.drop_share) {
 var hr = hour ?? M.hour_usd, {target_cover: target,farm_days: days} = M, reviewMinutes = 5;
 var { name, category, chains, tvl_usd: tvl } = p, { caution, score } = v;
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
   {act: text('fund', { capital: amt(stake+side), asset, chain, chainNote: tx0 < gas(main) ? text('cheaper', { main }) : '' }),
    usd: 1 + tx, min: 15, when: day0 },
   { act: fill(act[0], stake, side), usd: 2*tx, min: rwa ? 30 : 10, when: rwa ? 'Days 0-2' : day0 },
   {act: fill(act[1],stake,side),usd: w ? weeks*(side*w[0] + w[1]*tx) : kind === 'restake' ? 0 : 2*tx,min: w ? weeks*10 : 10,when: w ? week : 'Day 1'},
   {act: text('weekly', { weeks }),usd: weeks*tx,min: weeks*5,when: week},
   {act: text('unwind', { action: act[2], threshold: usd(tvl*0.75), tvl: usd(tvl) }),usd: 2*tx,min: 15,when: 'Day ' + days},
   {act: text('claim', { fitted: usd(v.fitted), high: usd(v.cap_high), coverage: 100*M.cap_coverage }),usd: 2*tx,min: 15,when: 'If rewarded'}
  ];
 }
 function total(st, min = reviewMinutes) {
  var cost = 0;
  st.forEach(s => { cost += s.usd; min += s.min; });
  return { cost, min, all: cost + min/60*hr };
 }
 // Tranches: [amount, entry day].
 function tranches(stake) {return kind === 'vault' ? [[stake,0],[round(stake/4),1]] : [[stake,kind === 'rwa' ? 2 : 0]];}
 function earn(stake) { return tranches(stake).reduce((a, [n, d]) => a + n*(days - d), 0)*apr/365; }
 var cov = k => earn(k)/total(steps(k)).all;
 var stake = dep ? round(dep/1.25) : 20000;
 for (var k = 400; !dep && k <= 20000; k += 400) if (cov(k) >= target) {stake = k; break;}
 var st = steps(stake),{cost,min: minutes,all} = total(st),side = round(stake/4),capital = stake + side,drop = earn(stake);
 var trip = cost - st.at(-1).usd;
 var quote = cents(0.1*drop), tripCents = cents(trip);
 var limit = quote <= tripCents ? 'at most ' + dollars(trip) + ' (modeled fees before claim)' :
  'below ' + dollars(quote) + ' (10% of modeled drop if rewarded)';
 st[0].act = text('preflight', { checks: fill(preflight,stake,side), limit });
 var verdict = farmVerdict(drop, all, caution), ratio = drop/all;
 var need = share*target*all/max(drop, 1e-9);
 var pay = 0, at = c => cov(round(c/1.25));
 for (var c = 25000, lo = 0; !pay && c <= 1000000; lo = c, c = round(c*1.25)) if (at(c) >= target) {
  for (pay = floor(lo/1000)*1000 + 1000; at(pay) < target;) pay += 1000;
 }
 var extra = pay ? text('pay', { target, capital: amt(pay) }) : text('capped', { target });
 var beforeTime = caution || verdict === 'farm' ? '' : text('beforeTime', { net: dollars(drop-cost), extra });
 var next = text(verdict, { chain }) + (caution ? ' and ' + text('caution', { chain }) : '');
 st.unshift({when: 'Before you start',usd: 0,min: reviewMinutes,act: text('decide', {
  caution: caution ? `${verdict.toUpperCase()} — ${caution}. ` : '', score: (score*100).toFixed(1),
  weighted: dollars(drop*score), weightedCover: (drop*score/all).toFixed(2), capital: amt(capital),
  drop: dollars(drop), all: dollars(all), ratio: ratio.toFixed(2), beforeTime, target, need: (need*100).toFixed(1),
  share: share*100, halfShare: share*50, halfCover: (ratio/2).toFixed(2), doubleShare: share*200, doubleCover: (ratio*2).toFixed(2), next
 })});
 if (verdict === 'skip') {
  st = [st[0],
   {when: day0,usd: 0,min: 15,act: text('research', { checks: fill(preflight,stake,side) })},
   {when: day0,usd: 0,min: 15,act: text('allocation', { name })},
   {when: day0,usd: 0,min: 5,act: text('trigger', { need: (need*100).toFixed(1),
    payment: pay ? `capital of ${amt(pay)} to commit, ` : '', threshold: usd(tvl*pow(target*all/drop,1/v.slope)), slope: v.slope.toFixed(2) })},
   {when: 'Day 30',usd: 0,min: 10,act: text('revisit', { target, confirmation: caution ? ' and rewards are confirmed' : '',
    capital: amt(capital), fees: dollars(cost), time: mins(minutes) })}];
 }
 var carry = capital*M.carry_rate*days/365, [stress, , base] = act[4];
 var tr = tranches(stake);
 var loss = { capital, side, stake }[base || 'stake']*stressRate(kind);
 var net = drop - all;
 return {mechanism,risk,round_trip: trip,stress,stress_usd: loss,carry,hour: hr,chain,gas: tx0,stake: capital,eligible: tr.reduce((a,t) => a + t[0],0),tranches: tr,steps: st,cost,minutes,all_in: all,
  days, drop, net, net_apr: net/capital*(365/days), need_share: need, pay_cap: pay, verdict, research: verdict === 'skip' ? total(st, 0) : null };
}
function stepText(s) {
 var tail = `. Cost: about ${dollars(s.usd)}. Time: ${mins(s.min)}.`, head = s.when + ': ' + s.act;
 var room = 600 - tail.length;
 return (head.length > room ? head.slice(0, room - 3) + '...' : head) + tail;
}

var api = { useFarm, farmPlan, stressRate, stepText, usd, mins, cents, dollars };
if (typeof module === 'object') module.exports = api; else root.RadarFarm = api;
})(globalThis);
