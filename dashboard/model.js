var RadarModel = (() => {
'use strict';

var value = typeof module === 'object' ? require('./1-value.js') : RadarValue;
var farm = typeof module === 'object' ? require('./2-farm.js') : RadarFarm;
var odds = typeof module === 'object' ? require('./1-launch.js') : RadarLaunch;
var { modelCheck, fitTokenScore, M, useFamilies, family, clamp, sevenDayGrowth, trackedDays, impliedValue, solve, dot,
 tokenKey, bySlug, rankedProtocols, rankByValue, productOf, productFlag, tokenWords, firstWord, LIQUID, valueRange } = value;
var { useFarm, farmPlan, stressRate, stepText, usd, mins, cents, dollars } = farm;
var { abs, exp, floor, imul, log, max, min, round } = Math;
var FAMILIES = [], asc = (a, b) => a - b;
function use(t) {
 FAMILIES = api.FAMILIES = t.families;
 useFamilies(FAMILIES);
 useFarm(t);
 M.hour_usd = t.hour_usd; M.drop_share = t.drop_share;
}
function byDate({ p: a }, { p: b }) {
 return a.listed_at < b.listed_at ? -1 : a.listed_at > b.listed_at ? 1 : bySlug(a, b);
}

function calibrate(snap, medianAge = 365) {
 var eligible = snap.protocols.filter(p => p.mcap_usd > 0 && p.tvl_usd > 0 && !productOf(p));
 var pts = Array.from(Map.groupBy(eligible, tokenKey).values(), peers => {
  var p = peers.reduce((a, b) => b.tvl_usd > a.tvl_usd ? b : a);
  var tvl = peers.reduce((s, q) => s + q.tvl_usd, 0), mcap = max(...peers.map(q => q.mcap_usd));
  var tc = tvl*(1 + sevenDayGrowth(p)/100);
  return {p,tvl,tc,mcap,members: peers.length,f: family(p),x: log(tc/M.ref_tvl),y: log(clamp(mcap/tc,M.ratio_floor,M.ratio_cap)),
   sx: log(tvl/M.ref_tvl), sy: log(clamp(mcap/tvl, M.ratio_floor, M.ratio_cap)) };
 });
 var k = useFamilyMultiples(pts) ? M.family_prior : Infinity;
 var full = fitCurve(pts, k);
 var sorted = pts.map((q, i) => {
  q.fit = round(predict(full, q));
  q.loo = predict(fitCurve(pts.filter((_, j) => j !== i), k), q);
  var miss = log(q.mcap/q.loo);
  q.err = abs(miss);
  return miss;
 }).sort(asc);
 var tail = (1 - M.cap_coverage)/2;
 var score = fitTokenScore(snap);
 return {k,slope: full.b,elasticity: 1 + full.b,base: exp(full.all),families: full.fams,n: pts.length,points: pts,score,
  rankScale: fitRankScale(pts, full, score.F, snap.as_of, medianAge),
  band_low: exp(quantile(sorted, tail)), band_high: exp(quantile(sorted, 1 - tail)) };
}

function useFamilyMultiples(pts) {
 var dated = pts.filter(q => q.p.listed_at).sort(byDate);
 var cut = floor(dated.length*0.6);
 function score(make) {
  var err = (m, q) => abs(log(q.mcap/q.tc) - m(q));
  var med = a => exp(quantile(a.sort(asc), 0.5));
  var loo = pts.map((q, i) => err(make(pts.filter((o, j) => j !== i)), q));
  var m = make(dated.slice(0, cut)), wf = dated.slice(cut).map(q => err(m, q));
  var lofo = pts.map(q => err(make(pts.filter(o => o.f !== q.f)), q));
  return [med(loo), med(wf), med(lofo)];
 }
 var curve = k => train => {
  var f = fitCurve(train, k);
  return q => f.fams[q.f].ln + f.b*q.x;
 };
 var pooled = score(curve(Infinity));
 return score(curve(M.family_prior)).every((miss, i) => miss < pooled[i]);
}
function digest(rows) {
 var h = 2166136261;
 var s = JSON.stringify(rows);
 for (var i = 0; i < s.length; i++) h = imul(h ^ s.charCodeAt(i),16777619) >>> 0;
 return h.toString(16).padStart(8, '0');
}
function quantile(a,t) {var i = (a.length - 1)*t,lo = floor(i); return a[lo] + (a[min(lo + 1,a.length - 1)] - a[lo])*(i - lo);}
function median(values) { return quantile(values.sort(asc), .5); }
function predict(f, q) { return q.tc*exp(f.fams[q.f].ln + f.b*q.x); }

function fitRankScale(pts, curve, score, asOf, medianAge) {
 const keys = FAMILIES.map(([key]) => key);
 const rankInputs = p => [Number(p.chains.length > 1), 3*Math.log1p(clamp(p.change_7d ?? 0, -25, 40)/100)];
 const inputs = pts.map(q => [1, ...keys.map(key => Number(q.f === key)), ...rankInputs(q.p)]);
 const penalty = [0, ...keys.map(() => M.rank_ridge), M.rank_feature_ridge, M.rank_feature_ridge];
 const columns = penalty.map((_, i) => inputs.map(row => row[i]));
 const y = pts.map(q => log(q.mcap/(predict(curve, q)*score(q.p, trackedDays(asOf, q.p.listed_at) ?? medianAge))));
 const gram = columns.map((x, i) => columns.map((z, j) => dot(x, z) + (i === j ? penalty[i] : 0)));
 const [base, ...weights] = solve(gram, columns.map(x => dot(x, y)));
 const terms = weights.slice(keys.length);
 return (key, p) => exp(base + weights[keys.indexOf(key)] + (p ? dot(terms, rankInputs(p)) : 0));
}

function fitCurve(pts, k) {
 var groups = Map.groupBy(pts, q => q.f);
 var sxy = 0, sxx = 0;
 for (var a of k === Infinity ? [pts] : groups.values()) {
  var mx = a.reduce((s, q) => s + q.x, 0)/a.length;
  var my = a.reduce((s, q) => s + q.y, 0)/a.length;
  a.forEach(q => { sxy += (q.x - mx)*(q.y - my); sxx += (q.x - mx)**2; });
 }
 var b = clamp(sxx > 0 ? sxy/sxx : 0, -0.9, 0.2);
 var all = 0;
 pts.forEach(q => { all += q.y - b*q.x; });
 all /= pts.length;
 var fams = {};
 FAMILIES.forEach(([key, label]) => {
  var a = groups.get(key) || [];
  var s = a.reduce((sum, q) => sum + (q.y - b*q.x), 0);
  var ln = k === Infinity ? all : (s + k*all)/(a.length + k);
  fams[key] = { key, label, multiple: exp(ln), ln };
 });
 return { b, all, fams };
}

function checkPredictions(windows, predictValue = p => max(1, round(.25 * p.tvl_usd))) {
 const tests = [], ranks = a => a.map(x => a.reduce((r, y) => r + Math.sign(x - y), 0));
 const tail = (1 - M.value_coverage) / 2;
 let hits = 0;
 for (const [test, earlier] of windows) {
  const errors = earlier.map(p => log(p.mcap_usd / predictValue(p))).sort(asc);
  if (!errors.length) continue;
  const band = [tail, 1 - tail].map(q => exp(quantile(errors, q)));
  for (const p of test) {
   const { low, high } = valueRange(predictValue(p), band);
   hits += low <= p.mcap_usd && p.mcap_usd <= high;
   tests.push(p);
  }
 }
 const n = tests.length, x = ranks(tests.map(predictValue)), y = ranks(tests.map(p => p.mcap_usd));
 const scale = Math.sqrt(dot(x, x) * dot(y, y));
 return { n, miss: n ? median(tests.map(p => max(predictValue(p) / p.mcap_usd, p.mcap_usd / predictValue(p)))) : null,
  inside: n ? hits / n : null, rho: scale ? dot(x, y) / scale : null };
}

function walkForwardCheck(snap) {
 const dated = snap.protocols.filter(p => p.listed_at);
 const priced = dated.filter(p => p.mcap_usd > 0 && p.tvl_usd > 0);
 const dates = priced.map(p => p.listed_at).sort();
 const cuts = [.25, .5, 2/3, 5/6].map(q => dates[floor(q * dates.length)]);
 const windows = [], history = [], predictions = new Map();
 const keys = p => [tokenKey(p), p.symbol?.toLowerCase()].filter(Boolean);
 for (const [i, start] of cuts.entries()) {
  const end = cuts[i + 1];
  const test = priced.filter(p => start <= p.listed_at && (!end || p.listed_at < end));
  if (!test.length) continue;
  const ids = new Set(test.flatMap(keys));
  const independent = p => !keys(p).some(key => ids.has(key));
  const protocols = dated.filter(p => p.listed_at < start && independent(p));
  if (!protocols.some(p => p.mcap_usd > 0 && p.tvl_usd > 0 && !productOf(p))) continue;
  const fit = calibrate({ ...snap, protocols });
  for (const p of test) predictions.set(p, impliedValue(p, fit, snap.as_of, 365, productFlag(p) ? M.product_haircut : 1).implied);
  if (i) windows.push([test, history.filter(independent)]);
  history.push(...test);
 }
 return { ...checkPredictions(windows, p => predictions.get(p)), baseline: checkPredictions(windows) };
}

function build(snap) {
 var watch = new Set(snap.watchlist);
 var words = tokenWords(snap);
 var pre = rankedProtocols(snap.protocols, watch);
 var ages = pre.filter(p => watch.has(p.slug) || !productOf(p)).map(p => trackedDays(snap.as_of,p.listed_at)).filter(a => a != null).sort(asc);
 var medianAge = ages.length ? ages[ages.length >> 1] : 365;
 var fit = calibrate(snap, medianAge);
 const launch = odds.launchOddsModel(snap, FAMILIES);
 var { folds, ...valueCheck } = modelCheck(snap, api, medianAge);
 valueCheck.baseline = checkPredictions(folds.map(fold => [fold, folds.filter(other => other !== fold).flat()]));
 valueCheck.walkForward = walkForwardCheck(snap);
 fit.valueBand = valueCheck.band;
 var rows = pre.map(p => {
  var flag = productFlag(p),wordMatch = words[firstWord(p.name)],v = impliedValue(p,fit,snap.as_of,medianAge,flag ? M.product_haircut : 1);
  v.launch_odds = launch.predict(p);
  if (wordMatch || flag) v.caution = wordMatch ? 'Shares first name word with ' + wordMatch + ', check token status' : LIQUID.test(p.category) ? 'Liquid staking: check token status' : flag;
  else if (/[Vv]\d+(?:\.\d+)?$/.test(p.name)) v.caution = 'Version suffix: check for a shared token';
  return {p,v,plan: farmPlan(p,v),watch: watch.has(p.slug),below: p.tvl_usd < snap.floor_usd,wordMatch,flag};
 });
 rankByValue(rows);
 var seed = 7, rnd = () => { seed = (seed*16807) % 2147483647; return seed/2147483647; };
 rows.forEach(r => { r.draws = []; });
 for (var d = 0; d < M.rank_refits; d++) {
  var bs = fit.points.map(() => fit.points[floor(rnd()*fit.points.length)]),bf = fitCurve(bs,fit.k),Fb = fit.score.boot(rnd);
  var scale = fitRankScale(bs, bf, Fb, snap.as_of, medianAge);
  rows.map(r => {
   var { family: f, drift, age_used, haircut } = r.v, tc = r.p.tvl_usd*drift;
   return {r,s: predict(bf, { f, tc, x: log(tc/M.ref_tvl) })*Fb(r.p, age_used)*scale(f,r.p)*haircut};
  })
   .sort((a,b) => b.s - a.s || bySlug(a.r.p,b.r.p)).forEach((o,i) => {o.r.draws.push(i + 1);});
 }
 rows.forEach(r => { var d = r.draws.sort(asc); r.rlo = d[4]; r.rhi = d[35]; delete r.draws; });
 var priced = fit.points.map(q => ({p: q.p,tvl: q.tvl,members: q.members,family: q.f,fit: q.fit,loo: round(q.loo),actual: q.mcap}))
  .sort((a, b) => b.actual - a.actual || bySlug(a.p, b.p));
 return { model: M, fit, rows, priced, families: FAMILIES, medianAge, valueCheck, launch };
}

function boardRows(radar) {
 return radar.rows.map(({ rank, p, v, plan: pl, watch }) => {
  var { mechanism, risk, minutes, stress, verdict } = pl;
  return { rank, slug: p.slug, name: p.name, implied_value_usd: v.implied,
   farm_steps: pl.steps.map(stepText),
   token_status: 'pre-token', on_watchlist: watch, implied_low_usd: v.low, implied_high_usd: v.high,
   farm: { mechanism, risk, round_trip_usd: cents(pl.round_trip), capital_usd: pl.stake,
    cost_usd: pl.cost,all_in_cost_usd: pl.all_in,minutes,drop_usd: pl.drop,net_usd: pl.net,
    launch_odds: pl.launch_odds, expected_reward_usd: pl.expected_reward, net_if_rewarded_usd: pl.net_if_rewarded,
    break_even_odds: pl.break_even_odds, farm_odds: pl.farm_odds,
    net_apr_if_launched: pl.conditional_apr,days: pl.days,stress,stress_usd: cents(pl.stress_usd),verdict}};
 });
}

function boardScope(rows, { scope, chain, verdict, q = '' }, details, planFor) {
 q = q.trim().toLowerCase();
 return rows.filter(row => {
  const { p, rank, watch } = row;
  const inScope = { all: true, watch, outside: !watch, below: row.below, top: rank <= 20 }[scope];
  if (!inScope || !details[p.slug].search.includes(q) || (chain && !p.chains.includes(chain))) return false;
  if (verdict === 'any') return true;
  const { verdict: result, net } = planFor(row);
  return verdict === 'profitable' ? result === 'farm' && net > 0 : result === verdict;
 });
}

function band(v, peers = []) {
 const tick = (tag, n) => `<${tag} style="left:${min(100, 100 * n / (v.high || 1))}%"></${tag}>`;
 return `<span class=band aria-hidden=true>${tick('i', v.low)}${tick('b', v.implied)}${peers.map(cap => tick('em', cap)).join('')}</span>`;
}

function filterSummary(rows, planFor) {
 let farms = 0, cost = 0, expected = 0;
 for (const row of rows) {
  const plan = planFor(row);
  farms += Number(plan.verdict === 'farm');
  cost += plan.all_in;
  expected += plan.net;
 }
 const value = rows.length ? usd(median(rows.map(r => r.v.implied))) : '—';
 return `${rows.length} matched · Median rank value ${value} · ${farms} FARM<br>${dollars(cost)} all-in cost · ${dollars(expected)} expected net`;
}

function closestPeers(priced, { p, v }) {
	const distance = t => Math.abs(Math.log(t.tvl / p.tvl_usd));
	return [...priced].sort((a, b) => (a.family !== v.family) - (b.family !== v.family) ||
		distance(a) - distance(b)).slice(0, 4);
}

var api = { closestPeers, use, digest, FAMILIES, farmPlan, stressRate, calibrate, build, boardRows, boardScope, filterSummary, band, usd, mins, cents, dollars, quantile, median };
return api;
})();
if (typeof module === 'object') module.exports = RadarModel;
