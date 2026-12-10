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
  farm_ticket_max: 25000,
  farm_search_max: 1000000,
  season_days: 365
 };

 var FAMILIES = [], FAM_OF = {}, GAS = {}, GAS0 = 0.3, ACT = {}, PLAN_TEXT = {};
 function use(t) {
  FAMILIES = api.FAMILIES = t.families; GAS = t.gas; GAS0 = t.gas_default; ACT = t.act; FAM_OF = {};
  PLAN_TEXT = t.plan_text;
  for (var [key, , categories] of FAMILIES) for (var category of categories) FAM_OF[category] = key;
 }
 function family(p) { return FAM_OF[p.category] || 'infra'; }
 function gas(chain) { return GAS[chain] != null ? GAS[chain] : GAS0; }

 function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
 function growth7d(p) { return clamp(p.change_7d ?? 0, M.growth_floor, M.growth_cap); }
 function hasToken(p) { return p.gecko_id != null || p.symbol != null || p.mcap_usd != null; }
 function trades(p) { return p.mcap_usd != null && p.mcap_usd > 0; }
 function ageDays(asOf, listed) {
  if (!listed) return null;
  var d = Math.floor((Date.parse(asOf + 'T00:00:00Z') - Date.parse(listed + 'T00:00:00Z')) / DAY);
  return isFinite(d) ? Math.max(0, d) : null;
 }
 function firstWord(n) { return n.toLowerCase().split(/[\s.-]+/)[0]; }
 function tokenWords(snap) {
  return new Set(snap.protocols.filter(hasToken).map(p => firstWord(p.name)).filter(word => word.length >= 3));
 }
 function bySlug(a, b) { return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0; }

 function fitDilutionPeers(protocols) {
  // Pool forward TVL across eligible records for each traded token, using one market cap.
  const tokens = new Map();
  for (const p of protocols) {
   if (!trades(p) || p.tvl_usd <= 0 || productOf(p)) continue;
   const key = p.gecko_id || p.symbol || p.slug;
   const token = tokens.get(key) ?? { p, tvl: 0, cap: 0 };
   token.tvl += p.tvl_usd * (1 + growth7d(p) / 100);
   token.cap = Math.max(token.cap, p.mcap_usd);
   if (p.tvl_usd > token.p.tvl_usd) token.p = p;
   tokens.set(key, token);
  }
  const peers = Array.from(tokens.values(), ({ p, tvl, cap }) => ({
   p, family: family(p), size: Math.log(tvl / M.ref_tvl), multiple: clamp(cap / tvl, M.ratio_floor, M.ratio_cap)
  }));
  if (!peers.length) return peers;
  const center = peers.reduce((sum, peer) => sum + peer.size, 0) / peers.length;
  let covariance = 0, variance = 0;
  for (const peer of peers) {
   const offset = peer.size - center;
   covariance += offset * Math.log(peer.multiple);
   variance += offset ** 2;
  }
  const slope = clamp(variance ? covariance / variance : 0, -0.9, 0.2);
  for (const peer of peers) peer.multiple /= Math.exp(slope * peer.size);
  return peers;
 }

 function quantile(a, t) { var i = (a.length - 1) * t, lo = Math.floor(i); return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo); }

 function dilutionHaircut(p, peers) {
  if (!peers.length) return null;
  const size = Math.log(p.tvl_usd * (1 + growth7d(p) / 100) / M.ref_tvl);
  const key = family(p);
  const nearest = peers.map(peer => ({ peer, distance: Math.abs(peer.size - size) + (peer.family === key ? 0 : 0.7) }))
   .sort((a, b) => a.distance - b.distance || bySlug(a.peer.p, b.peer.p)).slice(0, 16);
  const multiples = nearest.map(({ peer }) => peer.multiple).sort((a, b) => a - b);
  const q25 = quantile(multiples, 0.25);
  const q40 = quantile(multiples, 0.40);
  const q75 = quantile(multiples, 0.75);
  const float = clamp(q25 / q75, 0.08, 0.45);
  const claimSales = float * 0.30 * 0.5;
  const unlock90 = clamp((q40 - q25) / q75, 0, 1 - float);
  return 1 - float / (float + claimSales + unlock90);
 }

 function value(p, fit, asOf, ageFallback) {
  var fam = fit.families[family(p)];
  var growth = growth7d(p);
  var tvlNext = p.tvl_usd * (1 + growth / 100);
  var sizeMult = Math.pow(tvlNext / M.ref_tvl, fit.slope);
  var fitted = tvlNext * fam.multiple * sizeMult;
  var age = ageDays(asOf, p.listed_at), ageUsed = age == null ? ageFallback : age;
  var timeF = fit.odds.F(p, ageUsed);
  var implied = Math.max(1, Math.round(fitted * timeF));

  // Drop APR if it launches: drop_share of the value spread over the season's dollar-days.
  var apr = fitted * M.drop_share / (tvlNext * (Math.min(ageUsed, M.season_days) + M.farm_days)) * 365;
  return { family: fam.key, growth: growth,  tvl_next: Math.round(tvlNext), fam_multiple: fam.multiple, size_mult: sizeMult,
   fitted: Math.round(fitted), age: age, age_used: ageUsed, time_factor: timeF, implied: implied,
   low: Math.round(implied * fit.band_low), high: Math.round(implied * fit.band_high), cap_high: Math.round(fitted * fit.band_high), apr: apr };
 }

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
   var tc = t.tvl * (1 + growth7d(t.p) / 100);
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

 function planText(key, values) {
  return PLAN_TEXT[key].replace(/\{(\w+)\}/g, (_, field) => values[field]);
 }

 var WEEKLY = { dex: [0.0005, 1], deriv: [0.001, 2], predict: [0.01, 2], infra: [0, 2] };
 var TVL_DRAWDOWN = 30;

 function bestFarms(rows) {
  return rows.filter(({ plan, v }) => plan.verdict === 'farm' && plan.stake <= M.farm_ticket_max &&
   plan.drop <= plan.stake && v.time_factor * plan.drop >= plan.cost)
   .sort((a, b) => b.plan.net - a.plan.net || a.rank - b.rank).slice(0, 5);
 }

 function farmPlan(p, v, dep, hour, quoteOnly) {
  var hr = hour ?? M.hour_usd, { target_cover: target, farm_days: days } = M;
  var main = p.chains.slice(0, 3), chain = main[0] || 'its main chain';
  main.forEach(function (c) { if (gas(c) < gas(chain)) chain = c; });
  var kind = p.category === 'Prediction Market' ? 'predict' : v.family;
  var asset = /^(Bitcoin|Lightning)/.test(chain) ? 'BTC' : 'USDC';
  var tx0 = gas(chain), weeks = Math.round(days / 7);
  function stepCosts(stake, gm = 1) {
   var tx = tx0 * gm, side = Math.round(stake / 4), weekly = WEEKLY[kind];
   return [[0, 15], [1 + tx, 15], [2 * tx, v.family === 'rwa' ? 30 : 10],
    [weekly ? weeks * (side * weekly[0] + weekly[1] * tx) : 2 * tx, weekly ? weeks * 10 : 10],
    [weeks * tx, weeks * 5], [2 * tx, 15], [2 * tx, 15]];
  }
  function fill(t, stake) {
   var values = { S: money(stake), s: money(Math.round(stake / 4)), N: p.name, C: chain };
   return t.replace(/USDC/g, asset).replace(/\{([SsNC])\}/g, (_, field) => values[field]);
  }
  function steps(stake, costs) {
   var act = ACT[kind], position = money(kind === 'vault' ? capital : stake), amount = money(capital) + ' in ' + asset;
   return [
    { when: 'Day 0', summary: `Quote the ${money(stake)} entry. ${kill}`,
     act: planText('preflight', { amount: money(stake), kill, check: fill(act[3], stake) }) },
    { when: 'Day 0', act: planText('fund', { amount, chain }) },
    { when: v.family === 'rwa' ? 'Days 0-2' : 'Day 0', act: fill(act[0], stake), summary: fill(act[5][0], stake) },
    { when: kind in WEEKLY ? 'Weeks 1-' + weeks : 'Day 1', act: fill(act[1], stake), summary: fill(act[5][1], stake) },
    { when: 'Weeks 1-' + weeks, act: planText('upkeep', { position, weeks }) },
    { when: 'Day ' + days, summary: `Unwind the ${position} position. Exit early below ${floor} TVL.`,
     act: planText('exit', { position, action: act[2], floor }) },
    { when: 'At launch', summary: `Claim the drop (modeled ${money(drop)}). Sell above ${usd(v.cap_high)} market cap.`,
     act: planText('claim', { drop: money(drop), cap: usd(v.fitted), upper: usd(v.cap_high) }) }
   ].map((s, i) => ({ ...s, usd: costs[i][0], min: costs[i][1] }));
  }
  function total(st) {
   var cost = 0, min = 5;
   for (var [fee, minutes] of st) {
    cost += fee;
    min += minutes;
   }
   return { cost, min, all: cost + min / 60 * hr };
  }
  // Tranches [amount, day in]: principal earns from the day it lands; swaps, trades, borrows earn nothing.
  function tranches(stake) { return kind === 'vault' ? [[stake, 0], [Math.round(stake / 4), 1]] : [[stake, kind === 'rwa' ? 2 : 0]]; }
  function earn(stake) { return tranches(stake).reduce((sum, [amount, entry]) => sum + amount * (days - entry), 0) * v.apr / 365; }
  function pays(lots) {
   var principal = lots * 400;
   return earn(principal) >= target * total(stepCosts(principal)).all;
  }
  function capitalForTarget() {
   // Each $500 adds $400 principal and $100 side capital, so costs and rewards are linear in lots.
   var lo = 1, hi = M.farm_search_max / 500;
   if (!pays(hi)) return 0;
   while (lo < hi) {
    var mid = Math.floor((lo + hi) / 2);
    if (pays(mid)) hi = mid;
    else lo = mid + 1;
   }
   return lo * 500;
  }
  var payCap = quoteOnly ? 0 : capitalForTarget();
  var stake = Math.round((dep || payCap || M.farm_ticket_max) / 1.25);
  var costs = stepCosts(stake), t = total(costs), capital = stake + Math.round(stake / 4), drop = earn(stake);
  if (quoteOnly) return { stake: capital, cost: t.cost, minutes: t.min, drop: drop };
  // Quote the maximum fee against the full plan, including the claim transaction.
  var floor = usd(p.tvl_usd * (1 - TVL_DRAWDOWN / 100));
  var kill = `Stop below ${floor} TVL (−${TVL_DRAWDOWN}%) or above ${money(Math.max(t.cost, drop / 10))} in fees.`;
  var st = steps(stake, costs);
  var verdictAt = all => drop >= target * all ? 'farm' : drop >= all ? 'marginal' : 'skip';
  var verdict = verdictAt(t.all), net = drop - t.all, ratio = drop / t.all;
  var carry = capital * M.carry_rate * days / 365, stress = ACT[kind][4];
  var lossBase = kind === 'vault' || kind === 'infra' ? capital : stake;
  var stress_usd = lossBase * stress[1], net_apr = capital ? net / capital * (365 / days) : 0;
  var needShare = M.drop_share * target * t.all / Math.max(drop, 1e-9);
  var beforeTime = verdict === 'farm' ? '' : planText('before_time', {
   net: (drop >= t.cost ? '+' : '−') + usd(Math.abs(drop - t.cost)),
   extra: planText(payCap ? 'more_capital' : 'capital_limit', { target, capital: usd(payCap) })
  });
  st.unshift({ when: 'Before you start', usd: 0, min: 5,
   summary: verdict === 'skip' ? `Hold $0 here. At ${money(capital)}, a ${money(drop)} drop falls short of ${money(t.all)} in costs.`
    : `Set aside ${money(capital)} capital. Modeled drop ${money(drop)} against ${money(t.all)} in costs.`, act: planText('decision', {
   score: Math.round(v.time_factor * 100), weighted: usd(drop * v.time_factor), weightedCoverage: (drop * v.time_factor / t.all).toFixed(2),
   capital: usd(capital), drop: usd(drop), cost: usd(t.all), coverage: ratio.toFixed(2), beforeTime, target,
   needed: (needShare * 100).toFixed(1), share: M.drop_share * 100, halfCoverage: (ratio / 2).toFixed(2),
   doubleCoverage: (ratio * 2).toFixed(2), next: planText(verdict, { chain })
  }) });
  if (verdict === 'skip') {
   st = [st[0],
    { when: 'Day 0', usd: 0, min: 15, act: planText('research', { kill, check: fill(ACT[kind][3], stake) }) },
    { when: 'Day 0', usd: 0, min: 15, act: planText('announcements', { name: p.name }) },
    { when: 'Day 0', usd: 0, min: 5, act: planText('revisit', { needed: (needShare * 100).toFixed(0),
     capital: payCap ? ` or you can commit about ${usd(payCap)}` : '', floor: usd(p.tvl_usd * 0.5) }) },
    { when: 'Day 30', usd: 0, min: 10, act: planText('recheck', { target, capital: usd(capital), cost: usd(t.cost), time: mins(Math.round(t.min)) }) }];
  }
  var fees = [0.5, 3].map(m => {
   var a = total(stepCosts(stake, m));
   return [m, a.cost, drop - a.all, verdictAt(a.all)];
  });
  return { kill, stress: stress[0], stress_usd, carry, hour: hr, chain, fees,
   stake: capital, steps: st, cost: t.cost, minutes: t.min, all_in: t.all, days, drop, net, net_apr, pay_cap: payCap, verdict };
 }

 function stepText(s) {
  var terms = ` Fee ${money(s.usd)}. Time ${mins(s.min)}.`;
  var action = `${s.when}. ${s.act.replace(/\.$/, '')}.`;
  return (action.length + terms.length <= 600 ? action : action.slice(0, 597 - terms.length) + '...') + terms;
 }

 var PRODUCT_CATS = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
 var VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
 var WRAPPED = /\b(wrapped|staked|staking)\b/i;
 var EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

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

 function format(value, style = 'number', digits = 0) {
  if (!Number.isFinite(value)) return '—';
  if (style === 'compact') {
   const unit = [[1e9, 'B', 2], [1e6, 'M', 1], [1e3, 'K', 1]].find(([scale]) => Math.abs(value) >= scale);
   if (unit) {
    const scaled = value / unit[0];
    return format(scaled, 'money', Number.isInteger(scaled) ? 0 : unit[2]) + unit[1];
   }
   return format(value, 'money', Math.abs(value) < 100 ? 2 : 0);
  }
  const [whole, fraction] = Math.abs(value).toFixed(digits).split('.');
  const number = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fraction ? '.' + fraction : '');
  const sign = value < 0 ? '−' : value > 0 && ['change', 'net'].includes(style) ? '+' : '';
  const prefix = ['money', 'net'].includes(style) ? '$' : style === 'multiple' ? '×' : '';
  const suffix = ['change', 'percent'].includes(style) ? '%' : style === 'hours' ? ' h' : '';
  return sign + prefix + number + suffix;
 }
 const usd = value => format(value, 'compact');
 const money = value => format(value, 'money', Number.isInteger(value) ? 0 : 2);
 function mins(m) { return m < 60 ? m + ' min' : (m / 60).toFixed(m % 60 ? 1 : 0) + ' h'; }

 // Token-record score F(p, a): logistic fit on ln TVL, ln age, 7d change, family.
 function launchOdds(snap) {
  var peers = snap.protocols.filter(p => p.tvl_usd > 0 && !productOf(p));
  var known = peers.map(p => ageDays(snap.as_of, p.listed_at)).filter(a => a != null).sort((a, b) => a - b);
  var mid = known[known.length >> 1], fams = FAMILIES.slice(0, -1);
  var X = function (p, a) {
   return [1, Math.log(p.tvl_usd / M.ref_tvl), Math.log(1 + a / 365), Math.log(1 + growth7d(p) / 100)]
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

 function productOf(p, forBoard) {
  if (p.category === 'CEX') return 'exchange';
  if (p.category === 'Restaked BTC' || /bridge/i.test(p.category || '') || (!forBoard && PRODUCT_CATS.includes(p.category))) return p.category.toLowerCase();
  if (!forBoard && VERSIONED.test(p.name)) return 'versioned pool';
  if (WRAPPED.test(p.name)) return 'wrapped or staked';
  if (EXCHANGE.test(p.name)) return 'exchange product';
  return null;
 }

 function build(snap) {
  var fit = calibrate(snap);
  const dilutionPeers = fitDilutionPeers(snap.protocols);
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
   return { p: p, v: v, plan: farmPlan(p, v), watch: watch.has(p.slug), below: p.tvl_usd < snap.floor_usd,
    haircut90: dilutionHaircut(p, dilutionPeers) };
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

 function boardRows(radar) {
  return radar.rows.map(function (r) {
   return { rank: r.rank, slug: r.p.slug, name: r.p.name, implied_value_usd: r.v.implied,
    farm_steps: r.plan.steps.map(stepText),
    token_status: 'pre-token', on_watchlist: r.watch, implied_low_usd: r.v.low, implied_high_usd: r.v.high,
    farm: { capital_usd: r.plan.stake, cost_usd: +r.plan.cost.toFixed(2), minutes: r.plan.minutes, drop_usd: +r.plan.drop.toFixed(2), stress_usd: +r.plan.stress_usd.toFixed(2), verdict: r.plan.verdict } };
  });
 }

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
 function predict(f, q) { return q.tc * Math.exp(f.fams[q.f].ln + f.b * q.x); }

 var api = { use, FAMILIES, format, usd, money, farmPlan, farmQuote, bestFarms, build, boardRows };
 if (typeof module === 'object' && module.exports) module.exports = api; else root.RadarModel = api;
})(globalThis);
