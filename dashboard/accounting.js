(function (root) {
	'use strict';

	const hasToken = p => p.gecko_id != null || p.symbol != null || p.mcap_usd != null;
	const tokenKey = p => p.gecko_id || p.symbol || p.slug;
	const categories = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
	const version = /(?:\s(?:v\d+|\d+\.\d+)|[\p{L}\p{N}]v\d+)(?:\.\d+)*$/iu;

	function houseProduct({ category, name }) {
		name = name.trim();
		if (categories.has(category)) return category;
		if (version.test(name)) return 'Version suffix';
		if (/\b(wrapped|staked|staking)\b/i.test(name)) return 'Wrapped / staked';
		if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)/i.test(name)) return 'Exchange product';
	}
	const exclusion = p => houseProduct(p) || (/bridge/i.test(p.category || '') ? p.category : undefined);

	function account({ protocols }, { rows, fit }) {
		const rank = new Map(rows.map(row => [row.p.slug, row]));
		const fitted = new Set(fit.points.map(q => tokenKey(q.p)));
		const labels = ['Watchlist ranked', 'Outside list ranked', 'Trading fit', 'Tokens left out'];
		const segments = new Map(labels.map(label => [label, 0]));
		const aside = [];
		for (const p of protocols) {
			const row = rank.get(p.slug), recorded = hasToken(p);
			const reason = !row && (exclusion(p) || (!recorded && p.tvl_usd <= 0 && 'No positive TVL'));
			const eligible = p.mcap_usd > 0 && p.tvl_usd > 0 && fitted.has(tokenKey(p));
			const label = row ? labels[row.watch ? 0 : 1] : reason || labels[eligible ? 2 : 3];
			if (reason) aside.push({ p, kind: reason });
			segments.set(label, (segments.get(label) || 0) + 1);
		}
		return { segments: [...segments], aside };
	}

	const api = { account, exclusion, houseProduct, hasToken, tokenKey };
	if (typeof module === 'object' && module.exports) module.exports = api;
	else root.RadarAccounting = api;
})(globalThis);
