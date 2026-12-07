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

function calibrate(snap, medianAge = 365, dropped = [], diagnostics = true) {
 var growth = dropped.includes('drift') ? () => 0 : sevenDayGrowth;
 var slope = !dropped.includes('slope');
 var eligible = snap.protocols.filter(p => p.mcap_usd > 0 && p.tvl_usd > 0 && !productOf(p));
 var pts = Array.from(Map.groupBy(eligible, tokenKey).values(), peers => {
  var p = peers.reduce((a, b) => b.tvl_usd > a.tvl_usd ? b : a);
  var tvl = peers.reduce((s, q) => s + q.tvl_usd, 0), mcap = max(...peers.map(q => q.mcap_usd));
  var tc = tvl*(1 + growth(p)/100);
  return {p,tvl,tc,mcap,members: peers.length,f: family(p),x: log(tc/M.ref_tvl),y: log(clamp(mcap/tc,M.ratio_floor,M.ratio_cap)),
   sx: log(tvl/M.ref_tvl), sy: log(clamp(mcap/tvl, M.ratio_floor, M.ratio_cap)) };
 });
 var k = !dropped.includes('capFamily') && useFamilyMultiples(pts, slope) ? M.family_prior : Infinity;
 var full = fitCurve(pts, k, slope);
 var sorted = diagnostics ? pts.map((q, i) => {
  q.fit = round(predict(full, q));
  q.loo = predict(fitCurve(pts.filter((_, j) => j !== i), k, slope), q);
  return log(q.mcap/q.loo);
 }).sort(asc) : [0];
 var tail = (1 - M.cap_coverage)/2;
 var score = fitTokenScore(snap, dropped);
 return {dropped,growth,k,slope: full.b,elasticity: 1 + full.b,base: exp(full.all),families: full.fams,n: pts.length,points: pts,score,
  rankScale: fitRankScale(pts, full, score.F, snap.as_of, medianAge, dropped),
  band_low: exp(quantile(sorted, tail)), band_high: exp(quantile(sorted, 1 - tail)) };
}

