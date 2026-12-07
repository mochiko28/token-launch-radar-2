var RadarValue = (() => {
'use strict';

var inputs = typeof module === 'object' ? require('./4-value-inputs.js') : RadarInputs;
var { M, family, hasToken, bySlug, trackedDays, productFlag, productOf } = inputs;
var { abs, exp, log, max, min, pow, round } = Math;
function coverageLedger({ protocols }, { rows }) {
 const ranked = new Set(rows.map(r => r.p));
 const watchRanked = rows.filter(r => r.watch).length;
 const tokens = protocols.filter(hasToken).length;
 const rules = protocols.filter(p => !ranked.has(p) && !hasToken(p)).map(p => productOf(p, true));
 const count = rule => rules.filter(r => r === rule).length, noTvl = count(null);
 return { total: protocols.length, ranked: ranked.size, watchRanked, outside: ranked.size - watchRanked,
  tokens, products: rules.length - noTvl, noTvl, cex: count('exchange'),
  bridge: rules.filter(r => r?.includes('bridge')).length, wrapped: count('wrapped or staked'),
  restaked: count('restaked btc'), exchange: count('exchange product') };
}
function watchlistChecklist({ watchlist, protocols }, board) {
 const ranks = new Map(board.map(({ slug, rank }) => [slug, rank]));
 const required = new Set(watchlist);
 return protocols.filter(p => required.has(p.slug)).sort((a, b) => b.tvl_usd - a.tvl_usd || bySlug(a, b))
  .map(({ slug, name }) => ({ slug, name, rank: ranks.get(slug) }));
}
function radarAlerts(rows, getPlan, { farmWindow, tvlMove, watchOdds, watchShare }) {
 const groups = { farm: [], watch: [], tvl: [], age: [] };
 for (const row of rows) {
  const { p: { change_7d: move }, v: { age }, watch } = row;
  const base = getPlan(row), { farm_odds: cutoff, launch_odds: odds } = base;
  const add = (rule, value, priority, plan = base) => groups[rule].push({ row, rule, value, priority, plan });
  const gap = odds - cutoff;
  if (cutoff != null && abs(gap) <= farmWindow / 100 + Number.EPSILON) add('farm', gap, abs(gap));
  if (watch) {
   const scenario = getPlan(row, { watchOdds, watchShare });
   const { break_even_odds: cost, launch_odds: chance } = scenario;
   if (cost != null && cost < chance) add('watch', cost, cost - chance, scenario);
  }
  if (Number.isFinite(move) && move && abs(move) >= tvlMove) add('tvl', move, -abs(move));
  if (age != null) add('age', age, age);
 }
 return Object.values(groups).flatMap(group => group
  .sort((a, b) => a.priority - b.priority || bySlug(a.row.p, b.row.p)).slice(0, 2));
}
function rankByValue(rows) {
 rows.sort((a, b) => b.v.implied - a.v.implied || bySlug(a.p, b.p));
 rows.forEach((r, i) => { r.rank = i + 1; });
}
function impliedValue(p, fit, asOf, medianAge, haircut) {
 var fam = fit.families[family(p)];
 var growth = fit.growth(p);
 var drift = 1 + growth/100, tvl = p.tvl_usd*drift;
 var size = pow(tvl/M.ref_tvl, fit.slope);
 var fitted = tvl*fam.multiple*size;
 var age = trackedDays(asOf, p.listed_at), ageUsed = age ?? medianAge;
 var score = fit.score.F(p, ageUsed);
 var rankScale = fit.rankScale(fam.key, p);
 if (fit.dropped.includes('haircut')) haircut = 1;
 var raw = fitted*score*rankScale*haircut;
 var anchor = fit.tvlRidge?.(p, haircut);
 var implied = max(1, round(anchor == null ? raw : blendValue(raw, anchor, fit.blendWeight)));

 var apr = fitted*M.drop_share/(tvl*(min(ageUsed, M.season_days) + M.farm_days))*365;
 return {slope: fit.slope,family: fam.key,growth,drift,growth_imputed: p.change_7d == null,fam_multiple: fam.multiple,size_mult: size,
  fitted: round(fitted), age, age_used: ageUsed, score, rankScale, raw, anchor, implied, haircut,
  ...valueRange(implied, fit.valueBand),cap_high: round(fitted*fit.band_high),multiple: implied/p.tvl_usd,apr};
}

function blendValue(value, anchor, weight) {
 return exp((1 - weight)*log(value) + weight*log(anchor));
}

function valueRange(implied, [lo, hi] = [1, 1]) {
 return { low: round(implied*lo), high: round(implied*hi) };
}

function modelCheck(snap, { calibrate, valueMetrics, tickerFolds, residualBand }, medianAge, dropped, bands = true) {
 const { folds, foldOf } = tickerFolds(snap.protocols);
 const score = (outer, test = outer) => {
  const protocols = snap.protocols.filter(p => ![outer, test].includes(foldOf(p)));
  const fit = calibrate({ ...snap, protocols }, medianAge, dropped, false);
  return folds[test].map(p => ({ actual: p.mcap_usd,
   implied: impliedValue(p, fit, snap.as_of, medianAge, productFlag(p) ? M.product_haircut : 1).implied }));
 };
 if (!bands) return valueMetrics(folds.flatMap((_, i) => score(i)));
 const band = points => residualBand(points.map(p => log(p.actual/p.implied)));
 let hits = 0;
 const tests = folds.flatMap((_, i) => {
  const bounds = band(folds.flatMap((_, j) => j === i ? [] : score(i, j)));
  return score(i).map(p => {
   const { low, high } = valueRange(p.implied, bounds);
   hits += low <= p.actual && p.actual <= high;
   return p;
  });
 });
 return { ...valueMetrics(tests, hits), total: snap.protocols.filter(hasToken).length, band: band(tests), folds };
}

var api = { ...inputs, coverageLedger, watchlistChecklist, radarAlerts, modelCheck, impliedValue, blendValue, valueRange, rankByValue };
return api;
})();
if (typeof module === 'object') module.exports = RadarValue;
