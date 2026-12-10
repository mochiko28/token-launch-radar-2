/* Launch Radar value model, run by main.ts (board.json) and by the page: every number on screen is
* computed here from the snapshot. No protocol name appears in this file. */
(root => {
 'use strict';

 var DAY = 86400000;
 var M = {
  version: 'radar-fit-4',
  ref_tvl: 1e8, // the fit's reference size: $100M of TVL
  ratio_floor: 0.02, // mcap/TVL outliers are clipped before the fit
  ratio_cap: 20,
  growth_floor: -30, // 7-day change used for momentum, clipped (per cent)
  growth_cap: 50,
  odds_ridge: 1, // L2 penalty of the odds fit: best-calibrated walk-forward of the leave-one-out ties
  drop_share: 0.10, // assumed share of supply sent to depositors, pro rata to TVL-days
  farm_days: 90, // the plan's holding window
  hour_usd: 25, // the reader's hands-on time, priced into every plan
  carry_rate: 0.04, // a stablecoin savings rate: what the locked capital could earn elsewhere
  target_cover: 2, // deposit sized so the drop covers gas and time this many times
  season_days: 365 // TVL-days older than this count as paid by earlier seasons
 };

 // Data tables (families, gas, step wording) come from lib/tables.json via use().
 var FAMILIES = [], FAM_OF = {}, GAS = {}, GAS0 = 0.3, ACT = {};
 function use(t) {
  FAMILIES = api.FAMILIES = t.families; GAS = t.gas; GAS0 = t.gas_default; ACT = t.act; FAM_OF = {};
  FAMILIES.forEach(f => { f[2].forEach(c => { FAM_OF[c] = f[0]; }); });
 }
 function family(p) { return FAM_OF[p.category] || 'infra'; }
 function gas(chain) { return GAS[chain] != null ? GAS[chain] : GAS0; }

 function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
 function hasToken(p) { return p.gecko_id != null || p.symbol != null || p.mcap_usd != null; }
 function trades(p) { return p.mcap_usd != null && p.mcap_usd > 0; }
 function ageDays(asOf, listed) {
  if (!listed) return null;
  var d = Math.floor((Date.parse(asOf + 'T00:00:00Z') - Date.parse(listed + 'T00:00:00Z')) / DAY);
  return isFinite(d) ? Math.max(0, d) : null;
 }
 // The watchlist rule for wrapped, staked, bridged and exchange products.
 var PRODUCT_CATS = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
 var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
 var WRAPPED = /\b(wrapped|staked|staking)\b/i;
 var EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
 // The snapshot has no parent IDs. Infer shared brands from the name and slug roots.
 function nameRoots(p) {
  return [p.name, p.slug].map(n => n.toLowerCase().split(/[\s.-]+/)[0]).filter(n => n.length >= 3);
 }
 function tokenNames(protocols, keep) {
  const names = new Map();
  for (const p of protocols.filter(keep).sort((a, b) => b.tvl_usd - a.tvl_usd || bySlug(a, b))) {
   for (const name of nameRoots(p)) if (!names.has(name)) names.set(name, p.name);
  }
  return names;
 }
 function tokenSibling(p, names) {
  return nameRoots(p).map(name => names.get(name)).find(Boolean);
 }
 function productOf(p) {
  if (p.category === 'CEX') return 'exchange';
  if (PRODUCT_CATS.indexOf(p.category) >= 0 || /bridge/i.test(p.category || '')) return p.category.toLowerCase();
  if (VERSIONED.test(p.name)) return 'versioned pool';
  if (WRAPPED.test(p.name)) return 'wrapped or staked';
  if (EXCHANGE.test(p.name)) return 'exchange product';
  return null;
 }
 function bySlug(a, b) { return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0; }

 // Token-record score at tracked age a, evaluated from the snapshot fit.
 function oddsFeatures(p, a) {
  return [1, Math.log(p.tvl_usd / M.ref_tvl), Math.log1p(a / 365), Math.log1p(clamp(p.change_7d || 0, M.growth_floor, M.growth_cap) / 100)]
   .concat(FAMILIES.slice(0, -1).map(f => family(p) === f[0] ? 1 : 0));
 }
 function sig(z) { return 1 / (1 + Math.exp(-z)); }
 function dot(w, x) { return x.reduce((s, v, i) => s + v * w[i], 0); }
 function tokenScore(w, p, a) { return sig(dot(w, oddsFeatures(p, a))); }

 // FNV-1a of each row: main.ts writes it, the cover recomputes and compares.
 function digest(rows) {
  var h = 2166136261;
  rows.forEach(r => { var s = [r.rank, r.slug, r.name, r.implied_value_usd].concat(r.farm_steps).join('|'); for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } });
  return ('0000000' + h.toString(16)).slice(-8);
 }

 /* Least squares: slope pooled within families, family intercepts pulled to the mean by k pseudo-peers
 * (k = Infinity: one curve for all). */
 function fitPoints(pts, k) {
  var g = {}, one = k === Infinity;
  pts.forEach(q => { var f = one ? 'all' : q.f; (g[f] = g[f] || []).push(q); });
  var sxy = 0, sxx = 0;
  Object.keys(g).forEach(f => {
   var a = g[f], mx = 0, my = 0;
   a.forEach(q => { mx += q.x; my += q.y; });
   mx /= a.length; my /= a.length;
   a.forEach(q => { sxy += (q.x - mx) * (q.y - my); sxx += (q.x - mx) * (q.x - mx); });
  });
  var b = clamp(sxx > 0 ? sxy / sxx : 0, -0.9, 0.2);
  var all = 0;
  pts.forEach(q => { all += q.y - b * q.x; });
  all /= pts.length;
  var fams = {};
  FAMILIES.forEach(fd => {
   var a = pts.filter(q => q.f === fd[0]), s = 0;
   a.forEach(q => { s += q.y - b * q.x; });
   var raw = a.length ? s / a.length : all;
   var shrunk = one || !a.length ? all : (a.length * raw + k * all) / (a.length + k);
   fams[fd[0]] = { key: fd[0], label: fd[1], peers: a.length, raw: Math.exp(raw), multiple: Math.exp(shrunk), ln: shrunk };
  });
  return { b: b, all: all, fams: fams };
 }

 /* Implied value of one protocol, every factor kept for the detail view. */
 function value(p, fit, asOf, ageFallback) {
  var fam = fit.families[family(p)];
  var growth = clamp(p.change_7d == null ? 0 : p.change_7d, M.growth_floor, M.growth_cap);
  var tvlNext = p.tvl_usd * (1 + growth / 100);
  var sizeMult = Math.pow(p.tvl_usd / M.ref_tvl, fit.slope);
  var base = p.tvl_usd * fam.multiple * sizeMult;
  var momentum = Math.pow(1 + growth / 100, fit.elasticity);
  var fitted = base * momentum;
  var age = ageDays(asOf, p.listed_at), ageUsed = age == null ? ageFallback : age;
  // Split the fitted token-record score into its age effect and its median-age level.
  var timeF = tokenScore(fit.odds.w, p, ageUsed), haircut = tokenScore(fit.odds.w, p, fit.odds.mid);
  var ageFactor = timeF / haircut, scored = fitted * ageFactor * haircut;
  var implied = Math.max(1, Math.round(scored));

  // Drop APR if it launches: drop_share of the value spread over the season's dollar-days.
  var apr = fitted * M.drop_share / (tvlNext * (Math.min(ageUsed, M.season_days) + M.farm_days)) * 365;
  return { family: fam.key, growth: growth, growth_imputed: p.change_7d == null, tvl_next: Math.round(tvlNext),
   trace: { base, momentum, ageFactor, haircut, scored }, fitted: Math.round(fitted), age: age, age_used: ageUsed, time_factor: timeF, implied,
   low: Math.round(implied * fit.band_low), high: Math.round(implied * fit.band_high), cap_high: Math.round(fitted * fit.band_high), multiple: implied / p.tvl_usd, apr: apr };
 }

 function usd(n) {
  var a = Math.abs(n);
  if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (a >= 1e4) return '$' + Math.round(n / 1e3) + 'K';
  if (a >= 100) return '$' + Math.round(n).toLocaleString('en-US');
  return '$' + n.toFixed(2);
 }
 function mins(m) { return m < 60 ? m + ' min' : (m / 60).toFixed(m % 60 ? 1 : 0) + ' h'; }
 function capitalUsd(n) { return '$' + n.toLocaleString('en-US'); }


 // Second action's cost: weekly kinds pay a fee share and transactions every week.
 var WEEKLY = { dex: [0.0005, 1], deriv: [0.001, 2], predict: [0.01, 2], infra: [0, 2] };

 function farmPlan(p, v, dep, hour = M.hour_usd) {
  const main = p.chains.slice(0, 3);
  const chain = main.reduce((best, c) => gas(c) < gas(best) ? c : best, main[0] || 'its main chain');
  const kind = p.category === 'Prediction Market' ? 'predict' : v.family;
  const asset = /^(Bitcoin|Lightning)/.test(chain) ? 'BTC' : 'USDC';
  const tx = gas(chain), weeks = Math.round(M.farm_days / 7), act = ACT[kind];
  const weekly = WEEKLY[kind];
  const side = stake => Math.round(stake / 4);
  const capital = stake => stake + side(stake);
  // Principal earns from the day it lands. Trades and borrows earn nothing.
  const tranches = stake => kind === 'vault' ? [[stake, 0], [side(stake), 1]] : [[stake, kind === 'rwa' ? 2 : 0]];
  const earn = stake => tranches(stake).reduce((sum, [amount, day]) => sum + amount * (M.farm_days - day), 0) * v.apr / 365;
  const minutes = [5, 15, 15, kind === 'rwa' ? 30 : 10, weekly ? weeks * 10 : 10, weeks * 5, 15, 15];
  const handsOn = minutes.reduce((a, b) => a + b, 0), time_usd = handsOn / 60 * hour;
  const costs = (stake, gas) => [0, 0, 1 + gas, 2 * gas,
   weekly ? weeks * (side(stake) * weekly[0] + weekly[1] * gas) : 2 * gas, weeks * gas, 2 * gas, 2 * gas];
  const total = (stake, gas) => costs(stake, gas).reduce((a, b) => a + b, 0);
  const verdictAt = (drop, cost) => drop >= M.target_cover * cost ? 'farm' : drop >= cost ? 'marginal' : 'skip';
  // On the $500 capital grid, reward and fees are linear. Find the first point that pays.
  function threshold(cover, limit) {
   const pays = units => earn(400 * units) >= cover * (total(400 * units, tx) + time_usd);
   if (!pays(limit)) return 0;
   let lo = 1, hi = limit;
   while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pays(mid)) hi = mid; else lo = mid + 1;
   }
   return hi * 500;
  }
  const auto = threshold(M.target_cover, 50), suggested = auto || 25000;
  const stake = Math.round((dep || suggested) / 1.25), principal = capital(stake);
  const cost = total(stake, tx), all_in = cost + time_usd, drop = earn(stake);
  const verdict = verdictAt(drop, all_in), need_share = M.drop_share * M.target_cover * all_in / drop;
  const break_even = threshold(1, 2000), pay_cap = auto || threshold(M.target_cover, 2000);
  const fill = t => t.replace(/USDC/g, asset).replace(/\{S\}/g, capitalUsd(stake)).replace(/\{s\}/g, capitalUsd(side(stake)))
   .replace(/\{N\}/g, () => p.name).replace(/\{C\}/g, () => chain);
  const share = (need_share * 100).toFixed(1) + '%';
  const decision = `At ${capitalUsd(principal)}, ${usd(drop)} reward covers ${usd(all_in)} all-in ×${(drop / all_in).toFixed(2)}. ` +
   `Without a reward, lose ${usd(all_in)}. Require ${share} to depositors for ×${M.target_cover} cover (modeled at ${M.drop_share * 100}%)`;
  const preflight = `Verify before spending: ${fill(act[3])}. Quote entry and exit below ${usd(0.1 * drop)}; stop if any check fails`;
  const windows = ['Before you start', 'Day 0', 'Day 0', kind === 'rwa' ? 'Days 0–2' : 'Day 0',
   weekly ? `Weeks 1–${weeks}` : 'Day 1', `Weeks 1–${weeks}`, `Day ${M.farm_days}`, 'At launch'];
  const actions = [decision, preflight,
   `Move ${capitalUsd(principal)} of ${asset} from an exchange to a fresh wallet on ${chain}`,
   fill(act[0]), fill(act[1]),
   `Check points weekly for ${weeks} weeks. Re-deposit any rewards without adding principal`,
   `Unwind: ${act[2]}. Exit early if TVL falls below ${usd(p.tvl_usd * 0.75)} or the team reports an incident`,
   `Claim in the protocol’s app. Sell if the market cap opens above ${usd(v.cap_high)}, the top of the 50% launch-value band`];
  const expenses = costs(stake, tx);
  let steps = actions.map((act, i) => ({ act, when: windows[i], usd: expenses[i], min: minutes[i] }));
  if (verdict === 'skip') {
   steps = [steps[0],
    { when: 'Day 0', usd: 0, min: 15, act: preflight + '; research only, with no deposit' },
    { when: 'Day 0', usd: 0, min: 15, act: `Check ${p.name}’s docs for a depositor allocation of at least ${share}` },
    { when: 'Day 30', usd: 0, min: 10, act: 'Recheck TVL and any allocation announcement before committing capital' }];
  }
  const [stress, loss] = act[4];
  const fees = [0.5, 3].map(m => {
   const fee = total(stake, tx * m), all = fee + time_usd;
   return [m, fee, drop - all, verdictAt(drop, all)];
  });
  return { stress, stress_usd: principal * loss, carry: principal * M.carry_rate * M.farm_days / 365,
   hour, chain, fees, suggested, capped: !auto, stake: principal, tranches: tranches(stake), steps, cost, minutes: handsOn, all_in,
   days: M.farm_days, drop, net: drop - all_in, need_share, break_even, pay_cap, verdict };
 }
 function stepText(s) {
  var t = s.when + ': ' + s.act + '. Cost: about ' + usd(s.usd) + '. Time: ' + mins(s.min) + '.';
  return t.length > 600 ? t.slice(0, 597) + '...' : t;
 }

 /* The whole radar: the fit, the ranked pre-token board, and the trading set kept apart. */
 function build(snap, fit) {
  const watch = new Set(snap.watchlist), trading = tokenNames(snap.protocols, trades);
  const recorded = tokenNames(snap.protocols, p => hasToken(p) && !trades(p));
  const pre = [], products = [];
  const account = { watch: 0, outside: 0, siblings: 0, products: 0, trading: 0, recorded: 0 };
  for (const p of snap.protocols) {
   if (hasToken(p)) { account[trades(p) ? 'trading' : 'recorded']++; continue; }
   const sibling = tokenSibling(p, trading);
   const match = !watch.has(p.slug) && tokenSibling(p, recorded);
   const reason = p.tvl_usd <= 0 ? 'No positive TVL' : !watch.has(p.slug) && productOf(p);
   if (sibling || match || reason) {
    products.push({ p, kind: sibling ? 'Trading sibling of ' + sibling : reason || 'Name match to ' + match + ' (token on record)' });
    account[sibling ? 'siblings' : 'products']++;
   } else {
    pre.push(p);
    account[watch.has(p.slug) ? 'watch' : 'outside']++;
   }
  }
  products.sort((a, b) => b.p.tvl_usd - a.p.tvl_usd || bySlug(a.p, b.p));
  var ages = pre.map(p => ageDays(snap.as_of, p.listed_at)).filter(a => a != null).sort((a, b) => a - b);
  var ageFallback = ages.length ? ages[ages.length >> 1] : 365;
  var rows = pre.map(p => {
   var v = value(p, fit, snap.as_of, ageFallback);
   return { p: p, v: v, plan: farmPlan(p, v), watch: watch.has(p.slug), below: p.tvl_usd < snap.floor_usd };
  });
  rows.sort((a, b) => b.v.implied - a.v.implied || bySlug(a.p, b.p));
  rows.forEach((r, i) => { r.rank = i + 1; });
  // Rank crossing: each row's rank under three declared alternatives.
  var F0 = (r, a) => tokenScore(fit.odds.w, { ...r.p, change_7d: 0 }, a);
  var ALT = { 'without momentum': r => { var a = r.v.age_used, f0 = F0(r, a); return r.v.fitted * Math.pow(r.p.tvl_usd / r.v.tvl_next, 1 + fit.slope) * f0; },
   'score without age': r => r.v.fitted * tokenScore(fit.odds.w, r.p, fit.odds.mid),
   'if launched': r => r.v.fitted };
  Object.keys(ALT).forEach(k => { rows.slice().sort((a, b) => ALT[k](b) - ALT[k](a) || bySlug(a.p, b.p)).forEach((r, i) => { (r.alt = r.alt || {})[k] = i + 1; }); });
  // Bootstrap: 40 seeded refits of curve and score; top-20 frequency and 80% rank range.
  rows.forEach(r => { r.boot = 0; r.draws = []; });
  for (const { curve: bf, weights } of fit.draws) {
   rows.map(r => {
    var qb = tokenScore(weights, r.p, r.v.age_used);
    return { r: r, s: r.v.tvl_next * Math.exp(bf.fams[r.v.family].ln + bf.b * Math.log(r.v.tvl_next / M.ref_tvl)) * qb };
   })
    .sort((a, b) => b.s - a.s || bySlug(a.r.p, b.r.p)).forEach((o, i) => { o.r.draws.push(i + 1); if (i < 20) o.r.boot += 1 / 40; });
  }
  // Each row's 80% rank range over the 40 refits (5th lowest to 5th highest rank).
  rows.forEach(r => { var d = r.draws.sort((a, b) => a - b); r.rlo = d[4]; r.rhi = d[35]; delete r.draws; });
  // Imputed ages: rank re-taken at the 25th and 75th percentile of observed ages.
  var q = t => ages[Math.floor((ages.length - 1) * t)];
  rows.filter(r => r.v.age == null).forEach(r => {
   r.ageRange = [q(0.25), q(0.75)].map(a => {
    var val = r.v.fitted * tokenScore(fit.odds.w, r.p, a);
    return { age: a, rank: 1 + rows.filter(o => o !== r && o.v.implied > val).length };
   });
  });
  rows.forEach(r => { r.stable = r.rank <= 20 && Object.keys(r.alt).every(k => r.alt[k] <= 20); });
  return { model: M, fit, rows, live: fit.live, products, account };
 }

 /* board.json's rows: the gate's five fields plus the figures behind them. */
 function boardRows(radar) {
  return radar.rows.map(r => ({ rank: r.rank, slug: r.p.slug, name: r.p.name, implied_value_usd: r.v.implied,
    farm_steps: r.plan.steps.map(stepText),
    token_status: 'pre-token', on_watchlist: r.watch, implied_low_usd: r.v.low, implied_high_usd: r.v.high,
    farm: { capital_usd: r.plan.stake, cost_usd: +r.plan.cost.toFixed(2), minutes: r.plan.minutes, drop_usd: +r.plan.drop.toFixed(2), stress_usd: +r.plan.stress_usd.toFixed(2), verdict: r.plan.verdict } }));
 }

 var api = { use, digest, MODEL: M, productOf, FAMILIES, family, value, farmPlan, stepText, build, boardRows, usd, mins, capitalUsd, fitPoints, oddsFeatures, tokenScore, sig, dot, clamp, ageDays, bySlug, trades, hasToken };
 if (typeof module === 'object' && module.exports) module.exports = api; else root.RadarModel = api;
})(globalThis);
