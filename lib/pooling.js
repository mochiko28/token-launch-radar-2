(function (root) {
	'use strict';

	// The TVL denominator cancels when subtracting log multiples.
	function residuals(points, predict) {
		const groups = new Map();
		for (const point of points) {
			const family = point.f;
			const previous = groups.get(family);
			const error = Math.log(point.mcap) - predict(point);
			if (previous) {
				previous.sum += error;
				previous.n++;
			} else {
				groups.set(family, { sum: 0 + error, n: 1 });
			}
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
			families: [...groups].map(([family, group]) => {
				const adjustment = intercept(group, tau);
				return { family, n: group.n, adjustment };
			})
		};
	}

	const api = { fit, residuals };
	if (typeof module !== 'object') root.RadarPooling = api;
	else module.exports = api;
})(globalThis);
