(function (root) {
'use strict';

var DAY = 86400000;
var { exp, floor, log, max, min, pow, round } = Math;
var M = {
 version: 'radar-fit-6',
 ref_tvl: 1e8,
 ratio_floor: 0.02,
 ratio_cap: 20,
 growth_floor: -30,
 growth_cap: 50,
 score_ridge: 1,
 family_prior: 4,
 rank_ridge: 5,
 rank_feature_ridge: 64,
 value_coverage: .8,
 cap_coverage: .5,
 rank_refits: 40,
 farm_days: 90,
 carry_rate: 0.0423,
 target_cover: 2,
 season_days: 365,
 product_haircut: 0.65
};

var FAM_OF = {}, FAMILIES = [];
function useFamilies(families) {
 FAM_OF = {};
 FAMILIES = families;
 families.forEach(([key, , cats]) => cats.forEach(c => { FAM_OF[c] = key; }));
}

function family(p) { return FAM_OF[p.category] || 'infra'; }
function clamp(x, lo, hi) { return max(lo, min(hi, x)); }
var sevenDayGrowth = p => clamp(p.change_7d ?? 0, M.growth_floor, M.growth_cap);
function hasToken(p) { return p.gecko_id != null || p.symbol != null || p.mcap_usd != null; }
function snapshotTokenStatus(p) {
 if (p.mcap_usd > 0) return 'trading';
 return hasToken(p) ? 'recorded' : 'pre-token';
}
function tokenKey(p) { return p.gecko_id || p.symbol || p.slug; }
function bySlug(a, b) { return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0; }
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
function trackedDays(asOf, listed) {
 if (!listed) return null;
 var d = floor((Date.parse(asOf + 'T00:00:00Z') - Date.parse(listed + 'T00:00:00Z'))/DAY);
 return isFinite(d) ? max(0, d) : null;
}
var LIQUID = /^Liquid (Staking|Restaking)$/;
var VERSIONED = /\s([Vv]\d+(\.\d+)?|\d+\.\d+)$/;
var WRAPPED = /\b(wrapped|staked|staking)\b/i;
var EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
function firstWord(n) { return n.toLowerCase().split(/[\s.-]+/)[0]; }
function tokenWords(snap) {
 var w = Object.create(null);
 snap.protocols.forEach(p => {if (hasToken(p) && firstWord(p.name).length >= 3) w[firstWord(p.name)] = p.name;});
 return w;
}
function productOf(p, forBoard) {
 if (p.category === 'CEX') return 'exchange';
 if (p.category === 'Restaked BTC' || /bridge/i.test(p.category || '') || (!forBoard && LIQUID.test(p.category))) return p.category.toLowerCase();
 if (!forBoard && VERSIONED.test(p.name)) return 'versioned pool';
 if (WRAPPED.test(p.name)) return 'wrapped or staked';
 if (EXCHANGE.test(p.name)) return 'exchange product';
 return null;
}
function productFlag(p) {
 if (LIQUID.test(p.category)) return 'liquid staking: check receipt and governance token status';
 var base = p.name.replace(VERSIONED, '');
 return base !== p.name ? 'version suffix: check for a shared token with ' + base : '';
}
function scoreInputs(p, age, families) {
 return [1, log(p.tvl_usd/M.ref_tvl), log(1 + age/365), log(1 + sevenDayGrowth(p)/100)]
  .concat(families.map(([key]) => family(p) === key ? 1 : 0));
}

function solve(A, v) {
 var n = v.length;
 for (var i = 0; i < n; i++) for (var r = 0; r < n; r++) if (r !== i) {
  var t = A[r][i]/A[i][i];
  for (var j = 0; j < n; j++) A[r][j] -= t*A[i][j];
  v[r] -= t*v[i];
 }
 return v.map((x, i) => x/A[i][i]);
}
function fitTokenScore(snap) {
 var peers = snap.protocols.filter(p => p.tvl_usd > 0 && !productOf(p));
 var known = peers.map(p => trackedDays(snap.as_of, p.listed_at)).filter(a => a != null).sort((a, b) => a - b);
 var mid = known[known.length >> 1], fams = FAMILIES.slice(0, -1);
 var X = (p, a) => scoreInputs(p, a, fams);
 var pts = peers.map(p => {var a = trackedDays(snap.as_of,p.listed_at); return {x: X(p,a ?? mid),y: hasToken(p) ? 1 : 0};});
 function logit(T, w0, steps) {
  var n = T[0].x.length, w = [], it, i, j, g, H;
  for (i = 0; i < n; i++) w.push(w0 ? w0[i] : 0);
  for (it = 0; it < (steps || 25); it++) {
   g = w.map((v, i) => i ? -M.score_ridge*v : 0);
   H = w.map((v, i) => w.map((u, j) => i === j ? (i ? M.score_ridge : 1e-6) : 0));
   T.forEach(q => {var pr = sig(dot(w,q.x)); for (i = 0; i < n; i++) {g[i] += (q.y - pr)*q.x[i]; for (j = 0; j < n; j++) H[i][j] += pr*(1 - pr)*q.x[i]*q.x[j];}});
   solve(H, g).forEach((x, i) => { w[i] += x; });
  }
  return w;
 }
 var w = logit(pts), F = (p, a) => sig(dot(w, X(p, a)));
 var boot = rnd => {var wb = logit(pts.map(() => pts[floor(rnd()*pts.length)]),w,4); return (p,a) => sig(dot(wb,X(p,a)));};

 return { boot, w, n: pts.length, with_token: pts.filter(q => q.y).length, F };
}
function sig(z) { return 1/(1 + exp(-z)); }
function dot(w, x) { return x.reduce((s, v, i) => s + v*w[i], 0); }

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

var api = { coverageLedger, watchlistChecklist, modelCheck, fitTokenScore, solve, dot, M, useFamilies, family, clamp, sevenDayGrowth, trackedDays, scoreInputs,
 impliedValue, valueRange, hasToken, snapshotTokenStatus, tokenKey, bySlug, rankedProtocols, rankByValue, productOf, productFlag, tokenWords, firstWord, LIQUID };
if (typeof module === 'object') module.exports = api; else root.RadarValue = api;
})(globalThis);
