// Shared valuation and farm plans for the browser and board.json.
(function (root) {
 'use strict';

 var DAY = 86400000;
 var M = {
  version: 'radar-fit-3',
  ref_tvl: 1e8,
  ratio_floor: 0.02,
  ratio_cap: 20,
  growth_floor: -30,
  growth_cap: 50,
  odds_ridge: 1,
  drop_share: 0.10,
  farm_days: 90,
  hour_usd: 25,
  carry_rate: 0.04,
  target_cover: 2,
  season_days: 365
 };

 // Data tables (families, gas, step wording) come from lib/tables.json via use().
 var FAMILIES = [], FAM_OF = {}, GAS = {}, GAS0 = 0.3, ACT = {};
 function use(t) {
  FAMILIES = api.FAMILIES = t.families; GAS = t.gas; GAS0 = t.gas_default; ACT = t.act; FAM_OF = {};
  for (var [key, , categories] of FAMILIES) for (var category of categories) FAM_OF[category] = key;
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
 // Plus: a no-token protocol named with the first word of a token-holding one.
 function firstWord(n) { return n.toLowerCase().split(/[\s.-]+/)[0]; }
 function tokenWords(snap) {
  return new Set(snap.protocols.filter(hasToken).map(p => firstWord(p.name)).filter(word => word.length >= 3));
 }
 function productOf(p, forBoard) {
  if (p.category === 'CEX') return 'exchange';
  if (p.category === 'Restaked BTC' || /bridge/i.test(p.category || '') || (!forBoard && PRODUCT_CATS.includes(p.category))) return p.category.toLowerCase();
  if (!forBoard && VERSIONED.test(p.name)) return 'versioned pool';
  if (WRAPPED.test(p.name)) return 'wrapped or staked';
  if (EXCHANGE.test(p.name)) return 'exchange product';
  return null;
 }
 function bySlug(a, b) { return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0; }

 // The value curve, fitted on trading tokens: one point per CoinGecko id.
 function calibrate(snap) {
  var tok = {}, order = [];
  snap.protocols.forEach(function (p) {
   if (!trades(p) || p.tvl_usd <= 0 || productOf(p)) return;
   var k = p.gecko_id || p.symbol || p.slug;
   if (!tok[k]) { tok[k] = { p: p, tvl: 0, mcap: 0, members: 0 }; order.push(k); }
   var t = tok[k];
   t.tvl += p.tvl_usd; t.members++;
   t.mcap = Math.max(t.mcap, p.mcap_usd);
   if (p.tvl_usd > t.p.tvl_usd) t.p = p;
  });
  var pts = order.map(function (k) {
   var t = tok[k];
   var tc = t.tvl * (1 + clamp(t.p.change_7d || 0, M.growth_floor, M.growth_cap) / 100);
   return { p: t.p, tvl: t.tvl, tc: tc, mcap: t.mcap, members: t.members, f: family(t.p), x: Math.log(tc / M.ref_tvl), y: Math.log(clamp(t.mcap / tc, M.ratio_floor, M.ratio_cap)) };
  });
  var k = useFamilyCurve(pts) ? 0 : Infinity;
  var miss = pts.map((q, i) => Math.log(q.mcap / predict(fitPoints(pts.filter((_, j) => j !== i), k), q)));
  var full = fitPoints(pts, k);
  pts.forEach(q => { q.fit = Math.round(predict(full, q)); });
  var sorted = miss.sort((a, b) => a - b);
  return { slope: full.b, families: full.fams, n: pts.length, points: pts,
   band_low: Math.exp(quantile(sorted, 0.25)), band_high: Math.exp(quantile(sorted, 0.75)), odds: launchOdds(snap) };
 }

 // Token-record score F(p, a): logistic fit on ln TVL, ln age, 7d change, family.
 function launchOdds(snap) {
  var peers = snap.protocols.filter(p => p.tvl_usd > 0 && !productOf(p));
  var known = peers.map(p => ageDays(snap.as_of, p.listed_at)).filter(a => a != null).sort((a, b) => a - b);
  var mid = known[known.length >> 1], fams = FAMILIES.slice(0, -1);
  var X = function (p, a) {
   return [1, Math.log(p.tvl_usd / M.ref_tvl), Math.log(1 + a / 365), Math.log(1 + clamp(p.change_7d || 0, M.growth_floor, M.growth_cap) / 100)]
    .concat(fams.map(function (f) { return family(p) === f[0] ? 1 : 0; }));
  };
  var pts = peers.map(p => ({ x: X(p, ageDays(snap.as_of, p.listed_at) ?? mid), y: Number(hasToken(p)) }));
  function logit(T) {
   var n = T[0].x.length, w = [], it, i, j, k, t, g, H;
   for (i = 0; i < n; i++) w.push(0);
   for (it = 0; it < 25; it++) {
    g = w.map(function (v, i) { return i ? -M.odds_ridge * v : 0; });
    H = w.map(function (v, i) { return w.map(function (u, j) { return i === j ? (i ? M.odds_ridge : 1e-6) : 0; }); });
    T.forEach(function (q) { var pr = sig(dot(w, q.x)); for (i = 0; i < n; i++) { g[i] += (q.y - pr) * q.x[i]; for (j = 0; j < n; j++) H[i][j] += pr * (1 - pr) * q.x[i] * q.x[j]; } });
    for (i = 0; i < n; i++) for (k = 0; k < n; k++) if (k !== i) { t = H[k][i] / H[i][i]; for (j = 0; j < n; j++) H[k][j] -= t * H[i][j]; g[k] -= t * g[i]; }
    for (i = 0; i < n; i++) w[i] += g[i] / H[i][i];
   }
   return w;
  }
  var w = logit(pts);
  return { mid: mid, F: (p, age) => sig(dot(w, X(p, age))) };
 }
 function sig(z) { return 1 / (1 + Math.exp(-z)); }
 function dot(w, x) { return x.reduce((s, v, i) => s + v * w[i], 0); }

 // Retain an extra family term only when it improves all three holdouts.
 function useFamilyCurve(pts) {
  var dated = pts.filter(q => q.p.listed_at).sort((a, b) =>
   a.p.listed_at < b.p.listed_at ? -1 : a.p.listed_at > b.p.listed_at ? 1 : bySlug(a.p, b.p));
  var cut = Math.floor(dated.length * 0.6);
  function score(make) {
   var err = (m, q) => Math.abs(Math.log(q.mcap / q.tc) - m(q));
   var median = a => Math.exp(quantile(a.sort((u, v) => u - v), 0.5));
   var oneOut = pts.map((q, i) => err(make(pts.filter((_, j) => j !== i)), q));
   var past = make(dated.slice(0, cut));
   var future = dated.slice(cut).map(q => err(past, q));
   var familyOut = pts.map(q => err(make(pts.filter(o => o.f !== q.f)), q));
   return [median(oneOut), median(future), median(familyOut)];
  }
  var size = score(tr => ols(tr));
  var withFamily = score(tr => {
   var f = fitPoints(tr, 0);
   return q => (f.fams[q.f].peers ? f.fams[q.f].ln : f.all) + f.b * q.x;
  });
  return withFamily.every((x, i) => x < size[i]);
 }
 function ols(pts) {
  var A = [[0, 0], [0, 0]], v = [0, 0];
  pts.forEach(q => {
   var f = [1, q.x];
   for (var i = 0; i < 2; i++) {
    v[i] += f[i] * q.y;
    for (var j = 0; j < 2; j++) A[i][j] += f[i] * f[j];
   }
  });
  for (var i = 0; i < 2; i++) {
   var r = 1 - i, t = A[r][i] / A[i][i];
   for (var j = 0; j < 2; j++) A[r][j] -= t * A[i][j];
   v[r] -= t * v[i];
  }
  var w = v.map((x, i) => x / A[i][i]);
  return q => [1, q.x].reduce((s, x, i) => s + x * w[i], 0);
 }
 function quantile(a, t) { var i = (a.length - 1) * t, lo = Math.floor(i); return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo); }
 function predict(f, q) { return q.tc * Math.exp(f.fams[q.f].ln + f.b * q.x); }

 /* Least squares: slope pooled within families, family intercepts pulled to the mean by k pseudo-peers
 * (k = Infinity: one curve for all). */
 function fitPoints(pts, k) {
  var g = {}, one = k === Infinity;
  pts.forEach(function (q) { var f = one ? 'all' : q.f; (g[f] = g[f] || []).push(q); });
  var sxy = 0, sxx = 0;
  Object.keys(g).forEach(function (f) {
   var a = g[f], mx = 0, my = 0;
   a.forEach(function (q) { mx += q.x; my += q.y; });
   mx /= a.length; my /= a.length;
   a.forEach(function (q) { sxy += (q.x - mx) * (q.y - my); sxx += (q.x - mx) * (q.x - mx); });
  });
  var b = clamp(sxx > 0 ? sxy / sxx : 0, -0.9, 0.2);
  var all = 0;
  pts.forEach(function (q) { all += q.y - b * q.x; });
  all /= pts.length;
  var fams = {};
  FAMILIES.forEach(function (fd) {
   var a = pts.filter(function (q) { return q.f === fd[0]; }), s = 0;
   a.forEach(function (q) { s += q.y - b * q.x; });
   var raw = a.length ? s / a.length : all;
   var shrunk = one ? all : (a.length * raw + k * all) / (a.length + k);
   fams[fd[0]] = { key: fd[0], label: fd[1], peers: a.length, raw: Math.exp(raw), multiple: Math.exp(shrunk), ln: shrunk };
  });
  return { b: b, all: all, fams: fams };
 }

 /* Implied value of one protocol, every factor kept for the detail view. */
 function value(p, fit, asOf, ageFallback) {
  var fam = fit.families[family(p)];
  var growth = clamp(p.change_7d == null ? 0 : p.change_7d, M.growth_floor, M.growth_cap);
  var tvlNext = p.tvl_usd * (1 + growth / 100);
  var sizeMult = Math.pow(tvlNext / M.ref_tvl, fit.slope);
  var fitted = tvlNext * fam.multiple * sizeMult;
  var age = ageDays(asOf, p.listed_at), ageUsed = age == null ? ageFallback : age;
  // Token-record score: share of similar peers that record a token today (no timing claim).
  var timeF = fit.odds.F(p, ageUsed);
  var implied = Math.max(1, Math.round(fitted * timeF));

  // Drop APR if it launches: drop_share of the value spread over the season's dollar-days.
  var apr = fitted * M.drop_share / (tvlNext * (Math.min(ageUsed, M.season_days) + M.farm_days)) * 365;
  return { family: fam.key, growth: growth,  tvl_next: Math.round(tvlNext), fam_multiple: fam.multiple, size_mult: sizeMult,
   fitted: Math.round(fitted), age: age, age_used: ageUsed, time_factor: timeF, implied: implied,
   low: Math.round(implied * fit.band_low), high: Math.round(implied * fit.band_high), cap_high: Math.round(fitted * fit.band_high), apr: apr };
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


 // Second action's cost: weekly kinds pay a fee share and transactions every week.
 var WEEKLY = { dex: [0.0005, 1], deriv: [0.001, 2], predict: [0.01, 2], infra: [0, 2] };

 /* A farm plan from the row's own figures: steps with a dollar cost and a time each, on the cheapest of
 * its three main chains. */
 // hour: the reader's value of an hour of hands-on time (default M.hour_usd).
 function farmPlan(p, v, dep, hour, quoteOnly) {
  var hr = hour == null ? M.hour_usd : hour;
  var main = p.chains.slice(0, 3), chain = main[0] || 'its main chain';
  main.forEach(function (c) { if (gas(c) < gas(chain)) chain = c; });
  var kind = p.category === 'Prediction Market' ? 'predict' : v.family;
  var asset = /^(Bitcoin|Lightning)/.test(chain) ? 'BTC' : 'USDC';
  var tx0 = gas(chain), weeks = Math.round(M.farm_days / 7);
  function stepCosts(stake, gm = 1) {
   var tx = tx0 * gm, side = Math.round(stake / 4), weekly = WEEKLY[kind];
   return [[0, 15], [1 + tx, 15], [2 * tx, v.family === 'rwa' ? 30 : 10],
    [weekly ? weeks * (side * weekly[0] + weekly[1] * tx) : 2 * tx, weekly ? weeks * 10 : 10],
    [weeks * tx, weeks * 5], [2 * tx, 15], [2 * tx, 15]];
  }
  function steps(stake, costs) {
   var side = Math.round(stake / 4), act = ACT[kind];
   var fill = function (t) { return t.replace(/USDC/g, asset).replace(/\{S\}/g, usd(stake)).replace(/\{s\}/g, usd(side)).replace(/\{N\}/g, p.name).replace(/\{C\}/g, chain); };
   return [
    { act: 'Kill test, go on only if all hold: ' + fill(act[3]) + '; and a deposit-and-withdraw quote totals under ' + usd(0.1 * earn(stake)) + ' (10% of the modeled drop). If any fails, stop with $0 spent', when: 'Day 0' },
    { act: 'Withdraw ' + usd(stake + side) + ' of ' + asset + ' from an exchange straight to a fresh wallet on ' + chain + (chain !== main[0] ? ' (cheaper than ' + main[0] + ', where it also runs)' : '') + '; keep only farm funds in it',
     when: 'Day 0' },
    { act: fill(act[0]), when: v.family === 'rwa' ? 'Days 0-2' : 'Day 0' },
    { act: fill(act[1]), when: kind in WEEKLY ? 'Weeks 1-' + weeks : 'Day 1' },
    { act: 'Once a week for ' + weeks + ' weeks, open the points or rewards page, re-check the position and re-deposit any claimed rewards in one transaction (no new principal)', when: 'Weeks 1-' + weeks },
    { act: 'Unwind: ' + act[2] + '; do it early if TVL falls below ' + usd(p.tvl_usd * 0.75) + ' (25% under today\'s ' + usd(p.tvl_usd) + ') or the team reports an incident', when: 'Day ' + M.farm_days },
    { act: 'At launch claim only through the protocol\'s own app; the model prices it near ' + usd(v.fitted) + ' if launched, so sell the claim if its market cap opens above ' + usd(v.cap_high) + ' (top of its 50% band; the model fits market cap, not FDV)', when: 'At launch' }
   ].map((s, i) => ({ ...s, usd: costs[i][0], min: costs[i][1] }));
  }
  function total(st) { var c = 0, t = 5; st.forEach(([fee, minutes]) => { c += fee; t += minutes; }); return { cost: c, min: t, all: c + t / 60 * hr }; }
  // Tranches [amount, day in]: principal earns from the day it lands; swaps, trades, borrows earn nothing.
  function tranches(stake) { return kind === 'vault' ? [[stake, 0], [Math.round(stake / 4), 1]] : [[stake, kind === 'rwa' ? 2 : 0]]; }
  function earn(stake) { return tranches(stake).reduce(function (a, t) { return a + t[0] * (M.farm_days - t[1]); }, 0) * v.apr / 365; }
  // Auto: the least deposit ($500 steps, to $25K) that pays target_cover.
  var stake = dep ? Math.round(dep / 1.25) : 20000;
  for (var k = 400; !dep && k <= 20000; k += 400) {
   if (earn(k) >= M.target_cover * total(stepCosts(k)).all) { stake = k; break; }
  }
  var costs = stepCosts(stake), t = total(costs), capital = stake + Math.round(stake / 4), drop = earn(stake);
  if (quoteOnly) return { stake: capital, cost: t.cost, minutes: t.min, drop: drop };
  var st = steps(stake, costs);
  var verdict = drop >= M.target_cover * t.all ? 'farm' : drop >= t.all ? 'marginal' : 'skip';
  // Every plan opens with its decision and the drop share at which it pays.
  var needShare = M.drop_share * M.target_cover * t.all / Math.max(drop, 1e-9);
  // Least capital (to $1M) whose drop covers its own recomputed costs target_cover times.
  var payCap = 0;
  for (var c = 25000; !payCap && c <= 1000000; c = Math.round(c * 1.25)) {
   var kk = Math.round(c / 1.25); if (earn(kk) >= M.target_cover * total(stepCosts(kk)).all) payCap = Math.ceil(c / 1000) * 1000;
  }
  st.unshift({ when: 'Before you start', usd: 0, min: 5, act: 'Decide: ' + Math.round(v.time_factor * 100) + '% of peers like it record a token, so the score-weighted drop is ' + usd(drop * v.time_factor) + ' (×' + (drop * v.time_factor / t.all).toFixed(2) + ' the costs); if it launches, at ' + usd(capital) + ' the modeled drop of ' + usd(drop) + ' covers the plan\'s ' + usd(t.all) +
   ' of gas, fees and time (5 min of it this check) ×' + (drop / t.all).toFixed(2) + '; with no reward it loses ' + usd(t.all) + (verdict === 'farm' ? '' : '; before your time it nets ' + (drop >= t.cost ? '+' : '−') + usd(Math.abs(drop - t.cost)) + ', and ' + (payCap ? 'it would pay ×' + M.target_cover + ' at about ' + usd(payCap) + ' of capital' : 'no deposit up to $1M pays ×' + M.target_cover + ' because its fees grow with the deposit')) + '; it pays ×' + M.target_cover + ' if at least ' + (needShare * 100).toFixed(1) +
   '% of the token goes to depositors (the model assumes ' + M.drop_share * 100 + '%; at 5% it pays ×' + (drop / t.all / 2).toFixed(2) + ', at 20% ×' + (drop / t.all * 2).toFixed(2) + '), so ' + (verdict === 'farm' ? 'farm it, and re-check if the team announces a smaller user allocation' : verdict === 'skip' ? 'skip it unless the team announces a larger user allocation' : 'farm it only with funds already on ' + chain) });
  // A plan that does not cover its costs even once gets a $0 research plan.
  if (verdict === 'skip') {
   st = [st[0],
    { when: 'Day 0', usd: 0, min: 15, act: 'Research only, no deposit: check whether ' + ACT[kind][3].replace(/\{N\}/g, p.name).replace(/\{C\}/g, chain) },
    { when: 'Day 0', usd: 0, min: 15, act: 'Read ' + p.name + '\'s docs and announcements for a stated user or depositor allocation; note the share, if any' },
    { when: 'Day 0', usd: 0, min: 5, act: 'Write down the trigger that flips this plan: an announced allocation of at least ' + (needShare * 100).toFixed(0) + '% to depositors, ' + (payCap ? 'capital of about ' + usd(payCap) + ' to commit, ' : '') + 'or TVL falling below ' + usd(p.tvl_usd * 0.5) + ' with no change in odds (a smaller pool to share)' },
    { when: 'Day 30', usd: 0, min: 10, act: 'Look again on a new snapshot; if the plan now pays ×' + M.target_cover + ', follow the full plan (' + usd(capital) + ' capital, about ' + usd(t.cost) + ' in fees, ' + mins(Math.round(t.min)) + ' hands-on)' }];
  }
  // Capital carry at carry_rate: shown, not charged (the deposit usually earns a yield).
  var carry = capital * M.carry_rate * M.farm_days / 365, stress = ACT[kind][4];
  if (verdict !== 'skip') {
   var primary = '$' + stake.toLocaleString('en-US');
   var reserve = '$' + Math.round(stake / 4).toLocaleString('en-US');
   var summaries = [
    'Proceed if depositors get at least ' + (needShare * 100).toFixed(1) + '% of supply.',
    'Verify eligible deposits and withdrawal terms. Proceed with round-trip fees under ' + usd(0.1 * drop) + '.',
    'Send $' + capital.toLocaleString('en-US') + ' in ' + asset + ' to a fresh ' + chain + ' wallet.',
    kind === 'vault' ? `Deposit ${primary} in the largest ${asset} vault on ${chain}.` : st[3].act.replace(usd(stake), primary) + '.',
    kind === 'vault' ? `Deposit ${reserve} into a second curated vault, such as an ETH or BTC vault.` : st[4].act + '.',
    'Check points and redeposit rewards weekly for ' + weeks + ' weeks.',
    'Unwind on schedule, or early below ' + usd(p.tvl_usd * 0.75) + ' TVL or after an incident.',
    'Claim in the official app. Sell above ' + usd(v.cap_high) + ' market cap.'
   ];
   st.forEach((step, i) => { step.summary = summaries[i]; });
  }
  return { stress: stress[0], stress_usd: capital * stress[1], carry: carry, hour: hr, chain: chain, fees: [0.5, 3].map(function (m) { var a = total(stepCosts(stake, m)); return [m, a.cost, drop - a.all, drop >= M.target_cover * a.all ? 'farm' : drop >= a.all ? 'marginal' : 'skip']; }), stake: capital, steps: st, cost: t.cost, minutes: t.min, all_in: t.all,
   days: M.farm_days, drop: drop, net: drop - t.all, pay_cap: payCap, verdict: verdict };
 }

 function farmQuote(p, v, budget) {
  var low = 1, high = Math.floor(budget), best = null;
  while (low <= high) {
   var deposit = Math.floor((low + high) / 2);
   var quote = farmPlan(p, v, deposit, 0, true);
   if (quote.stake + quote.cost <= budget) {
    best = quote;
    low = deposit + 1;
   } else high = deposit - 1;
  }
  return best;
 }
 function stepText(s) {
  var t = s.when + ': ' + s.act + '. Cost: about ' + usd(s.usd) + '. Time: ' + mins(s.min) + '.';
  return t.length > 600 ? t.slice(0, 597) + '...' : t;
 }

 /* The whole radar: the fit, the ranked pre-token board, and the trading set kept apart. */
 function build(snap) {
  var fit = calibrate(snap);
  var watch = new Set(snap.watchlist);
  var noToken = snap.protocols.filter(p => !hasToken(p));
  var words = tokenWords(snap);
  var review = noToken.map(p => ({ p, kind: p.tvl_usd <= 0 ? 'no positive TVL' : watch.has(p.slug) ? null : productOf(p, true) }));
  var pre = review.filter(x => !x.kind).map(x => x.p);
  var products = review.filter(x => x.kind)
   .sort(function (a, b) { return b.p.tvl_usd - a.p.tvl_usd || bySlug(a.p, b.p); });
  // Keep the established comparison cohort for imputing missing listing dates.
  var ages = pre.filter(p => watch.has(p.slug) || (!productOf(p) && !words.has(firstWord(p.name))))
   .map(p => ageDays(snap.as_of, p.listed_at)).filter(a => a != null).sort((a, b) => a - b);
  var ageFallback = ages.length ? ages[ages.length >> 1] : 365;
  var rows = pre.map(function (p) {
   var v = value(p, fit, snap.as_of, ageFallback);
   return { p: p, v: v, plan: farmPlan(p, v), watch: watch.has(p.slug), below: p.tvl_usd < snap.floor_usd };
  });
  rows.sort((a, b) => b.v.implied - a.v.implied || bySlug(a.p, b.p));
  rows.forEach((r, i) => { r.rank = i + 1; });
  // A stable shortlist stays in the top 20 under each of these valuations.
  var variants = [
   r => r.v.fitted * Math.pow(r.p.tvl_usd / r.v.tvl_next, 1 + fit.slope) *
    fit.odds.F({ ...r.p, change_7d: 0 }, r.v.age_used),
   r => r.v.fitted * fit.odds.F(r.p, fit.odds.mid),
   r => r.v.fitted
  ];
  var topSets = variants.map(scorer => new Set(rows.slice().sort((a, b) =>
   scorer(b) - scorer(a) || bySlug(a.p, b.p)).slice(0, 20)));
  rows.slice(0, 20).forEach(r => { r.stable = topSets.every(set => set.has(r)); });
  var live = fit.points.map(function (q) { return { p: q.p, tvl: q.tvl, members: q.members, family: q.f, fit: q.fit, actual: q.mcap }; })
   .sort(function (a, b) { return b.actual - a.actual || bySlug(a.p, b.p); });
  var listedOnly = snap.protocols.filter(function (p) { return hasToken(p) && !trades(p); }).length;
  return { model: M, fit, rows, live, products, listed_only: listedOnly,
   trading_count: snap.protocols.filter(trades).length };
 }

 /* board.json's rows: the gate's five fields plus the figures behind them. */
 function boardRows(radar) {
  return radar.rows.map(function (r) {
   return { rank: r.rank, slug: r.p.slug, name: r.p.name, implied_value_usd: r.v.implied,
    farm_steps: r.plan.steps.map(stepText),
    token_status: 'pre-token', on_watchlist: r.watch, implied_low_usd: r.v.low, implied_high_usd: r.v.high,
    farm: { capital_usd: r.plan.stake, cost_usd: +r.plan.cost.toFixed(2), minutes: r.plan.minutes, drop_usd: +r.plan.drop.toFixed(2), stress_usd: +r.plan.stress_usd.toFixed(2), verdict: r.plan.verdict } };
  });
 }

 var api = { use, FAMILIES, farmPlan, farmQuote, build, boardRows };
 if (typeof module === 'object' && module.exports) module.exports = api; else root.RadarModel = api;
})(globalThis);
