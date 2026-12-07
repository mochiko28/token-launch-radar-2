(function (root) {
'use strict';

var { launchOdds, solve, dot, M, useFamilies, family, clamp, sevenDayGrowth, timeWithoutToken, impliedValue,
 hasToken, tradedOrToCome, tokenKey, bySlug, rankedProtocols, rankByValue, productOf, productFlag, tokenWords, firstWord, LIQUID } =
 typeof module === 'object' ? require('./1-value.js') : root.RadarValue;
var { useFarm, farmPlan, stressRate, stepText, usd, mins } =
 typeof module === 'object' ? require('./2-farm.js') : root.RadarFarm;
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

function calibrate(snap) {
 var tok = {}, order = [];
 snap.protocols.forEach(p => {
  if (tradedOrToCome(p) !== 'trading' || p.tvl_usd <= 0 || productOf(p)) return;
  var k = tokenKey(p);
  if (!tok[k]) { tok[k] = { p, tvl: 0, mcap: 0, members: 0 }; order.push(k); }
  var t = tok[k];
  t.tvl += p.tvl_usd; t.members++;
  t.mcap = max(t.mcap, p.mcap_usd);
  if (p.tvl_usd > t.p.tvl_usd) t.p = p;
 });
 var pts = order.map(k => {
  var t = tok[k];
  var tc = t.tvl*(1 + sevenDayGrowth(t.p)/100);
  return {p: t.p,tvl: t.tvl,tc,mcap: t.mcap,members: t.members,f: family(t.p),x: log(tc/M.ref_tvl),y: log(clamp(t.mcap/tc,M.ratio_floor,M.ratio_cap)),
   sx: log(t.tvl/M.ref_tvl), sy: log(clamp(t.mcap/t.tvl, M.ratio_floor, M.ratio_cap)) };
 });
 var k = useFamilyMultiples(pts) ? 0 : Infinity;
 var miss = pts.map((q, i) => log(q.mcap/predict(fitCurve(pts.filter((o, j) => j !== i), k), q)));
 var full = fitCurve(pts, k);
 pts.forEach((q, i) => { q.fit = round(predict(full, q)); q.loo = q.mcap/exp(miss[i]); q.err = abs(miss[i]); });
 var sorted = miss.slice().sort(asc);
 var q25 = quantile(sorted, 0.25), q75 = quantile(sorted, 0.75);
 var cuts = [0, 1e7, 3e7, 1e8, 1e15], bands = cuts.slice(0, -1).map((lo, b) => {
  var hi = cuts[b + 1], peers = pts.filter(q => q.tvl >= lo && q.tvl < hi);
  var m = peers.map(q => q.err).sort(asc);
  var ratios = peers.map(q => q.mcap/q.tvl).sort(asc);
  return { lo, hi, n: m.length, miss: exp(quantile(m, 0.5)), p95: ratios.length ? quantile(ratios, 0.95) : null };
 });
 return {bands,k,slope: full.b,elasticity: 1 + full.b,base: exp(full.all),families: full.fams,n: pts.length,points: pts,
  band_low: exp(q25), band_high: exp(q75), odds: launchOdds(snap) };
}

// Test the family adjustment against the pooled curve on the same three splits.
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
 var pooled = score(fitPooled);
 return score(train => {
  var f = fitCurve(train, 0);
  return q => (f.fams[q.f].peers ? f.fams[q.f].ln : f.all) + f.b*q.x;
 }).every((miss, i) => miss < pooled[i]);
}

function fitPooled(pts) {
 var A = [[0, 0], [0, 0]], v = [0, 0];
 pts.forEach(q => {
  var f = [1, q.x];
  for (var i = 0; i < 2; i++) {
   v[i] += f[i]*q.y;
   for (var j = 0; j < 2; j++) A[i][j] += f[i]*f[j];
  }
 });
 var w = solve(A, v);
 return q => dot(w, [1, q.x]);
}
// FNV-1a board digest.
function digest(rows) {
 var h = 2166136261;
 rows.forEach(r => {var s = [r.rank,r.slug,r.name,r.implied_value_usd,JSON.stringify(r.farm)].concat(r.farm_steps).join('|'); for (var i = 0; i < s.length; i++) {h ^= s.charCodeAt(i); h = imul(h,16777619) >>> 0;}});
 return h.toString(16).padStart(8, '0');
}
function quantile(a,t) {var i = (a.length - 1)*t,lo = floor(i); return a[lo] + (a[min(lo + 1,a.length - 1)] - a[lo])*(i - lo);}
function median(values) { return quantile(values.sort(asc), .5); }
function predict(f, q) { return q.tc*exp(f.fams[q.f].ln + f.b*q.x); }

// Pooled slope, k pseudo-peers per family.
function fitCurve(pts, k) {
 var g = {}, one = k === Infinity;
 pts.forEach(q => { var f = one ? 'all' : q.f; (g[f] = g[f] || []).push(q); });
 var sxy = 0, sxx = 0;
 Object.keys(g).forEach(f => {
  var a = g[f], mx = 0, my = 0;
  a.forEach(q => { mx += q.x; my += q.y; });
  mx /= a.length; my /= a.length;
  a.forEach(q => { sxy += (q.x - mx)*(q.y - my); sxx += (q.x - mx)*(q.x - mx); });
 });
 var b = clamp(sxx > 0 ? sxy/sxx : 0, -0.9, 0.2);
 var all = 0;
 pts.forEach(q => { all += q.y - b*q.x; });
 all /= pts.length;
 var fams = {};
 FAMILIES.forEach(fd => {
  var a = pts.filter(q => q.f === fd[0]), s = 0;
  a.forEach(q => { s += q.y - b*q.x; });
  var raw = a.length ? s/a.length : all;
  var shrunk = one ? all : (a.length*raw + k*all)/(a.length + k);
  fams[fd[0]] = { key: fd[0], label: fd[1], peers: a.length, raw: exp(raw), multiple: exp(shrunk), ln: shrunk };
 });
 return { b, all, fams };
}

function build(snap) {
 var fit = calibrate(snap);
 var watch = new Set(snap.watchlist);
 var words = tokenWords(snap);
 var pre = rankedProtocols(snap.protocols, watch);
 var ages = pre.filter(p => watch.has(p.slug) || !productOf(p)).map(p => timeWithoutToken(snap.as_of,p.listed_at)).filter(a => a != null).sort(asc);
 var medianAge = ages.length ? ages[ages.length >> 1] : 365;
 var rows = pre.map(p => {
  var flag = productFlag(p),wordMatch = words[firstWord(p.name)],v = impliedValue(p,fit,snap.as_of,medianAge,flag ? M.product_haircut : 1);
  if (wordMatch || flag) v.caution = wordMatch ? wordMatch + "'s token may already cover it" : LIQUID.test(p.category) ? 'liquid-staking drop is uncertain' : flag;
  return {p,v,plan: farmPlan(p,v),watch: watch.has(p.slug),below: p.tvl_usd < snap.floor_usd,wordMatch,flag};
 });
 rankByValue(rows);
 var seed = 7, rnd = () => { seed = (seed*16807) % 2147483647; return seed/2147483647; };
 rows.forEach(r => { r.draws = []; });
 for (var d = 0; d < 40; d++) {
  var bs = fit.points.map(() => fit.points[floor(rnd()*fit.points.length)]),bf = fitCurve(bs,fit.k),Fb = fit.odds.boot(rnd);
  rows.map(r => {
   var qb = Fb(r.p, r.v.age_used);
   return {r,s: r.v.tvl_next*exp(bf.fams[r.v.family].ln + bf.b*log(r.v.tvl_next/M.ref_tvl))*qb*r.v.haircut};
  })
   .sort((a,b) => b.s - a.s || bySlug(a.r.p,b.r.p)).forEach((o,i) => {o.r.draws.push(i + 1);});
 }
 rows.forEach(r => { var d = r.draws.sort(asc); r.rlo = d[4]; r.rhi = d[35]; delete r.draws; });
 var live = fit.points.map(q => ({p: q.p,tvl: q.tvl,members: q.members,family: q.f,fit: q.fit,loo: round(q.loo),actual: q.mcap}))
  .sort((a, b) => b.actual - a.actual || bySlug(a.p, b.p));
 var audit = rows.slice(0, 20).map(r => {
  var { p, v } = r, band = fit.bands.find(b => p.tvl_usd >= b.lo && p.tvl_usd < b.hi);
  var exclusion = hasToken(p) ? 'Token recorded' : productOf(p, true);
  var flag = LIQUID.test(p.category) ? 'Liquid-staking issuer: verify token status and rewards' : r.flag;
  var review = r.wordMatch ? 'Possible link to ' + r.wordMatch : flag || (!r.watch && !r.below ? 'Above watchlist floor' : '');
  return { r, exclusion, review, ratio: v.fitted/p.tvl_usd, p95: band?.p95 ?? null };
 });
 return { model: M, fit, rows, live, families: FAMILIES, audit };
}

function boardRows(radar) {
 var cents = n => +n.toFixed(2);
 return radar.rows.map(({ rank, p, v, plan: pl, watch }) => {
  var { mechanism, risk, minutes, stress, verdict } = pl;
  return { rank, slug: p.slug, name: p.name, implied_value_usd: v.implied,
   farm_steps: pl.steps.map(stepText),
   token_status: 'pre-token', on_watchlist: watch, implied_low_usd: v.low, implied_high_usd: v.high,
   farm: { mechanism, risk, round_trip_usd: cents(pl.round_trip), capital_usd: pl.stake,
    cost_usd: cents(pl.cost),minutes,drop_usd: cents(pl.drop),net_usd: cents(pl.net),net_apr_if_launched: pl.net_apr,days: pl.days,stress,stress_usd: cents(pl.stress_usd),verdict}};
 });
}

function boardScope(rows, { scope, chain, verdict, q = '' }, details, planFor) {
 const search = q.trim().toLowerCase();
 return rows.filter(row => {
  const { p, rank, watch } = row;
  const inScope = { all: true, watch, outside: !watch, below: row.below, top: rank <= 20 }[scope];
  if (!inScope || !details[p.slug].search.includes(search) || (chain && !p.chains.includes(chain))) return false;
  if (verdict === 'any') return true;
  const { verdict: result, net } = planFor(row);
  return verdict === 'profitable' ? result === 'farm' && +net.toFixed(2) > 0 : result === verdict;
 });
}

function band(v, peers = []) {
 const tick = (tag, n) => `<${tag} style="left:${min(100, 100 * n / (v.high || 1))}%"></${tag}>`;
 return `<span class=band aria-hidden=true>${tick('i', v.low)}${tick('b', v.implied)}${peers.map(cap => tick('em', cap)).join('')}</span>`;
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format;
function filterSummary(rows, planFor) {
 let farms = 0, cost = 0, expected = 0;
 for (const row of rows) {
  const plan = planFor(row);
  farms += Number(plan.verdict === 'farm');
  cost += plan.all_in;
  expected += row.v.time_factor * plan.drop - plan.all_in;
 }
 const value = rows.length ? usd(median(rows.map(r => r.v.implied))) : '—';
 return `${rows.length} matched · Median implied ${value} · ${farms} FARM · ${dollars(cost)} all-in cost · ${dollars(expected)} expected net`;
}

var api = { use, digest, FAMILIES, farmPlan, stressRate, build, boardRows, boardScope, filterSummary, band, usd, mins, dollars, median };
if (typeof module === 'object' && module.exports) module.exports = api; else root.RadarModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
