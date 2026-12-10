(root => {
 'use strict';
 const node = typeof module === 'object' && module.exports;
 const R = node ? require('./model.js') : root.RadarModel;
 const { MODEL: M, trades, productOf, hasToken, family, ageDays, bySlug, fitPoints,
  clamp, sig, dot, oddsFeatures, growthRate } = R;

 function calibrate(snap) {
  // One point per token. Pool TVL and take the largest member's growth and age.
  const tokens = new Map();
  for (const p of snap.protocols) {
   if (!trades(p) || p.tvl_usd <= 0 || productOf(p)) continue;
   const key = p.gecko_id || p.symbol || p.slug;
   if (!tokens.has(key)) tokens.set(key, { p, tvl: 0, mcap: 0, members: 0 });
   const t = tokens.get(key);
   t.tvl += p.tvl_usd;
   t.members++;
   t.mcap = Math.max(t.mcap, p.mcap_usd);
   if (p.tvl_usd > t.p.tvl_usd) t.p = p;
  }
  const logRatio = (cap, tvl) => Math.log(clamp(cap / tvl, M.ratio_floor, M.ratio_cap));
  const pts = Array.from(tokens.values(), t => {
   const tc = t.tvl * (1 + growthRate(t.p));
   return { ...t, tc, f: family(t.p), x: Math.log(tc / M.ref_tvl), y: logRatio(t.mcap, tc),
    sx: Math.log(t.tvl / M.ref_tvl), sy: logRatio(t.mcap, t.tvl) };
  });

  const dated = byDate(pts), cut = Math.floor(dated.length * 0.6);
  const early = dated.slice(0, cut), later = dated.slice(cut);
  const terms = termTests(pts, early, later, snap.as_of);
  const familyFit = terms[3].ok;
  const full = fitPoints(pts, familyFit);
  const residual = (f, q) => Math.log(q.mcap / (q.tc * Math.exp(f.fams[q.f].ln + f.b * q.x)));
  const leaveOneOut = points => points.map((q, i) => residual(fitPoints(without(points, i), familyFit), q));
  const miss = leaveOneOut(pts);
  const sorted = ascending(miss.slice());
  const earlyFit = fitPoints(early, familyFit), earlyMiss = ascending(leaveOneOut(early));
  const lower = quantile(earlyMiss, 0.25), upper = quantile(earlyMiss, 0.75);
  const band_audit = { n: later.length, misses: later.filter(q => {
   const m = residual(earlyFit, q);
   return m < lower || m > upper;
  }).length };
  const cuts = [0, 1e7, 3e7, 1e8, 1e15];
  const bands = cuts.slice(0, -1).map((lo, i) => {
   const hi = cuts[i + 1], m = miss.filter((_, j) => pts[j].tvl >= lo && pts[j].tvl < hi);
   return { lo, hi, n: m.length, miss: medianMiss(m) };
  });

  const { boot, ...odds } = launchOdds(snap);
  let seed = 7;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const draws = Array.from({ length: 40 }, () => ({ curve: fitPoints(sample(pts, rnd), familyFit), weights: boot(rnd) }));
  const live = pts.map(({ p, tvl, members, f, mcap }, i) =>
   ({ p, tvl, members, family: f, actual: mcap, loo: Math.round(mcap / Math.exp(miss[i])) }))
   .sort((a, b) => b.actual - a.actual || bySlug(a.p, b.p));
  return { terms, wf_train: cut, wf_n: later.length, wf_from: later[0].p.listed_at, odds, draws, live, bands, band_audit, n: pts.length, familyFit,
   slope: full.b, elasticity: 1 + full.b, base: Math.exp(full.all), families: full.fams,
   median_error: medianMiss(miss), band_low: Math.exp(quantile(sorted, 0.25)), band_high: Math.exp(quantile(sorted, 0.75)) };
 }

 const ascending = a => a.sort((u, v) => u - v);
 const without = (a, i) => a.filter((_, j) => j !== i);
 const sample = (a, rnd) => a.map(() => a[Math.floor(rnd() * a.length)]);
 const byDate = pts => pts.filter(q => q.p.listed_at).sort((a, b) => a.p.listed_at.localeCompare(b.p.listed_at) || bySlug(a.p, b.p));
 function quantile(a, t) {
  const i = (a.length - 1) * t, lo = Math.floor(i);
  return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo);
 }
 const medianMiss = a => Math.exp(quantile(ascending(a.map(Math.abs)), 0.5));

 // Ridge logistic fit on size, age, growth and family.
 function launchOdds(snap) {
  const peers = snap.protocols.filter(p => p.tvl_usd > 0 && !productOf(p));
  const ages = peers.map(p => ageDays(snap.as_of, p.listed_at));
  const known = ascending(ages.filter(a => a != null)), mid = known[known.length >> 1];
  const pts = peers.map((p, i) => ({ p, a: ages[i], x: oddsFeatures(p, ages[i] ?? mid), y: +hasToken(p) }));
  const w = logit(pts), scored = (q, weights) => ({ y: q.y, s: dot(weights, q.x) });
  const loo = pts.map((q, i) => scored(q, logit(without(pts, i), w, 3)));
  const dated = byDate(pts.filter(q => q.a != null));
  const cut = Math.floor(dated.length * 0.6), early = dated.slice(0, cut);
  const ww = logit(early), wf = dated.slice(cut).map(q => scored(q, ww));
  const share = a => a.reduce((sum, q) => sum + q.y, 0) / a.length;
  const lofo = [], familyBase = [];
  for (const [f] of R.FAMILIES) {
   const out = pts.filter(q => family(q.p) !== f), weights = logit(out, w, 4), rate = share(out);
   pts.filter(q => family(q.p) === f).forEach(q => { lofo.push(scored(q, weights)); familyBase.push(rate); });
  }
  const rate = share(early), total = pts.length * share(pts);
  const brier = (a, predict) => a.reduce((sum, q, i) => sum + (predict(q, i) - q.y) ** 2, 0) / a.length;
  const score = q => sig(q.s);
  const edges = [0, 180, 365, 730, 1095, 1e9];
  const gap = Math.max(...edges.slice(0, -1).map((lo, i) => {
   const a = pts.filter(q => q.a != null && q.a >= lo && q.a < edges[i + 1]);
   return a.length ? Math.abs(a.reduce((sum, q) => sum + q.y - sig(dot(w, q.x)), 0) / a.length) : 0;
  }));
  return { w, mid, gap, n: pts.length, auc_loo: auc(loo), auc_wf: auc(wf), auc_fam: auc(lofo),
   boot: rnd => logit(sample(pts, rnd), w, 4),
   brier: { loo: brier(loo, score), loo_base: brier(pts, q => (total - q.y) / (pts.length - 1)),
    wf: brier(wf, score), wf_base: brier(wf, () => rate),
    fam: brier(lofo, score), fam_base: brier(lofo, (_, i) => familyBase[i]) } };
 }

 function auc(pts) {
  const pos = pts.filter(q => q.y), neg = pts.filter(q => !q.y);
  let pairs = 0;
  for (const a of pos) for (const b of neg) pairs += a.s > b.s ? 1 : a.s === b.s ? 0.5 : 0;
  return pairs / (pos.length * neg.length);
 }

 function solve(A, v) {
  const n = v.length;
  for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) if (k !== i) {
   const t = A[k][i] / A[i][i];
   for (let j = 0; j < n; j++) A[k][j] -= t * A[i][j];
   v[k] -= t * v[i];
  }
  return v.map((x, i) => x / A[i][i]);
 }

 function logit(pts, start, steps = 25) {
  const w = start ? start.slice() : pts[0].x.map(() => 0);
  for (let step = 0; step < steps; step++) {
   const grad = w.map((v, i) => i ? -M.odds_ridge * v : 0);
   const H = w.map((_, i) => w.map((_, j) => i !== j ? 0 : i ? M.odds_ridge : 1e-6));
   for (const { x, y } of pts) {
    const pr = sig(dot(w, x));
    for (let i = 0; i < w.length; i++) {
     grad[i] += (y - pr) * x[i];
     for (let j = 0; j < w.length; j++) H[i][j] += pr * (1 - pr) * x[i] * x[j];
    }
   }
   solve(H, grad).forEach((delta, i) => { w[i] += delta; });
  }
  return w;
 }

 // Hold out one token, newer listings, or a family.
 function termTests(pts, early, later, asOf) {
  const ages = pts.map(q => ageDays(asOf, q.p.listed_at)), known = ascending(ages.filter(a => a != null));
  pts.forEach((q, i) => { q.age = Math.log1p((ages[i] ?? known[known.length >> 1]) / 365); });
  const curve = (data, familyFit) => {
   const f = fitPoints(data, familyFit);
   return q => f.fams[q.f].ln + f.b * q.x;
  };
  const terms = [
   ['One multiple, spot TVL', tr => ols(tr, () => [1], 'sy'), 'tvl'],
   ['Size curve, spot TVL', tr => ols(tr, q => [1, q.sx], 'sy'), 'tvl'],
   ['+ Seven-day growth', tr => curve(tr, false), 'tc'],
   ['+ Category family', tr => curve(tr, true), 'tc'],
   ['+ Tracked age in cap', tr => ols(tr, q => [1, q.x, q.age], 'y'), 'tc']
  ].map(([label, fit, tvl]) => {
   const err = (m, q) => Math.log(q.mcap / q[tvl]) - m(q);
   const leaveFamily = new Map(R.FAMILIES.map(([f]) => [f, fit(pts.filter(q => q.f !== f))]));
   const forward = fit(early);
   return { label, loo: medianMiss(pts.map((q, i) => err(fit(without(pts, i)), q))),
    wf: medianMiss(later.map(q => err(forward, q))),
    lofo: medianMiss(pts.map(q => err(leaveFamily.get(q.f), q))) };
  });
  terms.slice(1).forEach((t, i) => {
   const base = terms[Math.min(i, 2)];
   t.ok = ['loo', 'wf', 'lofo'].every(k => t[k] < base[k]);
  });
  return terms;
 }

 function ols(pts, features, target) {
  const n = features(pts[0]).length, v = Array(n).fill(0), A = v.map(() => v.slice());
  for (const q of pts) {
   const x = features(q);
   for (let i = 0; i < n; i++) {
    v[i] += x[i] * q[target];
    for (let j = 0; j < n; j++) A[i][j] += x[i] * x[j];
   }
  }
  const w = solve(A, v);
  return q => dot(w, features(q));
 }

 if (node) module.exports = calibrate; else root.calibrate = calibrate;
})(globalThis);
