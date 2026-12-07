(function (root) {
	'use strict';

	const { hasToken, tokenKey, productOf, tradedOrToCome } = root.RadarValue || require('./algorithms/1-value.js');

	const exclusion = (p, recorded) => productOf(p, !recorded);

	function account({ protocols }, { rows, fit }) {
		const rank = new Map(rows.map(row => [row.p.slug, row]));
		const fitted = new Set(fit.points.map(q => tokenKey(q.p)));
		const labels = ['Watchlist ranked', 'Outside list ranked', 'Trading fit', 'Tokens left out'];
		const segments = new Map(labels.map(label => [label, 0]));
		const aside = [];
		for (const p of protocols) {
			const row = rank.get(p.slug), status = tradedOrToCome(p), recorded = status !== 'pre-token';
			const rule = !row && (exclusion(p, recorded) || (!recorded && 'no positive TVL'));
			const reason = rule && (rule === 'exchange' || rule === p.category?.toLowerCase()
				? p.category : rule[0].toUpperCase() + rule.slice(1));
			const eligible = status === 'trading' && p.tvl_usd > 0 && fitted.has(tokenKey(p));
			const label = row ? labels[row.watch ? 0 : 1] : reason || labels[eligible ? 2 : 3];
			if (reason) aside.push({ p, kind: reason });
			segments.set(label, (segments.get(label) || 0) + 1);
		}
		return { segments: [...segments], aside };
	}

	const api = { account, exclusion, hasToken };
	if (typeof module === 'object') module.exports = api;
	else root.RadarAccounting = api;
})(globalThis);
