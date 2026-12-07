(function (root) {
	'use strict';

	const hasToken = p => p.gecko_id != null || p.symbol != null || p.mcap_usd != null;
	const tokenKey = p => p.gecko_id || p.symbol || p.slug;
	const liquid = /^Liquid (Staking|Restaking)$/;
	const version = /\s([Vv]\d+(\.\d+)?|\d+\.\d+)$/;

	// Follow the model's rule order. The broader trading screen also drops receipt tokens and versions.
	function exclusion(p, trading) {
		if (p.category === 'CEX') return 'CEX';
		if (p.category === 'Restaked BTC' || /bridge/i.test(p.category || '') ||
				(trading && liquid.test(p.category))) return p.category;
		if (trading && version.test(p.name)) return 'Versioned pool';
		if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'Wrapped / staked';
		if (/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/.test(p.name)) return 'Exchange product';
	}

	function account({ protocols }, { rows, fit }) {
		const rank = new Map(rows.map(row => [row.p.slug, row]));
		const fitted = new Set(fit.points.map(q => tokenKey(q.p)));
		const labels = ['Watchlist ranked', 'Outside watchlist ranked', 'Trading fit', 'Token records left out'];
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

	const api = { account, exclusion, hasToken, tokenKey, haircut: p => liquid.test(p.category) || version.test(p.name) };
	if (typeof module === 'object' && module.exports) module.exports = api;
	else root.RadarAccounting = api;
})(globalThis);
