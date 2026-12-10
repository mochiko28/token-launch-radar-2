// Fit once from the sealed snapshot. The browser evaluates these coefficients in model.js.
'use strict';
const Radar = require('../dashboard/model.js');
const { MODEL: M, trades, productOf, hasToken, family, ageDays, bySlug, fitPoints,
 clamp, sig, dot, oddsFeatures, tokenScore } = Radar;

 // The value curve, fitted on trading tokens: one point per CoinGecko id.
 function calibrate(snap) {
  var tok = {}, order = [];
  snap.protocols.forEach(p => {
   if (!trades(p) || p.tvl_usd <= 0 || productOf(p)) return;
   var k = p.gecko_id || p.symbol || p.slug;
   if (!tok[k]) { tok[k] = { p: p, tvl: 0, mcap: 0, members: 0 }; order.push(k); }
   var t = tok[k];
   t.tvl += p.tvl_usd; t.members++;
   t.mcap = Math.max(t.mcap, p.mcap_usd);
   if (p.tvl_usd > t.p.tvl_usd) t.p = p;
  });
  var pts = order.map(k => {
   var t = tok[k];
   // tc = TVL carried a week at its 7-day change, the same T the board values.
   var tc = t.tvl * (1 + clamp(t.p.change_7d || 0, M.growth_floor, M.growth_cap) / 100);
   return { p: t.p, tvl: t.tvl, tc: tc, mcap: t.mcap, members: t.members, f: family(t.p), x: Math.log(tc / M.ref_tvl), y: Math.log(clamp(t.mcap / tc, M.ratio_floor, M.ratio_cap)),
    sx: Math.log(t.tvl / M.ref_tvl), sy: Math.log(clamp(t.mcap / t.tvl, M.ratio_floor, M.ratio_cap)) };
  });
  // Family intercepts enter only when they improve all three held-out tests.
  var tests = termTests(pts, snap.as_of), k = tests.terms[3].ok ? 0 : Infinity;
  const residual = (curve, q) => Math.log(q.mcap / predict(curve, q));
  const heldOutResiduals = points => points.map((q, i) => residual(fitPoints(points.filter((o, j) => j !== i), k), q));
  var miss = heldOutResiduals(pts);
  var full = fitPoints(pts, k);
  pts.forEach((q, i) => { q.fit = Math.round(predict(full, q)); q.loo = q.mcap / Math.exp(miss[i]); });
  var sorted = miss.slice().sort((u, v) => u - v);
  var absMiss = miss.map(Math.abs).sort((u, v) => u - v);
  var inBand = 0, q25 = quantile(sorted, 0.25), q75 = quantile(sorted, 0.75);
  miss.forEach(m => { if (m >= q25 && m <= q75) inBand++; });
  // Set band widths using just the earlier listings, then test on later listings.
  const dated = pts.filter(q => q.p.listed_at).sort((a, b) => a.p.listed_at.localeCompare(b.p.listed_at) || bySlug(a.p, b.p));
  const early = dated.slice(0, tests.wf_train), later = dated.slice(tests.wf_train);
  const earlyFit = fitPoints(early, k);
  const earlyMisses = heldOutResiduals(early).sort((a, b) => a - b);
  const lower = quantile(earlyMisses, 0.25), upper = quantile(earlyMisses, 0.75);
  const band_audit = { n: later.length, misses: later.filter(q => {
   const m = residual(earlyFit, q);
   return m < lower || m > upper;
  }).length };
  // Held-out miss by TVL band, so the reader sees where the curve is weak.
  var cuts = [0, 1e7, 3e7, 1e8, 1e15], bands = cuts.slice(0, 4).map((lo, b) => {
   var m = pts.map((q, i) => q.tvl >= lo && q.tvl < cuts[b + 1] ? Math.abs(miss[i]) : -1).filter(x => x >= 0).sort((u, v) => u - v);
   return { lo: lo, hi: cuts[b + 1], n: m.length, miss: Math.exp(quantile(m, 0.5)) };
  });
  const { boot, ...odds } = launchOdds(snap);
  let seed = 7;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const draws = Array.from({ length: 40 }, () => ({
   curve: fitPoints(pts.map(() => pts[Math.floor(rnd() * pts.length)]), k), weights: boot(rnd)
  }));
  const live = pts.map(q => ({ p: q.p, tvl: q.tvl, members: q.members, family: q.f, fit: q.fit, loo: Math.round(q.loo), actual: q.mcap }))
   .sort((a, b) => b.actual - a.actual || bySlug(a.p, b.p));
  return { bands, k: Number.isFinite(k) ? k : null, slope: full.b, elasticity: 1 + full.b,
   base: Math.exp(full.all), families: full.fams, n: pts.length, live, draws,
   median_error: Math.exp(quantile(absMiss, 0.5)), band_low: Math.exp(q25), band_high: Math.exp(q75), band_hits: inBand, band_audit,
   clipped: pts.filter(q => { var r = q.mcap / q.tc; return r < M.ratio_floor || r > M.ratio_cap; }).length,
   tests, odds };
 }

 // Token-record score F(p, a): logistic fit on ln TVL, ln age, 7d change, family.
 function launchOdds(snap) {
  var peers = snap.protocols.filter(p => p.tvl_usd > 0 && !productOf(p));
  var known = peers.map(p => ageDays(snap.as_of, p.listed_at)).filter(a => a != null).sort((a, b) => a - b);
  var mid = known[known.length >> 1];
  var pts = peers.map(p => { var a = ageDays(snap.as_of, p.listed_at); return { p: p, a: a, x: oddsFeatures(p, a == null ? mid : a), y: hasToken(p) ? 1 : 0 }; });
  // Newton steps from w0 (zeros, or the full fit's weights for a leave-one-out refit).
  function logit(T, w0, steps) {
   var n = T[0].x.length, w = [], it, i, j, k, t, g, H;
   for (i = 0; i < n; i++) w.push(w0 ? w0[i] : 0);
   for (it = 0; it < (steps || 25); it++) {
    g = w.map((v, i) => i ? -M.odds_ridge * v : 0);
    H = w.map((v, i) => w.map((u, j) => i === j ? (i ? M.odds_ridge : 1e-6) : 0));
    T.forEach(q => { var pr = sig(dot(w, q.x)); for (i = 0; i < n; i++) { g[i] += (q.y - pr) * q.x[i]; for (j = 0; j < n; j++) H[i][j] += pr * (1 - pr) * q.x[i] * q.x[j]; } });
    for (i = 0; i < n; i++) for (k = 0; k < n; k++) if (k !== i) { t = H[k][i] / H[i][i]; for (j = 0; j < n; j++) H[k][j] -= t * H[i][j]; g[k] -= t * g[i]; }
    for (i = 0; i < n; i++) w[i] += g[i] / H[i][i];
   }
   return w;
  }
  function auc(T) {
   var pos = T.filter(q => q.y), neg = T.filter(q => !q.y), c = 0;
   pos.forEach(a => { neg.forEach(b => { c += a.s > b.s ? 1 : a.s === b.s ? 0.5 : 0; }); });
   return c / (pos.length * neg.length);
  }
  var w = logit(pts), F = (p, a) => tokenScore(w, p, a);
  var loo = pts.map((q, i) => ({ y: q.y, s: dot(logit(pts.filter((o, j) => j !== i), w, 3), q.x) }));
  var dated = pts.filter(q => q.a != null).sort((u, v) => v.a - u.a || bySlug(u.p, v.p));
  var cut = Math.floor(dated.length * 0.6), ww = logit(dated.slice(0, cut));
  var wf = dated.slice(cut).map(q => ({ y: q.y, s: dot(ww, q.x) }));
  // Cohort check: each age cohort's token share against the fitted mean.
  var edges = [0, 180, 365, 730, 1095, 1e9], cohorts = edges.slice(0, 5).map((lo, c) => {
   var m = pts.filter(q => q.a != null && q.a >= lo && q.a < edges[c + 1]), n = m.length || 1;
   return { from: lo, n: m.length, actual: m.reduce((t, q) => t + q.y, 0) / n, fitted: m.reduce((t, q) => t + F(q.p, q.a), 0) / n };
  });
  // Brier score against the base rate, both held out the same way.
  var S = pts.reduce((t, q) => t + q.y, 0), n = pts.length, rate = dated.slice(0, cut).reduce((t, q) => t + q.y, 0) / cut;
  var bri = (T, f) => T.reduce((t, q) => t + Math.pow(f(q) - q.y, 2), 0) / T.length;
  var brier = { loo: bri(loo, q => sig(q.s)), loo_base: bri(pts, q => (S - q.y) / (n - 1)),
   wf: bri(wf, q => sig(q.s)), wf_base: bri(wf, () => rate) };
  // A bootstrap refit: the odds curve fitted again on a resample of the peers.
  var boot = rnd => logit(pts.map(() => pts[Math.floor(rnd() * n)]), w, 4);
  // Family out: every category family's peers scored by a fit that never saw that family.
  var lofo = pts.map(q => { var f = family(q.p); return { y: q.y, s: dot(logit(pts.filter(o => family(o.p) !== f), w, 4), q.x) }; });
  brier.fam = bri(lofo, q => sig(q.s));
  brier.fam_base = bri(pts, q => { var o = pts.filter(z => family(z.p) !== family(q.p)); return o.reduce((t, z) => t + z.y, 0) / o.length; });
  return { mid: mid, auc_fam: auc(lofo), boot: boot, brier: brier, w: w, cohorts: cohorts, gap: Math.max.apply(null, cohorts.map(c => Math.abs(c.actual - c.fitted))), n: pts.length, with_token: pts.filter(q => q.y).length, auc_loo: auc(loo), auc_wf: auc(wf), wf_n: wf.length };
 }

 // Each value term tested on real market caps, leave-one-out and walk-forward.
 function termTests(pts, asOf) {
  var ages = pts.map(q => ageDays(asOf, q.p.listed_at));
  var mid = ages.filter(a => a != null).sort((a, b) => a - b);
  pts.forEach((q, i) => {
   q.g = clamp(q.p.change_7d || 0, M.growth_floor, M.growth_cap) / 100;
   q.age = ages[i] == null ? mid[mid.length >> 1] : ages[i];
  });
  var dated = pts.filter(q => q.p.listed_at).sort((a, b) => a.p.listed_at < b.p.listed_at ? -1 : a.p.listed_at > b.p.listed_at ? 1 : bySlug(a.p, b.p));
  var cut = Math.floor(dated.length * 0.6);
  // Each term predicts ln(market cap); scored leave-one-out, walk-forward and family-out.
  function score(make, spot) {
   var err = (m, q) => Math.abs(Math.log(q.mcap / (spot ? q.tvl : q.tc)) - m(q));
   var med = a => Math.exp(quantile(a.sort((u, v) => u - v), 0.5));
   var loo = pts.map((q, i) => err(make(pts.filter((o, j) => j !== i)), q));
   var m = make(dated.slice(0, cut)), wf = dated.slice(cut).map(q => err(m, q));
   var lofo = pts.map(q => err(make(pts.filter(o => o.f !== q.f)), q));
   return { loo: med(loo), wf: med(wf), lofo: med(lofo) };
  }
  var T = [
   ['flat', 'one multiple, spot TVL', q => [1], 1],
   ['spot', 'size curve, spot TVL', q => [1, q.sx], 1],
   ['size', 'size curve, TVL carried a week', q => [1, q.x]],
   ['family', '+ category family', null],
   ['growth', '+ 7-day change, own weight', q => [1, q.x, Math.log(1 + q.g)]],
   ['age', '+ days since listing', q => [1, q.x, Math.log(1 + q.age / 365)]]
  ].map(t => {
   var r = score(t[2] ? tr => ols(tr, t[2], t[3] ? 'sy' : 'y') : tr => { var f = fitPoints(tr, 0); return q => (f.fams[q.f].peers ? f.fams[q.f].ln : f.all) + f.b * q.x; }, t[3]);
   r.key = t[0]; r.label = t[1];
   return r;
  });
  // ok = beats its rival (flat for spot, spot for carried, carried for the rest).
  T.forEach((t, i) => { var b = T[i < 3 ? i - 1 : 2]; t.ok = i ? t.loo < b.loo && t.wf < b.wf && t.lofo < b.lofo : null; });
  return { terms: T, wf_n: dated.length - cut, wf_train: cut, wf_from: dated[cut].p.listed_at };
 }
 // Least squares by the normal equations; returns the predictor, its weights on .w.
 function ols(pts, feats, yk) {
  var n = feats(pts[0]).length, A = [], v = [], i, j, r, t;
  for (i = 0; i < n; i++) { A.push([]); v.push(0); for (j = 0; j < n; j++) A[i].push(0); }
  pts.forEach(q => { var f = feats(q); for (i = 0; i < n; i++) { v[i] += f[i] * q[yk || 'y']; for (j = 0; j < n; j++) A[i][j] += f[i] * f[j]; } });
  for (i = 0; i < n; i++) for (r = 0; r < n; r++) if (r !== i) { t = A[r][i] / A[i][i]; for (j = 0; j < n; j++) A[r][j] -= t * A[i][j]; v[r] -= t * v[i]; }
  var w = v.map((x, k) => x / A[k][k]);
  var m = q => feats(q).reduce((s, x, k) => s + x * w[k], 0);
  m.w = w;
  return m;
 }
 function predict(f, q) { return q.tc * Math.exp(f.fams[q.f].ln + f.b * q.x); }
 function quantile(a, t) {
  const i = (a.length - 1) * t, lo = Math.floor(i);
  return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo);
 }
 module.exports = calibrate;
