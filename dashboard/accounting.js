(function (root) {
	'use strict';

	const { hasToken, tokenKey, productOf, tradedOrToCome, boardProduct, tokenWords } = root.RadarValue || require('./1-value.js');

	function account(snapshot, { rows, fit }) {
		const { protocols } = snapshot, words = tokenWords(snapshot);
		const rank = new Map(rows.map(row => [row.p.slug, row]));
		const fitted = new Set(fit.points.map(q => tokenKey(q.p)));
		const labels = ['Watchlist ranked', 'Outside list ranked', 'Trading fit', 'Other trading', 'Token without cap'];
		const segments = new Map(labels.map(label => [label, 0]));
		const aside = [];
		for (const p of protocols) {
			const row = rank.get(p.slug), status = tradedOrToCome(p);
			let label;
			if (status === 'trading') {
				const inFit = p.tvl_usd > 0 && !productOf(p) && fitted.has(tokenKey(p));
				label = labels[inFit ? 2 : 3];
			} else if (status === 'recorded') label = labels[4];
			else if (row) label = labels[row.watch ? 0 : 1];
			else {
				const rule = boardProduct(p, words) || (p.tvl_usd <= 0 && 'No positive TVL');
				if (!rule) continue;
				aside.push({ p, kind: rule });
				label = 'Product or no TVL';
			}
			segments.set(label, (segments.get(label) || 0) + 1);
		}
		return { segments: [...segments], aside };
	}

	const api = { account, productOf, hasToken };
	if (typeof module === 'object') module.exports = api;
	else root.RadarAccounting = api;
})(globalThis);
