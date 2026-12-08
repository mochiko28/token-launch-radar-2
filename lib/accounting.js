'use strict';

const { hasToken, tokenKey, productOf, snapshotTokenStatus } = require('../dashboard/1-value.js');

const exclusion = (protocol, hasRecord) => productOf(protocol, !hasRecord);

function account({ protocols }, { rows, fit }) {
	const rank = new Map(rows.map(row => [row.p.slug, row]));
	const fitted = new Set(fit.points.map(q => tokenKey(q.p)));
	const rankLabels = ['Watchlist ranked', 'Outside list ranked'];
	const tokenLabels = ['Trading fit', 'Tokens left out'];
	const labels = [...rankLabels, ...tokenLabels];
	const segments = new Map(labels.map(label => [label, 0]));
	const aside = [];
	for (const p of protocols) {
		const row = rank.get(p.slug), status = snapshotTokenStatus(p), recorded = status !== 'pre-token';
		const rule = row ? false : exclusion(p, recorded) || (!recorded && 'no positive TVL');
		const useCategory = rule && (rule === 'exchange' || p.category?.toLowerCase() === rule);
		const reason = !rule ? rule : useCategory ? p.category : rule.charAt(0).toUpperCase() + rule.slice(1);
		const inFit = status === 'trading' && p.tvl_usd > 0 && fitted.has(tokenKey(p));
		const label = row ? rankLabels[row.watch ? 0 : 1] : reason || tokenLabels[inFit ? 0 : 1];
		if (reason) aside.push({ p, kind: reason });
		segments.set(label, (segments.get(label) || 0) + 1);
	}
	return { segments: [...segments], aside };
}

module.exports = { account, exclusion, hasToken };
