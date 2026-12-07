(function (root) {
	'use strict';

	// Curves predict log market cap, so the residual is also a log(cap / TVL) residual.
	function residuals(points, predict) {
		const groups = new Map();
		for (const point of points) {
			const group = groups.get(point.f) || { family: point.f, n: 0, sum: 0 };
			group.n++;
			group.sum += Math.log(point.mcap) - predict(point);
			groups.set(point.f, group);
		}
		return groups;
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
		return {
			tau,
			predict: point => predictBase(point) + intercept(groups.get(point.f), tau),
			families: Array.from(groups.values(), group => ({
				family: group.family, n: group.n, adjustment: intercept(group, tau)
			}))
		};
	}

	const api = { fit, residuals };
	if (typeof module === 'object' && module.exports) module.exports = api;
	else root.RadarPooling = api;
})(globalThis);
