(function (root) {
'use strict';

var inputs = typeof module === 'object' ? require('./4-value-inputs.js') : root.RadarInputs;
var { M, family, sevenDayGrowth, hasToken, snapshotTokenStatus, tokenKey, bySlug, trackedDays, productFlag, productOf, dot } = inputs;
var { exp, log, max, min, pow, round } = Math;
function rankedProtocols(protocols, watch) {
 return protocols.filter(p => snapshotTokenStatus(p) === 'pre-token' && p.tvl_usd > 0 &&
  (watch.has(p.slug) || !productOf(p, true)));
}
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
function rankByValue(rows) {
 rows.sort((a, b) => b.v.implied - a.v.implied || bySlug(a.p, b.p));
 rows.forEach((r, i) => { r.rank = i + 1; });
}
function impliedValue(p, fit, asOf, medianAge, haircut) {
 var fam = fit.families[family(p)];
 var growth = sevenDayGrowth(p);
 var drift = 1 + growth/100, tvl = p.tvl_usd*drift;
 var size = pow(tvl/M.ref_tvl, fit.slope);
 var fitted = tvl*fam.multiple*size;
 var age = trackedDays(asOf, p.listed_at), ageUsed = age ?? medianAge;
 var score = fit.score.F(p, ageUsed);
 var rankScale = fit.rankScale(fam.key, p); // Family, multichain and clipped 7d trend.
 var implied = max(1, round(fitted*score*rankScale*haircut));

 var apr = fitted*M.drop_share/(tvl*(min(ageUsed, M.season_days) + M.farm_days))*365;
 return {slope: fit.slope,family: fam.key,growth,drift,growth_imputed: p.change_7d == null,fam_multiple: fam.multiple,size_mult: size,
  fitted: round(fitted), age, age_used: ageUsed, score, rankScale, implied, haircut,
  ...valueRange(implied, fit.valueBand),cap_high: round(fitted*fit.band_high),multiple: implied/p.tvl_usd,apr};
}

function valueRange(implied, [lo, hi] = [1, 1]) {
 return { low: round(implied*lo), high: round(implied*hi) };
}

function modelCheck(snap, { calibrate, quantile, median }, medianAge) {
 const tokens = snap.protocols.filter(hasToken);
 const key = p => (p.symbol || tokenKey(p)).toLowerCase();
 const groups = new Map([...new Set(tokens.map(key))].map((ticker, i) => [ticker, i % 5]));
 const foldOf = p => hasToken(p) ? groups.get(key(p)) : -1;
 const folds = Array.from({ length: 5 }, (_, i) => tokens.filter(p => foldOf(p) === i && p.mcap_usd > 0));
 const score = (outer, test = outer) => {
  const protocols = snap.protocols.filter(p => ![outer, test].includes(foldOf(p)));
  const fit = calibrate({ ...snap, protocols }, medianAge);
  return folds[test].map(p => ({ actual: p.mcap_usd,
   implied: impliedValue(p, fit, snap.as_of, medianAge, productFlag(p) ? M.product_haircut : 1).implied }));
 };
 const tail = (1 - M.value_coverage)/2;
 const band = points => {
  const errors = points.map(p => log(p.actual/p.implied)).sort((a, b) => a - b);
  return [tail, 1 - tail].map(q => errors.length ? exp(quantile(errors, q)) : 1);
 };
 // Inner validation excludes the outer test fold from every fit.
 let hits = 0;
 const tests = folds.flatMap((_, i) => {
  const bounds = band(folds.flatMap((_, j) => j === i ? [] : score(i, j)));
  return score(i).map(p => {
   const { low, high } = valueRange(p.implied, bounds);
   hits += low <= p.actual && p.actual <= high;
   return p;
  });
 });
 // Twice the centered midranks.
 const ranks = a => a.map(x => a.reduce((r, y) => r + Math.sign(x - y), 0));
 const x = ranks(tests.map(p => p.implied)), y = ranks(tests.map(p => p.actual));
 const n = tests.length, scale = Math.sqrt(dot(x, x) * dot(y, y));
 return { n, total: tokens.length, band: band(tests),
  folds,
  miss: n ? median(tests.map(({ actual, implied }) => max(implied/actual, actual/implied))) : null,
  inside: n ? hits / n : null, rho: scale ? dot(x, y) / scale : null };
}

var api = { ...inputs, coverageLedger, watchlistChecklist, modelCheck, impliedValue, valueRange, rankedProtocols, rankByValue };
if (typeof module === 'object') module.exports = api; else root.RadarValue = api;
})(globalThis);
