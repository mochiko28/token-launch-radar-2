var RadarLaunch = (() => {
'use strict';

const { M, hasToken, productOf, scoreInputs, trackedDays, fitLogit, dot, sig } =
 typeof module === 'object' ? require('./1-value.js') : RadarValue;

const ages = [0, 365, 730, 1095, 1460, 1825];
const band = age => Math.min(ages.length - 1, Math.round(age / 365));
const positives = points => points.reduce((n, q) => n + q.y, 0);

// Pool adjacent reversals so cumulative hazard cannot fall with age.
function monotone(values) {
 const blocks = [];
 for (const value of values) {
  blocks.push({ sum: value, n: 1 });
  while (blocks.length > 1) {
   const a = blocks.at(-2), b = blocks.at(-1);
   if (a.sum / a.n <= b.sum / b.n) break;
   a.sum += b.sum; a.n += b.n;
   blocks.pop();
  }
 }
 return blocks.flatMap(({ sum, n }) => Array(n).fill(sum / n));
}

function fitLaunchOdds(points, families) {
 const rate = points.length ? positives(points) / points.length : 0;
 const w = rate > 0 && rate < 1 ? fitLogit(points.map(q => ({ y: q.y, x: scoreInputs(q.p, q.age, families, q.family) }))) : null;
 const byAge = Map.groupBy(points, q => band(q.age));
 const priors = ages.map((_, i) => {
  const peers = byAge.get(i) ?? [];
  return { pooled: (positives(peers) + 12 * rate) / (peers.length + 12), groups: Map.groupBy(peers, q => q.family) };
 });
 const hazard = (p, family) => {
  const curve = monotone(ages.map((age, i) => {
   const { pooled, groups } = priors[i], peers = groups.get(family) ?? [];
   const ridge = w ? sig(dot(w, scoreInputs(p, age, families, family))) : rate;
   const prevalence = (positives(peers) + 12 * pooled + 12 * ridge) / (peers.length + 24);
   return -Math.log1p(-Math.min(.999, prevalence));
  }));
  return age => {
   const i = ages.findIndex(end => end > age);
   if (i < 0) return curve.at(-1);
   return curve[i - 1] + (curve[i] - curve[i - 1]) * (age - ages[i - 1]) / (ages[i] - ages[i - 1]);
  };
 };
 return { rate, hazard };
}

function launchOddsCheck(points, families) {
 const groups = Map.groupBy(points, q => q.family);
 if (groups.size < 2) return null;
 const tests = [...groups].flatMap(([family, test]) => {
  const { rate, hazard } = fitLaunchOdds(points.filter(q => q.family !== family), families);
  return test.map(q => ({ y: q.y, p: -Math.expm1(-hazard(q.p, family)(q.age)), rate }));
 }).sort((a, b) => a.p - b.p);
 const n = tests.length;
 const mean = (a, f) => a.reduce((sum, q) => sum + f(q), 0) / a.length;
 let wins = 0, pos = 0, neg = 0;
 for (const group of Map.groupBy(tests, q => q.p).values()) {
  const y = positives(group), z = group.length - y;
  wins += y * (neg + z / 2); pos += y; neg += z;
 }
 const fifths = Array.from({ length: 5 }, (_, i) => {
  const bin = tests.slice(Math.floor(i * n / 5), Math.floor((i + 1) * n / 5));
  return bin.length ? { n: bin.length, predicted: mean(bin, q => q.p), observed: mean(bin, q => q.y) } : null;
 });
 return { n, positives: pos, auc: pos && neg ? wins / (pos * neg) : null,
  brier: mean(tests, q => (q.p - q.y)**2), baseline: mean(tests, q => (q.rate - q.y)**2), fifths };
}

function launchOddsModel(snap, families) {
 const byCategory = new Map(families.flatMap(([family, , cats]) => cats.map(cat => [cat, family])));
 const familyOf = p => byCategory.get(p.category) || 'infra';
 const sample = p => ({ p, family: familyOf(p), age: trackedDays(snap.as_of, p.listed_at), y: Number(hasToken(p)) });
 const points = snap.protocols.filter(p => p.tvl_usd > 0 && !productOf(p)).map(sample).filter(q => q.age != null);
 const sorted = points.map(q => q.age).sort((a, b) => a - b);
 const median = sorted[sorted.length >> 1] ?? 365;
 const fit = fitLaunchOdds(points, families);
 const fitted = fit.rate > 0 && fit.rate < 1;
 return { fitted, check: launchOddsCheck(points, families), predict(p) {
  if (!fitted) return 0;
  const age = trackedDays(snap.as_of, p.listed_at) ?? median;
  const H = fit.hazard(p, familyOf(p));
  return -Math.expm1(H(age) - H(age + M.farm_days)) || 0;
 } };
}

return { launchOddsModel };
})();
if (typeof module === 'object') module.exports.launchOddsModel = RadarLaunch.launchOddsModel;
