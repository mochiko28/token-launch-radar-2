(function (root) {
	'use strict';

	// The TVL denominator cancels when subtracting log multiples.
	function residuals(points, predict) {
		const byFamily = new Map();
		for (const point of points) {
			const family = point.f;
			const previous = byFamily.get(family);
			const error = Math.log(point.mcap) - predict(point);
			if (previous) {
				previous.sum += error;
				previous.n++;
			} else {
				byFamily.set(family, { sum: 0 + error, n: 1 });
			}
		}
		return byFamily;
	}

	const intercept = (group, tau) => group ? group.sum / (group.n + tau) : 0;

	function fit(points, base, innerFolds, median) {
		const candidates = [Infinity, 128, 64, 32, 16, 8, 4, 2, 1, 0];
		let tau = Infinity, best = Infinity;
		for (const candidate of candidates) {
			const miss = median(innerFolds.map(({ point, error, groups }) =>
				Math.abs(error - intercept(groups.get(point.f), candidate))));
			if (miss < best) {
				best = miss;
				tau = candidate;
			}
		}
		const predictBase = base(points);
		const groups = residuals(points, predictBase);
		const families = Array.from(groups, ([family, stats]) =>
			({ family, n: stats.n, adjustment: intercept(stats, tau) }));
		const predict = point => predictBase(point) + intercept(groups.get(point.f), tau);
		return { tau, predict, families };
	}

	const api = { fit, residuals };
	if (typeof module !== 'object') root.RadarPooling = api;
	else module.exports = api;
})(globalThis);
