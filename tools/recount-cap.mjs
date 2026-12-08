// Independent replay of the cap diagnostics rendered on the first view.
export function recountCap(points, referenceTvl, prior, levels) {
  const mean = list => list.reduce((sum, value) => sum + value, 0) / list.length;
  const quantile = (values, fraction) => {
    const sorted = values.slice().sort((a, b) => a - b);
    const at = fraction * (sorted.length - 1), left = Math.floor(at);
    return sorted[left] * (1 - (at - left)) + sorted[Math.ceil(at)] * (at - left);
  };
  const miss = errors => Math.exp(quantile(errors.map(Math.abs), .5));
  const loo = points => points.map(point => [[point], points.filter(peer => peer !== point)]);
  const byDate = points.filter(point => point.p.listed_at).slice()
    .sort((a, b) => Date.parse(a.p.listed_at) - Date.parse(b.p.listed_at));
  const dates = new Set(byDate.slice(Math.floor(.6 * byDate.length)).map(point => point.p.listed_at));
  const familyKeys = new Set(points.map(point => point.f));
  const splits = [loo(points), [...dates].map(date => [
    byDate.filter(point => point.p.listed_at === date), byDate.filter(point => point.p.listed_at < date)
  ]), [...familyKeys].map(family => [points.filter(point => point.f === family), points.filter(point => point.f !== family)])];
  function hash(slug) {
    let code = 2166136261n;
    for (let i = 0; i < slug.length; i++) code = ((code ^ BigInt(slug.charCodeAt(i))) * 16777619n) & 0xffffffffn;
    return Number(code) / (2 ** 31) - 1;
  }
  function fit(train, carry, familyPrior = Infinity, placebo = false) {
    const tvl = point => carry ? point.tc : point.tvl;
    const size = point => Math.log(tvl(point) / referenceTvl);
    const target = point => carry ? point.y : point.sy;
    const noise = point => placebo ? hash(point.p.slug) : 0;
    const key = point => Number.isFinite(familyPrior) ? point.f : '';
    const groups = Map.groupBy(train, key);
    let xx = 0, xy = 0, xz = 0, zz = 0, zy = 0;
    for (const group of groups.values()) {
      const xMean = mean(group.map(size)), yMean = mean(group.map(target)), zMean = mean(group.map(noise));
      for (const point of group) {
        const x = size(point) - xMean, y = target(point) - yMean, z = noise(point) - zMean;
        xx += x * x;
        xy += x * y;
        xz += x * z;
        zz += z * z;
        zy += z * y;
      }
    }
    const determinant = xx * zz - xz ** 2;
    const rawSlope = determinant > 1e-12 ? (xy * zz - zy * xz) / determinant : xx > 1e-12 ? xy / xx : 0;
    const weight = determinant > 1e-12 ? (zy * xx - xy * xz) / determinant : 0;
    const slope = Math.max(-.9, Math.min(.2, rawSlope));
    const remainder = point => target(point) - slope * size(point) - weight * noise(point);
    const pooled = mean(train.map(remainder));
    const intercepts = new Map([...groups].map(([family, group]) => [family,
      Number.isFinite(familyPrior) ? (group.length * mean(group.map(remainder)) + familyPrior * pooled) /
        (group.length + familyPrior) : pooled]));
    return point => Math.log(tvl(point)) + (intercepts.get(key(point)) ?? pooled) + slope * size(point) + weight * noise(point);
  }
  const flat = train => {
    const intercept = quantile(train.map(point => Math.log(point.mcap / point.tvl)), .5);
    return point => Math.log(point.tvl) + intercept;
  };
  const error = (point, predict) => Math.log(point.mcap) - predict(point);
  const measure = fit => splits.map(folds => miss(folds.flatMap(([test, train]) => {
    const predict = fit(train);
    return test.map(point => error(point, predict));
  })));
  const wins = (trial, reference) => trial.filter((value, i) => value < reference[i] - 1e-12).length;
  const baseline = measure(flat), size = measure(train => fit(train, false));
  const drift = measure(train => fit(train, true));
  const carry = wins(drift, size) >= 2;
  const retained = carry ? drift : size;
  const family = measure(train => fit(train, carry, 0));
  const familyKept = wins(family, retained) >= 2;
  const placebo = measure(train => fit(train, carry, familyKept ? 0 : Infinity, true));

  const conditional = train => fit(train, true, prior);
  const tuning = [Infinity, 128, 64, 32, 16, 8, 4, 2, 1, 0];
  const pools = ([test, train]) => {
    const inner = loo(train).map(([[point], peers]) => {
      const predict = conditional(peers);
      return { error: error(point, predict), peers: peers.filter(peer => peer.f === point.f).map(peer => error(peer, predict)) };
    });
    const shift = (errors, tau) => errors.reduce((sum, x) => sum + x, 0) / (errors.length + tau || 1);
    const loss = tau => quantile(inner.map(({ error, peers }) => Math.abs(error - shift(peers, tau))), .5);
    const tau = tuning.reduce((best, candidate) => loss(candidate) < loss(best) ? candidate : best);
    const predict = conditional(train);
    return {
      calibration: inner.map(point => point.error),
      conditional: test.map(point => error(point, predict)),
      pooled: test.map(point => error(point, predict) - shift(train.filter(peer => peer.f === point.f)
        .map(peer => error(peer, predict)), tau))
    };
  };
  const diagnostics = splits.map(folds => folds.map(pools));
  const shrink = diagnostics.map(folds => miss(folds.flatMap(fold => fold.pooled)));
  const reference = diagnostics.map(folds => miss(folds.flatMap(fold => fold.conditional)));
  const coverage = levels.map(level => diagnostics.map(folds => {
    const tail = (1 - level) / 2;
    let n = 0, inside = 0;
    for (const { calibration, conditional } of folds) {
      const low = quantile(calibration, tail), high = quantile(calibration, 1 - tail);
      n += conditional.length;
      inside += conditional.filter(residual => low <= residual && residual <= high).length;
    }
    return { n, inside };
  }));
  return {
    values: [baseline, size, drift, family, placebo, shrink],
    wins: [null, wins(size, baseline), wins(drift, size), wins(family, retained),
      wins(placebo, familyKept ? family : retained), wins(shrink, reference)],
    coverage
  };
}
