(function (root) {
'use strict';

var { M } = typeof module === 'object' ? require('./1-value.js') : root.RadarValue;
var { abs, floor, max, min, round, sqrt } = Math;
var tables;
function useFarm(t) { tables = t; }
function gas(chain) { return tables.gas[chain] ?? tables.gas_default; }
function text(key, fields) { return tables.plan_text[key].replace(/\{(\w+)\}/g, (_, field) => fields[field]); }
function planWaterfall(drop, cost, minutes, hour, capital, days) {
 drop = cents(drop); cost = cents(cost);
 const labor = cents(minutes / 60 * hour), carry = cents(capital * M.carry_rate * days / 365);
 const all_in = cents(cost + labor + carry), net = cents(drop - all_in);
 return { drop, cost, labor, carry, all_in, net, net_per_hour: cents(net / (minutes / 60)) };
}
function proRataReward(pool, eligibleDays, tvlDays) {
 return pool * eligibleDays / (tvlDays + eligibleDays);
}
function optimalCapital(tvl, evaluate) {
 const cap = max(.01, floor(min(10_000_000, tvl))/100);
 if (cap <= 500) return evaluate(cap);
 let best = evaluate(500);
 for (let capital = 2500; capital < cap; capital += 2500) {
  const plan = evaluate(capital);
  if (plan.net > best.net) best = plan;
 }
 const end = evaluate(cap);
 return end.net > best.net ? end : best;
}
function farmPlan(p, v, dep, hour, on, share = M.drop_share) {
 var hr = hour ?? M.hour_usd, {target_cover: target,farm_days: days} = M, reviewMinutes = 5;
 var { name, category, chains, tvl_usd: tvl } = p, { caution, score } = v;
 var main = chains[0], chain = main || 'its main chain';
 chains.slice(0, 3).forEach(c => { if (gas(c) < gas(chain)) chain = c; });
 if (on && chains.includes(on)) chain = on;
 var kind = category === 'Prediction Market' ? 'predict' : /^(Liquid )?Restaking$/.test(category) ? 'restake' : v.family;
 var [tag, risk] = tables.mechanisms[kind], [enter, follow, unwind, checks, stressCase] = tables.act[kind];
 var mechanism = category === 'Derivatives' ? 'PERP' : /bridge/i.test(category) ? 'BRIDGE' : tag;
 var preflight = checks + (mechanism === 'PERP' ? ' and the market is perpetual' : '');
 var asset = /^(Bitcoin|Lightning)/.test(chain) ? 'BTC' : 'USDC';
 var amt = dollars, tx = gas(chain), weeks = round(days/7);
 var day0 = 'Day 0', week = 'Weeks 1-' + weeks, w = tables.weekly[kind], rwa = v.family === 'rwa';
 var fill = (t,n,side) => t.replace(/USDC/g,asset).replace(/\{S\}/g,amt(n)).replace(/\{s\}/g,amt(side)).replace(/\{N\}/g,name).replace(/\{C\}/g,chain);
 const tvlDays = tvl*v.drift*(min(v.age_used, M.season_days) + days);
 const pool = v.apr*tvlDays/(365*M.drop_share);
 function position(capital) {
  const side = round(capital*100/5)/100, stake = cents(capital - side);
  const tranches = kind === 'vault' ? [[stake,0],[side,1]] : [[stake,kind === 'rwa' ? 2 : 0]];
  const eligibleDays = tranches.reduce((a, [n, d]) => a + n*(days - d), 0);
  const reward = proRataReward(pool, eligibleDays, tvlDays);
  const st = steps(capital, stake, side), { cost, min: minutes } = total(st, reviewMinutes);
  return { st, minutes, capital, stake, side, tranches, eligibleDays, reward,
   ...planWaterfall(share*reward, cost, minutes, hr, capital, days) };
 }
 var { st, minutes, capital, stake, side, tranches, eligibleDays, reward, ...waterfall } =
  dep > 0 && Number.isFinite(dep) ? position(max(.01, cents(dep))) : optimalCapital(tvl, position);
 function steps(capital, stake, side) {
  var [entry, position, route, entryRule] = enter, [followUp, followAmount, followRule] = follow;
  var positionAmount = n => `${amt(n)} ${position.replace('USDC', asset)}`;
  return [
   step('Preflight', '$0 funded', day0, 0, 15, '', 'Fail → stop'),
   step('Fund', `${amt(capital)} ${asset}`, day0, 1+tx, 15,
    text('fund', { chain, chainNote: tx < gas(main) ? text('cheaper', { main }) : '' }), 'Farm only'),
   step(entry, positionAmount(stake), rwa ? 'Days 0-2' : day0, 2*tx, rwa ? 30 : 10, fill(entryRule, stake, side), route),
   step(followUp, fill(followAmount, stake, side), w ? week : 'Day 1',
    w ? weeks*(side*w[0] + w[1]*tx) : kind === 'restake' ? 0 : 2*tx, w ? weeks*10 : 10, fill(followRule, stake, side)),
   step('Monitor', '1 check/wk', week, weeks*tx, weeks*5, tables.plan_text.weekly),
   step('Exit', kind === 'vault' ? `${amt(capital)} basis` : positionAmount(stake), 'Day ' + days, 2*tx, 15,
    text('unwind', { action: fill(unwind, stake, side), threshold: usd(tvl*0.75), tvl: usd(tvl) })),
   step('Claim', '', 'If rewarded', 2*tx, 15,
    text('claim', { fitted: usd(v.fitted), high: usd(v.cap_high), coverage: 100*M.cap_coverage }))
  ];
 }
 var { cost, all_in: all, drop, net } = waterfall;
 var claim = st.at(-1), trip = cost - claim.usd;
 claim.amount = `${dollars(drop)} est.`;
 var quote = cents(0.1*drop);
 var limit = quote <= cents(trip) ? text('tripLimit', { fee: dollars(trip) }) : text('quoteLimit', { fee: dollars(quote) });
 var eligibility = fill(preflight,stake,side);
 st[0].condition = text('preflight', { checks: eligibility, limit });
 var verdict = farmVerdict(drop, all, caution), ratio = drop/all;
 var need = reward > 0 ? target*all/reward : null;
 var needed = need == null ? 'unavailable' : `${(need*100).toFixed(1)}%`;
 var beforeTime = caution || verdict === 'farm' ? '' : text('beforeTime', { net: dollars(net + waterfall.labor) });
 var next = text(verdict, { chain }) + (caution ? ' ' + tables.plan_text.caution : '');
 st.unshift(step('Review', `${amt(capital)} plan`, 'Pre-fund', 0, reviewMinutes, text('decide', {
  caution: caution ? `${verdict.toUpperCase()} — ${caution}. ` : '', score: (score*100).toFixed(1),
  weighted: dollars(drop*score), weightedCover: (drop*score/all).toFixed(2),
  drop: dollars(drop), all: dollars(all), ratio: ratio.toFixed(2), beforeTime, target, need: needed,
  share: share*100, halfShare: share*50, halfCover: (ratio/2).toFixed(2), doubleShare: share*200, doubleCover: (ratio*2).toFixed(2), next
 }), 'Share cut'));
 var research = null, execution = st;
 if (verdict === 'skip') {
  const steps = [st[0],
   step('Research', '$0 funded', day0, 0, 15, text('research', { checks: eligibility })),
   step('Check share', `${share*100}% model`, day0, 0, 15, text('allocation', { name })),
   step('Set triggers', `${dollars(target*all)} drop`, day0, 0, 5, text('trigger', { target, capital: amt(capital) })),
   step('Revisit', `${amt(capital)} plan`, 'Day 30', 0, 10, text('revisit', { target,
    confirmation: caution ? ' and rewards are confirmed' : '', fees: dollars(cost), time: mins(minutes) }))];
  const { cost: fees, min } = total(steps, 0);
  research = { cost: fees, min, all: fees + min/60*hr };
  st = steps;
 }
 var [stress, , base] = stressCase;
 var loss = { capital, side, stake }[base || 'stake']*stressRate(kind);
 return {...waterfall,mechanism,risk,round_trip: trip,stress,stress_usd: loss,hour: hr,chain,gas: tx,stake: capital,
  eligible: cents(tranches.reduce((a,t) => a + t[0],0)),eligibleDays,tvlDays,tranches,steps: st,execution,minutes,days,
  net_apr: net/capital*(365/days),need_share: need,verdict,research};
}
function total(steps, min) {
 let cost = 0;
 for (const step of steps) { cost += step.usd; min += step.min; }
 return { cost, min };
}
function stepText({ action, amount, when, min, usd, condition }) {
 return `${action} | ${amount} | ${when} · ${mins(min)} | ${dollars(usd)} fee | ${condition}`;
}
function mins(m) {
 const h = floor(m / 60), rest = m % 60;
 return h ? `${h}h${rest ? ` ${rest}m` : ''}` : `${rest}m`;
}
function step(action, amount, when, usd, min, condition, preview) {
 return { action, amount, when, usd, min, condition, preview };
}
function farmVerdict(drop, cost, caution) {
 return !caution && drop >= M.target_cover*cost ? 'farm' : drop >= cost ? 'marginal' : 'skip';
}
function stressRate(kind) {
 var rate = tables.act[kind][4][1];
 if (kind === 'dex') return 1 - 2*sqrt(1 + rate)/(2 + rate);
 return kind === 'deriv' ? rate*M.farm_days : rate;
}

function usd(n) {
 const a = abs(n), sign = n < 0 ? '-$' : '$';
 if (a >= 999_950_000) return sign + round(a / 1e7) / 100 + 'B';
 if (a >= 999_500) return sign + round(a / 1e5) / 10 + 'M';
 if (a >= 1e4) return sign + round(a / 1e3) + 'K';
 return sign + (a >= 100 ? round(a).toLocaleString('en-US') : a.toFixed(2));
}
const cents = n => +n.toFixed(2) || 0;
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format;
const dollars = n => currency(cents(n));
var api = { useFarm, farmPlan, stressRate, stepText, usd, mins, cents, dollars };
if (typeof module === 'object') module.exports = api; else root.RadarFarm = api;
})(globalThis);
