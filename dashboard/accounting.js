(function (root) {
	'use strict';

	const hasToken = p => p.gecko_id != null || p.symbol != null || p.mcap_usd != null;
	const tokenKey = p => p.gecko_id || p.symbol || p.slug;

	// The trading screen also drops receipt tokens and versions.
	function exclusion({ category, name }, trading) {
		if (category === 'CEX' || category === 'Restaked BTC' || /bridge/i.test(category || '') ||
				(trading && /^Liquid (Staking|Restaking)$/.test(category))) return category;
		if (trading && /\s([Vv]\d+(\.\d+)?|\d+\.\d+)$/.test(name)) return 'Versioned pool';
		if (/\b(wrapped|staked|staking)\b/i.test(name)) return 'Wrapped / staked';
		if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/.test(name)) return 'Exchange product';
	}

	function account({ protocols }, { rows, fit }) {
		const rank = new Map(rows.map(row => [row.p.slug, row]));
		const fitted = new Set(fit.points.map(q => tokenKey(q.p)));
		const labels = ['Watchlist ranked', 'Outside list ranked', 'Trading fit', 'Tokens left out'];
		const segments = new Map(labels.map(label => [label, 0]));
		const aside = [];
		for (const p of protocols) {
			const row = rank.get(p.slug), recorded = hasToken(p);
			const reason = !row && (exclusion(p, recorded) || (!recorded && 'No positive TVL'));
			const eligible = p.mcap_usd > 0 && p.tvl_usd > 0 && fitted.has(tokenKey(p));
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