function useFamilyMultiples(pts, slope) {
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
  var f = fitCurve(train, k, slope);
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

function fitRankScale(pts, curve, score, asOf, medianAge, dropped) {
 if (dropped.includes('rank')) return () => 1;
 const keys = dropped.includes('rankFamily') ? [] : FAMILIES.map(([key]) => key);
 const multichain = !dropped.includes('multichain'), trend = !dropped.includes('rankGrowth');
 const features = (key, p) => [1, ...keys.map(k => Number(k === key)),
  Number(multichain && p?.chains.length > 1), trend ? 3*Math.log1p(clamp(p?.change_7d ?? 0, -25, 40)/100) : 0];
 const inputs = pts.map(q => features(q.f, q.p));
 const ridge = !dropped.includes('rankRidge');
 const penalty = [0, ...keys.map(() => M.rank_ridge), M.rank_feature_ridge, M.rank_feature_ridge];
 const columns = penalty.map((_, i) => inputs.map(row => row[i]));
 const y = pts.map(q => log(q.mcap/(predict(curve, q)*score(q.p, trackedDays(asOf, q.p.listed_at) ?? medianAge))));
 const gram = columns.map((x, i) => columns.map((z, j) => dot(x, z) + (ridge && i === j ? penalty[i] : 0)));
 // Without ridge, the intercept and family indicators have a redundant column.
 const weights = solve(gram, columns.map(x => dot(x, y)), 1e-10);
 return (key, p) => exp(dot(weights, features(key, p)));
}

function fitCurve(pts, k, slope) {
 var groups = Map.groupBy(pts, q => q.f);
 var sxy = 0, sxx = 0;
 for (var a of k === Infinity ? [pts] : groups.values()) {
  var mx = a.reduce((s, q) => s + q.x, 0)/a.length;
  var my = a.reduce((s, q) => s + q.y, 0)/a.length;
  a.forEach(q => { sxy += (q.x - mx)*(q.y - my); sxx += (q.x - mx)**2; });
 }
 var b = slope ? clamp(sxx > 0 ? sxy/sxx : 0, -0.9, 0.2) : 0;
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

function medianMiss(tests) {
 return tests.length ? median(tests.map(({ actual, implied }) => max(implied/actual, actual/implied))) : null;
}

function valueMetrics(tests, hits) {
 // Twice the centered midranks.
 const ranks = a => a.map(x => a.reduce((r, y) => r + Math.sign(x - y), 0));
 const x = ranks(tests.map(p => p.implied)), y = ranks(tests.map(p => p.actual));
 const n = tests.length, scale = Math.sqrt(dot(x, x) * dot(y, y));
 return { n, miss: medianMiss(tests), inside: n ? hits / n : null, rho: scale ? dot(x, y) / scale : null };
}

function checkPredictions(windows, predictValue = p => max(1, round(.25 * p.tvl_usd))) {
 const tests = [];
 const tail = (1 - M.value_coverage) / 2;
 let hits = 0;
 for (const [test, earlier] of windows) {
  const errors = earlier.map(p => log(p.mcap_usd / predictValue(p))).sort(asc);
  if (!errors.length) continue;
  const band = [tail, 1 - tail].map(q => exp(quantile(errors, q)));
  for (const p of test) {
   const implied = predictValue(p), { low, high } = valueRange(implied, band);
   hits += low <= p.mcap_usd && p.mcap_usd <= high;
   tests.push({ actual: p.mcap_usd, implied });
  }
 }
 return valueMetrics(tests, hits);
}

function walkForwardCheck(snap, dropped) {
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
  const fit = calibrate({ ...snap, protocols }, 365, dropped, false);
  for (const p of test) predictions.set(p, impliedValue(p, fit, snap.as_of, 365, productFlag(p) ? M.product_haircut : 1).implied);
  if (i) windows.push([test, history.filter(independent)]);
  history.push(...test);
 }
 return { ...checkPredictions(windows, p => predictions.get(p)), baseline: checkPredictions(windows) };
}

const valueTerms = [
 ['slope', 'Cap TVL slope'], ['drift', 'Cap 7d TVL drift'], ['capFamily', 'Cap family shrinkage'],
 ['score', 'Token-record score'], ['scoreTvl', 'Score TVL'], ['age', 'Score tracked age'],
 ['scoreGrowth', 'Score 7d growth'], ['scoreFamily', 'Score family'], ['scoreRidge', 'Score ridge'],
 ['rank', 'Rank calibration'], ['rankFamily', 'Rank family'], ['multichain', 'Rank multichain'],
 ['rankGrowth', 'Rank 7d growth'], ['rankRidge', 'Rank ridge'], ['haircut', 'Product haircut']
];

function termCheck(snap, medianAge) {
 const measure = (dropped, bands) => ({
  grouped: modelCheck(snap, api, medianAge, dropped, bands),
  forward: walkForwardCheck(snap, dropped)
 });
 const dropped = [], results = new Map(), before = measure(dropped, true);
 let current = before;
 for (let round = 1; ; round++) {
  const remove = [];
  for (const [id, label] of valueTerms) {
   if (dropped.includes(id)) continue;
   const omitted = measure([...dropped, id], false);
   const deltas = ['grouped', 'forward'].map(split => {
    const base = current[split].miss, miss = omitted[split].miss;
    return Number.isFinite(base) && Number.isFinite(miss) ? miss - base : null;
   });
   const wins = deltas.filter(delta => delta > 1e-12).length;
   const removed = deltas.every(Number.isFinite) && !wins;
   if (removed) remove.push(id);
   results.set(id, { id, label, deltas, wins, removed, round });
  }
  if (!remove.length) break;
  dropped.push(...remove);
  current = measure(dropped, false);
 }
 return { dropped, terms: [...results.values()], before, after: dropped.length ? measure(dropped, true) : before };
}

function build(snap) {
 var watch = new Set(snap.watchlist);
 var words = tokenWords(snap);
 var pre = rankedProtocols(snap.protocols, watch);
 var ages = pre.filter(p => watch.has(p.slug) || !productOf(p)).map(p => trackedDays(snap.as_of,p.listed_at)).filter(a => a != null).sort(asc);
 var medianAge = ages.length ? ages[ages.length >> 1] : 365;
 var audit = termCheck(snap, medianAge), dropped = audit.dropped;
 var fit = calibrate(snap, medianAge, dropped);
 const launch = odds.launchOddsModel(snap, FAMILIES);
 var { folds, ...valueCheck } = audit.after.grouped;
 valueCheck.baseline = checkPredictions(folds.map(fold => [fold, folds.filter(other => other !== fold).flat()]));
 valueCheck.walkForward = audit.after.forward;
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
  var bs = fit.points.map(() => fit.points[floor(rnd()*fit.points.length)]),bf = fitCurve(bs,fit.k,!dropped.includes('slope')),Fb = fit.score.boot(rnd);
  var scale = fitRankScale(bs, bf, Fb, snap.as_of, medianAge, dropped);
  rows.map(r => {
   var { family: f, drift, age_used, haircut } = r.v, tc = r.p.tvl_usd*drift;
   return {r,s: predict(bf, { f, tc, x: log(tc/M.ref_tvl) })*Fb(r.p, age_used)*scale(f,r.p)*haircut};
  })
   .sort((a,b) => b.s - a.s || bySlug(a.r.p,b.r.p)).forEach((o,i) => {o.r.draws.push(i + 1);});
 }
 rows.forEach(r => { var d = r.draws.sort(asc); r.rlo = d[4]; r.rhi = d[35]; delete r.draws; });
 var priced = fit.points.map(q => ({p: q.p,tvl: q.tvl,members: q.members,family: q.f,fit: q.fit,loo: round(q.loo),actual: q.mcap}))
  .sort((a, b) => b.actual - a.actual || bySlug(a.p, b.p));
 return { model: M, fit, rows, priced, families: FAMILIES, medianAge, valueCheck, termCheck: audit, launch };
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

var api = { closestPeers, use, digest, FAMILIES, farmPlan, stressRate, calibrate, build, boardRows, boardScope, filterSummary, band, usd, mins, cents, dollars, quantile, median, medianMiss, valueMetrics, termCheck };
return api;
})();
if (typeof module === 'object') module.exports = RadarModel;
