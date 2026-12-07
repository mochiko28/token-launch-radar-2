var RadarLaunch = (() => {
'use strict';

const { M, hasToken, productOf, firstWord, scoreInputs, trackedDays, fitLogit, dot, sig } =
 typeof module === 'object' ? require('./1-value.js') : RadarValue;

function launchSamples(snap, families) {
 const snapshots = [...(snap.history ?? []).filter(s => s.as_of < snap.as_of), snap];
 const dates = new Map(snapshots.map(s => [Date.parse(s.as_of), s]));
 const seen = [...dates].sort(([a], [b]) => a - b);
 const groups = new Map(seen.slice().reverse().flatMap(([, s]) => s.protocols.map(p => [p.slug, firstWord(p.name)])));
 return seen.flatMap(([date, { as_of, protocols }], i) => {
  const end = date + M.farm_days * 86400000;
  if (!dates.has(end)) return [];
  const later = seen.slice(i + 1).filter(([day]) => day <= end);
  const recorded = new Set(later.flatMap(([, s]) => s.protocols.filter(hasToken).map(p => p.slug)));
  const observed = new Set(dates.get(end).protocols.map(p => p.slug));
  return protocols.filter(p => !hasToken(p) && p.tvl_usd > 0 && !productOf(p) &&
   (recorded.has(p.slug) || observed.has(p.slug))).map(p => ({
    end, date, group: groups.get(p.slug), x: launchInputs(p, as_of, families), y: Number(recorded.has(p.slug))
   }));
 });
}

const launchInputs = (p, asOf, families) => scoreInputs(p, trackedDays(asOf, p.listed_at) ?? 365, families);

function fitLaunchOdds(points) {
 const positives = points.filter(q => q.y).length;
 if (positives === 0 || positives === points.length) return null;
 const w = fitLogit(points);
 return { rate: positives / points.length, predict: x => sig(dot(w, x)) };
}

function oddsMetrics(tests) {
 const n = tests.length;
 if (!n) return null;
 const mean = (a, f) => a.reduce((sum, q) => sum + f(q), 0) / a.length;
 const ranked = tests.sort((a, b) => a.p - b.p);
 let wins = 0, positives = 0, negatives = 0;
 for (const group of Map.groupBy(ranked, q => q.p).values()) {
  const pos = group.filter(q => q.y).length, neg = group.length - pos;
  wins += pos * (negatives + neg / 2);
  positives += pos;
  negatives += neg;
 }
 const fifths = Array.from({ length: 5 }, (_, i) => {
  const bin = ranked.slice(Math.floor(i * n / 5), Math.floor((i + 1) * n / 5));
  return bin.length ? { n: bin.length, predicted: mean(bin, q => q.p), observed: mean(bin, q => q.y) } : null;
 });
 return { n, positives, brier: mean(tests, q => (q.p - q.y)**2),
  baseline: mean(tests, q => (q.rate - q.y)**2), auc: positives && negatives ? wins / (positives * negatives) : null, fifths };
}

function launchOddsCheck(points) {
 const groups = new Map([...new Set(points.map(q => q.group))].sort().map((g, i) => [g, i % 5]));
 const folds = Map.groupBy(points, q => groups.get(q.group));
 const predict = (train, test) => {
  const fit = fitLaunchOdds(train);
  return fit ? test.map(q => ({ y: q.y, p: fit.predict(q.x), rate: fit.rate })) : [];
 };
 const holdout = [...folds.values()].flatMap(test => {
  const held = new Set(test.map(q => q.group));
  return predict(points.filter(q => !held.has(q.group)), test);
 });
 const forward = [...Map.groupBy(points, q => q.date)].flatMap(([date, test]) => {
  const held = new Set(test.map(q => q.group));
  return predict(points.filter(q => q.end <= date && !held.has(q.group)), test);
 });
 return { holdout: oddsMetrics(holdout), forward: oddsMetrics(forward) };
}

function launchOddsModel(snap, families) {
 const points = launchSamples(snap, families);
 const fit = fitLaunchOdds(points);
 return { n: points.length, fitted: !!fit, check: launchOddsCheck(points),
  predict: p => fit ? fit.predict(launchInputs(p, snap.as_of, families)) : .5 };
}

return { launchOddsModel };
})();
if (typeof module === 'object') module.exports.launchOddsModel = RadarLaunch.launchOddsModel;
